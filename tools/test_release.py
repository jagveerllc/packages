from pathlib import Path
import hashlib
import json
import shutil
import tempfile
import unittest
import zipfile

from release import ROOT, inventory, safe_names


class ReleaseChecks(unittest.TestCase):
    def setUp(self):
        self.folder = tempfile.TemporaryDirectory()
        self.addCleanup(self.folder.cleanup)
        self.path = Path(self.folder.name)
        self.manifest = json.loads((ROOT / 'artifacts/manifest.json').read_text())
        for record in self.manifest['packages']:
            source = ROOT / 'artifacts' / record['file']
            self.assertEqual(hashlib.sha256(source.read_bytes()).hexdigest(), record['sha256'])
            shutil.copy(source, self.path)

    def inspect(self):
        return inventory(self.path, self.manifest['revision'], 'test')

    def test_real_set(self):
        self.assertEqual(self.inspect()['packages'], self.manifest['packages'])

    def test_incomplete_or_foreign_output(self):
        extra = self.path / 'stale.nupkg'
        extra.touch()
        with self.assertRaisesRegex(ValueError, 'unexpected package'):
            self.inspect()
        extra.unlink()
        next(self.path.glob('*.tgz')).unlink()
        with self.assertRaisesRegex(ValueError, 'missing archive'):
            self.inspect()

    def test_mismatch(self):
        with self.assertRaisesRegex(ValueError, 'source revision mismatch'):
            inventory(self.path, '0' * 40, 'test')
        with zipfile.ZipFile(next(self.path.glob('*.nupkg')), 'a') as modified:
            modified.writestr('build/auto.targets', b'')
        with self.assertRaisesRegex(ValueError, 'unexpected executable'):
            self.inspect()

    def test_unsafe_entries(self):
        for bad in ('../file', '/external', 'package/.env.local', 'a/key.pem', 'a/.npmrc'):
            with self.assertRaises(ValueError):
                safe_names([bad])

    def test_unreviewed_nuget_dependency(self):
        from xml.etree import ElementTree as ET
        from release import verify_dependencies
        name = 'Jagveer.Platform.Runtime'
        with zipfile.ZipFile(next(self.path.glob(name + '.*.nupkg'))) as file:
            spec = ET.fromstring(file.read(name + '.nuspec')).find('{*}metadata')
        version = self.manifest['version']
        verify_dependencies(spec, name, version)
        spec.find('.//{*}dependency[@id="FluentValidation.DependencyInjectionExtensions"]').set('version', '99.0.1')
        with self.assertRaisesRegex(ValueError, 'NuGet dependency mismatch'):
            verify_dependencies(spec, name, version)

    def test_release_record(self):
        from consumers import record, sha512
        shutil.copy(ROOT / 'artifacts/manifest.json', self.path)
        result = record(self.path)
        self.assertEqual(list(result['packages']), [p['name'] for p in self.manifest['packages']])
        self.assertEqual(result['revision'], self.manifest['revision'])
        for item in self.manifest['packages']:
            entry, data = result['packages'][item['name']], (self.path / item['file']).read_bytes()
            self.assertIn(sha512(data), (entry.get('integrity', '')[7:], entry.get('contentHash')))
        self.assertEqual(result['packages']['@jagveerllc/platform']['peerDependencies']['@jagveerllc/design'],
                         self.manifest['version'])
        self.assertEqual(result['packages']['Jagveer.Platform.Runtime']['dependencies']['Jagveer.Platform.Accounts.Client'],
                         self.manifest['version'])
        next(self.path.glob('*.tgz')).write_bytes(b'replacement')
        with self.assertRaisesRegex(ValueError, 'changed archive'):
            record(self.path)
