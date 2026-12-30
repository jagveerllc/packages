using System.Net;
using System.Text.Json;
using System.Text.Json.Nodes;
using Jagveer.Platform.Contracts.Accounts;
using Jagveer.Platform.Contracts.Problems;
using static Jagveer.Platform.Accounts.Client.Tests.Support;

namespace Jagveer.Platform.Accounts.Client.Tests;

/// <summary>Answers that decide who gets in and what is deleted: one that isn't exactly right counts as none.</summary>
public sealed class AnswerTests
{
    private const string Mcp = "https://app.example.org/mcp";
    private static readonly string Token = "jgmcp_" + new string('A', 43);
    private static readonly CancellationToken Ct = CancellationToken.None;

    private static FakeHttp Ok(string json) => new(HttpStatusCode.OK, json);

    [Fact]
    public async Task NegativeFeedCursorsAreRefusedLocally()
    {
        var feed = new FeedClient(Ok("{}").Transport());
        await Assert.ThrowsAsync<ArgumentOutOfRangeException>(() => feed.ReadAccountDeletionsAsync(-1, Ct));
        await Assert.ThrowsAsync<ArgumentOutOfRangeException>(() => feed.ReadReportDecisionsAsync(-1, Ct));
        await Assert.ThrowsAsync<ArgumentOutOfRangeException>(() => feed.ReadProfileChangesAsync(-1, Ct));
    }

    [Theory]
    [InlineData("""{"workspaces":[{"workspaceId":"one","deleted":true},{"workspaceId":"one","deleted":false}]}""")]
    [InlineData("""{"workspaces":[{"workspaceId":"one","deleted":true}],"missing":["one"]}""")]
    [InlineData("""{"workspaces":[],"missing":["one","one"]}""")]
    [InlineData("""{"workspaces":[],"missing":[]}""")]
    [InlineData("""{"workspaces":[{"workspaceId":"other","deleted":true}]}""")]
    [InlineData("""{"workspaces":[{"workspaceId":"one","deleted":true},{"workspaceId":"other","deleted":true}]}""")]
    [InlineData("""{"workspaces":[{"workspaceId":"one","deleted":true,"v":"4"}]}""")]
    [InlineData("null")]
    [InlineData("<html></html>")]
    public async Task WorkspaceStatesAnswerEachQuestionOnce(string json) =>
        await Assert.ThrowsAsync<AccountsUnavailableException>(() => new WorkspaceClient(Ok(json).Transport(), Product).ReadStatesAsync(["one"], Ct));

    [Theory]
    [InlineData(200, """{"sub":"other","workspaces":[]}""")]
    [InlineData(200, """{"sub":"someone"}""")]
    [InlineData(200, """{"sub":"someone","workspaces":{}}""")]
    [InlineData(404, "")]
    [InlineData(403, """{"code":"product-mismatch"}""")]
    [InlineData(500, "")]
    public async Task WithoutAClearAnswerNobodyLosesTheirWorkspaces(int status, string json) =>
        await Assert.ThrowsAsync<AccountsUnavailableException>(() =>
            new WorkspaceClient(new FakeHttp((HttpStatusCode)status, json).Transport(), Product).ReadWorkspacesAsync("someone", Ct));

    [Fact]
    public async Task APersonAccountsDoesNotKnowHasNone() => Assert.Null(await new WorkspaceClient(
        new FakeHttp(HttpStatusCode.NotFound, """{"code":"account-not-found"}""").Transport(), Product).ReadWorkspacesAsync("someone", Ct));

