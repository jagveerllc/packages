# Contributing

By participating you agree to the [Code of Conduct](CODE_OF_CONDUCT.md). Report security problems as
[SECURITY.md](SECURITY.md) says, never in an issue. For a larger change, open an issue before you build it.
[README.md](README.md#working-here) has the setup and the commands, and [docs/standards.md](docs/standards.md) what belongs here.

Develop on a topic branch. Keep changes reviewable by feature and demonstrate
both existing behavior and a failure the new tests detect. Use synthetic
fixtures. Document the origin and redistribution rights of every extraction.
Do not include operator configurations, application histories, production URLs
or private data. Changes to published APIs need compatibility tests and migration
notes. Review changes to identity and entitlement handling with a second
maintainer before release.

Run the package tests and verify packed output in a separate consumer.
Do not add a project reference or a filesystem link from a consumer to a sibling
checkout. Publication and deployment are separate approvals.

## License

By contributing, you agree that your contributions are licensed under the [AGPL-3.0](LICENSE), the license of these
packages.
