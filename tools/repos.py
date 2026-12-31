"""Keep what the repositories share the same in all of them. Works on the checkouts next to this one, without the network.

  python3 tools/repos.py check [NAME...]      what differs: copied files, image digests, the versions of the packages
  python3 tools/repos.py sync [NAME...]       write the copied files and the image references
  python3 tools/repos.py versions             third-party libraries that several repositories use at different versions

Without names, every repository. `sync` leaves the changes in the working trees: review, test and commit them there.

shared/<group>/<path> is the original of <path> in every repository of the group (GROUPS). @app@ in a path or a text is the
repository's name. @App@ in a path capitalizes the first letter. shared/brands/<product>/ has what a product looks like, and BRANDS where it goes. shared/images.Dockerfile is
the table of images.
"""
import argparse
from html import unescape
import json
import os
from pathlib import Path
import re
import subprocess
import xml.etree.ElementTree as ET

from consumers import APPS, SERVICES, SITES, frontends, load, plan
from release import ROOT, require

GROUPS = {
    'builds': (*SERVICES, *SITES, 'studio', 'ayr'),   # every repository that builds on Cloud Build
    'releases': (*SERVICES, *SITES),           # that publishes the images in its cloudbuild/images.txt
    'services': SERVICES,                      # the products, Accounts and Administration
    'apps': APPS,                              # the products and Accounts, whose charts are alike
    'products': tuple(app for app in APPS if app != 'accounts'),
    'public': (*SERVICES, 'packages', 'connectors', 'ayr'),  # the open-source repositories
    'libraries': ('packages', 'ayr'),          # that publish packages on public registries
    'sites': SITES,
    'translated': ('arxtic', 'ayrport'),       # whose pages come in several languages
    'playwright': ('arxtic', 'ayrport', 'biostox', 'caxadia', 'xygnal'),  # whose end-to-end tests are Playwright's
}
REPOSITORIES = (*SERVICES, *SITES, 'studio', 'infrastructure', 'packages', 'connectors', 'ayr')
# Where each file of shared/brands/<brand> goes: repository and path. @app@ is the product's, or Accounts for Jagveer.
BRANDS = {
    'logo.svg': (('@app@', 'spa/@app@/public/favicon.svg'), ('portfolio', 'spa/portfolio/public/favicon.svg'),
                 ('administration', 'spa/administration/public/favicon.svg'),
                 ('accounts', 'identity/themes/@brand@/login/resources/img/logo.svg'),
                 ('marketing', 'sites/@brand@/public/favicon.svg'), ('marketing', 'sites/jagveer/public/products/@brand@.svg')),
    'favicon.ico': (('@app@', 'spa/@app@/public/favicon.ico'), ('portfolio', 'spa/portfolio/public/favicon.ico'),
                    ('administration', 'spa/administration/public/favicon.ico'),
                    ('marketing', 'sites/@brand@/public/favicon.ico')),
    'apple-touch-icon.png': (('@app@', 'spa/@app@/public/apple-touch-icon.png'),
                             ('portfolio', 'spa/portfolio/public/apple-touch-icon.png'),
                             ('administration', 'spa/administration/public/apple-touch-icon.png'),
                             ('marketing', 'sites/@brand@/public/apple-touch-icon.png'),
                             ('connectors', 'plugins/@brand@/.claude-plugin/icon.png')),
    **{icon: (('@app@', 'spa/@app@/public/' + icon), ('marketing', 'sites/@brand@/public/' + icon))
       for icon in ('icon-48.png', 'icon-96.png', 'icon-192.png', 'icon-512.png')},
    'icon-maskable.png': (('@app@', 'spa/@app@/public/icon-maskable.png'),),
    'mcp-icon.jpg': (('@app@', 'backend/@App@.Api/Mcp/mcp-icon.jpg'),),
    'accent.css': (('@app@', 'spa/@app@/src/accent.css'), ('administration', 'spa/administration/shared/accent.css'),
                   ('accounts', 'identity/themes/@brand@/login/resources/css/accent.css'),
                   ('marketing', 'sites/@brand@/src/styles/accent.css')),
}
# The folders in marketing's sites/ that have a brand's look, where there is more than the one with its name.
SITES_OF = {'ayrport': ('ayrport', 'format')}   # format: the Ayrport format's own site
# Copies that a repository does without, and why.
WITHOUT = {
    **{('accounts', f'spa/accounts/public/icon-{size}.png'): 'no installed Accounts app' for size in (48, 96, 192, 512)},
    ('accounts', 'identity/themes/caxadia/login/resources/img/logo.svg'): 'its two thin rings are on a dark tile there',
    ('marketing', 'sites/jagveer/public/products/jagveer.svg'): 'the company is not one of its products',
    ('connectors', 'plugins/jagveer/.claude-plugin/icon.png'): 'Accounts has no plugin',
    ('connectors', 'TRADEMARKS.md'): 'its license is Apache-2.0, and a plugin is nothing to host',
    ('ayr', 'TRADEMARKS.md'): 'its license is Apache-2.0, and its page is about the name of a format',
    ('accounts', 'charts/accounts/ci/base.yaml'): 'it needs Keycloak and a catalog, and not itself',
    ('chaox', 'cloudbuild/release.yaml'): 'also publishes a Python and an npm package',
    ('marketing', 'cloudbuild/publish.yaml'): 'fetches the guides of the products before its images',
    ('marketing', 'cloudbuild/release.yaml'): 'fetches the guides of the products before its images',
}
SHARED = ROOT / 'shared'
IMAGES = SHARED / 'images.Dockerfile'
REFERENCE = re.compile(r'[A-Za-z0-9][\w./:-]*@sha256:[0-9a-f]{64}')
# What a compose file, a chart, a build or a Dockerfile runs, without a digest.
UNPINNED = re.compile(r'(?m)^( *(?:- )?(?:image|name): *["\']?|FROM )([A-Za-z0-9][\w./-]*:[\w.-]+)(?=["\']?(?: |$))')
NO_DIGEST = '@sha256:' + '0' * 64
# Not image references of ours: examples, our own published images, prose and generated files.
SKIPPED_IMAGES = re.compile(r'registry\.example|-docker\.pkg\.dev/')
GENERATED = {'.angular', '.cb', 'artifacts', 'bin', 'dist', 'node_modules', 'obj', 'storybook-static'}
SKIPPED_FILES = re.compile(r'\.(?:md|png|jpg|ico|woff2?|zip|wasm|pck)$|(?:package-lock|packages\.lock)\.json$')


