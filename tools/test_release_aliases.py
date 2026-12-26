"""Offline checks for ordered, all-artifact alias publication."""
from pathlib import Path
import runpy
import unittest
import urllib.error
from unittest.mock import patch

module = runpy.run_path(str(Path(__file__).parents[1] / "shared/releases/cloudbuild/release-aliases.py"))
promote = module["promote"]
changes = module["changes"]


class Aliases(unittest.TestCase):
    def test_older_retry_and_independent_minor(self):
        state = {"1.3.1": "a", "1.3.2": "b", "2.0.0": "c", "1.3": "b", "latest": "c"}
        self.assertEqual(changes({"api": state}, "1.3.1"), [])
        self.assertEqual(changes({"api": dict(state, **{"1.3": "a"})}, "1.3.2"),
                         [("api", "1.3", "a", "b")])
        promote([], "1.4.0-rc.1")

    def test_same_version_or_partial_retry_cannot_replace_existing_digest(self):
        requests = []

        def request(method, path):
            requests.append(method)
            if path.startswith("web/"):
                return {"version": "old"}
            raise urllib.error.HTTPError(path, 404, "missing", {}, None)

        with patch.dict(promote.__globals__, request=request):
            with self.assertRaises(RuntimeError):
                module["preflight"](["api", "web"], "1.0.1")
            module["preflight"](["api"], "1.0.2")
        self.assertEqual(requests, ["GET"] * 3)

    def test_same_tag_retry_during_build(self):
        def fetch(path):
            if path == "/current":
                return {"buildTriggerId": "trigger"}
            self.assertIn('(status="WORKING" OR status="QUEUED")', urllib.parse.parse_qs(path[1:])["filter"][0])
            if "pageToken" not in path:
                return {"builds": [{"id": "current", "substitutions": {"TAG_NAME": "v1.0.2"}}],
                        "nextPageToken": "next"}
            return {"builds": [{"id": "other", "substitutions": {"TAG_NAME": "v1.0.1"}}]}

        module["check_running"](fetch, "current", "1.0.2")
        with self.assertRaises(RuntimeError):
            module["check_running"](fetch, "current", "1.0.1")

    def test_missing_artifact_stops_publication(self):
        with self.assertRaises(KeyError):
            changes({"api": {"1.0.0": "a"}, "web": {}}, "1.0.0")

    def test_failed_rollback_preserves_lock(self):
        calls = []

        def call(method, path, digest=None):
            calls.append((method, path))
            if method == "PATCH" and (path.startswith("web/") or digest == "a"):
                raise RuntimeError("failed")

        with patch.dict(promote.__globals__, request=call, tags=lambda _: {
                "1.0": "a", "1.0.0": "a", "1.0.1": "b"}):
            with self.assertRaises(RuntimeError):
                promote(["api", "web"], "1.0.1")
        self.assertEqual(calls[-1], ("PATCH", "api/tags/1.0?updateMask=version"))
        self.assertNotIn(("DELETE", "api/tags/release-alias-lock"), calls)

    def test_partial_failure_restores_previous_tag_and_releases_lock(self):
        calls = []

        def call(method, path, digest=None):
            calls.append((method, path, digest))
            if method == "PATCH" and path.startswith("web/"):
                raise RuntimeError("failed")

        with patch.dict(promote.__globals__, request=call, tags=lambda _: {
                "1.0": "a", "1.0.0": "a", "1.0.1": "b"}):
            with self.assertRaises(RuntimeError):
                promote(["api", "web"], "1.0.1")
        self.assertEqual(calls[0][1], "api/tags?tagId=release-alias-lock")
        self.assertEqual(calls[-2], ("PATCH", "api/tags/1.0?updateMask=version", "a"))
        self.assertEqual(calls[-1], ("DELETE", "api/tags/release-alias-lock", None))


if __name__ == "__main__":
    unittest.main()
