from pathlib import Path
import json
import re
import subprocess
import tempfile
import unittest
from unittest import mock

import repos
from test_consumers import backend, frontend, release, write
from release import NPM

NEW, OLD = 'sha256:' + 'a' * 64, 'sha256:' + 'b' * 64
TABLE = repos.image_table(f'# Steps\nFROM node:22-alpine@{NEW}\nFROM node:22-bookworm@{NEW}\nFROM gcr.io/tools/docker:20@{NEW}\n')


class Images(unittest.TestCase):
    def update(self, text):
        return repos.update_images(text, TABLE)

    def test_a_new_digest_under_every_name_of_an_image(self):
        for name in ('node:22-alpine', 'docker.io/library/node:22-alpine', 'mirror.gcr.io/library/node:22-alpine'):
            text, problems = self.update(f'FROM {name}@{OLD} AS build\n')
            self.assertEqual(text, f'FROM {name}@{NEW} AS build\n')
            self.assertEqual(problems, ["node:22-alpine doesn't have the digest of the table"])
            self.assertEqual(self.update(text), (text, []))

    def test_a_tag_is_added_where_the_table_has_one(self):
        text, problems = self.update(f'name: gcr.io/tools/docker@{OLD}')
        self.assertEqual(text, f'name: gcr.io/tools/docker:20@{NEW}')
        self.assertEqual(len(problems), 1)
        self.assertEqual(self.update(f'node@{OLD}')[0], f'node:22-alpine@{NEW}')
        text, problems = self.update(f'node:20@{OLD}')
        self.assertEqual(text, f'node:20@{OLD}')
        self.assertIn('must be node:22-alpine or node:22-bookworm', problems[0])

    def test_another_version_where_the_table_has_one(self):
        text, problems = self.update(f'name: mirror.gcr.io/tools/docker:19@{OLD} gcr.io/tools/docker:19@{OLD}')
        self.assertEqual(text, f'name: mirror.gcr.io/tools/docker:19@{OLD} gcr.io/tools/docker:20@{NEW}')
        self.assertIn('gcr.io/tools/docker:19 must be gcr.io/tools/docker:20', problems)

    def test_a_known_image_needs_its_digest(self):
        for before, after in (('    image: node:22-alpine\n', f'    image: node:22-alpine@{NEW}\n'),
                              ('image: "gcr.io/tools/docker:19" # old\n', f'image: "gcr.io/tools/docker:20@{NEW}" # old\n'),
                              ('FROM docker.io/library/node:22-bookworm AS build\n', f'FROM docker.io/library/node:22-bookworm@{NEW} AS build\n')):
            text, problems = self.update(before)
            self.assertEqual((text, len(problems)), (after, 1))
        text, problems = self.update('  - name: node:20\n')
        self.assertEqual((text, problems), ('  - name: node:20\n', ['node:20 must be node:22-alpine or node:22-bookworm']))
        for other in ('image: app:local\n', '# node:22-alpine is small\n', 'image: {{ .Values.image }}\n', f'image: node:22-alpine@{NEW}\n'):
            self.assertEqual(self.update(other), (other, []))

    def test_unknown_images_and_references_that_are_not_ours_to_pin(self):
        self.assertEqual(self.update(f'redis:8@{OLD}')[1], ['redis:8 is not in the table'])
        for reference in (f'registry.example.com/app:1@{OLD}', f'europe-docker.pkg.dev/team/images/app:1@{OLD}', f'0.13.1@{OLD}', f'v2.15.0@{OLD}'):
            self.assertEqual(self.update(reference), (reference, []))

    def test_every_shared_file_uses_the_table(self):
        table = repos.image_table(repos.IMAGES.read_text())
        self.assertEqual([(str(file), problems) for file, _, problems in repos.image_changes(repos.SHARED.parent, table)], [])

    def test_a_shared_workflow_uses_the_actions_that_dependabot_updates_here(self):
        ours = repos.ROOT / '.github/workflows/release.yml'
        shared = repos.SHARED / 'services/.github/workflows/pull-request.yml'
        self.assertLessEqual(*(set(re.findall(r'uses: (\S+@\S+)', file.read_text())) for file in (shared, ours)))


class Brands(unittest.TestCase):
    def test_every_product_has_all_of_it(self):
        brands = repos.SHARED / 'brands'
        self.assertEqual({brand.name for brand in brands.iterdir()}, {*repos.GROUPS['products'], 'jagveer'})
        for brand in brands.iterdir():
            self.assertLessEqual({'accent.css', 'apple-touch-icon.png', 'favicon.ico', 'logo.svg'}, {file.name for file in brand.iterdir()})
            dark, light = (brand / 'accent.css').read_text().split(":root[data-theme='light']")
            for name in ('--accent:', '--accent-hover:', '--on-accent:', '--accent-fg:'):
                self.assertIn(name, dark, brand.name)
            self.assertIn('--', light)


