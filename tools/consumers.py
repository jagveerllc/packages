"""Record a published release and move consumer checkouts to it. Neither command uses the network.

  python3 tools/consumers.py record DIRECTORY
      DIRECTORY holds the five archives and manifest.json of a release (docs/release.md). Writes releases/<version>.json,
      the hashes and dependencies that consumers lock.

  python3 tools/consumers.py upgrade VERSION CHECKOUT...
      Edits the exact versions and lock entries of the shared packages in each checkout, from that record.
      Every checkout is checked before the first file changes. Review the diff, then run npm ci and
      dotnet restore --locked-mode there.

  python3 tools/consumers.py preview DIRECTORY CHECKOUT...
      Apply the same registry pins using the five locally built archives in DIRECTORY, without recording a release.
      Use a staging branch. Re-run upgrade after the matched version is published and recorded.
"""
import argparse
import base64
import hashlib
import json
from pathlib import Path
import re
import tarfile
import xml.etree.ElementTree as ET
import zipfile

from release import NPM, NUGET, ROOT, archive_name, inspect_npm, inspect_nuget, require, sha

APPS = ('accounts', 'arxtic', 'ayrport', 'biostox', 'caxadia', 'chaox', 'xygnal')
SITES = ('marketing', 'portfolio')
SERVICES = (*APPS, 'administration')           # with a server and a web app that use every package
VERSION = r'\d+\.\d+\.\d+(?:-rc\.[1-9]\d*)?'
PEERS = ('dependencies', 'peerDependencies', 'peerDependenciesMeta')


def sha512(data):
    return base64.b64encode(hashlib.sha512(data).digest()).decode()


def load(version, root=ROOT):
    require(re.fullmatch(VERSION, version), 'invalid version ' + version)
    index = root / 'releases' / (version + '.json')
    require(index.is_file(), 'no record of ' + version + ': run tools/consumers.py record first')
    record = json.loads(index.read_bytes())
    require(record['version'] == version and set(record['packages']) >= set(NPM + NUGET), 'incomplete record')
    return record


def record(directory):
    """The archives are checked again here. Their hashes come from the files, not the manifest."""
    require(not (directory / 'manifest.json').is_symlink(), 'unexpected manifest link')
    manifest = json.loads((directory / 'manifest.json').read_bytes())
    version, revision = manifest['version'], manifest['revision']
    require(re.fullmatch(VERSION, version) and re.fullmatch('[0-9a-f]{40}', revision), 'invalid manifest')
    require([item['name'] for item in manifest['packages']] == NPM + NUGET, 'incomplete set')
    packages = {}
    for item in manifest['packages']:
        name = item['name']
        require(item['file'] == archive_name(name, version), 'noncanonical archive name for ' + name)
        file = directory / item['file']
        require(file.is_file() and not file.is_symlink() and file.resolve().parent == directory.resolve(),
                'invalid archive path for ' + name)
        data = file.read_bytes()
        require(sha(data) == item['sha256'], 'changed archive ' + file.name)
        entry = {'file': file.name, 'sha256': item['sha256']}
        if name in NPM:
            inspect_npm(file, name, version)
            with tarfile.open(file, 'r:gz') as package:
                meta = json.loads(package.extractfile('package/package.json').read())
            entry['integrity'] = 'sha512-' + sha512(data)
            entry.update({key: meta[key] for key in PEERS if meta.get(key)})
        else:
            require(inspect_nuget(file, name, version) == revision, 'NuGet source revision mismatch for ' + name)
            with zipfile.ZipFile(file) as package:
                spec = ET.fromstring(package.read(name + '.nuspec'))
            entry['contentHash'] = sha512(data)
            entry['dependencies'] = {d.get('id'): d.get('version') for d in spec.findall('.//{*}dependency')}
        packages[name] = entry
    return dict(version=version, revision=revision, build=manifest['build'], packages=packages)


def frontends(checkout):
    """(install directory, workspace that declares the dependency, package names) of each npm install."""
    if checkout.name == 'marketing':
        return [(checkout, 'packages/site-kit', NPM[:1]), (checkout / 'sites/jagveer', '', NPM[:1])]
    return [(checkout / 'spa' / checkout.name, '', NPM if checkout.name in SERVICES else NPM[:1])]


def text(data, like):
    """JSON in the layout npm and NuGet write, with the original's final newline."""
    return json.dumps(data, indent=2, ensure_ascii=False) + ('\n' if like.endswith('\n') else '')


