using System.Net;
using System.Text.Json;
using System.Web;
using Jagveer.Platform.Runtime.Outbound;
using Jagveer.Platform.Runtime.OutsideAccounts;
using Jagveer.Platform.Tests;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;

namespace Jagveer.Platform.Runtime.Tests;

public sealed class OutsideAccountTests : IAsyncLifetime
{
    private const string Callback = TestApp.Url + "/api/outside/notes/callback";

    private readonly Guid _workspace = Guid.NewGuid();
    private readonly Guid _person = Guid.NewGuid();
    private readonly FakeClock _clock = new();
    private readonly FakeHttp _notes;
    private TestApp _app = null!;

    /// <summary>What the service answers to a request for a token.</summary>
    private Func<FakeHttp.Request, HttpResponseMessage> _token = _ => Tokens("access-2", "refresh-2");

    public OutsideAccountTests() => _notes = new FakeHttp(request => request.Line switch
    {
        "POST token" => _token(request),
        "GET me" => FakeHttp.Reply(HttpStatusCode.OK, """{"id":"team-1","name":"Acme"}"""),
        _ => FakeHttp.Reply(HttpStatusCode.OK)
    });

    public async Task InitializeAsync() => _app = await TestApp.StartAsync(
        services =>
        {
            services.AddSingleton<TimeProvider>(_clock);
            services.AddOutbound(new ConfigurationBuilder().Build());
            services.AddHttpClient(OutboundHttp.ClientName).ConfigurePrimaryHttpMessageHandler(() => _notes);
            services.AddOutsideAccounts<TestDb>().AddOAuthProvider<NotesProvider>();
        },
        app =>
        {
            app.MapGet("/api/outside/notes/start", (HttpContext context, OutsideSignIn signIn, NotesProvider notes) =>
                notes.SignInUrl(Callback, signIn.Start(context, notes.Id, Callback, new Purpose(_workspace, _person))));
            app.MapGet("/api/outside/notes/callback", async (HttpContext context, OutsideSignIn signIn, NotesProvider notes, IOutsideAccounts accounts) =>
            {
                if (signIn.Return<Purpose>(context, notes.Id, Callback) is not { } back) return "start again";
                if (back.Code is null) return "nothing connected";
                var tokens = await notes.ExchangeAsync(back.Code, Callback, back.Verifier, context.RequestAborted);
                var profile = await notes.DescribeAsync(tokens, context.RequestAborted);
                var account = await accounts.ConnectAsync(
                    new NewOutsideAccount(back.Purpose.Workspace, notes.Id, profile, back.Purpose.Person) { Tokens = tokens }, context.RequestAborted);
                return account.Name;
            });
        });

    public async Task DisposeAsync() => await _app.DisposeAsync();

    private IOutsideAccounts Accounts => _app.Services.GetRequiredService<IOutsideAccounts>();

    [Fact]
    public async Task SomeoneSignsInAtTheServiceAndTheAppCanUseTheAccount()
    {
        _token = _ => Tokens("access-1", "refresh-1");
        var (page, cookie) = await StartAsync();
        var query = HttpUtility.ParseQueryString(page.Query);
        Assert.Equal("https://notes.example.com/authorize", page.GetLeftPart(UriPartial.Path));
        Assert.Equal(("code", "client", Callback, "read", "S256", "offline"), (query["response_type"], query["client_id"], query["redirect_uri"],
            query["scope"], query["code_challenge_method"], query["access_type"]));

        Assert.Equal("Acme", await ReturnAsync($"code=abc&state={query["state"]}", cookie));
        var sent = HttpUtility.ParseQueryString(Assert.Single(_notes.Requests, request => request.Line == "POST token").Body);
        Assert.Equal(("authorization_code", "abc", Callback, "client", "secret"),
            (sent["grant_type"], sent["code"], sent["redirect_uri"], sent["client_id"], sent["client_secret"]));
        Assert.Equal(43, sent["code_verifier"]!.Length);

        var row = await RowAsync();
        Assert.Equal((_workspace, _person, "notes", "team-1", true), (row.OwnerId, row.ConnectedBy, row.Provider, row.ExternalId, row.SignedIn));
        Assert.True(row.Works(_clock.Now));
        Assert.DoesNotContain("access-1", row.Token + row.RefreshToken);
        Assert.Equal("access-1", (await Accounts.TokenAsync(row.Id, default)).Value);
    }

