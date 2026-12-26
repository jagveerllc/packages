# Jagveer.Platform

Three .NET libraries that the Jagveer applications share.

- **Jagveer.Platform.Contracts**: what goes over the wire between the applications, their web pages and Accounts, the
  refusals, and the CSV, public page and sitemap formats. No dependencies.
- **Jagveer.Platform.Accounts.Client**: one client per job that Accounts does for an application: usage, workspaces,
  connected assistants, purchases, email, reports and the lists of deleted people.
- **Jagveer.Platform.Runtime**: the server parts around them for ASP.NET Core: configuration, sign-in, plans, the usage
  meter, request limits, problem details, reports, health checks and guarded requests to other people's addresses.

The guide is
[docs/server.md](https://github.com/jagveerllc/packages/blob/main/docs/server.md). Licensed under AGPL-3.0-only. See LICENSE and NOTICE for source
and attribution.
