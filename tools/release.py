"""Inspect exact package bytes. Commands here never publish or handle signing keys."""
import argparse
import base64
import hashlib
import json
from pathlib import Path, PurePosixPath
import re
import tarfile
import xml.etree.ElementTree as ET
import zipfile

ROOT = Path(__file__).resolve().parents[1]
NPM = ['@jagveerllc/design', '@jagveerllc/platform']
NUGET = ['Jagveer.Platform.' + p for p in ['Contracts', 'Accounts.Client', 'Runtime']]
APIS = sorted(entry.parent.name for entry in (ROOT / 'packages/platform').glob('*/ng-package.json'))
STAND_IN = ['README.md', 'server.mjs'] + ['src/' + f + '.mjs' for f in
                                          ['accounts', 'app', 'http', 'market', 'profiles', 'services', 'sign-in', 'test-api']]
# Pages of the settings that a browser loads when somebody opens them, with what two of them share.
LATER = ['settings-general.page', 'settings-workspace.page', 'settings-settings.layout', 'settings-setting-switch', 'settings-files.page']
LICENSE = 'AGPL-3.0-only'


def require(condition, message):
    if not condition:
        raise ValueError(message)


def sha(data):
    return hashlib.sha256(data).hexdigest()


def safe_names(names):
    require(len(names) == len(set(names)), 'duplicate entries')
    for name in names:
        require(not PurePosixPath(name).is_absolute() and '..' not in PurePosixPath(name).parts
                and '\\' not in name and ':' not in name, f'unsafe entry {name}')
        require(not re.search(r'(^|/)(\.env|\.npmrc|\.git|node_modules|credentials\.json)(/|$|\.)|\.(pem|pfx|key)$', name, re.I),
                f'private file {name}')


def inspect_npm(file, name, version):
    with tarfile.open(file, 'r:gz') as package:
        safe_names(package.getnames())
        for item in package:
            require(item.isfile() and item.name.startswith('package/'), 'unexpected npm member')
        read = lambda path: package.extractfile('package/' + path).read()
        meta = json.loads(read('package.json'))
        require(meta['name'] == name and meta['version'] == version, 'npm identity')
        require(meta['license'] == LICENSE and read('LICENSE') == (ROOT / 'LICENSE').read_bytes() and
                read('NOTICE'), 'npm notices')
        allowed_scripts = {'test': 'node --test test/*.test.mjs'} if name == NPM[0] else {}
        require('bin' not in meta, 'unexpected command')
        require(not meta.get('private') and meta.get('scripts', {}) == allowed_scripts, 'unexpected npm script')
        allowed = {'package.json', 'LICENSE', 'NOTICE', 'README.md'}
        if name == NPM[0]:
            allowed.update(['tokens.css', 'controls.css', 'instance.css', 'tailwind.css', 'fonts.css', 'tokens.json'])
        else:
            for suffix in [''] + ['-' + api for api in APIS]:
                stem = 'jagveerllc-platform' + suffix
                allowed.update(['types/' + stem + '.d.ts', 'fesm2022/' + stem + '.mjs', 'fesm2022/' + stem + '.mjs.map'])
            # The root entry point exports nothing, so it has no source map.
            allowed.remove('fesm2022/jagveerllc-platform.mjs.map')
            allowed.update('test-accounts/' + f for f in STAND_IN)
            # The English source, for the check of an app's own catalogs. Each language is a file of its own, loaded when it is shown.
            allowed.add('i18n/locale/messages.json')
            # A browser runs these as they are, from the app's own root.
            allowed.update(['push/push-worker.js', 'start/new-version.js'])
            for catalog in (ROOT / 'packages/platform/i18n/locale').glob('messages.*.json'):
                allowed.update('fesm2022/jagveerllc-platform-i18n-' + catalog.stem + end for end in ('.mjs', '.mjs.map'))
            allowed.update('fesm2022/jagveerllc-platform-' + part + end for part in LATER for end in ('.mjs', '.mjs.map'))
        # Their names have a hash.
        names = [re.sub(r'(-i18n-messages\.[a-z]{2}|-settings-[a-z.-]+)-[\w-]{8}(\.mjs)', r'\1\2', f) for f in package.getnames()]
        require(sorted(names) == sorted('package/' + f for f in allowed), 'unexpected npm package contents')
        source = json.loads((ROOT / 'packages' / name.split('/')[1] / 'package.json').read_text())
        require(meta.get('repository') == source.get('repository'), 'unexpected source repository')
        for group in ['dependencies', 'peerDependencies', 'optionalDependencies']:
            dependencies = meta.get(group, {})
            require(dependencies == source.get(group, {}), 'unexpected ' + group)
            for spec in dependencies.values():
                require(re.fullmatch(r'(?:[~^]|>=?)?\d+(?:\.\d+){0,2}(?:-rc\.\d+)?(?: <\d+(?:\.\d+){0,2})?', spec),
                        'non-registry dependency')
        if name == NPM[1]:
            require(meta['peerDependencies']['@jagveerllc/design'] == version, 'design peer mismatch')
        exports = meta['exports']
        expected = (['./' + key for key in APIS] if name == NPM[1] else
                    ['./tokens.css', './controls.css', './instance.css', './tailwind.css', './fonts.css', './tokens.json'])
        require(set(expected) <= exports.keys(), 'required entry point missing')
        for entry in exports.values():
            for target in (entry.values() if isinstance(entry, dict) else [entry]):
                require(target.startswith('./') and 'package/' + target[2:] in package.getnames(), 'broken export')
        if name == NPM[1]:
            require('@angular/core' in meta['peerDependencies'], 'missing angular peer')
            for f in package.getnames():
                if f.endswith(('.mjs', '.d.ts')):
                    source = read(f[8:]).decode()
                    require(not re.search(r"""(?:from |import\()['"](?:@/|/workspace/|[^'"]*environments/environment)""",
                                          source), 'host-specific import: ' + f)
        return sorted(exports)