    [Theory]
    [InlineData("code=abc&state=another", true, 0)]
    [InlineData("code=abc", true, 0)]
    [InlineData("code=abc&state={state}", false, 0)]
    [InlineData("code=abc&state={state}", true, 11)]
    public async Task ASignInEndsOnlyInTheBrowserThatBeganItAndSoon(string answer, bool sameBrowser, int minutes)
    {
        var (page, cookie) = await StartAsync();
        _clock.Now += TimeSpan.FromMinutes(minutes);
        answer = answer.Replace("{state}", HttpUtility.ParseQueryString(page.Query)["state"]);
        Assert.Equal("start again", await ReturnAsync(answer, sameBrowser ? cookie : null));
        Assert.Empty(_notes.Requests);
    }

    [Fact]
    public async Task NothingIsConnectedWhenThePersonDoesNotAgree()
    {
        var (page, cookie) = await StartAsync();
        Assert.Equal("nothing connected", await ReturnAsync($"error=access_denied&state={HttpUtility.ParseQueryString(page.Query)["state"]}", cookie));
        Assert.Empty(_notes.Requests);
    }

    [Fact]
    public async Task TheSignInCookieIsForTheCallbackOnly()
    {
        using var response = await _app.SendAsync("GET /api/outside/notes/start");
        var cookie = Assert.Single(response.Headers.GetValues("Set-Cookie"));
        Assert.StartsWith("connect-notes=", cookie);
        foreach (var part in new[] { "path=/api/outside/notes/callback", "secure", "httponly", "samesite=lax", "max-age=600" }) Assert.Contains(part, cookie);
    }

    [Fact]
    public async Task ATokenThatIsAboutToExpireIsRenewedOnceHoweverManyAsk()
    {
        var id = await ConnectAsync(new OAuthTokens("access-1", "refresh-1", _clock.Now.AddMinutes(4)));
        var tokens = await Task.WhenAll(Enumerable.Range(0, 5).Select(_ => Accounts.TokenAsync(id, default)));
        Assert.All(tokens, token => Assert.Contains(token.Value, new[] { "access-1", "access-2" }));
        Assert.Equal("access-2", (await Accounts.TokenAsync(id, default)).Value);
        Assert.Contains("refresh_token=refresh-1", Assert.Single(_notes.Requests).Body);

        // The refresh token changed too.
        _clock.Now += TimeSpan.FromHours(1);
        _token = _ => Tokens("access-3", null);
        Assert.Equal("access-3", (await Accounts.TokenAsync(id, default)).Value);
        Assert.Contains("refresh_token=refresh-2", _notes.Requests[^1].Body);

        _clock.Now += TimeSpan.FromHours(1);
        await Accounts.TokenAsync(id, default);
        Assert.Contains("refresh_token=refresh-2", _notes.Requests[^1].Body);
    }

    [Fact]
    public async Task ATokenThatLastsAMinuteIsNotRenewedForEveryCall()
    {
        _token = _ => Tokens("access-2", "refresh-2", seconds: 120);
        var id = await ConnectAsync(new OAuthTokens("access-1", "refresh-1", _clock.Now));
        await Accounts.TokenAsync(id, default);
        Assert.Equal("access-2", (await Accounts.TokenAsync(id, default)).Value);
        Assert.Single(_notes.Requests);
    }

    [Fact]
    public async Task AServiceThatIsAwayDoesNotMatterWhileTheTokenWorks()
    {
        _token = _ => FakeHttp.Reply(HttpStatusCode.BadGateway, "<html>");
        var id = await ConnectAsync(new OAuthTokens("access-1", "refresh-1", _clock.Now.AddMinutes(4)));
        Assert.Equal("access-1", (await Accounts.TokenAsync(id, default)).Value);

        _clock.Now += TimeSpan.FromMinutes(5);
        var refusal = await Assert.ThrowsAsync<OAuthRefusedException>(() => Accounts.TokenAsync(id, default));
        Assert.Equal(("Notes answered 502.", false), (refusal.Message, refusal.Ended));

        _token = _ => Tokens("access-2", "refresh-2");
        Assert.Equal("access-2", (await Accounts.TokenAsync(id, default)).Value);
    }

