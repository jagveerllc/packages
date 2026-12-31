# One way to do each thing

The standard for every Jagveer repository. When two repositories do the same job differently, this page says which way
wins. It names a pattern once. The code, or the guide linked here, has the detail.

## Rules

1. **Look before you build.** Search the packages, then the other repositories. The second app that needs something moves
   the first app's version into a package. Nobody writes a third copy.
2. **No private copies.** An app that upgrades to a package version deletes its own copy in the same change.
3. **No options for taste.** A package gets an input for wording, extra columns or product rules, never for a second way
   to do the same job.
4. **No new pattern without a change here.** Agree on the change here first, then make it in every repository.
5. **Fewer parts.** Before adding a setting, table, page, script or document, try to remove or extend one. A setting
   nobody changes becomes a constant. A document about finished work is deleted, because Git keeps it.
6. **Accounts is always there.** Every deployment has Accounts and signs people in. No mode, setting, page or fallback
   for running without it. What Accounts does (teams, members, plans, usage, email, reports, profiles) isn't built in an app.
7. **No code for the past.** No fallback for an older client, token, row or name. Change both sides and delete the old one. Only the
   database has to suit two versions at a time, for the minutes of an update.

## Server

| Job | Standard |
| --- | --- |
| Projects | `Api`, `Application`, `Domain`, `Infrastructure`, `Tests` in a `.slnx` solution under `backend/` |
| Delegated operator actions | Use the [Administration provider protocol](administration.md) with a pinned manifest and an instance-specific grant |
| An operation | One MediatR command or query with its handler and FluentValidation validator in one file. Endpoints and assistant tools only bind, send and map |
| Access checks | In the handler, never in an endpoint or a tool. What the caller may not know about answers 404 |
| Refusals | `ProblemException` or `RuleException`: RFC 9457, with the stable code in both `type` and `code` and a sentence for the person in `detail`. Any other exception is a bug and answers 500 |
| Lists | `?cursor=&limit=` answers `{ items, nextCursor }`, through `ListOrder` and `ListPage` ([server guide](server.md#a-list-that-goes-on)). No page numbers, offsets, totals or headers |
| Settings | A typed options class with an `IValidateOptions<T>` and `ValidateOnStart`. No raw `configuration["..."]`. Every setting has a safe default. What every app has is on one page, [Shared settings](../shared/products/docs/shared-settings.md) |
| Request limits | `AddRateLimits`, then `.Limit(name, perMinute)` or `.LimitSensitive()` on the endpoint. `atOnce` for what takes long |
| An answer that arrives bit by bit | The endpoint returns an `EventStream` ([server guide](server.md#an-answer-that-arrives-bit-by-bit)). Never write `text/event-stream` by hand |
| Database | PostgreSQL through EF Core, with `AddDatabase` ([server guide](server.md#the-database)). New tables go into an existing context. One migration per change |
| Taking away a column or table | In two releases, because the version before still serves while the new one starts. The first stops using it and the next drops it, with `// Safe since <the first one's version>` above the statement. A rename is a new column and a drop. A required column needs a default. `check-migrations.sh` refuses the rest. The first one runs in production before the second goes there |
| Deleting what people made | A "Deleted" list with 30 days to restore, then a worker erases it |
| Background work | A hosted worker that is safe to run twice: row locks, leases or idempotency keys |
| Health | `MapHealth()`: `/health/live` and `/health/ready`. Never routed publicly: the web app's nginx answers 404 too |
| The web server's log | The shared `request-log.conf`: no queries and no referrers, which can hold a sign-in's code or a signed link. A path that is itself a secret has `secret-path.conf` ([shared files](../shared/README.md#the-web-servers-log)) |
| Logs | One JSON object per line, from `AddHosting`. An error is for what somebody has to look at, and `LogEvents.CorrectByHand` for what a person has to put right ([server guide](server.md#logs)). The app's own user ID. Never a sign-in ID, email, token or what people wrote |
| Fetching a URL someone supplied | `OutboundHttp`. Never a plain `HttpClient`. `Feed.Read` for RSS and Atom |
| Signed links, tokens of other services | `AddAppSecret`: one setting, `App:SigningSecret`. No keys in files or tables and no certificate. API keys and invitations are stored as `SecretTokens.Hash` |
| Files that people upload | `AddStorage`: the database, a Google bucket or an S3-compatible one, with the same `Storage:*` settings. The app checks access and streams them. Chaox and Ayrport have their own, because other programs use their buckets too, through signed addresses |
| Downloads of a workspace's files | `AddDownloads`: one monthly limit of the plan, `monthly_delivery_mb`, counted and refused in one way ([server guide](server.md#how-much-may-be-downloaded)) |
| Using someone's account at another service | `AddOutsideAccounts`, with one small class per service |
| Telling Slack, Teams or somebody's own server what happens | `AddChannels`, with `<app-channel-card>` in the settings |
| Email | Accounts sends it: an app calls `EmailClient`, or writes summaries for `AddDigests`. Messages about a person are on, summaries are opt-in, and both are chosen on one page in Accounts |
| What a person prefers | `MapSettings()`. Accounts keeps it for every app ([server guide](server.md#what-a-person-chose)). No table, columns or endpoints for it |
| Notifications in the app | `NotificationsPage` at `/notifications` and the number in the bar. The app keeps the entries, and its server writes the sentences |
| Notifications on a phone or computer | `AddPush`, with the same entries. Off until an operator turns it on |
| Bug reports | One address in Accounts for every app, or [Support](administration.md#optional-support-destination) in an installation that has Administration. `MapConfig` and `startApp` have the rest ([browser guide](browser.md#a-bug-report)). No route, dialog or setting of an app's own |
| Google Analytics | `MeasureOnSuccess` and `MapBrowserActions`, only for people who accepted it on the installation's website, and off by default ([server guide](server.md#google-analytics)). No script of Google's in an app, and no other analytics |
| Reported content | One queue for every app, through `MapReports()`: in Accounts, or in [Support](administration.md#optional-support-destination) for an installation that has Administration. An app only hides or shows its own content |
| Who made something, follows, blocks | One handle and profile in Accounts, through `AddProfiles`. Everything that shows someone filters with `ProfileDirectory.VisibleTo`, and everything that publishes calls `RequirePublicAsync` first |
| Calls to Accounts | `AddAccounts`, with the five `Accounts:*` settings. Sign-in, plans, roles, usage and the worker are the shared ones ([server guide](server.md)). No answer means no |
| API keys | `AddApiKeys` with the app's `IApiKeyRules`, and the page at `/settings/api-keys`. One table, one list of rules: a year at most, one workspace, gone when the person leaves it |
| Asking an AI model | `AddAi`: one `IAiClient`, one set of `Ai:*` settings for every provider. `AiConnection` for what one question with one answer can't do ([server guide](server.md#a-question-to-an-ai-model)) |
| Selling something | Accounts' marketplace, for a part of the app and for what people make in it. An app keeps its side, the shared `Purchases` (`Commerce:Resources` and the chart value), even where nothing is for sale. For what people make it adds `AddCreatorSales` and `CommerceClient` ([server guide](server.md#something-sold-on-its-own)). No payment provider, price or list of buyers in an app |
| Tests | xUnit with its own `Assert`, hand-written fakes, and PostgreSQL through `<APP>_TEST_POSTGRES`. CI has everything that the tests need and fails when one is skipped (`cb_no_skips`). The shared `test-accounts` stands in for Accounts. FluentAssertions stays at 7.2.2 where it is used, and Moq isn't added anywhere |

## Browser

| Job | Standard |
| --- | --- |
| Components | Standalone, signals, `@if` and `@for`, OnPush (Angular 22's default). `core/`, `features/`, `layouts/`, `shared/`, `api/` |
| Start, sign-in, workspaces, the frame, settings, API keys, connecting an assistant | `@jagveerllc/platform` ([browser guide](browser.md)). `main.ts` is one call of `startApp` |
| A failed request | A toast shows it. A page that shows the failure itself passes `inlineErrors()` |
| An answer that arrives bit by bit | `EventStreams`. Never `fetch` or `EventSource` |
| A long list | `pagedList` with `<app-load-more>` |
| What a plan allows | `<app-limit-meter>` and `<app-limit-notice>` |
| A page or section that can't load | `<app-load-error>` with a retry. The empty state only for an empty answer, "not found" only for a 404 |
| Confirming | `<app-confirm-dialog>` or `ConfirmService`. Never `window.confirm()`. A failed action keeps the dialog open with its `error` |
| Unsaved work | `trackUnsavedChanges` and `unsavedChangesGuard`. `DeviceDrafts` for text that should survive a reload |
| Dates and numbers | The pipes and functions of `@jagveerllc/platform/i18n`. Never Angular's `date` pipe or a fixed locale |
| Several languages | `startLanguage` with the app's catalogs, `i18n` and `$localize`, and the shared check in CI ([browser guide](browser.md#languages)). One picker, in the settings |
| Settings | `settingsPages` and `workspaceSettingsPages`: one frame, "Settings" in the user menu, a page per subject. What a person prefers is a `Preference`, saved at once with their account. No "Save" button for it, no settings in menus or on other pages, nothing in `localStorage` ([browser guide](browser.md#settings)) |
| On a phone | Every page works at 320 pixels. The app goes on the home screen from the browser, and the shared frame offers it ([browser guide](browser.md#on-the-home-screen)). No app stores, no install button of an app's own |
| Colours, controls, fonts | `@jagveerllc/design` tokens and utilities, `data-1` to `data-6` for charts. No fixed colours, no `bg-white/5`. Every page works on the light and the dark theme |
| Dialogs | `<app-dialog>`. Never a backdrop, a close button or an Escape handler of its own |
| Menus, tabs | `appMenuKeys`, `appTabList` |
| Copying, moving, an address without a page | `copyText`, `scrollBehavior` and `reducedMotion`, `notFoundRoute` |
| Keyboard shortcuts | `<app-command-palette [shortcuts]>` lists them. A single key goes through `SingleKeys`, so that people can turn them off |
| A conversation with the app's AI | `<app-assistant>`. The app's store keeps the turns |
| Markdown people or models wrote | `<app-markdown>`. Never `[innerHTML]`, except for HTML that the app's own server made of it |
| Addresses | `/w/:slug/...` for workspace pages, `/settings/...` for a person's own, `/w/:slug/settings/...` for a workspace's settings |
| Configuration | `/api/config` in the shared shape. Nothing at build time |

## Assistants

| Job | Standard |
| --- | --- |
| Tools | One registry per app sends the same operations as the HTTP routes. Every description says that content is untrusted |
| What a tool takes | `ToolSchema` describes it and checks it, so the two can't differ |
| The server's name, version and icon | `AddServerInfo` ([server guide](server.md#what-an-assistant-sees-of-the-app)) |
| Names | `verb_noun`. Existing names stay, because connected assistants use them |
| Connections | Through Accounts, with the shared connection check and one test suite. API keys for everything else |

## Repository

| Job | Standard |
| --- | --- |
| Root files | `README.md`, `CHANGELOG.md`, `CONTRIBUTING.md`, `SECURITY.md`, `CODE_OF_CONDUCT.md`, `TRADEMARKS.md`, `LICENSE`, `NOTICE`, `CLAUDE.md`, `.env.example`, `test.sh`, `compose.yaml` (PostgreSQL and the app's own services). The whole stack runs from Accounts. Private repositories need no `CONTRIBUTING.md`, `SECURITY.md`, `CODE_OF_CONDUCT.md` or `TRADEMARKS.md` |
| An app's `README.md` | For somebody who has never seen it, under 700 words, in this order: what it is in two sentences, links to the running app and its guides, one real screenshot (`.github/screenshot.webp`), what it does in at most eight points, a diagram of its parts, how to run it on one computer, where to read on, the license. Try the commands from a fresh clone after changing them. Details belong in `docs/`. Its links to the running app are the one place, with `TRADEMARKS.md`, `NOTICE` and `Links:Source`, that names the company or its addresses |
| Source code link | The app's `appsettings.json` has `Links:Source` with `{ref}`, and the shared footer shows it. Nothing else to build |
| `CLAUDE.md` | Under 1,200 words: layout, commands, hard rules, links. Feature descriptions belong in `docs/` |
| Guides | `docs/getting-started.md`, `configuration.md`, `self-hosting.md`, `workspaces.md`, `agents.md` (API keys and assistants), then the product's own |
| Scripts | `backend/scripts/add-migration.sh`, `backend/scripts/check-migrations.sh`, `scripts/compose-smoke.sh`, with the same arguments everywhere. The two for migrations are shared copies. The .NET tools are in `backend/.config/dotnet-tools.json` |
| npm scripts | `start`, `build`, `watch`, `test`, `lint`, `lint:fix`, `format`, `format:check`, `typecheck` |
| End-to-end tests | `test/e2e`, with the shared lint rules and `npm run lint` in CI |
| Chart | The shared templates and checks (`shared/services/charts`, `shared/apps/charts`, [how a chart uses them](../shared/README.md#the-apps-charts)). An app adds templates and checks only for its own parts |
| A new version without failed requests | A pod behind the load balancer keeps serving for 60 seconds after it is told to stop (`shutdownDelaySeconds`), because the load balancer can send it requests for that long. `terminationGracePeriodSeconds` is that and the shutdown: 70 for a web page, 90 for an API. A new pod counts after 30 seconds (`minReadySeconds`) |
| Builds | `cloudbuild/ci.yaml` calls the shared build library and adds its own tests. `publish.yaml`, `release.yaml` and other copied files come from this repository ([Shared files](../shared/README.md)): never edit a copy |
| Pull requests | `.github/workflows/pull-request.yml` in each app, a shared copy, tests the server and the web app on GitHub's machines once the repository is public. It can only read the repository: no secret and no way into a cloud, because it runs code that nobody has read yet. No pull request starts a build on Cloud Build |
| Images | `name:tag@digest` everywhere, from [one table](../shared/images.Dockerfile). The images a repository publishes are in its `cloudbuild/images.txt`. One that is built from Alpine installs Alpine's newer fixes itself (`RUN apk upgrade --no-cache`), because the makers of the base images can take weeks. A release is built without a cache, so it always gets them |
| Licenses of what the web app includes | Angular lists the npm packages with their licenses in `3rdpartylicenses.txt`, beside `browser/`. The Dockerfile of an app or a site puts it with the files that are served, at `/3rdpartylicenses.txt`. The smoke test asks for it, and `NOTICE` names it where there is one. What Angular doesn't bundle, such as the fonts, has its `LICENSE` among the `assets` of `angular.json` |
| Versions | The same version of a library in every repository, exact, and moved everywhere in one round |
| Releases | Tags `vX.Y.Z` through the tagger. The changelog section is the release note. A repository of libraries has its archives published by `.github/workflows/release.yml` and the shared `tools/publish.py` ([Release](release.md)) |

## Fewer, larger pushes

A push to `main` is the expensive step: it runs every check, builds the images and updates staging. So it comes once, when a
piece of work is finished.

1. **Work on a branch.** Commit and push there as often as you like: nothing builds.
2. **Test on your own machine.** Run the checks the change touches as you go, and the slow ones, such as the whole stack in a
   browser, once before the push.
3. **Push once.** The push has the whole piece of work with its guides and its changelog section, so that the same commit can
   be released. It takes along the repository's other finished branches, the waiting dependency updates and the newest shared
   packages. None of those gets a push of its own.
4. **Don't push to find out.** When a check fails on `main`, repeat that check on your machine and push the fix once it
   passes there.
5. **Release in rounds.** What changed is tagged together, after the last push. A version of the shared packages collects
   what is waiting, too.

A fix for a fault in production or a security hole goes out at once, tested the same way.

## New features

Something two apps need is built once, here. The app that needs it first writes it on a branch of this repository with its
tests, without its own name or wording, and is its first user. Tables, migrations and product rules stay in the app. A
piece only one app needs stays in that app until a second one asks.

An AI answer that failed costs the person nothing, with a daily cap per workspace. A partial answer that is shown is
charged for what it used. Nothing an agent or a model proposes happens before a person approves exactly what they see,
unless they turned that off themselves.