def originals(name):
    """(path in the repository, the file's content, whether it is executable) of every copy the repository has."""
    for group, members in GROUPS.items():
        folder = SHARED / group
        if name in members and folder.is_dir():
            for file in sorted(f for f in folder.rglob('*') if f.is_file()):
                path = str(file.relative_to(folder)).replace('@app@', name).replace('@App@', name.capitalize())
                if (name, path) not in WITHOUT:
                    yield path, file.read_bytes().replace(b'@app@', name.encode()), bool(file.stat().st_mode & 0o100)
    for file in sorted((SHARED / 'brands').glob('*/*')):
        brand = file.parent.name
        app = 'accounts' if brand == 'jagveer' else brand
        places = [(repository, path.replace('sites/@brand@/', f'sites/{site}/'))
                  for repository, path in BRANDS[file.name] for site in SITES_OF.get(brand, (brand,))]
        for repository, path in dict.fromkeys(places):
            path = path.replace('@app@', app).replace('@App@', app.capitalize()).replace('@brand@', brand)
            # The portfolio and Administration have only Jagveer's.
            if (repository.replace('@app@', app) == name and (name, path) not in WITHOUT
                    and (name not in ('portfolio', 'administration') or brand == 'jagveer')):
                yield path, file.read_bytes(), False


def chart_schema(checkout):
    """(path, text) of an app's values.schema.json when its definitions.settings isn't what settings.schema.json says."""
    file = checkout / 'charts' / checkout.name / 'values.schema.json'
    if checkout.name in APPS and file.is_file():
        schema, settings = json.loads(file.read_text()), json.loads((SHARED / 'settings.schema.json').read_text())
        if schema.get('definitions', {}).get('settings') != settings:
            schema.setdefault('definitions', {})['settings'] = settings
            yield file.relative_to(checkout), json.dumps(schema, indent=2, ensure_ascii=False) + '\n'


def split(reference):
    """Docker Hub's short name of an image, its tag ('' without one) and its digest."""
    image, digest = reference.split('@')
    name, separator, tag = image.rpartition(':')
    if not separator or '/' in tag:
        name, tag = image, ''
    return re.sub(r'^(?:docker://)?(?:mirror\.gcr\.io/|docker\.io/)?(?:library/)?', '', name), tag, digest


def image_table(text):
    table = {}
    for line in text.splitlines():
        if line.startswith('FROM '):
            name, tag, digest = split(line.split()[1])
            require(tag and (name, tag) not in table, 'the table needs one line with a tag for ' + name)
            table[name, tag] = digest
    return table


