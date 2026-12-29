import json
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch

from consumers import load, main, plan, preview, record, sha512
from sources import outside_checkouts
from release import NPM, NUGET, components
from repos import locked_version, package_problems

OLD, NEW = '0.1.0-rc.1', '0.1.0-rc.2'


def release(version):
    packages = {name: {'file': name + version, 'integrity': 'sha512-' + sha512((name + version).encode())} for name in NPM}
    packages[NPM[1]].update(dependencies={'tslib': '^2.9.1'}, peerDependencies={'rxjs': '^7.8.0', NPM[0]: version},
                            peerDependenciesMeta={NPM[0]: {'optional': True}})
    packages.update({name: {'file': name + version, 'contentHash': sha512((name + version).encode()),
                            'dependencies': {} if name == NUGET[0] else {NUGET[0]: version}} for name in NUGET})
    packages[NUGET[1]]['dependencies']['Microsoft.Extensions.Configuration.Binder'] = '10.0.16'
    return {'version': version, 'revision': '1' * 40, 'build': 'test', 'packages': packages}


def write(file, data, end='\n'):
    file.parent.mkdir(parents=True, exist_ok=True)
    file.write_text(data if isinstance(data, str) else json.dumps(data, indent=2, ensure_ascii=False) + end)


def frontend(install, names, workspace='', other=None):
    pins = {name: 'file:vendor/' + name for name in names}
    shared = {'node_modules/' + name: {**{k: v for k, v in release(OLD)['packages'][name].items() if k != 'file'},
                                       'version': OLD, 'resolved': pins[name], 'license': 'AGPL-3.0-only'} for name in names}
    root = {'dependencies': {**pins, 'rxjs': '7.8.2'}}
    write(install / workspace / 'package.json', root)
    write(install / 'package-lock.json', {'packages': {workspace: root, **shared, 'node_modules/rxjs': other or {'version': '7.8.2'}}})
    if NPM[1] in names:
        write(install / 'angular.json', '{ "assets": ["new-version.js"], "polyfills": ["@angular/localize/init"] }')
        write(install / 'src/index.html', '<script src="new-version.js"></script>')


def backend(checkout):
    write(checkout / 'backend/Example.Api/Program.cs', 'services.AddServerInfo("Example", instance); app.MapSettings();')
    old, exact = release(OLD)['packages'], f'[{OLD}, {OLD}]'
    graph = {name: {'type': 'Direct', 'requested': exact, 'resolved': OLD, 'contentHash': old[name]['contentHash'],
                    'dependencies': old[name]['dependencies']} for name in NUGET}
    graph['MediatR'] = {'type': 'Direct', 'requested': '[11.1.0, )', 'resolved': '11.1.0', 'contentHash': 'a+b=='}
    refs = ''.join(f'    <PackageReference Include="{name}" Version="[{OLD}]" />\n' for name in NUGET)
    write(checkout / 'backend/App/App.csproj', '\ufeff<Project>\n  <ItemGroup>\n' + refs + '  </ItemGroup>\n</Project>\n')
    write(checkout / 'backend/App/packages.lock.json', {'version': 1, 'dependencies': {'net10.0': graph}}, end='')
    # A transitive user: no direct reference, and a project entry with a range.
    # A web project's lock leaves out dependencies the shared framework provides.
    tests = {'app': {'type': 'Project', 'dependencies': {NUGET[1]: exact}},
             NUGET[1]: {**{k: v for k, v in graph[NUGET[1]].items() if k != 'requested'}, 'type': 'Transitive',
                        'dependencies': {NUGET[0]: OLD}}}
    write(checkout / 'backend/App.Tests/App.Tests.csproj', '<Project />\n')
    write(checkout / 'backend/App.Tests/packages.lock.json', {'version': 1, 'dependencies': {'net10.0': tests}}, end='')