def third_party(package, field, installed):
    """What npm has to resolve for a package: not our own, and not an optional peer that the app doesn't have."""
    optional = {name for name, meta in package.get('peerDependenciesMeta', {}).items() if meta.get('optional')}
    return {name: version for name, version in package.get(field, {}).items() if not name.startswith('@jagveerllc/')
            and (name not in optional or 'node_modules/' + name in installed)}


LOCALIZE = '@angular/localize'
NEW_VERSION = 'new-version.js'


def check_shared_modules(install, workspace, names, packages, package):
    # Only the declared install roots can pin published Jagveer packages. Marketing also
    # links its local site workspaces, which must resolve to their tracked manifests.
    fields = ('dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies')
    roots = {'node_modules/' + name for name in names}
    local = set()
    for key, entry in packages.items():
        if not re.search(r'(?:^|/)node_modules/@jagveerllc/', key) or key in roots:
            continue
        source = entry.get('resolved', '')
        module = key.removeprefix('node_modules/')
        require(workspace and entry.get('link') is True and re.fullmatch(r'@jagveerllc/site-[a-z]+', module)
                and re.fullmatch(r'(?:sites/[a-z]+|packages/site-kit)', source)
                and packages.get(source, {}).get('name') == module
                and json.loads((install / source / 'package.json').read_text())['name'] == module,
                'unexpected shared packages in ' + key)
        local.add(module)
    for key, entry in [*packages.items(), (workspace, package)]:
        for field in fields:
            shared = {name for name in entry.get(field, {}) if name.startswith('@jagveerllc/') and name not in local}
            allowed = set(names) if key == workspace and field == 'dependencies' else set()
            if key in roots and field in PEERS[:2]:
                allowed = shared & set(names)
            require(shared == allowed, 'unexpected shared packages in ' + str(install) + '/' + key + ' ' + field)
    require(roots <= packages.keys(), 'missing shared packages in ' + str(install))


def upgrade_npm(writes, release, install, workspace, names):
    version = release['version']
    manifest, lockfile = install / workspace / 'package.json', install / 'package-lock.json'
    before = {f: f.read_text() for f in (manifest, lockfile)}
    package, lock = (json.loads(before[f]) for f in (manifest, lockfile))
    check_shared_modules(install, workspace, names, lock['packages'], package)
    declared = lock['packages'][workspace]['dependencies']
    for name in names:
        pin, key = release['packages'][name], 'node_modules/' + name
        old = lock['packages'][key]
        for field in PEERS[:2]:
            require(third_party(old, field, lock['packages']) == third_party(pin, field, lock['packages']),
                    name + ' has new ' + field + ': install it with npm, then run this again')
        # What npm itself writes.
        entry = {'version': version, 'resolved': f'https://registry.npmjs.org/{name}/-/{name.split("/")[1]}-{version}.tgz',
                 'integrity': pin['integrity'], 'license': 'AGPL-3.0-only'}
        entry.update({field: pin[field] for field in PEERS if field in pin})
        lock['packages'][key] = entry
        package['dependencies'][name] = declared[name] = version
        # Its words need it at startup. Unit tests and the build pass without, so nothing else would say so.
        require(LOCALIZE not in pin.get('peerDependencies', {}) or f'"{LOCALIZE}/init"' in (install / 'angular.json').read_text(),
                f'add "{LOCALIZE}/init" to the polyfills of the build in angular.json, then run this again')
        # Nothing would say either that a page can stay empty during an update.
        require(name != NPM[1] or all(NEW_VERSION in (install / f).read_text() for f in ('angular.json', 'src/index.html')),
                f'load {NEW_VERSION} in index.html (docs/browser.md, "When a new version comes"), then run this again')
    writes[manifest], writes[lockfile] = text(package, before[manifest]), text(lock, before[lockfile])


