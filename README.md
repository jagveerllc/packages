# Jagveer packages

What the Jagveer applications and websites share: the design, the parts of a web page, and the parts of a server. Each
application keeps its own data, rules and releases, and chooses its version of the packages.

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

The packages are on npmjs.com and nuget.org, and AGPL-3.0-only ([NOTICE](NOTICE)).

## Where to start

- **To run an application from source**, follow that application's own guide.
- **To use a package**, read its guide above, and [build an application](docs/consumers.md#build-an-application).
- **To move an application to a newer version**, follow [Upgrade](docs/consumers.md#upgrade).
- **To change a package**, see [Working here](#working-here), and [Release](docs/release.md) for how a version is made.

## Working here

Node 22.22.3 or newer in the 22.x series (or 24.15+), npm 11, the .NET SDK in `dotnet/global.json`, Python 3.11+, OpenSSL
and Git. Everything restores from public registries.

```sh
bash tools/verify.sh          # everything CI runs; CHROME=<path to Chromium> for the Storybook checks
npm run build && npm run pack:all && node tests/install-packed.mjs    # before a single test run
npm run test:packed           # the Angular tests, against the packed library
npm run storybook             # every component, in each product's colours
(cd dotnet && dotnet restore --locked-mode && dotnet test -c Release --no-restore)
```

`tests/browser-api.txt` and `dotnet/tests/api/` record the public API. After a change, look at the difference and update them:
`node tools/browser-api.mjs --update`, or copy the file from `dotnet/tests/*/bin/Release/net10.0/actual-api/`.

A JSON file in `contracts/` is read by the tests of both languages. Change a wire format there, in both languages, and in
Accounts together: the full test of all apps is the first that sees Accounts' own answers.
