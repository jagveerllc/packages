# The server guide

How an app's server uses the three .NET packages. Every app is set up the same way, so what isn't here is the app's own.

- **Contracts**: what goes over the wire, the refusals, and the CSV, public page and sitemap formats.
- **Accounts.Client**: one client per job that Accounts does. `AddAccounts` registers them all.
- **Runtime**: everything below.

## Program.cs

```csharp
builder.Services.AddDatabase<AppDbContext>(builder.Configuration);
if (await builder.MigrateOnlyAsync()) return;

var instance = InstanceConfigurationReader.ReadProduct(builder.Configuration, "arxtic", ["apiKeys", "mcp", "connectors"]);

builder.Services
    .AddHosting<AppDbContext>(builder.Configuration)
    .AddProblems()
    .AddHandlers(typeof(CreateDocumentCommand).Assembly)
    .AddAccounts<AppDbContext>(builder.Configuration, "arxtic")
    .AddRateLimits(builder.Configuration)
    .AddOutbound(builder.Configuration)
    .AddAi(builder.Configuration);

builder.Services
    .AddSignIn()
    .AddApiKeys<ApiKeyRules>("arxtic_key_", "read", "comment", "suggest", "apply", "manage")
    .AddConnections<AssistantAdmission>(instance.Instance.Name ?? "Arxtic", instance.Enabled("connectors"), "read", "propose");
builder.Services.AddScoped<ISignInStore, SignInStore>();

// In the process that runs the background work.
builder.Services.AddScoped<IAccountEraser, AccountEraser>().AddScoped<ITeamEraser, TeamEraser>()
    .AddAccountsWorker<AppDbContext>();

var app = builder.Build();
await app.MigrateAtStartAsync();
app.UseHosting();
app.UseProblems();
app.UseAccounts();
app.MapHealth();
app.MapConnections();
app.MapApiKeys();
app.MapSettings();
app.MapConfig("Arxtic", instance, services => new { ai = services.GetRequiredService<AiModels>().Offered });
```

The order of the three `Use...` calls matters. An app with middleware of its own puts it where its comment can say why.
[Shared settings](../shared/products/docs/shared-settings.md) has every setting these calls read.

What an operator can switch off (`Features:*`) is in `instance`. With `builder.Services.AddSingleton(instance)`, an endpoint
that makes something new says `.RequireInstanceFeature("apiKeys")`. Those that list and remove don't.