def upgrade_nuget(writes, release, checkout):
    """The shared libraries alone. dotnet restore --force-evaluate then locks what they need themselves."""
    version, exact = release['version'], '[' + release['version'] + ', ' + release['version'] + ']'
    locks = [f for f in checkout.glob('**/packages.lock.json') if not {'bin', 'obj', 'node_modules'} & set(f.parts)]
    found = set()
    for lockfile in sorted(locks):
        content = lockfile.read_text()
        lock = json.loads(content)
        for graph in lock['dependencies'].values():
            gone = [n for n in graph if n.startswith('Jagveer.Platform.') and n not in NUGET and graph[n]['type'] != 'Project']
            require(not gone, ', '.join(gone) + ' is not in this release: remove its references in ' + str(lockfile.parent)
                    + ', run dotnet restore --force-evaluate, then run this again')
            shared = [name for name in graph if name in NUGET]
            for name in shared:  # Grows by the libraries that only another shared one needs.
                new = [n for n in release['packages'][name]['dependencies'] if n in NUGET and n not in shared]
                graph.update({n: {'type': 'Transitive'} for n in new})
                shared += new
            for name, entry in graph.items():
                for dependency in entry.get('dependencies', {}):
                    if dependency in NUGET:
                        entry['dependencies'][dependency] = exact if entry['type'] == 'Project' else version
                if name not in NUGET:
                    continue
                pin = release['packages'][name]
                if 'requested' in entry:
                    entry['requested'] = exact
                entry.update(resolved=version, contentHash=pin['contentHash'])
                found.add(name)
        updated = text(lock, content)
        if updated != content:
            writes[lockfile] = updated
            require(len(list(lockfile.parent.glob('*.csproj'))) == 1, 'expected one project next to ' + str(lockfile))
    require(found, 'no shared libraries in ' + str(checkout))
    for project in {f.parent for f in locks}:
        for file in project.glob('*.csproj'):
            content = file.read_text()
            def rewrite(match):
                tag = match[0]
                include = re.search(r"""\sInclude\s*=\s*(['"])(.*?)\1""", tag)
                if include and include[2] in NUGET:
                    return re.sub(r"""(\sVersion\s*=\s*)(['"])\[[^'"\]]+\]\2""",
                                  lambda m: m[1] + m[2] + '[' + version + ']' + m[2], tag)
                return tag

            updated = re.sub(r'<PackageReference\b[^>]*>', rewrite, content)
            for reference in ET.fromstring(updated).iterfind('.//{*}PackageReference'):
                if reference.get('Include') in NUGET:
                    require(reference.get('Version') == '[' + version + ']' and
                            reference.find('{*}Version') is None,
                            'expected an exact shared package version in ' + str(file))
            if updated != content:
                writes[file] = updated


def check_product_api(checkout):
    """A successful build does not show that the shared settings and MCP metadata are actually wired up."""
    # Accounts serves settings itself. Products register the two extensions in their API startup or its helpers.
    paths = (checkout / 'backend').glob('*.Api/**/*.cs')
    source = '\n'.join(path.read_text() for path in paths if not {'obj', 'bin'} & set(path.parts))
    code = re.sub(r'//[^\n]*|/\*.*?\*/', '', source, flags=re.DOTALL)
    for method in ('MapSettings', 'AddServerInfo'):
        require(re.search(r'\.\s*' + method + r'\s*\(', code),
                f'{checkout.name} needs {method}() in its API before upgrading the shared packages')


def plan(release, checkouts):
    writes = {}
    for checkout in checkouts:
        require(checkout.name in SERVICES + SITES, 'unknown consumer ' + str(checkout))
        for install, workspace, names in frontends(checkout):
            upgrade_npm(writes, release, install, workspace, names)
        if checkout.name in SERVICES:
            if checkout.name in APPS and checkout.name != 'accounts':
                check_product_api(checkout)
            upgrade_nuget(writes, release, checkout)
    return {file: content for file, content in writes.items() if content != file.read_text()}


def preview(directory, root=ROOT):
    candidate = record(directory)
    version = candidate['version']
    require(candidate['build'] == 'local-preview', 'use a manifest built with --build local-preview')
    require(version == json.loads((root / 'package.json').read_bytes())['version'], 'preview the current version only')
    require(not (root / 'releases' / (version + '.json')).exists(), 'use upgrade for an already recorded release')
    return candidate


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    commands = parser.add_subparsers(dest='command', required=True)
    commands.add_parser('record').add_argument('directory', type=Path)
    update = commands.add_parser('upgrade')
    update.add_argument('version')
    update.add_argument('checkout', type=Path, nargs='+')
    stage = commands.add_parser('preview')
    stage.add_argument('directory', type=Path)
    stage.add_argument('checkout', type=Path, nargs='+')
    args = parser.parse_args()
    if args.command == 'record':
        result = record(args.directory)
        require(result['build'] != 'local-preview', 'local previews cannot be recorded as releases')
        target = ROOT / 'releases' / (result['version'] + '.json')
        content = json.dumps(result, indent=2) + '\n'
        require(not target.exists() or target.read_text() == content, 'a published version never changes: ' + target.name)
        target.parent.mkdir(exist_ok=True)
        target.write_text(content)
        print('Recorded', target.relative_to(ROOT))
        return
    release = preview(args.directory) if args.command == 'preview' else load(args.version)
    for file, content in plan(release, [c.resolve() for c in args.checkout]).items():
        file.write_text(content)
        print('Updated', file)


if __name__ == '__main__':
    main()
