"""Prepare private source archives of a consumer and of the packages it locks, for a rights and release review."""
import argparse
import json
from pathlib import Path
import re
import subprocess
import tarfile

from consumers import load
from release import ROOT, require, safe_names, sha
from repos import locked_version, package_problems


def git(root, *args):
    return subprocess.check_output(['git', '--no-replace-objects', *args], cwd=root)


def archive(root, revision, output):
    require(re.fullmatch('[0-9a-f]{40}', revision), 'full revision required')
    prefix = root.name + '-' + revision
    file = output / (prefix + '.tar.gz')
    files = git(root, 'ls-tree', '-rz', revision).decode().rstrip('\0').split('\0')
    require(all(re.fullmatch(r'100(?:644|755) blob [0-9a-f]{40}\t[^\r\n\t]+', item) for item in files),
            'unsafe path, link or submodule')
    names = [item.split('\t')[1] for item in files]
    # Example environments and frozen npm resolution settings are build inputs.
    # Verification never reads a live environment or user npm configuration.
    safe_names([n for n in names if Path(n).name not in {'.env.example', '.npmrc'}])
    for name in names:
        if Path(name).name == '.npmrc':
            lines = git(root, 'show', revision + ':' + name).decode().splitlines()
            require(all(not line.strip() or line.lstrip().startswith('#') or
                        re.fullmatch(r'(?:legacy-peer-deps|install-links)=(?:true|false)', line.strip())
                        for line in lines), 'unreviewed npm config')

    require(not any(Path(name).name in ['appsettings.Local.json', 'appsettings.extra.json', 'id_rsa',
                                       'id_ed25519', 'service-account.json'] for name in names), 'local credentials')
    require({'LICENSE', 'NOTICE'} <= set(names), 'incomplete source notices')
    with file.open('xb') as destination:
        subprocess.run(['git', '--no-replace-objects', 'archive', '--format=tar.gz', '--prefix=' + prefix + '/',
                        revision], cwd=root, stdout=destination, check=True)
    with tarfile.open(file) as tar:
        require(sorted(f.name for f in tar if f.isfile()) == sorted(prefix + '/' + name for name in names),
                'export does not contain all tracked files')
    return {'source': revision, 'file': file.name, 'sha256': sha(file.read_bytes())}


def outside_checkouts(output, checkout, root=ROOT):
    target = output.resolve()
    require(not any(target.is_relative_to(repo.resolve()) for repo in (checkout, root)),
            'output must be outside both checkouts')
    return target


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('checkout', type=Path, help='a clean checkout of an app or a site')
    parser.add_argument('output', type=Path, help='a new directory outside the checkouts')
    args = parser.parse_args()
    checkout = args.checkout.resolve()
    args.output = outside_checkouts(args.output, checkout)
    require(not git(checkout, 'status', '--porcelain', '--untracked-files=all'), 'dirty checkout: ' + checkout.name)
    release = load(locked_version(checkout))
    problems = package_problems(checkout, release)
    require(not problems, '; '.join(problems))
    subprocess.run(['git', 'merge-base', '--is-ancestor', release['revision'], 'HEAD'], cwd=ROOT, check=True)
    args.output.mkdir(mode=0o700, parents=False, exist_ok=False)
    archives = [archive(checkout, git(checkout, 'rev-parse', 'HEAD').decode().strip(), args.output),
                archive(ROOT, release['revision'], args.output)]
    manifest = {'reviewRequired': True, 'consumer': checkout.name, 'archives': archives, 'dependencies': release['packages']}
    (args.output / 'sources.json').write_text(json.dumps(manifest, indent=2) + '\n')
    print('Private review files prepared. Include required generated inputs and resolve rights before release.')


if __name__ == '__main__':
    main()
