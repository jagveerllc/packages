# Contributing

By participating you agree to the [Code of Conduct](CODE_OF_CONDUCT.md). Report security problems as
[SECURITY.md](SECURITY.md) says, never in an issue. For a larger change, open an issue before you build it.
[README.md](README.md#working-here) has the setup and the commands, and [docs/standards.md](docs/standards.md) what belongs here.

Work on a branch of your own. A fix comes with a test that fails without it, and a change of the public API with a line under **To do**
in [CHANGELOG.md](CHANGELOG.md) that says what an application has to do. Tests use made-up data: no names, addresses or settings of a
real installation belong here. Say where code or data that you didn't write comes from, and under which license.

`bash tools/verify.sh` runs what CI runs, with the packages installed as an application would install them.

## License

By contributing, you agree that your contributions are licensed under the [AGPL-3.0](LICENSE), the license of these
packages.
