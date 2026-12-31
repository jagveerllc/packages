# Changelog

A version's section says what is new and, under **To do**, what an application has to change when it moves to it.

## 0.1.11 (2026-12-31)

**Changed**

- Text fields and lists have an edge that one can see: at least 3:1 against every surface on both themes, instead of about 1.2:1 to 1.6:1
  (WCAG 1.4.11). The edge of a field with the focus is the full accent text colour, and of one with a mistake the full error colour.
  The new token is `line-field` ([guide](docs/design.md#angular-with-tailwind-4)). The language and theme lists in the footer have it too.

**To do**

- An app that draws fields of its own gives them `border-line-field` or `var(--color-line-field)`.
- An app with surfaces of its own, or that takes the edge away from `.input` and `.select`, as Ayrport does, sets `--jv-line-field`, and
  `--color-line-field` for the light theme, to a colour with 3:1 against them.

## 0.1.10 (2026-12-30)

**Added**

- What an app needs so that people can sell what they make in it ([guide](docs/server.md#what-people-make)): the calls of Accounts' creator
  marketplace in `CommerceClient` (listings, prices, sales, purchases), their contracts, `AddCreatorSales` and `MapCreatorSales` for the
  question whether the app can deliver, `AccountLinks.Buy` and `Selling`, and `Purchases.PartsOf`. Until now Ayrport had all of it for itself.
- `test-accounts` has the creator marketplace: listings, their review, prices, sales and purchases.

**Changed**

- The person's menu has no link to the settings in an app whose pages are all in the settings frame (the second argument of
  `settingsPages()`), because every page shows them already.

**Fixed**

- `PagedList` keeps as many pages as a person had read when a refresh fails, and shows an item once when a page has it twice.

**To do**

- Nothing, unless the app has calls of its own to `/v1/commerce`: use `CommerceClient`. The creator marketplace needs Accounts 0.42.0 or later.

## 0.1.9 (2026-12-30)

**Added**

- An app whose pages are all in the settings frame, such as the account center, can arrange its navigation: `group`, `place` and `shown` in a
  page's `data`, and `label` and `workspaceFirst` as the second argument of `settingsPages()` ([Settings](docs/browser.md#settings)). The
  apps' settings look as before.
- An Administration provider can say which tab holds what waits for an operator (`queue` of a view) and which column is a link (`type` of a
  column). The [contract](docs/administration.md#how-the-console-arranges-a-resource) has the rules.

**Changed**

- The person's menu has one link to Accounts, **Account**, instead of three. Billing and usage are one click further, in the menu of the
  page it opens.
- `AccountPages.Upgrade` leads to `/plans` in Accounts, where a plan is compared and changed. `/billing` has what is paid and how.
- `<app-shell>` has no menu button on a narrow window when there is nothing in the menu.
- Go services are built on Debian 13 (`shared/images.Dockerfile`): Google no longer updates the distroless images from Debian 12.

**To do**

- Accounts 0.43.0 has to run before an app moves to this version, because older ones have no `/plans`.
- A test that expects `/billing` as the address of an upgrade expects `/plans` now, and one that looks for `user-menu-billing` or
  `user-menu-usage` looks for `user-menu-account`.

## 0.1.8 (2026-12-29)

**Added**

- An Administration provider can say [how the console arranges its resources](docs/administration.md#how-the-console-arranges-a-resource):
  a heading (`group`), tabs (`views`) and what an action does (`kind`). The fields are optional.
- `offerSignIn` of `<app-shell>`, false for a site that has no sign-in, and `ProductVersion()` of an assembly.
- `tools/repos.py` gives Administration Jagveer's logo, icons and accent.

**Changed**

- The report dialog leads a visitor who has a copyright notice to the instance's support link when that is a page. With an email address
  it writes the email as before.
- The footer's links end with Terms, Privacy, Support, Preferences and the source code, whatever the order of the settings. **Preferences** was
  **Analytics preferences**, and can be translated now.

**To do**

- Nothing. A provider that sends the new fields needs an Administration that knows them (its changelog names the version), and its new
  manifest a new pin there.

## 0.1.7 (2026-12-29)

**Added**

- The [contract of an Administration provider](docs/administration.md): how a service lets the people who run an installation read and
  change what it declares. `tools/administration-manifest.mjs` checks a manifest offline.
- `AdministrationSupport:*` sends reported content and bug reports to [Support](docs/administration.md#optional-support-destination), a part of
  Administration, and applies what its reviewers decide. It is off by default: then reports go to Accounts as before. With `SendCopies`
  reviewers get a copy of what was reported, and `AllowPrivateHttp` accepts an origin inside a cluster.
- Support can [ask the app about a reported item](docs/administration.md#verify-a-reference-privately). `IReportableContent.CopyForReviewAsync` is for
  apps whose reports name a link instead of an item. An installation with one reviewer may ask about that person's own items too.
- `Report.RequestId`: a report that the browser sends again stays one report.
- `tools/repos.py` and `tools/consumers.py` know the repository `administration`. What it has in common with the applications is in
  `shared/services/`.
- `tools/consumers.py preview` puts locally built packages into a checkout, to try them before a release.

**To do**

- Nothing without Support. With it, use an Accounts that answers `POST /v1/workspaces/independence` (its changelog names the version):
  without that no item can be reported. Upgrade the API, the worker and the web app together, and send nothing under `/internal/` to the
  server from outside. The addresses that every chart routes leave it out.

## 0.1.6 (2026-12-29)

**Added**

- Google Analytics 4 for an installation whose own website asks people whether they accept it (`Analytics:*`, off by default). The server
  counts a few actions of those who said yes: `MeasureOnSuccess` on an endpoint, and `MapBrowserActions` with `BrowserActions` of
  `@jagveerllc/platform/measurement` for what only the browser sees. The app never loads a script of Google's
  ([server guide](docs/server.md#google-analytics)).
- `shared/brands/` has each icon in 48 and 96 pixels too, and Jagveer's in 192 and 512. The websites get copies of them.

**To do**

- Say which actions count, with `MeasureOnSuccess`. An app that refuses requests from other origins lets `context.IsWebsiteChoice()` through.
- Run `tools/repos.py sync` for the icons and `docs/shared-settings.md`.

## 0.1.5 (2026-12-28)

**Added**

- `WorkspaceEntitlements.UsageUnlimited`: the workspace belongs to who runs the installation, and nothing limits what it uses
  (`Operator:Unlimited` in Accounts 0.34.0).
- `RateLimits:VisitorDownloadsMb` (chart `config.rateLimits.visitorDownloadsMb`): what one visitor may download from a workspace whose plan
  has no download limit. It is off by default. `VisitorShares` counts it, and shares of a plan's limit too.

**To do**

- Where the app has caps of its own on what a plan bills, such as AI questions in an hour, skip them when `UsageUnlimited` is true.
- `new DownloadMeter(...)` takes a `VisitorShares`. `AddDownloads()` adds both.

## 0.1.4 (2026-12-28)

**Fixed**

- A link to the account center comes back to the page without what follows the `#` of its address. An address that isn't `http` or `https`
  gives no link.
- A large file has the time to be sent to an S3-compatible store: 30 seconds, and more for its size. It was stopped after 30 seconds. A store
  that doesn't answer is `storage-unavailable`, as everywhere else, and no longer an unexpected error.
- The server keeps up to 16 MB of profile pictures in memory for ten minutes, instead of asking Accounts for each request. Who may be
  seen is still checked each time.

Nothing to do for a host. A page that keeps its state after a `#` opens without it when somebody comes back from the account center.

## 0.1.3 (2026-12-27)

**Security**

- A path in Markdown such as `/..//example.com` is text. As a link it led to another site.
- The picture of an agent is gone when a moderator hides its Team, as its profile is already.
- An address with the name of a network interface (`fd00:ec2::254%1`) can't pass as another one than a cloud's metadata server.

**Fixed**

- When Gemini's safety rules stop an answer, `AiAnswerException.Declined` says so, and no second call is made and paid for with `Repair`.
- A schema for OpenAI's strict mode may leave out a property that is a `$ref` or an `anyOf`.
- With the keyboard, nothing in a dialog after a `<summary>` could be reached: in the bug report, neither Cancel nor Send report.
- `new-version.js` loads the page again when it is told no address. It opened `/null`.
- After an answer that couldn't be read, `Preferences` goes on saving.

Nothing to do for a host.

## 0.1.2 (2026-12-27)

- The page for connecting an assistant and its guide have the steps of Gemini's new page, Customize → Connectors.
- A notification with a complete address of the app opens its page. The router took only a path.
- The worker for notifications and the notice about a new version refuse `blob:` addresses, and a broken address is no error.
- The pull requests of the apps are tested with the locked versions and the Node of the images (`shared/apps/`).

## 0.1.1 (2026-12-27)

Mostly fixes from an audit of all repositories.

**Security**

- Only a token that says it is an access token signs anyone in: `typ` has to be `Bearer` or `at+jwt`, in the token or in its header.
  One that said nothing was accepted, which could have been an ID token of a provider other than Keycloak.
- The worker for notifications opens and shows only addresses of the app itself, and so does the notice about a new version.
- The release fetches npm by the hash in `package.json`, and nothing else from npm's registry.
- `/mcp` and `/.well-known/` answer with the same protective headers as `/api`.
- The web server's log has no queries and no referrers any more. Both held the codes that end a sign-in, signed links and invitations.
- The charts' network policies keep pods away from every link-local address and from the metadata servers of Azure, Alibaba Cloud, AWS and
  Google Cloud. Without an Ingress or HTTPRoute, only the web app and the release itself reach the API.

**Fixed**

- A workspace that takes over an address which another one gave up is found under it (`KnownWorkspaces`).
- An S3 bucket with more than 1,000 files below one prefix is deleted and counted completely.
- A schema that refers to itself is refused with a sentence instead of ending the process, and patterns with `[]`, `[^]` or a `[` in a
  set mean the same as in a browser.
- A notification with a very long address is sent without it, because a push service would refuse it.
- When a model's second attempt fails, what the first one used is still counted.

**New**

- `RateLimitSetup.AddressOf(context)`: the key of a visitor who isn't signed in, with an IPv6 network counted as one.
- Charts: `backend.tmpSizeLimit` and `worker.tmpSizeLimit` limit what `/tmp` holds, where an app's values have them, and
  `frontend.csp.imgSrc` lists where pictures may come from.
- Builds run with Docker 29's client, because Google stopped updating the image with 20.10. That image has no `git`.

**To do**

- Tokens that an app's tests make need `"typ": "Bearer"`.
- In `docker/nginx/templates/default.conf.template`, include `request-log.conf` at the top, say
  `access_log /var/log/nginx/access.log requests;` in each server, and include `secret-path.conf` in each location whose path is a
  secret ([shared files](shared/README.md#the-web-servers-log)). `/health/` answers 404 there.
- A key of your own for request limits that uses the address uses `RateLimitSetup.AddressOf`.
- An installation that lets something else in the cluster call the API directly, without an Ingress or HTTPRoute of the chart, names it in
  `networkPolicy.ingressFrom`.

## 0.1.0 (2026-12-26)

The first public version: `@jagveerllc/design` and `@jagveerllc/platform` on npmjs.com, and `Jagveer.Platform.Contracts`,
`Jagveer.Platform.Accounts.Client` and `Jagveer.Platform.Runtime` on nuget.org.

- `{ref}` in a `Links:*` setting becomes the tag or the commit of the running version, so the footer's **Source code** link leads
  to exactly what runs. `Links:Source=none` shows no link.

**To do**: say in the app's `appsettings.json` where its source is, for example
`"Links": { "Source": "https://github.com/jagveerllc/arxtic/tree/{ref}" }`.