    [Theory]
    [InlineData("""{"events":[]}""")]
    [InlineData("""{"events":[],"nextCursor":5}""")]
    [InlineData("""{"events":[{"id":5,"kind":"other","sub":"a","deletedAt":"2000-01-01T00:00:00Z"}],"nextCursor":5}""")]
    [InlineData("""{"events":[{"id":5,"kind":"account_deleted","sub":"","deletedAt":"2000-01-01T00:00:00Z"}],"nextCursor":5}""")]
    [InlineData("""{"events":[{"id":5,"kind":"account_deleted","sub":"a"}],"nextCursor":5}""")]
    [InlineData("""{"events":[{"id":4,"kind":"account_deleted","sub":"a","deletedAt":"2000-01-01T00:00:00Z"}],"nextCursor":4}""")]
    public async Task ABrokenPageOfDeletionsIsNotRead(string json) =>
        await Assert.ThrowsAsync<AccountsUnavailableException>(() => new FeedClient(Ok(json).Transport()).ReadAccountDeletionsAsync(4, Ct));

    [Theory]
    [InlineData("""{"events":[{"id":5,"kind":"post","itemId":"a","decidedAt":"2000-01-01T00:00:00Z"}],"nextCursor":5}""")]
    [InlineData("""{"events":[{"id":5,"kind":"post","hidden":true,"decidedAt":"2000-01-01T00:00:00Z"}],"nextCursor":5}""")]
    public async Task ABrokenPageOfDecisionsIsNotRead(string json) =>
        await Assert.ThrowsAsync<AccountsUnavailableException>(() => new FeedClient(Ok(json).Transport()).ReadReportDecisionsAsync(4, Ct));

    [Theory]
    [InlineData("""{"id":5,"kind":"profile","profileId":"a"}""")] // Leaving the profile out isn't the same as deleting it.
    [InlineData("""{"id":5,"kind":"profile","profileId":"b","profile":CARD}""")]
    [InlineData("""{"id":5,"kind":"mute","profileId":"a","targetId":"b","on":true,"since":"2000-01-01T00:00:00Z","profile":null}""")]
    [InlineData("""{"id":5,"kind":"follow","profileId":"a","targetId":"b","on":true,"profile":null}""")]
    [InlineData("""{"id":5,"kind":"follow","profileId":"a","on":false,"profile":null}""")]
    [InlineData("""{"id":5,"kind":"profile","profileId":"a","profile":CARD}""", "\"ada\"", "\"../ada\"")]
    [InlineData("""{"id":5,"kind":"profile","profileId":"a","profile":CARD}""", "https://", "javascript:")]
    [InlineData("""{"id":5,"kind":"profile","profileId":"a","profile":CARD}""", "\"hidden\":false", "\"hidden\":null")]
    public async Task ABrokenPageOfProfilesIsNotRead(string change, string part = "\0", string value = "")
    {
        const string card = """{"id":"a","kind":"person","sub":"s","handle":"ada","oldHandles":[],"links":["https://ada.example"],"hidden":false}""";
        FeedClient Feed(string json) => new(Ok("""{"events":[ONE],"nextCursor":5}""".Replace("ONE", json, StringComparison.Ordinal)).Transport());

        await Assert.ThrowsAsync<AccountsUnavailableException>(() =>
            Feed(change.Replace("CARD", card.Replace(part, value, StringComparison.Ordinal), StringComparison.Ordinal)).ReadProfileChangesAsync(4, Ct));
        Assert.Single((await Feed("""{"id":5,"kind":"profile","profileId":"a","profile":CARD}""".Replace("CARD", card, StringComparison.Ordinal))
            .ReadProfileChangesAsync(4, Ct)).Events);
    }

    [Theory]
    [InlineData(4, false)] // Before the last event.
    [InlineData(9, true)]
    public async Task ThePositionInTheListOfProfilesRunsAhead(int next, bool fine)
    {
        var feed = new FeedClient(Ok("""{"events":[{"id":5,"kind":"follow","profileId":"a","targetId":"b","on":false,"profile":null}],"nextCursor":NEXT}"""
            .Replace("NEXT", $"{next}", StringComparison.Ordinal)).Transport());
        if (fine) Assert.Equal(next, (await feed.ReadProfileChangesAsync(4, Ct)).Position);
        else await Assert.ThrowsAsync<AccountsUnavailableException>(() => feed.ReadProfileChangesAsync(4, Ct));
    }