def update_images(text, table):
    """The text with the table's digests, and what was wrong with it."""
    problems = []

    def pin(match):
        return match[0] + NO_DIGEST if any(split(match[2] + NO_DIGEST)[0] == image for image, _ in table) else match[0]

    def update(match):
        reference = match[0]
        if SKIPPED_IMAGES.search(reference) or not re.match(r'(?!v\d)[a-z]', reference):
            return reference
        name, tag, digest = split(reference)
        tags = [known for image, known in table if image == name]
        if (name, tag) in table:
            if table[name, tag] != digest:
                problems.append(f'{name}:{tag} doesn\'t have the digest of the table')
            return reference.replace(digest, table[name, tag])
        if not tags:
            problems.append(f'{name}{":" * bool(tag)}{tag} is not in the table')
            return reference
        problems.append(f'{name}{":" * bool(tag)}{tag} must be ' + ' or '.join(f'{name}:{known}' for known in tags))
        if tag and len(tags) > 1:
            return reference
        # The table starts with what builds run, and a reference without a tag is in a build.
        return reference.replace(f'{":" * bool(tag)}{tag}@{digest}', f':{tags[0]}@{table[name, tags[0]]}')
    return REFERENCE.sub(update, UNPINNED.sub(pin, text)).replace(NO_DIGEST, ''), problems


def tracked(checkout):
    """The files of a checkout. Cloud Build's copy has no .git, and installed and built files by the time this runs."""
    if (checkout / '.git').exists():
        listed = subprocess.check_output(['git', 'ls-files', '-z'], cwd=checkout, text=True).split('\0')
        files = [checkout / name for name in listed if name]
    else:
        files = []
        for folder, folders, names in os.walk(checkout):
            folders[:] = sorted(set(folders) - GENERATED)
            files += [Path(folder) / name for name in names]
    return [f for f in files if f.is_file() and not f.is_symlink() and not SKIPPED_FILES.search(f.name)]


def image_changes(checkout, table):
    """(path, new text, problems) of each file with an image that differs from the table."""
    for file in tracked(checkout):
        data = file.read_bytes()
        runs_images = file.suffix in ('.yaml', '.yml') or 'Dockerfile' in file.name
        if (runs_images or b'@sha256:' in data) and b'\0' not in data and file != IMAGES:
            text, problems = update_images(data.decode(), table)
            if problems:
                yield file, text, problems


def satisfies(version, wanted):
    """npm's rule for the ranges the packages use: ^1.2.3, >=1.2.3 <2, 1.2.3."""
    def numbers(text):
        return tuple(int(n) for n in (re.findall(r'\d+', text) + ['0', '0'])[:3])
    have = numbers(version)
    for part in wanted.split():
        limit = numbers(part)
        if part.startswith('^'):
            ok = limit <= have < (limit[0] + 1, 0, 0)
        elif part.startswith('>='):
            ok = have >= limit
        elif part.startswith('<'):
            ok = have < limit
        else:
            ok = version == part
        if not ok:
            return False
    return True


def locked_version(checkout):
    install = frontends(checkout)[0][0]
    return json.loads((install / 'package-lock.json').read_text())['packages']['node_modules/@jagveerllc/design']['version']


def package_problems(checkout, release):
    """The shared packages a checkout locks, against the record of their release: versions, hashes and peers."""
    version = release['version']
    problems = [f'{file.relative_to(checkout)} differs from the record of {version}: run tools/consumers.py upgrade'
                for file in plan(release, [checkout])]
    for install, _, names in frontends(checkout):
        lock = json.loads((install / 'package-lock.json').read_text())['packages']
        for name in names:
            for peer, wanted in release['packages'][name].get('peerDependencies', {}).items():
                have = lock.get('node_modules/' + peer, {}).get('version')
                if have and not satisfies(have, wanted):
                    problems.append(f'{name} {version} needs {peer} {wanted}, and {have} is installed')
    problems += [f'{file.relative_to(checkout)} is committed: npm and NuGet download it'
                 for file in tracked(checkout) if re.search(r'jagveer[^/]*\.(?:tgz|nupkg)$', file.name, re.I)]
    return problems


def branding_problems(checkout):
    """When both are checked out, compare the app's default description to its public site."""
    products = checkout.parent / 'marketing/packages/site-kit/src/data/products.json'
    if checkout.name not in GROUPS['products'] or not products.is_file():
        return []
    index = Path('spa') / checkout.name / 'src/index.html'
    pitches = {item['id']: item['pitch'] for item in json.loads(products.read_text())['products']}
    head = (checkout / index).read_text() if (checkout / index).is_file() else ''
    descriptions = re.findall(r'<meta\s+name="description"\s+content="([^"]+)"', head)
    if len(descriptions) != 1 or unescape(descriptions[0]) != pitches.get(checkout.name):
        return [f'{index}: description differs from the pitch in marketing products.json']
    return []


