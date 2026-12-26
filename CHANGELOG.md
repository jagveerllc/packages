# Changelog

A version's section says what is new and, under **To do**, what an application has to change when it moves to it.

## 0.1.0 (2026-12-26)

The first public version: `@jagveerllc/design` and `@jagveerllc/platform` on npmjs.com, and `Jagveer.Platform.Contracts`,
`Jagveer.Platform.Accounts.Client` and `Jagveer.Platform.Runtime` on nuget.org.

- `{ref}` in a `Links:*` setting becomes the tag or the commit of the running version, so the footer's **Source code** link leads
  to exactly what runs. `Links:Source=none` shows no link.

**To do**: say in the app's `appsettings.json` where its source is, for example
`"Links": { "Source": "https://github.com/jagveerllc/arxtic/tree/{ref}" }`.
