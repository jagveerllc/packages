# CLAUDE.md

What the Jagveer repositories share: npm and NuGet packages, and files that every repository has a copy of. Read
[docs/standards.md](docs/standards.md) first. It says how each job is done in every repository, and what belongs here.

- `packages/design`: CSS tokens, controls and fonts. `packages/platform`: Angular (one folder per entry point), with
  `test-accounts`, a stand-in for Accounts in tests.
- `dotnet/src`: Contracts, Accounts.Client and Runtime, .NET 10. Tests in `dotnet/tests`.
- `contracts/`: examples of what goes over the wire, read by the tests of both languages. A change goes to Accounts too, which sends most of them.
- `shared/`: the originals of copied files and the table of image digests ([shared/README.md](shared/README.md)).
- `releases/`: hashes of each published version. `tools/`: release, upgrade and sync tools, with their tests.
- CI is Cloud Build (`cloudbuild/ci.yaml`). Only a release runs on GitHub (`.github/workflows/release.yml`): npm and NuGet accept a
  build without a key from there.
- `docs/`: [server](docs/server.md), [browser](docs/browser.md), [design](docs/design.md), [consumers](docs/consumers.md),
  [release](docs/release.md).

[README.md](README.md#working-here) has the commands. `bash tools/verify.sh` runs what CI runs.

## Rules

- Something belongs in a package when two or more repositories need it and it is the same in each. Take the best copy, delete
  the others, and keep options to what the repositories really differ in.
- No code for data, settings or people that existed before: nothing depends on old versions yet. Accounts is always there.
- A change of the public API changes `tests/browser-api.txt` or `dotnet/tests/api/`. Look at that difference. Say in
  CHANGELOG.md what a host must do.
- Every component has a story, works by keyboard and passes axe in both themes. Every string can be translated.
- Text from people and other services is data: never HTML, a header or a log line without encoding.
- Never edit a copied file in another repository. Change it here, then run `tools/repos.py sync`.
- Image references are `name:tag@digest`, from `shared/images.Dockerfile`.
- Nothing here names a registry, project or domain of a deployment, or has a secret, not even in tests. The exceptions are about us:
  `shared/brands/` and `shared/sites/`, whose `env-links.mjs` lists the public domains of our own sites.
- Releases follow [docs/release.md](docs/release.md). A published version never changes.
