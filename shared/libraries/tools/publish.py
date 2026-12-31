#!/usr/bin/env python3
"""Publish the checked archives in artifacts/, .tgz on npmjs.com and .nupkg on nuget.org, in the order of manifest.json.
This is a copy: change it in the shared packages, in shared/libraries/tools.

Only .github/workflows/release.yml runs it, after somebody approved the release. The registries know that workflow and give
it a login that lasts for this run. A version that is there already stays as it is, so a run that failed halfway can be
started again.
"""
import base64
import hashlib
import io
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tarfile

ROOT = Path(__file__).resolve().parents[1]
ARTIFACTS = ROOT / 'artifacts'
NPM = 'https://registry.npmjs.org/'
NUGET = 'https://api.nuget.org/v3/index.json'


def run(*command):
    subprocess.run(command, cwd=ARTIFACTS, check=True)


def fetch(address, *options, data=None):
    """The JSON of an address. Headers and data go through standard input, which no list of processes shows."""
    config = ''.join(f'header = {json.dumps(header)}\n' for header in options)
    if data is not None:
        config += f'data = {json.dumps(json.dumps(data))}\n'
    return json.loads(subprocess.run(['curl', '-sS', '--retry', '3', '--config', '-', address], input=config, text=True,
                                     check=True, stdout=subprocess.PIPE).stdout)


def fetch_npm():
    """npm itself, which logs in to npmjs.com. package.json has the hash of its archive, and everything npm needs is in there."""
    manager = json.loads((ROOT / 'package.json').read_text())['packageManager']
    version, digest = re.fullmatch(r'npm@([\d.]+)\+sha512\.([0-9a-f]{128})', manager).groups()
    archive = subprocess.run(['curl', '-sSf', '--retry', '3', f'{NPM}npm/-/npm-{version}.tgz'], check=True, stdout=subprocess.PIPE).stdout
    if hashlib.sha512(archive).hexdigest() != digest:
        sys.exit(f'npmjs.com has another npm {version} than package.json names')
    folder = Path(os.environ['RUNNER_TEMP']) / 'npm'
    with tarfile.open(fileobj=io.BytesIO(archive)) as files:
        files.extractall(folder, filter='data')
    return 'node', str(folder / 'package/bin/npm-cli.js')


def publish_npm(packages, version):
    npm = fetch_npm()
    for package in packages:
        name, file = package['name'], package['file']
        integrity = 'sha512-' + base64.b64encode(hashlib.sha512((ARTIFACTS / file).read_bytes()).digest()).decode()
        there = fetch(NPM + name.replace('/', '%2f'), 'Accept: application/json').get('versions', {}).get(version)
        if there is None:
            # A pre-release never becomes `latest`.
            run(*npm, 'publish', './' + file, '--registry', NPM, '--access', 'public',
                '--tag', 'next' if '-' in version else 'latest', '--ignore-scripts', '--provenance')
        elif there['dist']['integrity'] == integrity:
            print(name, version, 'is on npmjs.com', flush=True)
        else:
            sys.exit(f'npmjs.com has another {name} {version}: release a new version')


def publish_nuget(packages):
    # nuget.org changes the workflow's identity for a key that lasts an hour.
    identity = fetch(os.environ['ACTIONS_ID_TOKEN_REQUEST_URL'] + '&audience=https%3A%2F%2Fwww.nuget.org',
                     'Authorization: Bearer ' + os.environ['ACTIONS_ID_TOKEN_REQUEST_TOKEN'])['value']
    answer = fetch('https://www.nuget.org/api/v2/token', 'Authorization: Bearer ' + identity, 'Content-Type: application/json',
                   data={'username': os.environ['NUGET_USER'], 'tokenType': 'ApiKey'})
    if 'apiKey' not in answer:
        sys.exit(f'nuget.org gives no key: {answer}')
    print('::add-mask::' + answer['apiKey'], flush=True)
    # dotnet takes the key only like this. Nothing else runs on this machine, which is gone after the job.
    for package in packages:
        run('dotnet', 'nuget', 'push', package['file'], '--source', NUGET, '--api-key', answer['apiKey'], '--skip-duplicate')


def main():
    manifest = json.loads((ARTIFACTS / 'manifest.json').read_text())
    version, tag = manifest['version'], os.environ['TAG_NAME']
    if tag != 'v' + version:
        sys.exit(f'these archives are version {version}, not {tag}')
    for package in manifest['packages']:
        if hashlib.sha256((ARTIFACTS / package['file']).read_bytes()).hexdigest() != package['sha256']:
            sys.exit(package['file'] + ' is not the archive that was checked')
    for ending, publish in (('.tgz', lambda packages: publish_npm(packages, version)), ('.nupkg', publish_nuget)):
        packages = [package for package in manifest['packages'] if package['file'].endswith(ending)]
        if packages:
            publish(packages)


if __name__ == '__main__':
    main()