class ConsumerChecks(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        self.app, self.sites = self.root / 'biostox', self.root / 'marketing'
        frontend(self.app / 'spa/biostox', NPM)
        backend(self.app)
        frontend(self.sites, NPM[:1], 'packages/site-kit')
        frontend(self.sites / 'sites/jagveer', NPM[:1])
        for checkout in (self.app, self.sites):
            self.git(checkout, 'init', '-q')

    def test_products_need_shared_settings_and_server_metadata(self):
        for missing, other in [('MapSettings', 'AddServerInfo'), ('AddServerInfo', 'MapSettings')]:
            with self.subTest(missing=missing):
                write(self.app / 'backend/Example.Api/Program.cs', f'app.{other}(); // app.{missing}();')
                write(self.app / 'backend/Example.Api/obj/Old.cs', f'app.{missing}();')
                with self.assertRaisesRegex(ValueError, missing):
                    plan(release(NEW), [self.app])

    def test_preview_only_stages_unpublished_current_archives(self):
        candidate = release(NEW) | {'build': 'local-preview'}
        write(self.root / 'package.json', {'version': NEW})
        with patch('consumers.record', return_value=candidate) as read:
            staged = preview(self.root, self.root)
            self.assertEqual(plan(staged, [self.app]), plan(release(NEW), [self.app]))
            self.assertFalse((self.root / 'releases').exists())
            with patch('sys.argv', ['consumers.py', 'record', str(self.root)]), self.assertRaisesRegex(ValueError, 'local previews'):
                main()
            read.return_value = release(NEW)
            with self.assertRaisesRegex(ValueError, 'local-preview'):
                preview(self.root, self.root)
            read.return_value = candidate
            write(self.root / 'package.json', {'version': OLD})
            with self.assertRaisesRegex(ValueError, 'current version'):
                preview(self.root, self.root)
            write(self.root / 'package.json', {'version': NEW})
            write(self.root / 'releases' / (NEW + '.json'), release(NEW))
            with self.assertRaisesRegex(ValueError, 'already recorded'):
                preview(self.root, self.root)

    def git(self, checkout, *args):
        return subprocess.run(['git', '-c', 'user.name=t', '-c', 'user.email=t@example.com', *args], cwd=checkout,
                              check=True, capture_output=True, text=True).stdout.strip()

    def commit(self, checkout):
        self.git(checkout, 'add', '-A')
        self.git(checkout, 'commit', '-qm', 'test')
        return self.git(checkout, 'rev-parse', 'HEAD')

    def upgrade(self, version=NEW):
        writes = plan(release(version), [self.app, self.sites])
        for file, content in writes.items():
            file.write_text(content)
        return {f.relative_to(self.root).as_posix() for f in writes}

    def test_upgrade_changes_only_the_shared_packages(self):
        self.commit(self.app)
        self.assertEqual(self.upgrade(), {
            'biostox/spa/biostox/package.json', 'biostox/spa/biostox/package-lock.json',
            'biostox/backend/App/App.csproj', 'biostox/backend/App/packages.lock.json',
            'biostox/backend/App.Tests/packages.lock.json',
            'marketing/packages/site-kit/package.json', 'marketing/package-lock.json',
            'marketing/sites/jagveer/package.json', 'marketing/sites/jagveer/package-lock.json'})
        changed = [line for line in self.git(self.app, 'diff', '-U0').splitlines() if line[0] in '+-' and line[:3] not in ('+++', '---')]
        self.assertFalse([line for line in changed if any(word in line for word in ('MediatR', 'a+b==', 'rxjs'))])
        self.assertTrue((self.app / 'backend/App/App.csproj').read_text().startswith('\ufeff'))
        self.assertNotIn(OLD, self.git(self.app, 'grep', '-h', '-e', OLD, '--or', '-e', 'MediatR'))
        lock = json.loads((self.app / 'spa/biostox/package-lock.json').read_text())['packages']
        self.assertEqual(lock['node_modules/@jagveerllc/platform']['peerDependencies'][NPM[0]], NEW)
        self.assertEqual(lock['node_modules/@jagveerllc/platform']['resolved'],
                         f'https://registry.npmjs.org/@jagveerllc/platform/-/platform-{NEW}.tgz')
        self.assertEqual(self.upgrade(), set())
        for checkout in (self.app, self.sites):
            self.assertEqual((locked_version(checkout), package_problems(checkout, release(NEW))), (NEW, []))

    def test_changed_dependencies_of_the_browser_library_need_npm(self):
        changed = release(NEW)
        changed['packages'][NPM[1]]['dependencies'] = {'tslib': '^3.0.0'}
        with self.assertRaisesRegex(ValueError, 'install it with npm'):
            plan(changed, [self.app])

    def test_an_app_loads_what_the_words_of_the_library_need(self):
        changed = release(NEW)
        changed['packages'][NPM[1]]['peerDependencies']['@angular/localize'] = '^22.0.0'
        lock = self.app / 'spa/biostox/package-lock.json'
        content = json.loads(lock.read_text())
        content['packages']['node_modules/@jagveerllc/platform']['peerDependencies']['@angular/localize'] = '^22.0.0'
        write(lock, content)
        self.assertTrue(plan(changed, [self.app]))
        write(self.app / 'spa/biostox/angular.json', '{ "assets": ["new-version.js"], "polyfills": [] }')
        with self.assertRaisesRegex(ValueError, 'polyfills'):
            plan(changed, [self.app])

    def test_an_app_loads_the_script_for_a_new_version(self):
        write(self.app / 'spa/biostox/src/index.html', '<app-root></app-root>')
        with self.assertRaisesRegex(ValueError, 'new-version.js in index.html'):
            plan(release(NEW), [self.app])

    def test_a_new_optional_library_matters_only_to_an_app_that_has_it(self):
        changed = release(NEW)
        changed['packages'][NPM[1]]['peerDependencies']['marked'] = '^18.0.0'
        changed['packages'][NPM[1]]['peerDependenciesMeta']['marked'] = {'optional': True}
        self.assertTrue(plan(changed, [self.app]))
        lockfile = self.app / 'spa/biostox/package-lock.json'
        lock = json.loads(lockfile.read_text())
        lock['packages']['node_modules/marked'] = {'version': '17.0.6'}
        write(lockfile, lock)
        with self.assertRaisesRegex(ValueError, 'install it with npm'):
            plan(changed, [self.app])

    def test_a_library_another_one_needs_is_locked_too(self):
        self.upgrade()
        changed = release(NEW)
        changed['packages'][NUGET[1]]['dependencies'] = {NUGET[2]: NEW}
        lockfile = self.app / 'backend/App.Tests/packages.lock.json'
        graph = json.loads(plan(changed, [self.app])[lockfile])['dependencies']['net10.0']
        self.assertEqual(graph[NUGET[2]], {'type': 'Transitive', 'resolved': NEW, 'contentHash': changed['packages'][NUGET[2]]['contentHash']})

    def test_a_dropped_library_has_to_go_first(self):
        graph = self.app / 'backend/App.Tests/packages.lock.json'
        content = json.loads(graph.read_text())
        framework = next(iter(content['dependencies'].values()))
        framework['Jagveer.Platform.Former'] = framework[NUGET[1]]
        write(graph, content)
        with self.assertRaisesRegex(ValueError, 'Former is not in this release: remove its references'):
            plan(release(NEW), [self.app])

    def problems(self):
        self.git(self.app, 'add', '-A')
        return package_problems(self.app, release(NEW))

    def test_every_drift_from_the_record_is_found(self):
        self.assertEqual(len(self.problems()), 6)  # Five files, and the platform package needs the new design package.
        self.upgrade()
        self.assertEqual(self.problems(), [])
        for path, before, after in (
                ('spa/biostox/package-lock.json', 'https://registry.npmjs.org/', 'https://registry.example/'),
                ('backend/App.Tests/packages.lock.json', release(NEW)['packages'][NUGET[1]]['contentHash'], 'other')):
            file = self.app / path
            clean = file.read_text()
            file.write_text(clean.replace(before, after))
            self.assertEqual(self.problems(), [path + f' differs from the record of {NEW}: run tools/consumers.py upgrade'])
            file.write_text(clean)
        write(self.app / 'backend/vendor' / f'{NUGET[0]}.{NEW}.nupkg', 'archive')
        self.assertIn('is committed', self.problems()[0])

    def test_review_refuses_untracked_package_sources_and_duplicate_installations(self):
        install = self.app / 'spa/biostox'
        for filename, field in [('package.json', 'devDependencies'), ('package.json', 'optionalDependencies'),
                                ('package-lock.json', 'devDependencies')]:
            file = install / filename
            original = file.read_text()
            content = json.loads(original)
            entry = content['packages'][''] if 'packages' in content else content
            entry[field] = {'@jagveerllc/unreviewed': OLD}
            write(file, content)
            with self.assertRaisesRegex(ValueError, 'unexpected shared packages'):
                self.upgrade()
            file.write_text(original)
        file = install / 'package-lock.json'
        lock = json.loads(file.read_text())
        lock['packages']['node_modules/example/node_modules/@jagveerllc/design'] = {'version': OLD}
        write(file, lock)
        with self.assertRaisesRegex(ValueError, 'unexpected shared packages'):
            self.upgrade()

    def test_destination_must_stay_outside_both_checkouts_including_links(self):
        link = self.root / 'alias'
        link.symlink_to(self.app, target_is_directory=True)
        for parent in (self.app, self.sites, link):
            with self.assertRaisesRegex(ValueError, 'outside both'):
                outside_checkouts(parent / 'new', self.app, self.sites)
        self.assertEqual(outside_checkouts(self.root / 'new', self.app, self.sites), self.root / 'new')

    def test_record_checks_names_and_links_before_opening_archives(self):
        entries = [{'name': name, 'file': '../outside'} for name in NPM + NUGET]
        manifest = dict(version=NEW, revision='a' * 40, packages=entries)
        write(self.root / 'manifest.json', manifest)
        with self.assertRaisesRegex(ValueError, 'noncanonical archive'):
            record(self.root)
        entries[0]['file'] = 'jagveerllc-design-' + NEW + '.tgz'
        (self.root / entries[0]['file']).symlink_to(self.root / 'manifest.json')
        write(self.root / 'manifest.json', manifest)
        with self.assertRaisesRegex(ValueError, 'invalid archive path'):
            record(self.root)

    def test_project_pins_can_span_lines_and_are_verified_as_xml(self):
        file = self.app / 'backend/App/App.csproj'
        original = file.read_text()
        file.write_text(original.replace(f'Include="{NUGET[0]}" Version="[{OLD}]"',
                                         f'Version="[{OLD}]"\n       Include="{NUGET[0]}"'))
        self.upgrade()
        self.assertNotIn(OLD, file.read_text())
        file.write_text(original.replace(f'Version="[{OLD}]"', 'Version="$(Unpinned)"'))
        with self.assertRaisesRegex(ValueError, 'expected an exact'):
            self.upgrade()

    def test_sbom_describes_the_release_and_separates_development_components(self):
        bom = components()
        self.assertEqual(bom['metadata']['component']['licenses'][0]['license']['id'], 'AGPL-3.0-only')
        self.assertTrue({'excluded', 'required'} <= {dep['scope'] for dep in bom['components']})
        self.assertTrue(any(dep.get('licenses') and dep.get('hashes') for dep in bom['components']))

    def test_records_are_complete_and_named_after_their_version(self):
        with self.assertRaisesRegex(ValueError, 'invalid version'):
            load('../../untrusted')
        with self.assertRaisesRegex(ValueError, 'no record'):
            load('9.9.9', self.root)
        partial = release(NEW)
        del partial['packages'][NUGET[2]]
        write(self.root / 'releases' / (NEW + '.json'), partial)
        with self.assertRaisesRegex(ValueError, 'incomplete record'):
            load(NEW, self.root)


if __name__ == '__main__':
    unittest.main()