    [Theory]
    [InlineData("{}")]
    [InlineData("""{"profiles":[null]}""")]
    [InlineData("""{"profiles":[{"id":"b","kind":"team","handle":"lab","oldHandles":[],"links":[],"hidden":false}]}""")] // Nobody asked.
    public async Task UnreadableProfilesAreNoAnswer(string json) =>
        await Assert.ThrowsAsync<AccountsUnavailableException>(() => new ProfileClient(Ok(json).Transport()).KnowAsync(["a"], Ct));

    [Fact]
    public async Task ManyProfilesAreAskedForInParts()
    {
        var http = Ok("""{"profiles":[]}""");
        await new ProfileClient(http.Transport()).KnowAsync([.. Enumerable.Range(0, 101).Select(i => $"ws_{i}")], Ct);
        Assert.Equal("""{"ids":["ws_100"]}""", http.Requests[1].Body);
    }

    [Fact]
    public async Task APictureIsBytesOrNothing()
    {
        Assert.Equal("{}"u8.ToArray(), await new ProfileClient(Ok("{}").Transport()).ReadPictureAsync("pic_1", Ct));
        Assert.Null(await new ProfileClient(new FakeHttp(HttpStatusCode.NotFound).Transport()).ReadPictureAsync("pic_1", Ct));
    }

    [Theory]
    [InlineData("{}")]
    [InlineData("""{"granted":false,"granted":true}""")]
    [InlineData("""{"granted":1}""")]
    public async Task AnUnreadableDecisionNeverUnlocks(string json) =>
        await Assert.ThrowsAsync<AccountsUnavailableException>(() => new CommerceClient(Ok(json).Transport(), Product).HasAccessAsync("studio", "someone", Ct));

    private const string Sold = "sample-6f650196fd384410bbde0a277a426dc6";

    private static string Listing(string state = "pending", int revision = 1) => $$"""
        {"id":"{{(state == "new" ? "" : "listing-0d1c5a3a4d0b4c61a4cf3ad2b0e6b0a1")}}","product":"lab-east","resource":"{{Sold}}","kind":"sale","state":"{{state}}",
        "label":"Tide model","amount":499,"currency":"usd","revision":{{revision}},"version":"v7","fee":50,
        "policy":{"basisPoints":1000,"minimumCents":99,"maximumCents":19999,"payoutCents":1000,"holdDays":21,"refundDays":14,"revision":1}
        }
        """;

    [Fact]
    public async Task AnUnreadableListingIsNoAnswer()
    {
        Task<CommerceListing> Read(string json) =>
            new CommerceClient(Ok(json).Transport(), Product).ReadListingAsync(new(Sold, "sale", "owner", "ws", "v7"), Ct);

        Assert.Equal("pending", (await Read(Listing())).State);
        Assert.Equal("new", (await Read(Listing("new", 0))).State);
        foreach (var json in new[]
        {
            "{}", Listing("new", 1), Listing("pending", 0), Listing(""), Listing().Replace("lab-east", "lab-west", StringComparison.Ordinal),
            Listing().Replace("\"sale\"", "\"tip\"", StringComparison.Ordinal), Listing().Replace("listing-0", "listing-", StringComparison.Ordinal),
            Listing().Replace("\"policy\":{", "\"other\":{", StringComparison.Ordinal)
        })
            await Assert.ThrowsAsync<AccountsUnavailableException>(() => Read(json));
    }

    [Fact]
    public async Task AQuestionAboutAListingChangesNothing()
    {
        var http = Ok(Listing());
        await new CommerceClient(http.Transport(), Product).ReadListingAsync(new(Sold, "sale", "owner", "ws", "v7") { Product = "other", Action = "offer" }, Ct);
        var asked = Assert.Single(http.Requests);
        Assert.Equal("POST v1/commerce/listings/status", asked.Line);
        Assert.Equal($$"""{"resource":"{{Sold}}","kind":"sale","accountSub":"owner","workspaceId":"ws","version":"v7","product":"lab-east","revision":0}""", asked.Body);
    }

