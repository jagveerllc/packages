# Release

The five packages always have the same version. npmjs.com has the two for the browser and nuget.org the three for the
server. A version is published once: any change, even of one byte, is a new version.

1. Put the version into the root `package.json`, both npm packages, the platform's peer on the design,
   `dotnet/Directory.Build.props` and the locks. Give CHANGELOG.md a section for it that says what a host must do. Push to
   `main` and wait for CI.
2. Tag that commit `vX.Y.Z`. [`release.yml`](../.github/workflows/release.yml) runs on GitHub: it refuses a tag that isn't on
   `main` and an environment that needs no approval, runs every check again, and keeps the archives, their manifest and the SBOM
   as the run's artifact `packages`.
3. Approve the environment `release` on the run's page. A second job, which installs and builds nothing, publishes those
   archives (`tools/publish.py`). `X.Y.Z-rc.N` gets npm's tag `next`, and a final version `latest`.
4. Download the artifact, run `python3 tools/consumers.py record DIRECTORY` and commit `releases/<version>.json`. Then
   [upgrade the consumers](consumers.md#upgrade).

A run that failed halfway can be started again: what is published already stays as it is.

## Set up the registries

No key is kept anywhere. Each registry checks that a request comes from the workflow `release.yml` of this repository, in the
environment `release`, and gives it a login for a short time.

1. **GitHub**: an environment `release` that needs an approval and allows only tags `v*`, with the variable `NUGET_USER`: the
   profile name on nuget.org.
2. **nuget.org**: a [trusted publishing](https://learn.microsoft.com/nuget/nuget-org/trusted-publishing) policy for this
   repository, workflow and environment, which may publish new packages and versions that match `Jagveer.Platform.*`.
3. **npmjs.com**: a [trusted publisher](https://docs.npmjs.com/trusted-publishers) for each package, with the same
   repository, workflow and environment. Allow it to publish directly, so that nobody has to approve a version there. Add it just
   before a release: npm drops one that hasn't published within two days.

npm accepts a trusted publisher only for a package that exists. For the first version, give the environment a secret `NPM_TOKEN`:
a granular token that may read and write the scope's packages and bypasses two-factor authentication, for one release. Delete
the token and the secret afterwards. If npm lets the token only stage, the run stages the version, and an owner approves it on
npmjs.com.

npm links each version to the commit and the run that built it.

## Reviewing public API changes

`npm test` compares the packed TypeScript declarations, including component selectors and bindings, and the design token
defaults with `tests/browser-api.txt`. Run `node tools/browser-api.mjs --update` after the pack and install steps to look at
an intentional change in Git. The .NET tests do the same with the three files in `dotnet/tests/api/`
([README](../README.md#working-here)). Say in the changelog what a host must do. Review CSS and what goes over the wire
separately: a matching signature doesn't mean the same behavior.
