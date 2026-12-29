# Jagveer packages

[![License: AGPL-3.0-only](https://img.shields.io/badge/license-AGPL--3.0--only-blue.svg)](LICENSE)

What [Accounts and its family of open-source apps](https://github.com/jagveerllc/accounts) share: the design, the parts of a
web page and the parts of a server. Each app keeps its own data, rules and releases, and chooses its version of the packages.

**Here to run an app?** You don't need this repository: start with that app's README. Come here to build an app of your own on
these packages, or to change what all of them share.

| Package | What it is |
| --- | --- |
| `@jagveerllc/design` | CSS: tokens, controls, fonts and the Tailwind theme ([guide](docs/design.md)) |
| `@jagveerllc/platform` | Angular: start, sign-in, workspaces, the frame, lists, limits, dialogs ([guide](docs/browser.md)). With [test-accounts](packages/platform/test-accounts/README.md), a stand-in for Accounts in tests |
| `Jagveer.Platform.Contracts` | .NET: what goes over the wire, refusals, file formats |
| `Jagveer.Platform.Accounts.Client` | .NET: one client per job that Accounts does |
| `Jagveer.Platform.Runtime` | .NET: configuration, sign-in, plans, usage, limits, reports, profiles, hosting ([guide](docs/server.md)) |

[Standards](docs/standards.md) is the one way every repository does each job, and the first thing to read before adding
something here or in an application. [Shared settings](shared/products/docs/shared-settings.md) has the settings every application reads. [Shared files](shared/README.md)
are what repositories copy because a package can't carry it: build scripts, lint rules and the table of base images.

```mermaid
flowchart LR
  design["@jagveerllc/design"] --> platform["@jagveerllc/platform"]
  platform --> web[An app's web page<br>Angular]
  contracts[Contracts] --> client[Accounts.Client] --> runtime[Runtime]
  runtime --> server[An app's server<br>.NET]
  web --> server
  server --> accounts[Accounts]
```

The packages are on npmjs.com and nuget.org.

## Where to start

- **To expose operator actions**, see the prerelease [Administration provider protocol](docs/administration.md).
- **To build an app**, start with [the browser guide](docs/browser.md#start) and [the server guide](docs/server.md).
- **To move an app to a newer version**, follow [Upgrade](docs/consumers.md#upgrade). The [changelog](CHANGELOG.md) says what each
  version asks of you.
- **To change a package**, see [Working here](#working-here), [CONTRIBUTING.md](CONTRIBUTING.md), and [Release](docs/release.md)
  for how a version is made.
- **To report a vulnerability**, follow [SECURITY.md](SECURITY.md), in private.

## Working here

Node 22.22.3+ (22.x) or 24.15+ (24.x), npm 11, the .NET SDK in `dotnet/global.json`, Python 3.11+, OpenSSL
and Git. Everything restores from public registries.

Run `bash tools/verify.sh` for the full local check. Set `CHROME` to the path of Chromium to include the Storybook
browser tests. For the database tests, set `PLATFORM_TEST_POSTGRES` to a connection string for
a disposable PostgreSQL server with permission to create databases. CI uses PostgreSQL 17.
Without that variable, the PostgreSQL tests are skipped.

For a shorter check, run the commands for the part you're changing from the repository root.

```sh
npm ci
npm run pack:all              # builds and packs both browser libraries
npm run test:packed           # installs them, then checks the API, translations and Angular tests
npm run storybook             # builds its own packages and starts the server on port 6006
```

```sh
(cd dotnet && dotnet restore --locked-mode && dotnet test -c Release --no-restore)
```

`tests/browser-api.txt` and `dotnet/tests/api/` record the public API. After a change, look at the difference and update them:
`node tools/browser-api.mjs --update`, or copy the file from `dotnet/tests/*/bin/Release/net10.0/actual-api/`.

A JSON file in `contracts/` is read by the tests of both languages. Change a wire format there, in both languages, and in
Accounts together: the full test of all apps is the first that sees Accounts' own answers.

## License

The packages are free software under the [GNU Affero General Public License, version 3 only](LICENSE) ([NOTICE](NOTICE)). An app
that you build on them and let people use over a network has to offer those people its source code, under the same license. The
**Source code** link in the shared footer is there for that ([setting](shared/products/docs/shared-settings.md)).

The names and logos aren't covered by the license. [TRADEMARKS.md](TRADEMARKS.md) says how you may use them.