    private static string Offer(string kind = "sale", string change = "\0", string value = "") => $$"""
        {"id":"listing-0d1c5a3a4d0b4c61a4cf3ad2b0e6b0a1","label":"Tide model","product":"lab-east","resource":"{{Sold}}","kind":"{{kind}}",
        "amount":499,"currency":"usd","revision":1,"fee":50}
        """.Replace(change, value, StringComparison.Ordinal);

    [Fact]
    public async Task AnUnreadablePriceIsNoAnswer()
    {
        Task<CommerceQuote> Ask(string json) => new CommerceClient(Ok(json).Transport(), Product).QuoteAsync(Sold, "v7", null, Ct);
        static string Quote(params string[] offers) => $$"""{"granted":false,"own":false,"offers":[{{string.Join(',', offers)}}]}""";

        Assert.Equal(["sale", "tip"], (await Ask(Quote(Offer(), Offer("tip")))).Offers.Select(offer => offer.Kind));
        Assert.Empty((await Ask(Quote())).Offers);
        foreach (var json in new[]
        {
            "{}", """{"offers":[]}""", """{"granted":true}""", Quote("null"), Quote(Offer(), Offer()), Quote(Offer("monthly")),
            Quote(Offer(change: "lab-east", value: "lab-west")), Quote(Offer(change: Sold, value: "other")), Quote(Offer(change: "499", value: "0")),
            Quote(Offer(change: "usd", value: "zzz")), Quote(Offer(change: "listing-", value: ""))
        })
            await Assert.ThrowsAsync<AccountsUnavailableException>(() => Ask(json));
    }

    [Fact]
    public async Task UnreadableSalesAreNoAnswer()
    {
        foreach (var json in new[] { "{}", """{"sales":[null]}""", """{"sales":[{"kind":"sale","currency":"usd","period":{"count":1}}]}""" })
            await Assert.ThrowsAsync<AccountsUnavailableException>(() =>
                new CommerceClient(Ok(json).Transport(), Product).ReadSalesAsync(Sold, "owner", "ws", 30, Ct));
        foreach (var json in new[] { "{}", """{"withdrawn":false}""" })
            await Assert.ThrowsAsync<AccountsUnavailableException>(() =>
                new CommerceClient(Ok(json).Transport(), Product).WithdrawAsync(Sold, "v7", Guid.NewGuid(), Ct));
    }

    [Theory]
    [InlineData("{}")]
    [InlineData("""{"resources":[""]}""")]
    [InlineData("""{"resources":[null]}""")]
    public async Task UnreadablePurchasesAreNoAnswer(string json) =>
        await Assert.ThrowsAsync<AccountsUnavailableException>(() => new CommerceClient(Ok(json).Transport(), Product).ReadPurchasesAsync("someone", Ct));

    [Fact]
    public async Task NobodyBoughtAnythingWhereNothingIsSold() =>
        Assert.Empty(await new CommerceClient(new FakeHttp(HttpStatusCode.NotFound).Transport(), Product).ReadPurchasesAsync("someone", Ct));

    [Fact]
    public async Task EveryPageOfRecipientsIsRead()
    {
        var http = new FakeHttp(request => FakeHttp.Reply(HttpStatusCode.OK, request.Line.Contains("after=", StringComparison.Ordinal)
            ? """{"recipients":["b"],"nextCursor":null}"""
            : """{"recipients":["a"],"nextCursor":"next page"}"""));
        var people = new List<string>();
        await foreach (var sub in new EmailClient(http.Transport(), Product).DigestRecipientsAsync(DigestPeriod.Daily, Ct)) people.Add(sub);
        Assert.Equal(["a", "b"], people);
        Assert.EndsWith("&period=daily&after=next%20page", http.Requests[1].Line, StringComparison.Ordinal);
    }