    [Fact]
    public async Task ATokenThatTheServiceRefusesIsRenewedAndThenGivenUp()
    {
        var id = await ConnectAsync(new OAuthTokens("access-1", "refresh-1"));
        var first = await Accounts.TokenAsync(id, default);
        var second = await Accounts.RenewAsync(first, default);
        Assert.Equal("access-2", second.Value);
        Assert.Equal("access-2", (await Accounts.RenewAsync(first, default)).Value); // Another process was slower.
        Assert.Single(_notes.Requests);

        var refusal = await Assert.ThrowsAsync<ConnectAgainException>(() => Accounts.RenewAsync(second, default));
        Assert.Equal(("connect-again", 409, "Acme isn't connected any more. Connect it again."), (refusal.Code, refusal.Status, refusal.Message));
        await Assert.ThrowsAsync<ConnectAgainException>(() => Accounts.TokenAsync(id, default));
        Assert.Single(_notes.Requests);
        Assert.False((await RowAsync()).Works(_clock.Now));

        // Connected again, it is the same account, and works.
        Assert.Equal(id, await ConnectAsync(new OAuthTokens("access-4", "refresh-4")));
        Assert.Equal("access-4", (await Accounts.TokenAsync(id, default)).Value);
    }

    [Theory]
    [InlineData(HttpStatusCode.OK, """{"error":"invalid_grant"}""")]
    [InlineData(HttpStatusCode.BadRequest, """{"object":"error","status":400,"code":"invalid_grant","message":"No such token."}""")]
    public async Task AccessThatWasEndedAtTheServiceHasToBeConnectedAgain(HttpStatusCode status, string answer)
    {
        _token = _ => FakeHttp.Reply(status, answer);
        var id = await ConnectAsync(new OAuthTokens("access-1", "refresh-1", _clock.Now.AddMinutes(4)));
        await Assert.ThrowsAsync<ConnectAgainException>(() => Accounts.TokenAsync(id, default));
        Assert.Equal(_clock.Now, (await RowAsync()).RefusedAt);
    }

    [Fact]
    public async Task APastedKeyIsNeverRenewedOrGivenBack()
    {
        var id = await ConnectAsync(null, key: "pasted", keyExpiresAt: _clock.Now.AddDays(1));
        Assert.Equal("pasted", (await Accounts.TokenAsync(id, default)).Value);
        _clock.Now += TimeSpan.FromDays(1);
        await Assert.ThrowsAsync<ConnectAgainException>(() => Accounts.TokenAsync(id, default));

        await Accounts.RemoveAsync(id, default);
        Assert.Empty(_notes.Requests);
        Assert.Equal("connect-again", (await Assert.ThrowsAsync<ConnectAgainException>(() => Accounts.TokenAsync(id, default))).Code);
    }

    [Fact]
    public async Task ARemovedAccountIsGivenBackByTheLastOwnerThatUsedIt()
    {
        var here = await ConnectAsync(new OAuthTokens("access-1", "refresh-1"));
        var there = await ConnectAsync(new OAuthTokens("access-9", "refresh-9"), owner: Guid.NewGuid());
        var pasted = await ConnectAsync(null, key: "pasted", owner: Guid.NewGuid());
        await Accounts.RemoveAsync(here, default);
        Assert.Empty(_notes.Requests);

        await Accounts.RemoveAsync(there, default);
        var request = Assert.Single(_notes.Requests);
        Assert.Equal("POST revoke", request.Line);
        Assert.Contains("token=refresh-9", request.Body);
        Assert.Equal(pasted, (await _app.UseDbAsync(db => db.Set<OutsideAccount>().SingleAsync())).Id);
    }