def verify_dependencies(spec, name, version):
    project = ET.parse(ROOT / 'dotnet' / 'src' / name / (name + '.csproj'))
    expected = [(Path(ref.get('Include')).stem, version) for ref in project.iter('ProjectReference')]
    expected += [(ref.get('Include'), ref.get('Version')) for ref in project.iter('PackageReference')]
    dependencies = spec.findall('{*}dependencies/{*}group')
    require([g.get('targetFramework') for g in dependencies] == ['net10.0'], 'NuGet target mismatch')
    actual = [(d.get('id'), d.get('version')) for d in spec.findall('.//{*}dependency')]
    require(sorted(actual) == sorted(expected) and len(actual) == len(dependencies[0]), 'NuGet dependency mismatch')
    frameworks = [r.get('name') for r in spec.findall('.//{*}frameworkReference')]
    require(sorted(frameworks) == sorted(r.get('Include') for r in project.iter('FrameworkReference')),
            'NuGet framework mismatch')


def inspect_nuget(file, name, version, *, check_project=False):
    with zipfile.ZipFile(file) as package:
        safe_names(package.namelist())
        require(package.testzip() is None, 'corrupt nupkg')
        spec = ET.fromstring(package.read(name + '.nuspec')).find('{*}metadata')
        require(spec.findtext('{*}id') == name and spec.findtext('{*}version') == version, 'NuGet identity')
        require(spec.findtext('{*}license') == LICENSE and package.read('NOTICE') and
                package.read('LICENSE') == (ROOT / 'LICENSE').read_bytes(), 'NuGet notices')
        require(('lib/net10.0/' + name + '.dll') in package.namelist(), 'missing assembly')
        allowed = {'lib/net10.0/' + name + '.dll', name + '.nuspec', 'LICENSE', 'NOTICE', 'README.md',
                   '_rels/.rels', '[Content_Types].xml', 'package/services/metadata/core-properties/nuget.psmdcp'}
        # Accounts' tests read the examples of what goes over the wire.
        examples = {'contracts/' + f.name for f in (ROOT / 'contracts').iterdir()} if name == NUGET[0] else set()
        require(set(package.namelist()) - examples == allowed, 'unexpected executable or unreviewed NuGet member')
        # Prior candidates have their own approved checksums and source trees.
        if check_project:
            require(examples <= set(package.namelist()), 'missing examples in ' + name)
            verify_dependencies(spec, name, version)
        repository = spec.find('{*}repository')
        require(repository.get('url') == 'https://github.com/jagveerllc/packages', 'NuGet repository mismatch')
        return repository.get('commit')


def archive_name(name, version):
    return (name[1:].replace('/', '-') + '-' + version + '.tgz' if name in NPM
            else name + '.' + version + '.nupkg')


