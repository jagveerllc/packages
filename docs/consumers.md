# Consumers

The seven applications, the product sites' shared kit, jagveer.com and the portfolio each choose their own version.

| Ecosystem | From          | Declared                            | Locked                                                   |
| --------- | ------------- | ----------------------------------- | -------------------------------------------------------- |
| npm       | npmjs.com     | the exact version in `package.json` | version and `integrity` in `package-lock.json`           |
| NuGet     | nuget.org     | `[version]` in each project file    | version and `contentHash` in `packages.lock.json`        |

npm and NuGet refuse bytes that don't match the lock.

## Build an application

```sh
(cd backend && dotnet restore --locked-mode && dotnet build --no-restore)
(cd spa/biostox && npm ci && npm run build)
docker compose build
```

None of these changes a lock file or needs a login.

## Upgrade

1. Here, check out the release's revision. `releases/<version>.json` has its hashes ([Release](release.md)).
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
