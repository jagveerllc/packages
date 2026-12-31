"""tools/publish.py with stand-ins for the registries and their commands."""
import base64
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tarfile
import tempfile
import unittest

from release import NPM, NUGET, ROOT, archive_name, sha

# npmjs.com answers from files, nuget.org always gives the same key, and every command writes down what it was asked.
CURL = '''#!/bin/bash
for last; do :; done
echo "curl $*" >> "$CALLS"
[[ "$*" != *'--config -'* ]] || cat >> "$CALLS"
case "$last" in
  https://registry.npmjs.org/npm/-/npm-11.0.0.tgz) cat "$REGISTRY/npm.tgz" ;;
  https://registry.npmjs.org/*) cat "$REGISTRY/${last##*%2f}" 2>/dev/null || echo '{"error":"Not found"}' ;;
  https://identity.example/*) echo '{"value":"identity"}' ;;
  https://www.nuget.org/api/v2/token) echo '{"apiKey":"an-hour"}' ;;
  *) exit 22 ;;
esac
'''
COMMAND = '''#!/bin/bash
echo "$(basename "$0") $*" >> "$CALLS"
'''


class Publish(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.folder = Path(folder.name)
        for name in ('bin', 'registry', 'work/artifacts', 'work/tools'):
            (self.folder / name).mkdir(parents=True)
        for name, text in (('curl', CURL), ('node', COMMAND), ('dotnet', COMMAND)):
            (self.folder / 'bin' / name).write_text(text)
            (self.folder / 'bin' / name).chmod(0o755)
        shutil.copy(ROOT / 'tools/publish.py', self.folder / 'work/tools')
        with tarfile.open(self.folder / 'registry/npm.tgz', 'w:gz') as npm:
            npm.addfile(tarfile.TarInfo('package/bin/npm-cli.js'))
        digest = hashlib.sha512((self.folder / 'registry/npm.tgz').read_bytes()).hexdigest()
        (self.folder / 'work/package.json').write_text(json.dumps({'packageManager': 'npm@11.0.0+sha512.' + digest}))

    def release(self, version, tag=None, names=NPM + NUGET, **environment):
        artifacts = self.folder / 'work/artifacts'
        packages = []
        for name in names:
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
        self.pushed = [line for line in self.calls.splitlines() if line.startswith(('node', 'dotnet'))]
        return result

    def on_npm(self, name, version, content):
        integrity = 'sha512-' + base64.b64encode(hashlib.sha512(content.encode()).digest()).decode()
        (self.folder / 'registry' / name.split('/')[1]).write_text(json.dumps({'versions': {version: {'dist': {'integrity': integrity}}}}))

    def test_a_release_and_a_candidate(self):
        for version, tag in (('1.2.0', 'latest'), ('1.2.0-rc.1', 'next')):
            result = self.release(version)
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertEqual([line.split()[1:4] for line in self.pushed[:2]],
                             [[f'{self.folder}/npm/package/bin/npm-cli.js', 'publish', './' + archive_name(name, version)] for name in NPM])
            self.assertTrue(all(f' --tag {tag} ' in line for line in self.pushed[:2]))
            self.assertEqual([line.split()[3] for line in self.pushed[2:]], [archive_name(name, version) for name in NUGET])
            self.assertTrue(all(' --api-key an-hour ' in line for line in self.pushed[2:]))
            self.assertIn(r'data = "{\"username\": \"somebody\", \"tokenType\": \"ApiKey\"}"', self.calls)
            self.assertIn('header = "Authorization: Bearer identity"', self.calls)

    def test_a_repository_without_nuget_packages(self):
        self.assertEqual(self.release('1.2.0', names=NPM).returncode, 0)
        self.assertEqual(len(self.pushed), 2)
        self.assertNotIn('nuget.org', self.calls)

    def test_a_run_that_failed_halfway(self):
        self.on_npm(NPM[0], '1.2.0', NPM[0])
        self.assertEqual(self.release('1.2.0').returncode, 0)
        self.assertEqual(len(self.pushed), 4)
        self.on_npm(NPM[1], '1.2.0', 'other bytes')
        self.assertIn('has another @jagveerllc/platform', self.release('1.2.0').stderr)
        self.assertEqual(self.pushed, [])

    def test_another_npm_than_the_one_that_was_checked(self):
        with tarfile.open(self.folder / 'registry/npm.tgz', 'w:gz') as npm:
            npm.addfile(tarfile.TarInfo('package/bin/other.js'))
        self.assertIn('another npm 11.0.0', self.release('1.2.0').stderr)
        self.assertEqual(self.pushed, [])

    def test_the_root_names_an_npm_with_its_hash(self):
        manager = json.loads((ROOT / 'package.json').read_text())['packageManager']
        self.assertRegex(manager, r'^npm@11\.\d+\.\d+\+sha512\.[0-9a-f]{128}$')

    def test_other_archives_than_the_checked_ones(self):
        self.assertIn('not v1.3.0', self.release('1.2.0', 'v1.3.0').stderr)
        next((self.folder / 'work/artifacts').glob('*.nupkg')).write_text('changed')
        self.assertIn('not the archive that was checked', self.run_script('v1.2.0').stderr)
        self.assertEqual(self.pushed, [])


if __name__ == '__main__':
    unittest.main()
