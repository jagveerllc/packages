using System.Net;
using System.Text.Json;
using System.Text.Json.Nodes;
using Jagveer.Platform.Contracts.Accounts;
using static Jagveer.Platform.Accounts.Client.Tests.Support;

namespace Jagveer.Platform.Accounts.Client.Tests;

/// <summary><c>contracts/accounts-service-v1.json</c> holds one exchange per call. The stand-in for Accounts answers the same.</summary>
public sealed class ExampleTests
{
    private const string Mcp = "https://app.example.org/mcp";
    private const string Sample = "sample-6f650196fd384410bbde0a277a426dc6";
    private static readonly CancellationToken Ct = CancellationToken.None;

    private static readonly Dictionary<string, Func<AccountsTransport, Task>> Calls = new()
    {
        ["reserve"] = async accounts => Assert.Equal("hold_7",
            (await Usage(accounts).ReserveAsync("ws_lab", "example-user", "ai_tokens", 42, "answer-7", Ct)).ReservationId),
        ["commit"] = async accounts => Assert.Equal(ChargeOutcome.Charged, await Usage(accounts).CommitAsync("hold_7", 37, Ct)),
        ["extend"] = async accounts => Assert.Equal(15, (await Usage(accounts).ExtendAsync("hold_7", 15, Ct))!.Value.Minute),
        ["release"] = accounts => Usage(accounts).ReleaseAsync("hold_7", Ct),
        ["access"] = async accounts => Assert.True(await new CommerceClient(accounts, Product).HasAccessAsync("studio", "example-user", Ct)),
        ["offers"] = async accounts => Assert.Equal(
            [new CommerceOffer("studio", "Studio", "sale", 1500, "usd"), new CommerceOffer("studio", "Studio, each month", "monthly", 300, "usd")],
            await new CommerceClient(accounts, Product).ReadOffersAsync(Ct)),
        ["purchases"] = async accounts => Assert.Equal([Sample], await new CommerceClient(accounts, Product).ReadPurchasesAsync("example-user", Ct)),
        ["listing"] = async accounts =>
        {
            var listing = await new CommerceClient(accounts, Product).ReadListingAsync(new(Sample, "sale", "example-owner", "ws_lab", "v7"), Ct);
            Assert.Equal(("new", SellerStep.Ready, new CreatorPolicy(1000, 99, 19999, 1000, 21, 14, 1)), (listing.State, listing.Seller, listing.Policy));
        },
        ["offer"] = async accounts =>
        {
            var listing = await new CommerceClient(accounts, Product).ChangeListingAsync(new(Sample, "sale", "example-owner", "ws_lab", "v7")
            {
                Action = "offer", Label = "Tide model", ArtifactType = "model", Amount = 499, Rating = "general", PolicyRevision = 1
            }, Ct);
            Assert.Equal(("pending", 1, 499, 50), (listing.State, listing.Revision, listing.Amount, listing.Fee));
        },
        ["withdraw"] = accounts => new CommerceClient(accounts, Product).WithdrawAsync(
            Sample, "v7", Guid.Parse("5f0c2f6e-7f0b-4b0e-9c39-3d8f1b1f6d11"), Ct),
        ["quote"] = async accounts =>
        {
            var quote = await new CommerceClient(accounts, Product).QuoteAsync(Sample, "v7", "example-user", Ct);
            Assert.False(quote.Granted || quote.Own);
            var offer = Assert.Single(quote.Offers);
            Assert.Equal(("sale", "Tide model", 499, "model"), (offer.Kind, offer.Label, offer.Amount, offer.ArtifactType));
        },
        ["sales"] = async accounts =>
        {
            var sales = Assert.Single(await new CommerceClient(accounts, Product).ReadSalesAsync(Sample, "example-owner", "ws_lab", 30, Ct));
            Assert.Equal((new CommerceTotal(1, 0, 499, 449), new CommerceTotal(3, 1, 1497, 898)), (sales.Period, sales.AllTime));
        },
        ["states"] = async accounts =>
        {
            var states = await new WorkspaceClient(accounts, Product).ReadStatesAsync(["ws_lab", "ws_other"], Ct);
            Assert.Equal(7, Assert.Single(states.Workspaces).V);
            Assert.Equal("ws_other", Assert.Single(states.Missing));
        },
        ["workspaces"] = async accounts => Assert.StartsWith("[{\"id\":\"ws_lab\"",
            await new WorkspaceClient(accounts, Product).ReadWorkspacesAsync("example-user", Ct), StringComparison.Ordinal),
        ["deletions"] = async accounts =>
        {
            var page = await new FeedClient(accounts).ReadAccountDeletionsAsync(7, Ct);
            Assert.Equal((8, "example-deleted"), (page.Position, Assert.Single(page.Events).Sub));
        },
        ["decisions"] = async accounts =>
        {
            var page = await new FeedClient(accounts).ReadReportDecisionsAsync(40, Ct);
            Assert.Equal(42, page.Position);
            Assert.Equal([("post-1", null, true), ("ws_lab", "example-user", false)], page.Events.Select(e => (e.ItemId, e.Sub, e.Hidden)));
        },
        ["know"] = async accounts =>
        {
            var ada = Assert.Single(await new ProfileClient(accounts).KnowAsync(["ws_ada", "ws_gone"], Ct));
            Assert.Equal(("ada", "example-user", "pic_1", false), (ada.Handle, ada.Sub, ada.Picture, ada.Hidden));
            Assert.Equal(["ada-l", "https://ada.example"], ada.OldHandles.Concat(ada.Links));
        },
        ["changes"] = async accounts =>
        {
            var page = await new FeedClient(accounts).ReadProfileChangesAsync(70, Ct);
            Assert.Equal(83, page.Position);
            Assert.Equal("helper", Assert.IsType<ProfileChanged>(page.Events[0]).Card!.Handle);
            Assert.Equal(new RelationChanged(72, "ws_ada", "follow", "ws_lab", new DateTimeOffset(2030, 1, 1, 0, 0, 0, TimeSpan.Zero)), page.Events[1]);
            Assert.Equal(new RelationChanged(75, "ws_lab", "block", "ws_ada", null), page.Events[2]);
            Assert.Equal(new ProfileChanged(80, "ws_gone", null), page.Events[3]);
        },
        ["follow"] = accounts => new ProfileClient(accounts).SetFollowAsync("ws_ada", "ws_lab", true, Ct),
        ["unfollow"] = accounts => new ProfileClient(accounts).SetFollowAsync("ws_ada", "ws_lab", false, Ct),
        ["block"] = accounts => new ProfileClient(accounts).SetBlockAsync("ws_ada", "agt_1", true, Ct),
        ["unblock"] = accounts => new ProfileClient(accounts).SetBlockAsync("ws_ada", "agt_1", false, Ct),
        ["settings"] = async accounts =>
        {
            var settings = await new SettingsClient(accounts, Product).ReadAsync("example-user", Ct);
            Assert.Equal(("dark", 2), (settings["theme"].GetString(), settings["stories.hidden"].GetArrayLength()));
        },
        ["setting"] = accounts => new SettingsClient(accounts, Product).SetAsync(
            "example-user", "stories.hidden", JsonSerializer.SerializeToElement(new[] { "poem", "game" }), Ct),
        ["report"] = accounts => new ReportClient(accounts).SendAsync(new Report("example-user", "spam", "The same advert everywhere.",
            new ReportedItem("post", "post-1", "3", "https://app.example.org/posts/post-1")
            {
                Author = new ReportedAuthor(Sub: "example-author"), Title = "Buy now", Text = "Cheap watches.",
                Images = [new ReportedImage("image/webp", [1, 2, 3])]
            }), Ct),
        ["bug-reports"] = async accounts => Assert.True(await new BugReportClient(accounts).IsOpenAsync(Ct)),
        ["bug-report"] = accounts => new BugReportClient(accounts).SendAsync(
            new BugReport("example-user", "The list is empty after I add a paper.", "/w/lab/papers", "1.4.0")
            {
                Browser = "Mozilla/5.0 (X11; Linux x86_64) Chrome/140.0", Window = "1280 × 800, 2x", Language = "de",
                Screenshot = [0xFF, 0xD8, 0xFF, 0xE0], Log = "12:03:04.123 error  GET /api/papers failed 500"
            }, Ct),
        ["email"] = async accounts => Assert.True(await new EmailClient(accounts, Product).SendAsync(
            new AppEmail("example-user", EmailKind.Activity, "Bob replied to you", "comment-812")
            {
                Intro = "Bob wrote:\nLooks good.",
                Items = [new EmailItem("Launch plan", "2 new comments", "https://app.example.org/d/1")],
                Action = new EmailAction("Open the document", "https://app.example.org/d/1#c2")
            }, Ct)),
        ["invitation"] = async accounts => Assert.True(await new EmailClient(accounts, Product).InviteAsync(
            new AppInvitation("example-user", "guest@example.com", "Launch plan", "https://app.example.org/shared/1", "share-77-1"), Ct)),
        ["recipients"] = async accounts =>
        {
            var people = new List<string>();
            await foreach (var sub in new EmailClient(accounts, Product).DigestRecipientsAsync(DigestPeriod.Weekly, Ct)) people.Add(sub);
            Assert.Equal(["example-user"], people);
        },
        ["connection"] = async accounts =>
        {
            var found = await new ConnectionClient(accounts, Product, new FakeClock()).FindAsync("jgmcp_" + new string('A', 43), Mcp, Ct);
            Assert.Equal(("connection_1", "example-user", "client_1", "Example assistant"),
                (found!.Id, found.AccountSub, found.ClientId, found.ClientName));
            Assert.Contains("lab.write", found.Permissions);
            Assert.Equal("ws_lab", found.Workspace.GetProperty("id").GetString());
        }
    };

    private static readonly JsonObject Examples =
        JsonNode.Parse(File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "fixtures", "accounts-service-v1.json")))!.AsObject();

    public static TheoryData<string> Names() => [.. Examples.Select(example => example.Key).Union(Calls.Keys)];

    [Theory]
    [MemberData(nameof(Names))]
    public async Task EachCallMatchesItsExample(string name)
    {
        var example = Examples[name]!;
        var http = new FakeHttp(_ => example["answer"] is { } answer
            ? FakeHttp.Reply((HttpStatusCode)(int)example["status"]!, answer.ToJsonString())
            : new HttpResponseMessage((HttpStatusCode)(int)example["status"]!));

        await Calls[name](http.Transport());

        var request = Assert.Single(http.Requests);
        Assert.Equal((string?)example["request"], request.Line);
        if (example["body"] is { } body)
            Assert.True(JsonNode.DeepEquals(body, JsonNode.Parse(request.Body)), $"{name} sent {request.Body}");
        else Assert.Equal("", request.Body);
    }

    private static UsageClient Usage(AccountsTransport accounts) => new(accounts, Product, new FakeClock());
}