    [Fact]
    public async Task AnInvitationIsSentOrNotAndTooManyAreRefusedInWords()
    {
        var invitation = new AppInvitation("someone", "guest@example.com", "Two\nlines", "https://app.example.org/shared/1", "share-1");
        var http = Ok("""{"status":"skipped","reason":"turned-off"}""");
        Assert.False(await new EmailClient(http.Transport(), Product).InviteAsync(invitation, Ct));
        Assert.Equal("Two lines", (string?)JsonNode.Parse(Assert.Single(http.Requests).Body)!["title"]);

        var refused = new FakeHttp(_ => FakeHttp.Reply(HttpStatusCode.TooManyRequests,
            """{"code":"too-many-invitations","title":"Too many requests","detail":"Try again tomorrow."}"""));
        var problem = await Assert.ThrowsAsync<ProblemException>(() => new EmailClient(refused.Transport(), Product).InviteAsync(invitation, Ct));
        Assert.Equal((429, "Try again tomorrow."), (problem.Status, problem.Message));
    }

    [Fact]
    public async Task AnEmailThatIsSkippedIsNotAnError() => Assert.False(await new EmailClient(
        new FakeHttp(HttpStatusCode.Accepted, """{"status":"skipped","reason":"turned-off"}""").Transport(), Product)
        .SendAsync(new AppEmail("someone", EmailKind.Digest, "This week", "digest-1"), Ct));

    [Fact]
    public async Task AnEmailThatIsTooLongIsCut()
    {
        var http = new FakeHttp(HttpStatusCode.Accepted, """{"status":"queued"}""");
        await new EmailClient(http.Transport(), Product).SendAsync(new AppEmail("someone", EmailKind.Digest, "Two\nlines", "digest-1")
        {
            Intro = new string('a', 2000),
            Items = [.. Enumerable.Repeat(new EmailItem(new string('b', 198) + "😀c", new string('d', 1001)), 51)],
            Action = new EmailAction("Open", "https://app.example.org")
        }, Ct);
        var sent = JsonDocument.Parse(http.Requests.Single().Body).RootElement;
        Assert.Equal("Two lines", sent.GetProperty("subject").GetString());
        Assert.Equal(new string('a', 2000), sent.GetProperty("intro").GetString());
        var items = sent.GetProperty("items");
        Assert.Equal(50, items.GetArrayLength());
        Assert.Equal((new string('b', 198) + "…", new string('d', 999) + "…"),
            (items[0].GetProperty("title").GetString(), items[0].GetProperty("text").GetString()));
    }

    private static string Active(string change = "", string value = "") => """
        {"active":true,"sub":"someone","aud":"https://app.example.org/mcp","exp":4102444800,"client_id":"client","connection_id":"one","workspace":{"id":"ws"}}
        """.Replace(change.Length == 0 ? "\0" : change, value, StringComparison.Ordinal);

    [Fact]
    public async Task AConnectionOpensOnlyWhatItWasMadeFor()
    {
        async Task<Connection?> Find(string json, string? token = null) =>
            await new ConnectionClient(Ok(json).Transport(), Product, new FakeClock()).FindAsync(token ?? Token, Mcp, Ct);

        Assert.NotNull(await Find(Active()));
        Assert.Null(await Find(Active(), "jgmcp_short"));
        Assert.Null(await Find("""{"active":false}"""));
        Assert.Null(await Find(Active("4102444800", "100")));
        foreach (var json in new[] { "{}", Active("app.example.org", "other.example.org"), Active("\"sub\":\"someone\",", ""), Active("{\"id\":\"ws\"}", "null") })
            await Assert.ThrowsAsync<AccountsUnavailableException>(() => Find(json));
    }

    [Fact]
    public async Task AConnectionFoundByItsIdBelongsToThePersonWhoIsSignedIn()
    {
        var http = Ok(Active());
        var connections = new ConnectionClient(http.Transport(), Product, new FakeClock());
        Assert.NotNull(await connections.FindAsync("one", "someone", Mcp, Ct));
        Assert.Equal("""{"product":"lab-east","resource":"https://app.example.org/mcp","connectionId":"one","sub":"someone"}""", http.Requests[0].Body);
        Assert.Null(await connections.FindAsync("one", "someone else", Mcp, Ct));
        Assert.Null(await connections.FindAsync("two", "someone", Mcp, Ct));
    }
}
