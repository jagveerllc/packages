"""tools/publish.py with stand-ins for the registries and their commands."""
import base64
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest

from release import NPM, NUGET, ROOT, archive_name, sha

# npmjs.com answers from files, nuget.org always gives the same key, and every command writes down what it was asked.
CURL = '''#!/bin/bash
for last; do :; done
echo "curl $*" >> "$CALLS"
cat >> "$CALLS"
case "$last" in
  https://registry.npmjs.org/*) cat "$REGISTRY/${last##*%2f}" 2>/dev/null || echo '{"error":"Not found"}' ;;
  https://identity.example/*) echo '{"value":"identity"}' ;;
  https://www.nuget.org/api/v2/token) echo '{"apiKey":"an-hour"}' ;;
  *) exit 22 ;;
esac
'''
# A token that may only stage is refused when it publishes.
COMMAND = '''#!/bin/bash
echo "$(basename "$0") $*" >> "$CALLS"
[ -z "$STAGE_ONLY" ] || [ "$3" != publish ]
'''


class Publish(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.folder = Path(folder.name)
        for name in ('bin', 'registry', 'work/artifacts', 'work/tools'):
            (self.folder / name).mkdir(parents=True)
        for name, text in (('curl', CURL), ('npx', COMMAND), ('dotnet', COMMAND)):
            (self.folder / 'bin' / name).write_text(text)
            (self.folder / 'bin' / name).chmod(0o755)
        shutil.copy(ROOT / 'tools/publish.py', self.folder / 'work/tools')
        shutil.copy(ROOT / 'package.json', self.folder / 'work')

    def release(self, version, tag=None, **environment):
        artifacts = self.folder / 'work/artifacts'
        packages = []
        for name in NPM + NUGET:
            file = artifacts / archive_name(name, version)
            file.write_text(name)
            packages.append({'name': name, 'file': file.name, 'sha256': sha(name.encode())})
        (artifacts / 'manifest.json').write_text(json.dumps({'version': version, 'packages': packages}))
        return self.run_script(tag or 'v' + version, **environment)

    def run_script(self, tag, **environment):
        calls = self.folder / 'calls'
        calls.write_text('')
        result = subprocess.run(
            [sys.executable, '-I', self.folder / 'work/tools/publish.py'], text=True, capture_output=True,
            env={'PATH': f'{self.folder}/bin:{os.environ["PATH"]}', 'CALLS': str(calls), 'REGISTRY': str(self.folder / 'registry'),
                 'RUNNER_TEMP': str(self.folder), 'TAG_NAME': tag, 'NUGET_USER': 'somebody',
                 'ACTIONS_ID_TOKEN_REQUEST_URL': 'https://identity.example/?v=1', 'ACTIONS_ID_TOKEN_REQUEST_TOKEN': 'run', **environment})
        self.calls = calls.read_text()
        self.pushed = [line for line in self.calls.splitlines() if line.startswith(('npx', 'dotnet'))]
        return result

    def on_npm(self, name, version, content):
        integrity = 'sha512-' + base64.b64encode(hashlib.sha512(content.encode()).digest()).decode()
        (self.folder / 'registry' / name.split('/')[1]).write_text(json.dumps({'versions': {version: {'dist': {'integrity': integrity}}}}))

    def test_a_release_and_a_candidate(self):
        for version, tag in (('1.2.0', 'latest'), ('1.2.0-rc.1', 'next')):
            result = self.release(version)
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertEqual([line.split()[3:5] for line in self.pushed[:2]],
                             [['publish', './' + archive_name(name, version)] for name in NPM])
            self.assertTrue(all(f' --tag {tag} ' in line for line in self.pushed[:2]))
            self.assertEqual([line.split()[3] for line in self.pushed[2:]], [archive_name(NUGET[i], version) for i in (0, 2, 1)])
            self.assertTrue(all(' --api-key an-hour ' in line for line in self.pushed[2:]))
            self.assertIn(r'data = "{\"username\": \"somebody\", \"tokenType\": \"ApiKey\"}"', self.calls)
            self.assertIn('header = "Authorization: Bearer identity"', self.calls)

    def test_a_run_that_failed_halfway(self):
        self.on_npm(NPM[0], '1.2.0', NPM[0])
        self.assertEqual(self.release('1.2.0').returncode, 0)
        self.assertEqual(len(self.pushed), 4)
        self.on_npm(NPM[1], '1.2.0', 'other bytes')
        self.assertIn('has another @jagveerllc/platform', self.release('1.2.0').stderr)
        self.assertEqual(self.pushed, [])

    def test_the_first_version_uses_a_token(self):
        result = self.release('1.2.0', NPM_TOKEN='secret')
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual([line.split()[3] for line in self.pushed[:2]], ['publish', 'publish'])
        self.assertEqual((self.folder / 'npmrc').read_text(), '//registry.npmjs.org/:_authToken=${NPM_TOKEN}\n')
        self.assertNotIn('secret', self.calls + result.stdout)

    def test_a_token_that_may_only_stage(self):
        result = self.release('1.2.0', NPM_TOKEN='secret', STAGE_ONLY='yes')
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual([line.split()[3:5] for line in self.pushed[1:4:2]], [['stage', 'publish']] * 2)
        self.assertEqual(len(self.pushed), 7)
        self.assertNotEqual(self.release('1.2.0', STAGE_ONLY='yes').returncode, 0)
        self.assertEqual(len(self.pushed), 1)

    def test_other_archives_than_the_checked_ones(self):
        self.assertIn('not v1.3.0', self.release('1.2.0', 'v1.3.0').stderr)
        next((self.folder / 'work/artifacts').glob('*.nupkg')).write_text('changed')
        self.assertIn('not the archive that was checked', self.run_script('v1.2.0').stderr)
        self.assertEqual(self.pushed, [])


if __name__ == '__main__':
    unittest.main()