def check(checkout, table):
    name, problems = checkout.name, branding_problems(checkout)
    for path, content, _ in originals(name):
        file = checkout / path
        if not file.is_file():
            problems.append(path + ' is missing')
        elif file.read_bytes() != content:
            problems.append(path + ' differs from the original')
    problems += [f'{path}: definitions.settings differs from the original' for path, _ in chart_schema(checkout)]
    for file, _, found in image_changes(checkout, table):
        problems += [f'{file.relative_to(checkout)}: {problem}' for problem in dict.fromkeys(found)]
    if name in SERVICES + SITES:
        try:
            problems += package_problems(checkout, load(locked_version(checkout)))
        except ValueError as error:  # Something the upgrade tool asks a person to do first.
            problems.append(str(error))
    return problems


def sync(checkout, table):
    changed = []
    for path, content, executable in originals(checkout.name):
        file = checkout / path
        if not file.is_file() or file.read_bytes() != content:
            file.parent.mkdir(parents=True, exist_ok=True)
            file.write_bytes(content)
            changed.append(path)
        file.chmod(0o755 if executable else 0o644)
    for path, text in chart_schema(checkout):
        (checkout / path).write_text(text)
        changed.append(f'{path}: definitions.settings')
    for file, text, _ in image_changes(checkout, table):
        if text != file.read_text():
            file.write_text(text)
            changed.append(str(file.relative_to(checkout)))
        changed += [f'{file.relative_to(checkout)}, by hand: {problem}' for problem in dict.fromkeys(update_images(text, table)[1])]
    return changed


def libraries(checkout):
    """Third-party libraries a checkout names itself, with the versions it uses."""
    for file in tracked(checkout):
        if file.suffix in ('.csproj', '.props'):
            for item in ET.parse(file).iter():
                if item.tag.endswith(('PackageReference', 'PackageVersion')) and item.get('Version'):
                    yield item.get('Include') or item.get('Update'), item.get('Version').strip('[]')
        elif file.name == 'package.json':
            lockfile = file.parent / 'package-lock.json'
            if lockfile.is_file():
                manifest = json.loads(file.read_text())
                lock = json.loads(lockfile.read_text())['packages']
                for library in {**manifest.get('dependencies', {}), **manifest.get('devDependencies', {})}:
                    if 'version' in lock.get('node_modules/' + library, {}):
                        yield library, lock['node_modules/' + library]['version']


def versions(checkouts):
    used = {}
    for checkout in checkouts:
        for library, version in libraries(checkout):
            if library and not library.startswith(('@jagveerllc/', 'Jagveer.')):
                used.setdefault(library, {}).setdefault(version, set()).add(checkout.name)
    return {library: found for library, found in sorted(used.items()) if len(found) > 1 and len(set().union(*found.values())) > 1}


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('command', choices=('check', 'sync', 'versions'))
    parser.add_argument('repository', nargs='*', help='names of checkouts, such as arxtic')
    parser.add_argument('--root', type=Path, default=ROOT.parent, help='the folder with the checkouts')
    args = parser.parse_args()
    names = args.repository or REPOSITORIES
    require(set(names) <= set(REPOSITORIES), 'unknown repository in ' + ' '.join(names))
    # In a build, this repository's folder has another name.
    checkouts = [ROOT if name == 'packages' else args.root.resolve() / name for name in names]
    missing = [name for name, checkout in zip(names, checkouts) if not checkout.is_dir()]
    require(not missing, 'no checkout of ' + ', '.join(missing) + ' in ' + str(args.root))
    if args.command == 'versions':
        for library, found in versions(checkouts).items():
            print(library + ': ' + ', '.join(f'{v} ({" ".join(sorted(who))})' for v, who in sorted(found.items())))
        return
    table, failed = image_table(IMAGES.read_text()), False
    for name, checkout in zip(names, checkouts):
        lines = (check if args.command == 'check' else sync)(checkout, table)
        failed |= bool(lines)
        verb = {'check': 'the same', 'sync': 'nothing to change'}[args.command]
        print(name + ': ' + (verb if not lines else ''.join('\n  ' + line for line in lines)))
    if args.command == 'check' and failed:
        raise SystemExit(1)


if __name__ == '__main__':
    main()
