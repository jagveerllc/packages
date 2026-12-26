#!/usr/bin/env python3
"""Publish the checked archives in artifacts/ on npmjs.com and nuget.org.

Only .github/workflows/release.yml runs it, after somebody approved the release. Both registries know that workflow and give
it a login that lasts for this run. A version that is there already stays as it is, so a run that failed halfway can be
started again.
"""
import base64
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]
ARTIFACTS = ROOT / 'artifacts'
NPM = 'https://registry.npmjs.org/'
NUGET = 'https://api.nuget.org/v3/index.json'
# Each one after those it needs.
NPM_PACKAGES = ('@jagveerllc/design', '@jagveerllc/platform')
NUGET_PACKAGES = ('Jagveer.Platform.Contracts', 'Jagveer.Platform.Accounts.Client', 'Jagveer.Platform.Runtime')


def run(*command, **options):
    subprocess.run(command, cwd=ARTIFACTS, check=True, **options)


def fetch(address, *options, data=None):
    """The JSON of an address. Headers and data go through standard input, which no list of processes shows."""
    config = ''.join(f'header = {json.dumps(header)}\n' for header in options)
    if data is not None:
        config += f'data = {json.dumps(json.dumps(data))}\n'
    return json.loads(subprocess.run(['curl', '-sS', '--retry', '3', '--config', '-', address], input=config, text=True,
                                     check=True, stdout=subprocess.PIPE).stdout)


def publish_npm(files, version):
    npm = ('npx', '--yes', json.loads((ROOT / 'package.json').read_text())['packageManager'])
    environment = dict(os.environ)
    token = environment.get('NPM_TOKEN')
    if token:
        # npm fills in the variable itself.
        npmrc = Path(environment['RUNNER_TEMP']) / 'npmrc'
        npmrc.write_text(NPM.removeprefix('https:') + ':_authToken=${NPM_TOKEN}\n')
        environment['NPM_CONFIG_USERCONFIG'] = str(npmrc)
    for name in NPM_PACKAGES:
        integrity = 'sha512-' + base64.b64encode(hashlib.sha512((ARTIFACTS / files[name]).read_bytes()).digest()).decode()
        there = fetch(NPM + name.replace('/', '%2f'), 'Accept: application/json').get('versions', {}).get(version)
        if there is None:
            # A pre-release never becomes `latest`.
            options = ('./' + files[name], '--registry', NPM, '--access', 'public',
                       '--tag', 'next' if '-' in version else 'latest', '--ignore-scripts', '--provenance')
            try:
                run(*npm, 'publish', *options, env=environment)
            except subprocess.CalledProcessError:
                if not token:
                    raise
                # npm lets some tokens only stage a version. An owner then approves it on npmjs.com.
                print(f'::warning::npm refused to publish {name} with this token, so it is staged for approval', flush=True)
                run(*npm, 'stage', 'publish', *options, env=environment)
        elif there['dist']['integrity'] == integrity:
            print(name, version, 'is on npmjs.com', flush=True)
        else:
            sys.exit(f'npmjs.com has another {name} {version}: release a new version')


def publish_nuget(files):
    # nuget.org changes the workflow's identity for a key that lasts an hour.
    identity = fetch(os.environ['ACTIONS_ID_TOKEN_REQUEST_URL'] + '&audience=https%3A%2F%2Fwww.nuget.org',
                     'Authorization: Bearer ' + os.environ['ACTIONS_ID_TOKEN_REQUEST_TOKEN'])['value']
    answer = fetch('https://www.nuget.org/api/v2/token', 'Authorization: Bearer ' + identity, 'Content-Type: application/json',
                   data={'username': os.environ['NUGET_USER'], 'tokenType': 'ApiKey'})
    if 'apiKey' not in answer:
        sys.exit(f'nuget.org gives no key: {answer}')
    print('::add-mask::' + answer['apiKey'], flush=True)
    for name in NUGET_PACKAGES:
        run('dotnet', 'nuget', 'push', files[name], '--source', NUGET, '--api-key', answer['apiKey'], '--skip-duplicate')


def main():
    manifest = json.loads((ARTIFACTS / 'manifest.json').read_text())
    version, tag = manifest['version'], os.environ['TAG_NAME']
    if tag != 'v' + version:
        sys.exit(f'these archives are version {version}, not {tag}')
    for package in manifest['packages']:
        if hashlib.sha256((ARTIFACTS / package['file']).read_bytes()).hexdigest() != package['sha256']:
            sys.exit(package['file'] + ' is not the archive that was checked')
    files = {package['name']: package['file'] for package in manifest['packages']}
    publish_npm(files, version)
    publish_nuget(files)


if __name__ == '__main__':
    main()
