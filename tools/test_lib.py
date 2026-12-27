"""The shared Cloud Build library (shared/builds/cloudbuild/lib.sh) with stand-ins for docker, curl and helm."""
import json
from pathlib import Path
import subprocess
import tempfile
import unittest

LIBRARY = Path(__file__).parents[1] / 'shared/builds/cloudbuild/lib.sh'
COMMIT = '1' * 40
# Each stand-in writes its arguments to a file. docker also passes on what the test wants it to answer.
STAND_IN = '#!/bin/bash\necho "$(basename "$0") $*" >> "$CALLS"\n[[ -z "${ANSWER:-}" ]] || eval "$ANSWER"\n'


class Library(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.folder = Path(folder.name)
        (self.folder / 'bin').mkdir()
        (self.folder / 'work/cloudbuild').mkdir(parents=True)
        for name in ('docker', 'curl', 'helm', 'kubeconform', 'hostname'):
            (self.folder / 'bin' / name).write_text(STAND_IN)
            (self.folder / 'bin' / name).chmod(0o755)

    def run_bash(self, script, **environment):
        calls = self.folder / 'calls'
        calls.write_text('')
        result = subprocess.run(
            ['bash', '-c', '. "$LIBRARY"\n' + script], cwd=self.folder / 'work', text=True, capture_output=True,
            env={'PATH': f'{self.folder}/bin:/usr/bin:/bin', 'HOME': str(self.folder), 'CB_DIR': str(self.folder / 'state'),
                 'LIBRARY': str(LIBRARY), 'CALLS': str(calls), **environment})
        self.calls = calls.read_text().splitlines()
        return result

    def passes(self, script, **environment):
        result = self.run_bash(script, **environment)
        self.assertEqual(result.returncode, 0, result.stderr)
        return result.stdout

    def fails(self, script, message='', **environment):
        result = self.run_bash(script, **environment)
        self.assertNotEqual(result.returncode, 0, result.stdout)
        self.assertIn(message, result.stderr)

    def test_release_version(self):
        for tag in ('v1.2.3', 'v0.0.0', 'v12.0.0-alpha.1', 'v1.2.3-rc.0.beta'):
            self.assertEqual(self.passes('cb_release_version', TAG_NAME=tag, TEST_TAG='v9.9.9').strip(), tag[1:])
            self.assertEqual(self.passes('cb_release_version', TAG_NAME='', TEST_TAG=tag).strip(), tag[1:])
        for tag in ('', '1.2.3', 'v1', 'v01.2.3', 'v0.1.2-01', 'v1.0.0+build', 'v2.2.2-', 'v1.2.3-a..b', 'v1.2.3 other'):
            self.fails('cb_release_version', 'is not vMAJOR.MINOR.PATCH', TAG_NAME=tag)

    def test_only_a_complete_green_run_of_this_commit_verifies(self):
        begin = 'cb_begin_ci; cb_check fast true; '
        self.passes(begin + 'cb_check browser true; cb_verify_ci fast browser', COMMIT_SHA=COMMIT)
        for script, message in (
                ('cb_verify_ci fast browser', 'browser (no receipt'),
                ('cb_check browser false; cb_check browser true; cb_verify_ci fast browser', 'failed: browser'),
                ('cb_check browser true; touch "$CB_DIR/skip"; cb_verify_ci fast browser', 'CI skipped'),
                ('cb_check browser true; COMMIT_SHA=' + '2' * 40 + ' cb_verify_ci fast browser', 'revision mismatch')):
            subprocess.run(['rm', '-rf', self.folder / 'state'], check=True)
            self.fails(begin + script, message, COMMIT_SHA=COMMIT)
        self.fails('cb_begin_ci', 'stale CI state', COMMIT_SHA=COMMIT)

    def test_a_check_that_is_a_function_stops_at_its_first_failure(self):
        out = self.passes('check() { echo one; false; echo two; }\ncb_check it check; cb_failed it; echo next',
                          COMMIT_SHA=COMMIT)
        self.assertEqual(out.split(), ['one', 'next'])

    def test_a_newer_push_stops_the_checks(self):
        begin = 'cb_begin_ci; cb_check fast echo done; '
        started = self.passes(begin, COMMIT_SHA=COMMIT)
        self.assertEqual(started.split(), ['done'])
        self.assertEqual(len([call for call in self.calls if call.startswith('docker run --detach')]), 1)
        subprocess.run(['rm', '-rf', self.folder / 'state'], check=True)
        slow = '(sleep 1; touch "$CB_DIR/superseded") & cb_check slow sleep 60; echo next'
        self.fails(begin + slow, 'slow: stopped, a newer push', COMMIT_SHA=COMMIT)
        self.fails('cb_check later echo no', 'later: stopped, a newer push', COMMIT_SHA=COMMIT)
        self.assertFalse((self.folder / 'state/passed-slow').exists())
        # A manual build has nothing to replace it, and a docker that fails only leaves the lookout away.
        subprocess.run(['rm', '-rf', self.folder / 'state'], check=True)
        self.passes('cb_begin_ci', TEST_COMMIT=COMMIT)
        self.assertEqual(self.calls, [])
        subprocess.run(['rm', '-rf', self.folder / 'state'], check=True)
        self.passes(begin, COMMIT_SHA=COMMIT, ANSWER='[[ "$0" != */docker ]] || exit 1')

    def test_a_skipped_dotnet_test_fails_the_check(self):
        results = self.folder / 'work/results'
        results.mkdir()
        (results / 'a.trx').write_text('<UnitTestResult testName="One" outcome="Passed" />')
        self.passes('cb_no_skips results')
        (results / 'b.trx').write_text('<UnitTestResult testName="Two" outcome="NotExecuted" />')
        self.fails('cb_no_skips results', 'tests were skipped')
        self.fails('cb_no_skips elsewhere')

    def test_tools_are_checked_before_they_are_installed(self):
        curl = '[[ "$0" != */curl ]] || while (($#)); do if [[ "$1" == -o ]]; then echo changed > "$2"; fi; shift; done'
        self.fails('cb_install jq', 'WARNING', ANSWER=curl)
        self.assertFalse((self.folder / 'state/bin/jq').exists())
        self.fails('cb_install make', 'unknown tool')

    def images(self, text='# name Dockerfile context stage\napp-api docker/api.Dockerfile .\napp-web docker/web.Dockerfile web run\n'):
        (self.folder / 'work/cloudbuild/images.txt').write_text(text)

    def builds(self):
        return {call.split(' -t ')[1].split()[0]: call for call in self.calls if ' build ' in call}

    def test_two_steps_can_share_docker_at_once(self):
        # Subshells have the same $$, as steps do: each step is process 1 of its own container.
        plugins = [self.folder / 'plugins' / name for name in ('docker-buildx', 'docker-compose')]
        plugins[0].parent.mkdir()
        for plugin in plugins:
            plugin.write_text(plugin.name)
        together = 'cp() { command cp "$@" && sleep 0.3; }; cb_share_docker_cli & a=$!; cb_share_docker_cli & wait $! && wait $a'
        self.passes(together, ANSWER='[[ "$1" != info ]] || printf "%s\\n" ' + ' '.join(map(str, plugins)))
        self.assertEqual([file.name for file in (self.folder / 'state/bin').iterdir()], ['docker'])
        shared = self.folder / 'state/docker/cli-plugins'
        self.assertEqual({file.name: file.read_text() for file in shared.iterdir()}, {plugin.name: plugin.name for plugin in plugins})

    def test_local_images(self):
        self.images()
        self.passes('cb_build_images load')
        self.assertEqual(sorted(self.builds()), ['app-api:local', 'app-web:local'])
        api, web = self.builds()['app-api:local'], self.builds()['app-web:local']
        self.assertTrue(api.endswith(' .') and web.endswith(' web'))
        self.assertIn('--target run', web)
        self.assertNotIn('--target', api)
        self.assertNotIn('--cache', api)

    def test_published_images(self):
        self.images()
        registry = {'REGISTRY': 'registry.example/team', 'COMMIT_SHA': COMMIT}
        login = 'cb_token() { echo token; }\n'
        self.passes(login + 'cb_build_images push 0.0.0-main.sha-1111111 sha-1111111', **registry)
        api = self.builds()['registry.example/team/images/app-api:sha-1111111']
        self.assertIn('--build-arg VERSION=0.0.0-main.sha-1111111 --build-arg REVISION=' + COMMIT, api)
        self.assertIn('--cache-to=type=registry,ref=registry.example/team/cache/app-api', api)
        self.passes(login + 'cb_build_images release 1.2.3', **registry)
        api = self.builds()['registry.example/team/images/app-api:1.2.3']
        for flag in ('--no-cache', '--provenance=mode=max', '--sbom=generator='):
            self.assertIn(flag, api)
        self.assertNotIn('--cache-', api)

    def test_one_failed_image_fails_the_build(self):
        self.images()
        self.fails('cb_build_images load', 'not built: app-web', ANSWER='[[ "$*" != *app-web* ]]')
        self.images('# none yet\n')
        self.fails('cb_build_images load', 'names no image')

    def test_the_main_tag_moves_only_at_the_head_of_main(self):
        self.images()
        registry = {'REGISTRY': 'registry.example/team', 'COMMIT_SHA': COMMIT}
        script = 'cb_token() { echo token; }\ncb_on_main() { [[ "$2" == %s ]]; }\ncb_publish_main_tag'
        self.passes(script % 'identical', **registry)
        self.assertEqual([call.split()[-2:] for call in self.calls if 'imagetools' in call],
                         [[f'registry.example/team/images/{name}:main', f'registry.example/team/images/{name}:sha-1111111']
                          for name in ('app-api', 'app-web')])
        self.passes(script % 'behind', **registry)
        self.assertEqual(self.calls, [])

    def test_charts(self):
        for file in ('ci/base.yaml', 'ci/one-values.yaml', 'ci/two-values.yaml'):
            path = self.folder / 'work/charts/app' / file
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text('')
        assertions = self.folder / 'work/charts/app/ci/template-assertions.sh'
        assertions.write_text('echo asserted\n')
        # The installed tools' folder comes first on PATH.
        (self.folder / 'state').mkdir()
        (self.folder / 'state/bin').symlink_to(self.folder / 'bin')
        self.assertIn('asserted', self.passes('cb_charts'))
        self.assertEqual(sum('helm lint' in call for call in self.calls), 2)
        self.assertTrue(all('--values charts/app/ci/base.yaml --values charts/app/ci/' in call
                            for call in self.calls if call.startswith('helm')))
        self.fails('cb_charts', ANSWER='[[ "$0 $*" != *two-values* ]]')
        assertions.write_text('exit 1\n')
        self.fails('cb_charts')

    def test_what_a_build_changes_in_a_compose_project(self):
        project = json.dumps({'services': {
            'api': {'image': 'app-api:local', 'healthcheck': {'start_interval': '1s'}},
            'db': {'image': 'postgres:17-alpine@sha256:abc'}, 'mail': {'image': 'axllent/mailpit:v1@sha256:abc'}, 'web': {}}})
        answer = f"if [[ \"$1\" == version ]]; then echo \"$API\"; else echo '{project}'; fi"
        mirror = {'db': {'image': 'mirror.gcr.io/library/postgres:17-alpine@sha256:abc'}}
        self.assertEqual(json.loads(self.passes('cb_compose_override -f compose.yaml', ANSWER=answer, API='1.45')), {'services': mirror})
        old = self.passes('cb_compose_override -f compose.yaml', ANSWER=answer, API='1.41')
        self.assertEqual(json.loads(old.replace('!reset null', 'null')),
                         {'services': {'api': {'healthcheck': {'start_interval': None}}, **mirror}})


if __name__ == '__main__':
    unittest.main()
