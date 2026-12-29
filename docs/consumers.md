# Consumers

The seven applications, Administration, the product sites' shared kit, jagveer.com and the portfolio each choose their own version.

| Ecosystem | From          | Declared                            | Locked                                                   |
| --------- | ------------- | ----------------------------------- | -------------------------------------------------------- |
| npm       | npmjs.com     | the exact version in `package.json` | version and `integrity` in `package-lock.json`           |
| NuGet     | nuget.org     | `[version]` in each project file    | version and `contentHash` in `packages.lock.json`        |

npm and NuGet refuse bytes that don't match the lock.

## Build an application

Use the consumer's locked dependencies. This example runs from the root of the Biostox repository.

```sh
(cd backend && dotnet restore --locked-mode && dotnet build --no-restore)
(cd spa/biostox && npm ci && npm run build)
docker compose build
```

The packages are public. These commands keep the lock files intact. There is no need to build this repository
or copy archives into the application first. For the local database and sign-in setup, follow the application's
own getting started guide.

## Preview a matched build before publication

Application branches can test the next SDK from a clean checkout of the reviewed packages commit.
Use disposable consumer worktrees with the usual checkout names. Keep the five archives together.
Until publication and a final integrity refresh, the staged lock files describe local preview bytes.
Do not merge those pins, build release images, or expect public registries to resolve them yet.

From this repository with the [release toolchain](../README.md#working-here) installed, run the following.
The example uses Biostox. Substitute another application or pass several sibling directories to `preview`.

```sh
preview=$(mktemp -d)
revision=$(git rev-parse HEAD)
npm ci
npm run pack:all
cp artifacts/*-"$(node -p "require('./package.json').version")".tgz "$preview/"
(cd dotnet && dotnet restore --locked-mode && dotnet pack -c Release --no-restore \
  -p:SourceRevisionId="$revision" -p:RepositoryCommit="$revision" -o "$preview")
python3 tools/release.py --directory "$preview" --revision "$revision" --build local-preview
python3 tools/consumers.py preview "$preview" ../biostox
```

Review the diff. The preview command verifies the five archives, stages registry URLs and integrity hashes,
and leaves `releases/` untouched. It refuses a version already recorded as published. Keep the preview
NuGet cache separate from your normal package cache. npm can reuse the local tarballs by integrity.
Use that cache in the same shell for install and build.

```sh
npm cache add "$preview"/jagveerllc-design-*.tgz
npm cache add "$preview"/jagveerllc-platform-*.tgz
(cd ../biostox/spa/biostox && npm ci --prefer-offline && npm run typecheck)
(cd ../biostox/backend && export NUGET_PACKAGES="$preview/nuget" && \
  dotnet restore --locked-mode --source "$preview" --source https://api.nuget.org/v3/index.json && \
  dotnet build --no-restore)
```

Use this checkout for isolated integration testing only. The release owner must publish all five packages
from the matched tag, record the exact release archives, then run `upgrade` below against **every** staged
consumer even when the version is unchanged. Commit refreshed hashes and verify clean locked installs from
the public registries before merging any application upgrade. Recheck the backend, worker and browser
together. Enabling [Support](administration.md#optional-support-destination) remains a separate operation.

## Upgrade

1. In this repository, use a checkout that includes `releases/<version>.json`. The
   [release process](release.md) records the hashes in a separate commit **after** publishing the tag.
   A checkout of the tag alone can be missing this file.
2. Put the consumer on a clean branch. Here, run
   `python3 tools/consumers.py upgrade VERSION ../biostox`. It accepts several
   checkouts and checks all of them before it changes a file. For each product it
   also checks the API for calls to `MapSettings()` and `AddServerInfo()`.
   It edits only the
   shared packages' versions and lock entries. When `@jagveerllc/platform` needs another
   library, or another version of one, npm must resolve it: the tool stops and says
   so. Install that library and the shared package together, for example
   `npm install --save-exact marked@18.4.4 @jagveerllc/platform@VERSION`, and run the tool again.
3. In the consumer run `npm ci` in its web app,
   `dotnet restore --force-evaluate` in `backend/` (it locks what the libraries themselves need),
   its tests and its production build. Review the diff and add a changelog entry.
4. Here, `python3 tools/repos.py check biostox` compares the checkout with the record of the
   release it locks, and checks its peer versions and [shared files](../shared/README.md).

Upgrade consumers one at a time when a change needs it. To go back, revert the consumer's upgrade commit: a published version
never changes and stays in the registry.

## Other libraries

Dependabot updates a consumer's npm packages. Every build fails on a known serious hole in a library (`NU1903`, `NU1904`).

Update the NuGet libraries together with an upgrade of the shared packages: `dotnet list package --outdated` lists them, and
`python3 tools/repos.py versions` here shows where repositories use different versions.