    [Fact]
    public async Task AnAccountThatTakesTheOldOnesPlaceKeepsItsId()
    {
        var id = await ConnectAsync(new OAuthTokens("access-1", "refresh-1"));
        Assert.NotEqual(id, await ConnectAsync(new OAuthTokens("access-3", "refresh-3"), profile: new("team-3", "Third")));
        Assert.Equal(id, await ConnectAsync(new OAuthTokens("access-2", "refresh-2"), profile: new("team-2", "Second", """{"plan":"free"}"""), replaces: id));
        Assert.Equal("access-2", (await Accounts.TokenAsync(id, default)).Value);
        Assert.Contains("token=refresh-1", Assert.Single(_notes.Requests).Body);
    }

    [Fact]
    public async Task ATokenInAnotherRowCanNotBeRead()
    {
        var id = await ConnectAsync(new OAuthTokens("access-1", null));
        var other = await ConnectAsync(new OAuthTokens("access-2", null), owner: Guid.NewGuid());
        await _app.UseDbAsync(async db =>
        {
            (await db.Set<OutsideAccount>().SingleAsync(x => x.Id == id)).Token = (await db.Set<OutsideAccount>().SingleAsync(x => x.Id == other)).Token;
            return await db.SaveChangesAsync();
        });
        await Assert.ThrowsAsync<ConnectAgainException>(() => Accounts.TokenAsync(id, default));
    }

    [Fact]
    public void PrintingATokenDoesNotShowIt()
    {
        Assert.DoesNotContain("hidden", new OAuthTokens("hidden", "hidden").ToString());
        Assert.DoesNotContain("hidden", new OutsideToken(Guid.NewGuid(), "hidden").ToString());
    }

    private static HttpResponseMessage Tokens(string access, string? refresh, int seconds = 3600) => FakeHttp.Reply(HttpStatusCode.OK,
        JsonSerializer.Serialize(new { access_token = access, refresh_token = refresh, expires_in = seconds, scope = "read" }));

    private async Task<(Uri Page, string Cookie)> StartAsync()
    {
        using var response = await _app.SendAsync("GET /api/outside/notes/start");
        return (new Uri(await response.Content.ReadAsStringAsync()), response.Headers.GetValues("Set-Cookie").Single().Split(';')[0]);
    }

    private async Task<string> ReturnAsync(string query, string? cookie)
    {
        var context = await _app.Server.SendAsync(request =>
        {
            request.Request.Path = "/api/outside/notes/callback";
            request.Request.QueryString = new QueryString("?" + query);
            if (cookie is not null) request.Request.Headers.Cookie = cookie;
        });
        return await new StreamReader(context.Response.Body).ReadToEndAsync();
    }

    private async Task<Guid> ConnectAsync(OAuthTokens? tokens, string? key = null, DateTimeOffset? keyExpiresAt = null, Guid? owner = null,
        OutsideProfile? profile = null, Guid? replaces = null) =>
        (await Accounts.ConnectAsync(new NewOutsideAccount(owner ?? _workspace, "notes", profile ?? new("team-1", "Acme"), _person)
        {
            Tokens = tokens, Key = key, KeyExpiresAt = keyExpiresAt, Replaces = replaces
        }, default)).Id;

    private Task<OutsideAccount> RowAsync() => _app.UseDbAsync(db => db.Set<OutsideAccount>().SingleAsync());

    private sealed record Purpose(Guid Workspace, Guid Person);

    private sealed class NotesProvider(OutboundHttp http, TimeProvider clock) : OAuthProvider(http, clock)
    {
        public override string Id => "notes";
        public override string Name => "Notes";
        protected override string ClientId => "client";
        protected override string ClientSecret => "secret";
        protected override string AuthorizeUrl => "https://notes.example.com/authorize";
        protected override string TokenUrl => "https://notes.example.com/token";
        protected override string RevokeUrl => "https://notes.example.com/revoke";
        protected override string Scopes => "read";
        protected override IEnumerable<KeyValuePair<string, string>> AuthorizeParameters => [new("access_type", "offline")];

        public override async Task<OutsideProfile> DescribeAsync(OAuthTokens tokens, CancellationToken ct)
        {
            var response = await Http.SendAsync(new OutboundRequest("https://notes.example.com/me")
            {
                Headers = [new("Authorization", "Bearer " + tokens.AccessToken)]
            }, ct);
            var me = JsonSerializer.Deserialize<JsonElement>(response.Body);
            return new OutsideProfile(Text(me, "id")!, Text(me, "name")!);
        }
    }
}