def inventory(directory, revision, build):
    require(re.fullmatch('[a-f0-9]{40}', revision), 'provide exact source revision')
    version = json.loads((ROOT / 'package.json').read_text())['version']
    require(re.fullmatch(r'\d+\.\d+\.\d+(?:-rc\.[1-9]\d*)?', version), 'unrecognized version')
    files = []
    for name in NPM + NUGET:
        npm = name in NPM
        filename = archive_name(name, version)
        file = directory / filename
        require(file.is_file() and not file.is_symlink(), 'missing archive: ' + filename)
        entry = dict(name=name, file=filename, sha256=sha(file.read_bytes()), license=LICENSE)
        if npm:
            entry['exports'] = inspect_npm(file, name, version)
        else:
            entry['repositoryCommit'] = inspect_nuget(file, name, version, check_project=True)
            require(entry['repositoryCommit'] == revision, 'NuGet source revision mismatch for ' + name)
        files.append(entry)
    require({p.name for p in directory.iterdir() if p.suffix in ('.tgz', '.nupkg')} == {e['file'] for e in files},
            'unexpected package in output directory')
    return dict(version=version, revision=revision, build=build, packages=files)


def components():
    project = json.loads((ROOT / 'package.json').read_text())
    root = {'type': 'library', 'name': project['name'], 'version': project['version'],
            'licenses': [{'license': {'id': LICENSE}}]}
    deps = {}

    def add(ecosystem, name, version, scope, integrity, license_name=None):
        key = ecosystem, name, version
        component = deps.setdefault(key, {
            'type': 'library', 'name': name, 'version': version, 'scope': scope,
            'purl': 'pkg:' + ecosystem + '/' + name.replace('@', '%40') + '@' + version})
        if scope == 'required' or component['scope'] == 'excluded':
            component['scope'] = scope
        if license_name:
            component['licenses'] = [{'expression': license_name}]
        if integrity:
            algorithm, encoded = integrity.split('-', 1)
            require(algorithm in {'sha1', 'sha256', 'sha384', 'sha512'}, 'unsupported lock integrity')
            digest = base64.b64decode(encoded, validate=True)
            require(len(digest) == hashlib.new(algorithm).digest_size, 'incorrect lock digest length')
            hashes = [{'alg': 'SHA-' + algorithm[3:], 'content': digest.hex()}]
            require(component.get('hashes', hashes) == hashes, 'conflicting lock digests for ' + name)
            component['hashes'] = hashes

    for path, dep in json.loads((ROOT / 'package-lock.json').read_text())['packages'].items():
        if 'node_modules/' in path and 'version' in dep and not dep.get('link'):
            scope = 'excluded' if dep.get('dev') else 'optional' if dep.get('optional') else 'required'
            add('npm', path.rsplit('node_modules/', 1)[1], dep['version'], scope,
                dep.get('integrity'), dep.get('license'))
    for lock in ROOT.glob('dotnet/**/packages.lock.json'):
        scope = 'excluded' if 'tests' in lock.relative_to(ROOT).parts else 'required'
        for graph in json.loads(lock.read_text())['dependencies'].values():
            for key, dep in graph.items():
                if 'resolved' in dep:
                    add('nuget', key, dep['resolved'], scope,
                        'sha512-' + dep['contentHash'] if dep.get('contentHash') else None)
    return {'bomFormat': 'CycloneDX', 'specVersion': '1.5', 'version': 1,
            'metadata': {'component': root}, 'components': [deps[key] for key in sorted(deps)]}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--directory', type=Path, default=ROOT / 'artifacts')
    parser.add_argument('--revision', required=True)
    parser.add_argument('--build', required=True)
    parser.add_argument('--tag')
    args = parser.parse_args()
    result = inventory(args.directory, args.revision, args.build)
    if args.tag is not None:
        require(args.tag == 'v' + result['version'], 'wrong tag')
        title = next((x for x in (ROOT / 'CHANGELOG.md').read_text().splitlines()
                     if re.match(r'^## \[?v?\d', x)), '')
        require(re.match(r'^## \[?v?' + re.escape(result['version']) + r'(?:\]| |$)', title), 'wrong changelog')
    bom = args.directory / 'sbom.cdx.json'
    bom.write_text(json.dumps(components(), indent=2) + '\n')
    result['sbomSha256'] = sha(bom.read_bytes())
    target = args.directory / 'manifest.json'
    target.write_text(json.dumps(result, sort_keys=True, indent=2) + '\n')
    print('Checked five archives. Manifest SHA256', sha(target.read_bytes()))


if __name__ == '__main__':
    main()