class Repositories(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root, shared = Path(folder.name) / 'code', Path(folder.name) / 'shared'
        write(shared / 'builds/cloudbuild/lib.sh', 'echo shared\n')
        (shared / 'builds/cloudbuild/lib.sh').chmod(0o755)
        write(shared / 'apps/charts/@app@/templates/postgresql.yaml', 'name: @app@\n')
        write(shared / 'settings.schema.json', '{"accounts": {"type": "object"}}\n')
        for patch in (mock.patch.object(repos, 'SHARED', shared), mock.patch.object(repos, 'load', release)):
            patch.start()
            self.addCleanup(patch.stop)

    def checkout(self, name):
        checkout = self.root / name
        frontend(checkout / 'spa' / name, NPM)
        backend(checkout)
        write(checkout / 'docker/api.Dockerfile', f'FROM node:22-alpine@{OLD}\n')
        write(checkout / 'README.md', f'node:22-alpine@{OLD}\n')
        subprocess.run('git init -q && git add -A', shell=True, cwd=checkout, check=True)
        return checkout

    def problems(self, checkout):
        return [line for line in repos.check(checkout, TABLE) if 'tools/consumers.py' not in line]

    def test_check_and_sync(self):
        arxtic = self.checkout('arxtic')
        self.assertEqual(self.problems(arxtic), [
            'cloudbuild/lib.sh is missing', 'charts/arxtic/templates/postgresql.yaml is missing',
            "docker/api.Dockerfile: node:22-alpine doesn't have the digest of the table"])
        self.assertEqual(repos.sync(arxtic, TABLE), [
            'cloudbuild/lib.sh', 'charts/arxtic/templates/postgresql.yaml', 'docker/api.Dockerfile'])
        self.assertEqual((arxtic / 'charts/arxtic/templates/postgresql.yaml').read_text(), 'name: arxtic\n')
        self.assertTrue((arxtic / 'cloudbuild/lib.sh').stat().st_mode & 0o100)
        self.assertIn(OLD, (arxtic / 'README.md').read_text())
        self.assertEqual((self.problems(arxtic), repos.sync(arxtic, TABLE)), ([], []))
        write(arxtic / 'cloudbuild/lib.sh', 'echo mine\n')
        self.assertEqual(self.problems(arxtic), ['cloudbuild/lib.sh differs from the original'])

    def test_a_step_for_a_person_is_a_problem_of_that_repository(self):
        arxtic = self.checkout('arxtic')
        with mock.patch.multiple(repos, locked_version=lambda _: '1.0.0', load=lambda version: {'version': version},
                                 package_problems=mock.Mock(side_effect=ValueError('load new-version.js in index.html'))):
            self.assertIn('load new-version.js in index.html', repos.check(arxtic, TABLE))

    def test_the_shared_part_of_a_chart_schema(self):
        arxtic = self.checkout('arxtic')
        schema = arxtic / 'charts/arxtic/values.schema.json'
        write(schema, '{"properties": {"api": {}}}\n')
        line = 'charts/arxtic/values.schema.json: definitions.settings'
        self.assertIn(line + ' differs from the original', self.problems(arxtic))
        self.assertIn(line, repos.sync(arxtic, TABLE))
        self.assertEqual(json.loads(schema.read_text()),
                         {'properties': {'api': {}}, 'definitions': {'settings': {'accounts': {'type': 'object'}}}})
        self.assertEqual(self.problems(arxtic), [])

    def test_a_copy_without_git(self):
        arxtic = self.checkout('arxtic')
        listed = repos.tracked(arxtic)
        write(arxtic / 'spa/arxtic/node_modules/some/Dockerfile', f'FROM node:22-alpine@{OLD}\n')
        (arxtic / '.git').rename(self.root / 'moved')
        self.assertEqual(sorted(repos.tracked(arxtic)), sorted(listed))

    def test_a_group_and_an_exception(self):
        write(repos.SHARED / 'releases/cloudbuild/release.yaml', 'steps: []\n')
        write(repos.SHARED / 'products/docs/shared-settings.md', 'Accounts\n')
        self.assertEqual([path for path, _, _ in repos.originals('accounts')],
                         ['cloudbuild/lib.sh', 'cloudbuild/release.yaml', 'charts/accounts/templates/postgresql.yaml'])
        self.assertEqual([path for path, _, _ in repos.originals('chaox')],
                         ['cloudbuild/lib.sh', 'charts/chaox/templates/postgresql.yaml', 'docs/shared-settings.md'])
        self.assertEqual(list(repos.originals('packages')), [])

    def test_what_a_product_looks_like(self):
        for brand in ('arxtic', 'caxadia', 'jagveer'):
            (repos.SHARED / 'brands' / brand).mkdir(parents=True)
            (repos.SHARED / 'brands' / brand / 'favicon.ico').write_bytes(b'\x00\xff@app@' + brand.encode())
            write(repos.SHARED / 'brands' / brand / 'logo.svg', f'<svg id="{brand}"/>\n')

        def places(name):
            return [path for path, _, _ in repos.originals(name) if not path.startswith(('charts/', 'cloudbuild/'))]
        self.assertEqual(places('caxadia'), ['spa/caxadia/public/favicon.ico', 'spa/caxadia/public/favicon.svg'])
        self.assertEqual(places('portfolio'), ['spa/portfolio/public/favicon.ico', 'spa/portfolio/public/favicon.svg'])
        self.assertEqual(places('administration'), ['spa/administration/public/favicon.ico', 'spa/administration/public/favicon.svg'])
        self.assertEqual(places('accounts'), ['identity/themes/arxtic/login/resources/img/logo.svg', 'spa/accounts/public/favicon.ico',
                                              'spa/accounts/public/favicon.svg', 'identity/themes/jagveer/login/resources/img/logo.svg'])
        self.assertIn('sites/jagveer/public/products/caxadia.svg', places('marketing'))
        self.assertNotIn('sites/jagveer/public/products/jagveer.svg', places('marketing'))
        for brand in ('caxadia', 'jagveer'):
            write(repos.SHARED / 'brands' / brand / 'apple-touch-icon.png', brand)
        self.assertEqual(places('connectors'), ['plugins/caxadia/.claude-plugin/icon.png'])
        arxtic = self.checkout('arxtic')
        repos.sync(arxtic, TABLE)
        self.assertEqual((arxtic / 'spa/arxtic/public/favicon.ico').read_bytes(), b'\x00\xff@app@arxtic')
        write(arxtic / 'spa/arxtic/public/favicon.svg', '<svg/>')
        self.assertEqual(self.problems(arxtic), ['spa/arxtic/public/favicon.svg differs from the original'])

    def test_shared_pngs_follow_the_brand_on_sites_and_installed_apps(self):
        for brand in ('arxtic', 'jagveer'):
            for size in (48, 96, 192, 512):
                icon = f'icon-{size}.png'
                write(repos.SHARED / 'brands' / brand / icon, brand)
                self.assertIn(f'sites/{brand}/public/{icon}', [path for path, *_ in repos.originals('marketing')])
                self.assertIn(f'spa/arxtic/public/{icon}', [path for path, *_ in repos.originals('arxtic')])
                self.assertNotIn(f'spa/accounts/public/{icon}', [path for path, *_ in repos.originals('accounts')])

    def test_a_second_site_with_the_same_look(self):
        for brand in ('ayrport', 'xygnal'):
            write(repos.SHARED / 'brands' / brand / 'logo.svg', brand)
        self.assertEqual([path for path, *_ in repos.originals('marketing') if path.startswith('sites/')],
                         ['sites/ayrport/public/favicon.svg', 'sites/format/public/favicon.svg', 'sites/jagveer/public/products/ayrport.svg',
                          'sites/xygnal/public/favicon.svg', 'sites/jagveer/public/products/xygnal.svg'])

    def test_app_pitch_when_the_marketing_data_is_present(self):
        app = self.checkout('arxtic')
        write(app / 'spa/arxtic/src/index.html', '<meta name="description" content="A &amp; B">')
        self.assertEqual(repos.branding_problems(app), [])
        data = self.root / 'marketing/packages/site-kit/src/data/products.json'
        write(data, json.dumps({'products': [{'id': 'arxtic', 'pitch': 'Old'}]}))
        self.assertIn('description differs', repos.branding_problems(app)[0])
        write(data, json.dumps({'products': [{'id': 'arxtic', 'pitch': 'A & B'}]}))
        self.assertEqual(repos.branding_problems(app), [])

    def test_the_versions_the_packages_need(self):
        arxtic = self.checkout('arxtic')
        lockfile = arxtic / 'spa/arxtic/package-lock.json'
        lock = json.loads(lockfile.read_text())
        lock['packages']['node_modules/rxjs']['version'] = '6.6.7'
        write(lockfile, lock)
        self.assertIn('needs rxjs ^7.8.0, and 6.6.7 is installed', self.problems(arxtic)[-1])
        for version, wanted, fits in (('22.3.4', '>=22.3.0 <23', True), ('23.0.0', '>=22.3.0 <23', False),
                                      ('3.5.1', '^3.5.0', True), ('4.0.0', '^3.5.0', False), ('1.0.0-rc.1', '1.0.0-rc.1', True)):
            self.assertEqual(repos.satisfies(version, wanted), fits, version + ' ' + wanted)

    def test_libraries_at_different_versions(self):
        arxtic, biostox = self.checkout('arxtic'), self.checkout('biostox')
        self.assertEqual(repos.versions([arxtic, biostox]), {})
        for checkout, version in ((arxtic, '11.1.0'), (biostox, '12.5.0')):
            write(checkout / 'backend/App.Tests/App.Tests.csproj',
                  f'<Project><ItemGroup><PackageReference Include="MediatR" Version="{version}" /></ItemGroup></Project>')
        self.assertEqual(repos.versions([arxtic, biostox]), {'MediatR': {'11.1.0': {'arxtic'}, '12.5.0': {'biostox'}}})


if __name__ == '__main__':
    unittest.main()