`MapConfig` also takes [bug reports](browser.md#a-bug-report) at `POST /api/bug-reports` and hands them to Accounts, which emails them,
or to [Support](../shared/products/docs/shared-settings.md#reports). The app does nothing for it.

An app with a page that takes what somebody shares from their phone names it: `MapConfig(…, shareTo: "/share")`. It gets `title`,
`text` and `url` in the query.

## Google Analytics

An installation whose own website asks people about Google Analytics can also count what they do in the app
([settings](../shared/products/docs/shared-settings.md#google-analytics)). `AddAccounts` and `MapConfig` have all of it, off by default.
The app says only what is worth counting, a few actions that show that somebody got something out of it:

```csharp
stories.MapPost("", Create).MeasureOnSuccess("story_created");
// Not every answer is one.
stories.MapPut("/{id}/publication", Publish).MeasureOnSuccess("story_published", (answer, _) => answer is StoryView { Public: true });
// What only the browser sees. The page calls inject(BrowserActions).count('music_played').
app.MapBrowserActions("music_played");
```

- Use a fixed name and count a successful action in one place. Update the app's self-hosting event list and privacy
  notice before adding an event. The [payload](../shared/products/docs/shared-settings.md#what-reaches-google) includes
  the instance ID and pseudonymous client and session IDs. Keep account IDs, workspace IDs and user content out.
- For a [browser action](browser.md#google-analytics), register the same name on the API. The API checks consent again.
- It says nothing about how much was used. That is what [usage](#usage) is for.
- An app that refuses requests from other origins lets the website's choice through with `context.IsWebsiteChoice()`.

`AddAccounts` needs six tables. Call `model.AddAccountTables()` in `OnModelCreating` of the context you name, and add
a migration.

## The database

`AddDatabase<TContext>` connects a context to the app's PostgreSQL database, from the
[`Database` settings](../shared/products/docs/shared-settings.md#database). With several contexts, call it for each in the order in which
their migrations run, and give each a history table: `postgres => postgres.MigrationsHistoryTable("...")`.

`Database:Migrate` says who applies the migrations. `MigrateOnlyAsync` is for the chart's Job, which has the database's settings and no
others, so it comes before anything that reads more. `MigrateAtStartAsync` is for a server that does it itself. It checks every
setting first, so that a wrong one leaves the database alone. In an app whose worker is a process of its own, only the API calls it.
Any number of them may start at once. Both take what comes after the migrations, such as importing bundled data:
`MigrateOnlyAsync((services, ct) => services.GetRequiredService<SeedImporter>().ImportAsync(ct))`.

For a connection of your own, such as one that listens, `IOptions<DatabaseOptions>` has the `ConnectionString`. `dotnet ef` goes
through `MigrateOnlyAsync` too, without connecting, so no app needs an `IDesignTimeDbContextFactory`.

The app's user may be the owner of this one database and nothing more. That is enough to add an extension that PostgreSQL calls
trusted, such as `pg_trgm`, `citext` or `fuzzystrmatch`. For any other, such as `vector`, an administrator has to run
`CREATE EXTENSION` first, so an app that starts to use one says it in its changelog and its guide to self-hosting.

## A list that goes on

A route takes `?cursor=&limit=` and answers a `ListPage<T>`: `items`, and `nextCursor` for the page after it, which is null on the last
one. `ListOrder<T>` sorts the rows, reads one page and writes the cursor from the last item's own values, so what is added or removed
between two pages neither hides nor repeats another item:

```csharp
private static readonly ListOrder<Story> Newest = ListOrder<Story>.ByDescending(x => x.PublishedAt).ThenByDescending(x => x.Id);

var page = await Newest.PageAsync(db.Stories.Where(x => x.WorkspaceId == workspace.Id), request.Cursor, request.Limit, ct);
return page.Select(StoryView.Of);
```

- The last key tells any two items apart: an ID, as a rule. No key is null: `x => x.DueAt ?? DateTimeOffset.MaxValue` puts what has no
  date at the end.
- Without a `limit` a page has 50 items, and never more than 100. A cursor of another list is refused with 400. Neither needs a validator.
- The index of the table has the same keys in the same order, after what `Where` compares.
- `PageAsync(rows, x => new StoryView(x.Id, x.Title), cursor, limit, ct)` reads no more than the view needs, when a row has a long text.
- `page.With(views)` is for views that take more reading. `pagedList` reads it all in the [browser](browser.md#requests).

A list with an order that isn't in its rows, such as a search by how well something fits, keeps a cursor of its own.

## Refusals

Throw a `ProblemException`, or `RuleException(status, sentence)` when no program has to tell the refusal from others. The
middleware answers RFC 9457 problem details: the code in `type` and `code`, a sentence for the person in `detail`, and
the account center's pages in `links`. FluentValidation's failures are 400 `invalid-request` with `errors` per member.
A conflict that the database finds is 409. A null character, which PostgreSQL can't store, is 400, and so is a member that a JSON body
has twice. Everything else is 500 with no detail, so `ArgumentException`,
`KeyNotFoundException` and `InvalidOperationException` are bugs, not answers.

These are in Contracts, with the same code in every app: `account-deleted`, `account-not-ready`, `accounts-unavailable`,
`connection-needs-sign-in`, `download-limit`, `feature-disabled`, `feature-not-included`, `handle-needed`, `insufficient-scope`, `limit-reached`,
`product-not-included`, `profile-hidden`, `purchase-required`, `rate-limited`, `usage-forbidden`, `usage-limit`, `usage-rejected` and `usage-unavailable`. An app
lists only its own in its documentation.

A validator checks the shape of a request and runs before the handler. What depends on the caller or on stored data
belongs in the handler, after the access check.

## Logs

`AddHosting` makes the console's log one JSON object per line, everywhere but in development: `time`, `severity` as log services
name it, `category`, `eventId` when the event has a number, and `message` with the exception after it. An operator's alert reads
`severity`, so the level says whether somebody should look:

- **Error**: something is broken and doesn't mend itself. **Critical**: somebody loses data or money.
- **Warning**: it failed and is tried again. A worker logs a failed step with `FailedTries`, which makes it an error once
  the step has kept failing for ten minutes. A refusal that a person caused is neither.

The MCP library logs every exception of a tool as an error. An `McpException`, with which a tool tells the assistant no, becomes an
`INFO` line without the stack. Any other exception of a tool stays an error.

Where money or usage stays wrong until a person corrects it, pass `LogEvents.CorrectByHand` (7001) to the log call and say what to
correct, with its ID. Alerts look for that number.

## An answer that arrives bit by bit

For the steps and the answer of an AI model, or the progress of a job, an endpoint returns an `EventStream`:

```csharp
app.MapPost("/api/ask", (Question question, Asker asker, CancellationToken ct) => new EventStream(asker.AnswerAsync(question, ct)))
    .RequireAuthorization().Limit("ask", perMinute: 20, atOnce: 3);

async IAsyncEnumerable<StreamEvent> AnswerAsync(Question question, [EnumeratorCancellation] CancellationToken ct)
{
    …
    yield return new StreamEvent("step", new { label = "Read the plan" });
    …
    yield return new StreamEvent("answer", answer);
}
```

- It sets the headers, writes JSON like any other answer, keeps a quiet connection open, and ends with an event that says so.
- Check access and the plan before the first `yield return`: a refusal there is an ordinary answer. One that comes later is sent as
  an event with the same members. An event of your own for a failure is only for one that the app keeps, such as how a job ended.
- When the person leaves or presses Stop, `ct` is cancelled. A question to a model ends with that; its hold is given back or charged.
- Something that goes on without the page, such as a job, is a GET. It is read again when the connection drops, so it gives its
  events in the same order each time, from the first one on, or only how things are now.
- `atOnce` is how many one person can have open at the same time on one server.

`EventStreams` reads it in the [browser](browser.md#requests).

## People, workspaces and plans

`UseAccounts` checks the access token, refuses deleted people, and hands the person and their workspaces to
`ISignInStore`. It passes the workspaces only when they changed. The store creates or updates the rows, ignores a token
older than the one it stored, and keeps each plan with `WorkspaceEntitlements.Serialize()`.

```csharp
var plan = WorkspaceEntitlements.Read(workspace.Plan, clock.GetUtcNow());
plan.RequireIncluded();
plan.RequireFeature("ai");
plan.RequireBelowLimit("projects", count);
```

A plan whose time has passed counts as Free with nothing in it until Accounts has said what comes after. A limit that Accounts didn't
name is 0, and null is unlimited.

`plan.UsageUnlimited` is true for the workspaces of who runs the installation (`Operator:Unlimited` in Accounts). What an app counts itself
to stop usage from running away, such as AI questions in an hour or model calls in a day, doesn't stop them. Limits on requests a minute do.

People also leave Teams and change plans while nobody signs in. Before an API key is used, `UseAccounts` asks Accounts
for its person's workspaces, at most every 10 minutes on each server, and gives them to the store. A job that works for
someone does the same with `WorkspaceRefresh.RefreshAsync(sub, ct)` before it reads their role or plan. While Accounts is
away both get 503 `accounts-unavailable`. When a plan ends, the worker asks by itself, so public pages and scheduled work see the next
one too.

A workspace's address changes with its handle. `UseAccounts` remembers the former ones: a request for `/api/workspaces/{slug}/…` goes on
at the present address, and `GET /api/workspaces/{slug}/address` names it for the [web app](browser.md#routes). An app needs nothing
for that, and keeps its own rows by the workspace's ID.

**API keys** reach only endpoints marked `AllowKeys("scope")`, and `/mcp` is `ForAgents()`, which people can't use. A new
endpoint is closed to both. `AddApiKeys<ApiKeyRules>(prefix, scopes…)` and `MapApiKeys()` are all of it: the keys are in a table of
`AddAccountTables`, and `/api/workspaces/{slug}/api-keys` lists, makes and revokes them for the [page](browser.md#pages-every-app-has)
that every app has. Each key works in one workspace, has the first scope and expires within a year. The app's `IApiKeyRules` says
what a person may do there:

```csharp
internal sealed class ApiKeyRules(WorkspaceAccess access) : IApiKeyRules
{
    public async Task<KeyPermit?> FindAsync(string sub, string workspace, bool making, CancellationToken ct)
    {
        if (await access.FindAsync(sub, workspace, ct) is not { } member) return null;       // They hear 404.
        if (making) member.RequireFeature("agents");                                          // Seeing and revoking always works.
        return new(member.Workspace.ExternalId, member.CanEdit ? ["read", "comment", "suggest"] : ["read"], member.CanManage);
    }
}
```

`ReadNamesAsync` gives Owners and Admins the names of the others whose keys they see, and `LogAsync` is for an activity log. In a
handler, `user.AgentWorkspaceId()` is the workspace of the key or assistant, and `user.AgentName()` what people call it. Whether the
person is still in the workspace is for the endpoint, as for people. When somebody leaves, their keys there are deleted: by the first
answer of Accounts from a later second than the key. A test that makes a key and takes its person out of the Team at once moves the
key's `CreatedAt` back a minute first. Work that a key started and that goes on without it asks `ApiKeys.FindAsync(id)` whether the key
still works.

**Connected assistants** come from Accounts: `IConnectionAdmission` finds the person and workspace in the app's own rows
and calls `workspace.Require(...)`, which compares role, plan and revision with what Accounts says now. When the copy is
behind, for example after a change of the plan, it is brought up to date with the same `SaveWorkspacesAsync` and asked again,
so the person needn't come back to the app. Somebody who never opened it, because they found the connector in a directory of
assistants, has no row yet, and `IConnectionAdmission` returns null: `ISignInStore.SaveAsync` gets them with the workspaces from
Accounts and nothing else, so it keeps what it has when a name or an email is null. Only when that doesn't help either is it a 403
`connection-needs-sign-in`, with a sentence that asks the person to open the app.

**Request limits.** Keys and assistants are limited by themselves. Mark other endpoints with
`.Limit("exports", perMinute: 10)`, or `.LimitSensitive()` for things people rarely do, such as making a team or a key.
What isn't counted by person and minute gives its own partition: `.Limit("pages", context => RateLimitPartition.Get...)`.
For someone who isn't signed in its key is `RateLimitSetup.AddressOf(context)`, which counts a visitor's whole IPv6 network as one.
`RequireRateLimiting()` isn't applied, and an endpoint with it answers 500.

## What a person chose

`app.MapSettings()` is behind the [settings](browser.md#settings) in the browser: `GET /api/settings` answers what the signed-in person chose, by
its name, and `PUT /api/settings/{key}` with `{ value }` keeps one more. Accounts stores it, so an app has no table, no export and nothing to
delete for it. `theme`, `language` and `singleKeys` are the same in every app, and everything else is this app's own.

A name has up to 64 letters and digits with dots between its parts, and a value up to 2,000 characters of JSON. The server doesn't look at the values, and
the browser reads them again with its list of options. When the server itself needs one, such as for a digest, it asks
`SettingsClient.ReadAsync(sub)` and checks it like anything else a person sends. A choice that others depend on, or that needs a
history, is the app's own data and not a setting.

## Usage

```csharp
await using var hold = await meter.ReserveAsync(workspace.ExternalId, user.Sub, "cloud_cpu_seconds", estimate, $"run:{id}", ct);
var run = await runner.RunAsync(input, ct);
hold.Use(run.CpuSeconds);
```

Nothing starts without a hold. Leaving the block charges what was used, or gives the hold back when nothing was. So an
answer that failed is free, and one that was cut off costs what the person got. Call `Use` before anything that can fail.
Work that outlives its request keeps the hold's ID, calls `ExtendAsync` while it runs, and `CommitAsync` or
`ReleaseAsync` when it ends. A charge that Accounts didn't confirm is stored and sent again by the worker.

## The worker

`AddAccountsWorker` sends stored charges, erases deleted people and Teams, applies moderators' decisions, and keeps the
copies of profiles up to date. Every replica may run it, and each step may run twice. The app supplies what only it knows:

- `IAccountEraser` erases the person's Personal workspace and everything about them. Teams keep their content without
  the person's name.
- `ITeamEraser` lists the Teams the app still has something about, and erases one. Close it first, so that an older
  token can't bring it back.

A test runs one round with `ActivatorUtilities.CreateInstance<AccountsWorker<AppDbContext>>(app.Services).RunAsync(ct)`. An
account is erased a minute after the worker reads that it is gone.

If Accounts returns `409 deletion-cursor-ahead`, the app has read past the end of the retained account-deletion
feed. The worker keeps its position and retries on the next round. It logs a warning for `read deleted accounts`
and an error after ten minutes of failures. After a restore, keep writes and traffic paused until you reconcile
deletions and erasures against a trusted copy. Never reset the cursor to clear the error. Matching positions
alone cannot detect reused IDs.

## Email

Accounts sends every email, and knows who wants what. Ask with `EmailClient.SendAsync` when something happened that is
about a person. It answers whether an email was sent, and people who turned such messages off get none. The app has no
email settings, templates, unsubscribe page or addresses.

Someone who shares an item with an email address uses `EmailClient.InviteAsync`, because the address may have no account.
Accounts writes that email: who shares what, and the link. When it answers false, no email went out, so show the sender the link
to pass on. The app still has to check that whoever opens the link signed in with that address, and that it is verified.

An app with a [notifications page](browser.md#notifications) doesn't send them one by one. It adds a class that reads and
marks its own notifications, in the process that runs `AddAccountsWorker`:

```csharp
services.AddNotificationEmails<UnseenNotifications>();
```

People get what they haven't seen after ten minutes, all of it in one email. The next one comes a day later, or an hour later
to someone who looked at their notifications since. The app chooses which kinds are worth an email: what somebody did that
concerns the person, or what waits for them, and not what repeats. It keeps `MailedAt` beside the time of the last `seen`.

People choose in Accounts whether they want a summary every day, every week or never. An app that has something to
summarise adds one class, in the process that runs `AddAccountsWorker`:

```csharp
services.AddDigests<AppDbContext, DigestWriter>();
```

`IDigestWriter.WriteAsync` gets a person and the time from the last summary to the end of the period, and answers with
what is new for them then, or null. Accounts asks every app about everyone who wants a summary, so null is also the answer
for someone the app doesn't know. The rest is shared: periods end at 10:00 UTC (weekly ones on Mondays), summaries go out
five minutes later, each person gets one, and what fails is tried again.

## Reports

Only an app whose work others can see needs this. Accounts has the one queue: it counts, decides, writes to the author and
takes the appeal. An installation can have Administration's Support do that instead, for the kinds that it
[names](../shared/products/docs/shared-settings.md#reports). The app is the same for both: it copies what is reported, and hides or
shows what it is told. Its guide to self-hosting lists its kinds.

```csharp
services.AddReports<ReportableContent>(); // Also in the process that runs AddAccountsWorker.
app.MapReports();                         // POST /api/reports
```

One class implements `IReportableContent`:

- `CopyAsync` gives the item as this person sees it, or null when they can't. Give all of the text and small pictures. The
  route cuts what is too long for Accounts and leaves out pictures over 300 KB. `Version` changes whenever what the public
  sees changes, because an item that a moderator allowed isn't hidden again by reports until then.
- `SetHiddenAsync` hides an item from everyone but its author, in every list, page, search, feed and assistant tool, or
  puts it back as it was.

Everyone can also report a `profile` or an `agent`, whose ID is the one in Accounts. An app with [profiles](#profiles) does
nothing for these two. Another one gets them in the same two methods: hiding a `profile` hides everything public by that
person or Team and stops new publishing, and hiding an `agent` does the same for one agent.

## Profiles

An app whose work others can see shows who made it. Everyone has one handle, one profile, and one list of whom they follow
and block, for every app, and Accounts keeps them. The app has a small copy to filter with and builds none of it: no profile
form, no handles, no tables for follows or blocks.

```csharp
model.AddProfileTables();             // Next to AddAccountTables, in the same context.
services.AddProfiles<PublicPeople>(); // Also in the process that runs AddAccountsWorker.
app.MapProfiles();                    // /api/profiles and /api/pictures
```

A profile has the ID of its owner in Accounts: a person's Personal workspace, a Team, or an agent. Store that ID with
everything someone publishes. `PublicPeople` implements `IPublicProfiles` with two queries: the IDs of everyone with
something public here, and who is in which Team. Nobody else has a page in this app, so nobody finds out here who uses
another one. The first is asked about each follower of a profile: give every column in it an index and the type of the ID,
`varchar(64)`. With columns of two types PostgreSQL reads whole tables instead of the indexes.

- **Whoever is shown goes through `ProfileDirectory.VisibleTo(viewerId)`**: lists, pages, search, feeds, counts, sitemaps and
  assistant tools. It leaves out whoever has no handle or was hidden by a moderator, but keeps the viewer and everyone in their
  Teams. A block in either direction counts everywhere, also between two people in one Team, and one on a Team is one on its
  agents. It is a query, so it becomes part of yours:

  ```csharp
  var visible = profiles.VisibleTo(viewerId); // Null for a visitor. FindIdAsync(sub) gives a person's.
  var posts = db.Posts.Where(post => visible.Any(author => author.Id == post.AuthorId));
  ```

  Use the context that you named in `AddAccounts`. For an assistant connected to one workspace, pass that too (`onlyTeam`).

- **Whoever is found by name goes through `PagesFor(viewerId)`** instead: a search for people, a mention. It keeps only those who
  have a page in this app.
- **An address with a handle goes through `KnownTo(viewerId)`**: `FindAsync(KnownTo(viewerId), handle, ct)` finds one of them, also by
  a handle they had before. In most apps it is the same as `PagesFor`. An app with a part that isn't for everyone, such as closed
  groups, also implements `IPublicProfiles.SeenBy(viewerId)`: whom this viewer sees there. Those have a page for this viewer only,
  who can follow, block and report them, as the packages' own routes do.
- **Before anything becomes public call `RequirePublicAsync(profileId)`**, for whoever publishes. Without a handle it answers
  409 `handle-needed` with a link to the page where they choose one, and after a moderator's decision 403 `profile-hidden`.
  Drafts and work inside a Team need neither.
- **When the app makes an agent**, call `KnowAsync([agentId])` after Accounts accepted it. People and Teams become known when
  someone signs in, also in an app without an `ISignInStore`, and the worker hears of every change after that. When it starts
  it also asks about everyone in `IPublicProfiles.Ids` whom the app doesn't know, so what was public before the app used
  profiles needs no code.
- Follows are rows of `ProfileRelation`, for a feed of the people someone follows. They also follow people who do nothing in
  this app: `VisibleTo` has them, and your own `Join` leaves them out.

Show a person's name as `@handle`, with the display name before it where there is room. Links go to `/u/{handle}`, and an old
handle finds the new page. `@jagveerllc/platform/profiles` has the name, the head of the page and its buttons.

## Something sold on its own

Accounts sells, takes the payment and knows who bought what. An app says what is for sale and opens it. It has no payment code, no
Stripe and no copy of who paid. Two things can be sold: a part of the app, by the operator, and what people make in it, by them.

### A part of the app

`services.AddPurchases(configuration, part => part == "assistant")`, then `await purchases.RequireAsync("assistant", sub, ct)`
after the role, the workspace and the plan. Nothing in `Commerce:Resources` means everything is free.

Show people what they would buy: `purchases.Sells(part)` says that it is for sale, and `FindAsync(part, ct)` has its offers in
Accounts and the page to buy it. The browser writes a price with `formatMoney`. Offers refresh every minute. When Accounts
is unreachable they stay visible for at most five minutes since its last answer. Closing sales clears them at the next refresh.

### What people make

Accounts' creator marketplace has everything that isn't the app's own: the seller's application and review, prices, checkout, tax,
receipts, refunds, payouts, the seller's page and the buyer's. An app that wants one:

1. says in `deploy/product.json` what can be sold (`marketplace.items`: the type, its name, its page and its tax code). Accounts'
   guide [Creator listings](https://github.com/jagveerllc/accounts/blob/main/docs/creator-listings.md) describes it. Nothing in Accounts' code is
   changed for an app;
2. calls `services.AddCreatorSales<Delivery>(configuration)` and `app.MapCreatorSales()`. `Delivery` is the app's `IDelivery`: whether it
   would open this version for this buyer now. Accounts asks before it takes a payment;
3. uses `CommerceClient` for the rest.

| Where | Call |
| --- | --- |
| The page where someone publishes their work | `ReadListingAsync`, then `ChangeListingAsync` with the action `offer`, `price` or `pause`. `Seller` says what they still have to do (`SellerStep`), and `AccountLinks.Selling` leads there |
| The page of the work | `QuoteAsync`, after every check of the app's own: what it costs and whether the person has it. `AccountLinks.Buy` leads to the payment |
| Opening it | `HasAccessAsync` each time, so a refund counts at once |
| What the person bought | `ReadPurchasesAsync` |
| Statistics | `ReadSalesAsync` |
| A version that can't be delivered any more | `WithdrawAsync`, with a receipt that the app keeps until it returns |

A resource is `<what>-<id>`, with the ID as 32 hexadecimal digits, because a buyer's receipt links to the page with it. The version is what
the reviewer looked at: a new one needs a new review. The setting is off by default (`Commerce:CreatorSales`), and the key of the
delivery check is a secret that Accounts has too. Ayrport is an example of all of it. In tests `test-accounts` has the whole of it, without a payment.

## A question to an AI model

`AddAi(configuration)` reads [`Ai:*`](../shared/products/docs/shared-settings.md#ai): the provider, the usual model, and those that
people may choose. Without a provider the feature `ai` is off, and a question gets `feature-disabled`. Tests replace `IAiClient`.

```csharp
var model = models.Choose(body.Model);                       // AiModels. Null is the usual one.
var most = model.Reserve(prompt.Length, MaxOutput);          // Hardly any text has more tokens than characters.
await using var hold = await meter.ReserveAsync(workspace.ExternalId, user.Sub, "ai_tokens", most, $"summary:{id}", ct);
var answer = await ai.AskAsync(new(Instruction, prompt, "summary", Schema, MaxOutput) { Model = model }, ct);
hold.Use(model.Weigh(answer.Usage) ?? most);
```

- The answer is JSON that has the structure of `Schema`: names, types and what is required. Lengths and counts are for the app, which
  has paid for the answer and cuts it. `Schema` is one for every provider, made with `ToolSchema` or read from a file.
- `Repair = true` shows the model once what was wrong with its answer. `Patience` limits the whole question.
- What the exceptions of `IAiClient` say about money: after `AiRefusedException` nothing ran. After `AiAnswerException` it did, and
  `Usage` says how much. After another `HttpRequestException` or a `TimeoutException` nobody knows.
- What people and sources wrote belongs in the prompt, inside CDATA, never in the instruction.
- For what one question and one answer can't do, such as an answer that streams or tools that the model calls, `AiConnection` sends a
  body in the provider's own format, and `AiUsage.Read` reads what it cost.

## What an assistant sees of the app

```csharp
services.AddServerInfo("Arxtic", instance);
services.AddMcpServer(options => options.ServerInstructions = Instructions).WithHttpTransport(options => options.Stateless = true);
```

The app's MCP server then says its name, which is `Instance:Name` when there is one, its version, its address and its icon. The app's own
icon is `mcp-icon.jpg`, which `tools/repos.py sync` copies next to the server and the app's project embeds:

```xml
<EmbeddedResource Include="Mcp/mcp-icon.jpg" LogicalName="mcp-icon.jpg" />
```

An instance with its own `Branding:Favicon` has that one. Assistants don't all look here. For a connector that a person added by its address, Claude
shows the icon that Google keeps of the domain (of `example.org` for `app.example.org`), and in ChatGPT the person uploads one. Google
reads the home page again after days or weeks, or sooner when the owner of the domain asks for it in Search Console. A published connector
has the icon of its listing.

## What an assistant sends

`ToolSchema` describes a tool's input, and `ToolSchema.FindError(value, schema)` checks what came against that same schema. It answers
with a sentence for the assistant, such as `input.limit: must be at most 50`, which never repeats a value.

```csharp
private static readonly JsonElement Input = Root(Obj(Req("query", Str("What to look for.", 200, 1)), Opt("limit", Int(1, 50))));
```

A property made with `Opt` may be left out or null. For schemas that come from a file, a test asks `FindUnchecked` for keywords that
nothing checks.

## Somebody else's address

`OutboundHttp` is the only way to a URL that a person, a source or another service gave. It reaches public addresses only,
also after a redirect, and limits the time and the size. `Check(url)` gives the sentence for a form, and
`OutboundException` says in words why there was no answer. `MayVisit` adds a rule of the app's own.

`Feed.Read(answer.Text, answer.Url)` reads an RSS or Atom feed: its title, and entries with an ID that stays the same, a title,
their page, dates and a summary, all in plain text. `Withdrawn` has what the publisher took back, and `Element` is the entry
itself, for a field that only one app reads. What isn't a feed is an `InvalidDataException` with a sentence for whoever
entered the address. The app keeps the IDs it has seen, cuts texts to its own lengths, and sends `Feed.MediaTypes` as `Accept`.

## The app's secret

An app that signs links, or keeps something that only it may read again, calls `AddAppSecret(configuration)`. Everything
comes from one setting, `App:SigningSecret`, so there are no keys to store, and every replica reads what another one wrote.

```csharp
secret.Sign("files", $"{id}\n{until:O}");            // For an address. Check it with Verify, and the time yourself.
secret.CreateProtector("feedback").Protect(token);  // Encrypts. IDataProtectionProvider gives the same.
```

A purpose keeps its uses apart: what was signed or encrypted for one is refused for another. An API key or an invitation
is only compared, never read again, so store its `SecretTokens.Hash` instead. After a change of the secret, the one from
before goes to `App:PreviousSigningSecrets` for as long as anything made with it has to work.

## Uploaded files

An app that keeps files calls `AddStorage(configuration)`. `StorageOptions` says where they go (`Storage:Provider`): `database`,
the default, needs no settings and suits a small server, `gcs` is a Google bucket with the process's own credentials, and `s3` is
any S3-compatible one. Where many apps or people share one database, use a bucket.

```csharp
if (options.Value.UsesObjects)
    await objects.PutAsync($"files/{workspaceId}/{file.Id}", content, file.ContentType, ct);   // IObjectStore
else
    file.Content = content;                                                                    // the app's own table
```

Rows, keys and limits are the app's. A file's row says where it is, so it can still be read after the provider was changed. A key
starts with what it belongs to, so that `DeletePrefixAsync` can erase all of it, and a delete that is done twice is fine. A bucket
that doesn't answer is 502 `storage-unavailable`. Files reach people through the app, never with the bucket's own address.

### How much may be downloaded

A public page that becomes popular costs its operator money for every picture and file it sends. So a workspace's files have one
limit a month, in the plan: `monthly_delivery_mb`. Every app that shows files to people outside the workspace counts them the same way.

```csharp
model.AddDownloadTable();       // Next to AddAccountTables, with a migration.
services.AddDownloads();        // In the process that sends files.

await downloads.CountAsync(workspace.ExternalId, DownloadMeter.LimitOf(plan), member, file.Size, ct);   // DownloadMeter
```

- Call it after the access check and after a 304, right before the file goes out, with the bytes of this answer.
- At the limit, people outside the workspace get 429 `download-limit` until the 1st of the next month (UTC). Members go on up to twice the
  limit, so what others download never takes a workspace's own files away from it.
- What counts is a file somebody made or uploaded: pictures, recordings, data files, games, sound. Text, JSON, the app itself and an
  export by a member don't. An app that shows a page without its pictures says why.
- Without the limit in the plan the month has no end. Then `RateLimits:VisitorDownloadsMb` can still give each visitor a share, a
  person or an address: that much at once, and as much again over 15 days. `CountAsync` answers 429 `rate-limited` after it. Members
  have none. `VisitorShares` also has the share of a limit, for an app that stops a visitor before the month is used up.
- `GET /api/workspaces/{slug}/files/usage` answers `UsageAsync` to
  members: what was used, with the storage, for the page of `filesPage()`.
- Who erases a workspace deletes its rows of `DownloadUsage`.

## Accounts at other services

For an app that reads from or posts to another service for a workspace, such as Slack.

```csharp
model.AddOutsideAccountTable();                     // In OnModelCreating, with a migration.
services.AddOutsideAccounts<AppDbContext>().AddOAuthProvider<SlackProvider>();

return slack.SignInUrl(callback, signIn.Start(http, slack.Id, callback, new Purpose(workspace.Id, user.Id)));

if (signIn.Return<Purpose>(http, slack.Id, callback) is not { Code: { } code } back) return Failed();
await RequireAdminAsync(back.Purpose, ct);          // They may have lost the role meanwhile.
var tokens = await slack.ExchangeAsync(code, callback, back.Verifier, ct);
var profile = await slack.DescribeAsync(tokens, ct);
await accounts.ConnectAsync(new(back.Purpose.WorkspaceId, slack.Id, profile, back.Purpose.UserId) { Tokens = tokens }, ct);

var token = await accounts.TokenAsync(accountId, ct); // On a 401: token = await accounts.RenewAsync(token, ct), once.
```

A class for a service extends `OAuthProvider`: its addresses, the client from the app's settings, and `DescribeAsync`. A
key that someone pastes is stored with `Key` instead of `Tokens`, after the app has tried it. The app decides who may
connect, use and remove an account (never an API key or an assistant), shows people the rows of `OutsideAccount`, and calls
`RemoveAsync` for each one of a workspace that is erased. 409 `connect-again` means that a person has to act.

Tokens are encrypted with [the app's secret](#the-apps-secret), with a key for each account, and nothing shows or logs them.

## Posts to a channel

Tells a channel in Slack or Teams, or somebody's own server, what happens: one channel for each owner, which is a workspace, a
project or an agent. People set it up with [the card](browser.md#a-channel-to-post-to).

```csharp
model.AddChannelTables();                           // In OnModelCreating, with a migration.
services.AddChannels<AppDbContext>();               // Needs AddOutbound and AddAppSecret.
services.AddChannelWorker<AppDbContext>();          // Where the other background work runs.
app.MapChannel<TeamChannelAccess>("/api/workspaces/{slug}/channel");

await channels.PostAsync(team.Id, new("post.mention", $"{author} mentioned {name}")
{
    Url = link, Place = "Stories · Studio", Detail = post.Text, Item = new { PostId = post.Id }
}, ct);
await db.SaveChangesAsync(ct);                      // Only what is saved is posted.
```

A summary has `Items`: up to twenty lines, each with its own page and a few words beside it.

`TeamChannelAccess` is the app's `IChannelAccess`: it finds the owner in the route, checks that the person may decide this, and
says which events there are. Call `RemoveAsync` for an owner that is erased.

- A post that fails is tried again for about seventeen hours. Status 410, and 404 from a chat, turns the channel off, and its card
  says why. An owner gets at most 100 posts an hour.
- Slack and Teams get text in which a name or a quote can't mention everybody or hide where a link leads. A server of one's own gets
  `{ type, timestamp, data: { text, url, place, detail, items, item } }`, signed as [Standard Webhooks](https://www.standardwebhooks.com)
  describes. It can get the same post twice, with the same `webhook-id`.
- Addresses have to be public and start with `https://`, unless `Outbound:AllowedHosts` lists the host. They and the secret are
  encrypted, and nobody sees an address again.

## On a phone or computer

Shows a [notification](#formats) on the devices where a person turned that on, also while the app is closed. They do it on the
[notifications page](browser.md#notifications). It goes through the service of their browser's maker (Apple, Google, Microsoft or
Mozilla), which gets the text encrypted and can't read it. Because it is an outside service, an instance has it only with
`Features:push=true`.

```csharp
model.AddPushTables();                              // In OnModelCreating, with a migration.
services.AddPush<AppDbContext>();                   // Needs AddOutbound, AddAppSecret and AddAccounts.
services.AddPushWorker<AppDbContext>();             // Where the other background work runs.
app.MapPush();                                      // /api/push, and "push" among the feature keys of ReadProduct.

await push.PostAsync(sub, item, ct);                // With the NotificationItem that the page shows.
await db.SaveChangesAsync(ct);                      // Only what is saved is sent.
```

Nothing happens for somebody without a device, so the app calls it for every notification that it writes, after it checked what the
person wants to hear about. An app whose entries take shape when they are read does it in a job instead, for the people in
`push.People`. An entry that is posted again with the same `Id` replaces the one on the screen.

- A person has at most ten devices, and hears at most thirty things an hour. An entry that fails is tried again for about half an
  hour, and is dropped when the device was off for a day.
- A device is forgotten when the person stops it, signs out there or deletes their account, when the browser's service says that it
  is gone, and when nobody opened the app on it for thirty days. Signing out of another app, or a session that ends, doesn't stop it.
- The app's key comes from [its secret](#the-apps-secret). After a new secret, devices start again the next time the app is opened.

## Formats

- `Csv.Line(...)`, `Csv.ContentType` and `Csv.ByteOrderMark` write a file that spreadsheets open safely.
- `PublicPage(title, description, url).HeadTags(app)` writes the tags that search engines and link previews read, and
  `SearchFiles` writes `robots.txt` and the sitemap.
- `ShownText.Clean(text, max)` is for a name or title that other people read: one line, one space at a time, and null when part of
  it can't be seen, such as a mark that turns text around or a letter without a shape.
- `NotificationItem` and `NotificationChoice` are what the [notifications page](browser.md#notifications) reads.

## Tests

Apps test against [test-accounts](../packages/platform/test-accounts/README.md), the stand-in for Accounts that comes with
`@jagveerllc/platform`. In xUnit, replace the primary handler of the HTTP client named `accounts` or `outbound`.

Each test starts an app, and a stopped one has to leave the memory, or the run outgrows the build machine. The factory adds
`services.ConfigureHttpClientDefaults(http => http.SetHandlerLifetime(Timeout.InfiniteTimeSpan))`, because an HTTP client's timer
keeps its app for two minutes. A limiter or timer of an app's own belongs to a service, which is disposed with the app, never
to a middleware.
