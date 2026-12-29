using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using System.Text.Json.Nodes;
using Jagveer.Platform.Contracts.Accounts;
using Jagveer.Platform.Contracts.Problems;
using Jagveer.Platform.Runtime.Accounts;
using Jagveer.Platform.Runtime.Handlers;
using Jagveer.Platform.Runtime.Profiles;
using Jagveer.Platform.Runtime.Reports;
using Jagveer.Platform.Runtime.SignIn;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Routing;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;

namespace Jagveer.Platform.Runtime.Tests;

/// <summary>
/// The app's side of profiles. Ada and Grace are people who wrote stories, Alan and Mary only read, Lab is the Team of Ada and
/// Alan, and Helper is its agent.
/// </summary>
public sealed class ProfileTests
{
    private const string Ada = "ws_ada", Grace = "ws_grace", Alan = "ws_alan", Mary = "ws_mary", Lab = "ws_lab", Helper = "agt_helper", Closed = "group";

    private static readonly CancellationToken Ct = CancellationToken.None;

    /// <summary>What Accounts has.</summary>
    private readonly Dictionary<string, ProfileCard> _cards = new ProfileCard[]
    {
        new(Ada, "person", "ada") { Sub = "ada", OldHandles = ["ada-l"], Name = "Ada Lovelace", Bio = "I count.", Links = ["https://ada.example"], Picture = "pic_ada" },
        new(Grace, "person", "grace") { Sub = "grace" },
        new(Alan, "person", null) { Sub = "alan" },
        new(Mary, "person", "mary") { Sub = "mary" },
        new(Lab, "team", "lab") { Name = "The Lab" },
        new(Helper, "agent", "helper") { Name = "Helper", TeamId = Lab, Picture = "pic_helper" }
    }.ToDictionary(card => card.Id);

    private readonly List<object> _changes = [];
    private readonly List<string> _hidden = [];
    private readonly FakeClock _clock = new();

    private async Task<TestApp> StartAsync(bool known = true, Action<RouteGroupBuilder>? profiles = null, bool stores = true)
    {
        var app = await TestApp.StartAsync(services =>
        {
            services.AddHandlers(typeof(ProfileTests).Assembly).AddReports<Content>().AddProfiles<Content>();
            services.AddSingleton(_hidden).AddSingleton<TimeProvider>(_clock);
            if (stores) services.AddScoped<ISignInStore, Store>();
        }, endpoints =>
        {
            var routes = endpoints.MapProfiles();
            profiles?.Invoke(routes);
            endpoints.MapReports();
        });
        app.AccountsApi = Answer;
        await app.UseDbAsync(db =>
        {
            db.AddRange(new Story("s1", Ada), new Story("s2", Grace), new Story("s3", Helper), new Story("s4", Lab));
            db.AddRange(new Membership(Ada, Lab), new Membership(Alan, Lab));
            if (known) db.AddRange(_cards.Values.Select(Profile.From));
            return db.SaveChangesAsync();
        });
        return app;
    }

    private HttpResponseMessage Answer(FakeHttp.Request request)
    {
        if (request.Line == "POST v1/profiles")
        {
            var ids = JsonNode.Parse(request.Body)!["ids"]!.AsArray().Select(id => (string)id!);
            return Json(new { profiles = ids.Where(_cards.ContainsKey).Select(id => _cards[id]) });
        }
        if (request.Line.StartsWith("GET v1/profile-changes", StringComparison.Ordinal))
        {
            var after = int.Parse(request.Line.Split("after=")[1].Split('&')[0], null);
            return Json(new { events = _changes.Skip(after), nextCursor = _changes.Count });
        }
        if (request.Line is "GET v1/pictures/pic_ada" or "GET v1/pictures/pic_helper")
            return new HttpResponseMessage(HttpStatusCode.OK) { Content = new ByteArrayContent([1, 2, 3]) };
        if (request.Line == "GET v1/report-decisions?after=0&limit=100")
            return Json(new
            {
                events = new object[]
                {
                    new { id = 1, kind = "profile", itemId = Grace, hidden = true, decidedAt = "2030-01-01T00:00:00Z" },
                    new { id = 2, kind = "story", itemId = "s2", hidden = true, decidedAt = "2030-01-01T00:00:00Z" }
                },
                nextCursor = 2
            });
        return request.Line == "POST v1/reports" ? Json(new { id = "rep_1" })
            : request.Line.Contains("v1/profiles/", StringComparison.Ordinal) ? new HttpResponseMessage(HttpStatusCode.NoContent)
            : FakeHttp.Reply(HttpStatusCode.NotFound);

        static HttpResponseMessage Json(object body) => FakeHttp.Reply(HttpStatusCode.OK, JsonSerializer.Serialize(body, JsonSerializerOptions.Web));
    }

    private void Change(ProfileCard card)
    {
        _cards[card.Id] = card;
        _changes.Add(new { id = _changes.Count + 1, kind = "profile", profileId = card.Id, profile = card });
    }

    private void Relate(string source, string kind, string target, string? since = "2030-01-01T00:00:00Z") => _changes.Add(new
    {
        id = _changes.Count + 1, kind, profileId = source, targetId = target, on = since is not null, since, profile = (object?)null
    });

    private static Task WorkAsync(TestApp app) =>
        ActivatorUtilities.CreateInstance<AccountsWorker<TestDb>>(app.Services).RunAsync(Ct);

    private static async Task<T> AskAsync<T>(TestApp app, Func<ProfileDirectory, Task<T>> ask)
    {
        await using var scope = app.Services.CreateAsyncScope();
        return await ask(scope.ServiceProvider.GetRequiredService<ProfileDirectory>());
    }

    private static Task<string[]> SeenByAsync(TestApp app, string? viewer, string? onlyTeam = null) =>
        AskAsync(app, directory => directory.VisibleTo(viewer, onlyTeam).OrderBy(p => p.Id).Select(p => p.Id).ToArrayAsync());

    private static async Task<JsonElement> GetAsync(TestApp app, string path, string? sub = null)
    {
        var response = await app.SendAsync("GET /api/" + path, sub is null ? null : TestApp.Token(sub));
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        return await response.Content.ReadFromJsonAsync<JsonElement>();
    }

    private static async Task<string> HandlesAsync(TestApp app, string path) => Handles(await GetAsync(app, path));

    private static string Handles(JsonElement list) =>
        string.Join(' ', list.GetProperty("items").EnumerateArray().Select(item => item.GetProperty("handle").GetString()));

    private static async Task<int> SendAsync(TestApp app, string request, string sub) =>
        (int)(await app.SendAsync(request.Replace(" ", " /api/profiles/"), TestApp.Token(sub))).StatusCode;

    [Fact]
    public async Task TheWorkerGetsToKnowWhoeverHasSomethingPublic()
    {
        await using var app = await StartAsync(known: false);
        var away = true;
        app.AccountsApi = request => away && request.Line == "POST v1/profiles" ? FakeHttp.Reply(HttpStatusCode.BadGateway) : Answer(request);
        var worker = ActivatorUtilities.CreateInstance<AccountsWorker<TestDb>>(app.Services);

        // What changes about the others still arrives.
        Change(_cards[Mary]);
        await worker.RunAsync(Ct);
        Assert.Equal([Mary], await KnownAsync());

        away = false;
        for (var round = 0; round < 2; round++) await worker.RunAsync(Ct);
        Assert.Equal([Helper, Ada, Grace, Lab, Mary], await KnownAsync()); // Not Alan, who only reads.
        Assert.Equal(2, app.Accounts.Requests.Count(request => request.Line == "POST v1/profiles"));

        Task<List<string>> KnownAsync() => app.UseDbAsync(db => db.Set<Profile>().Select(p => p.Id).OrderBy(id => id).ToListAsync());
    }

    /// <param name="stores">Whether the app keeps rows of its own about people and workspaces.</param>
    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task SigningInGetsThePersonAndTheirTeams(bool stores)
    {
        await using var app = await StartAsync(known: false, stores: stores);
        var token = TestApp.Token(workspaces: new[] { Claim(Ada, "personal", "owner"), Claim(Lab, "team", "member") });
        app.AccountsApi = _ => FakeHttp.Reply(HttpStatusCode.InternalServerError);
        Assert.Equal(HttpStatusCode.OK, (await app.SendAsync("GET /api/me", token)).StatusCode);
        Assert.Contains(app.Log.Entries, entry => entry.Level == LogLevel.Warning && entry.Message.Contains("profile"));

        app.AccountsApi = Answer;
        token = TestApp.Token(workspaces: new[] { Claim(Ada, "personal", "owner"), Claim(Lab, "team", "admin") });
        for (var i = 0; i < 2; i++) await app.SendAsync("GET /api/me", token);
        Assert.Equal([Ada, Lab], await SeenByAsync(app, null));
        Assert.Equal(2, app.Accounts.Requests.Count(request => request.Line == "POST v1/profiles"));
    }

    [Fact]
    public async Task SomeoneWhoseKeyOrAssistantIsUsedIsKnownToo()
    {
        await using var app = await StartAsync(known: false);
        app.AccountsApi = request => request.Line == "GET v1/accounts/ada/workspaces?product=stories"
            ? FakeHttp.Reply(HttpStatusCode.OK, JsonSerializer.Serialize(new { sub = "ada", workspaces = new[] { Claim(Ada, "personal", "owner") } }))
            : Answer(request);
        await app.SendAsync("GET /api/stories", TestApp.Key);
        Assert.Equal([Ada], await SeenByAsync(app, null));
    }

    private static object Claim(string id, string kind, string role) => new
    {
        id, slug = id[3..], name = id, kind, role, v = 1, products = new Dictionary<string, object>()
    };

    [Fact]
    public async Task EveryoneSeesWhoHasAHandleAndMembersSeeEachOther()
    {
        await using var app = await StartAsync();
        Assert.Equal([Helper, Ada, Grace, Lab, Mary], await SeenByAsync(app, null));
        Assert.Equal([Helper, Ada, Grace, Lab, Mary], await SeenByAsync(app, Grace));
        Assert.Equal([Helper, Ada, Alan, Grace, Lab, Mary], await SeenByAsync(app, Ada));
        Assert.Equal([Helper, Ada, Alan, Grace, Lab, Mary], await SeenByAsync(app, Alan));
        Assert.Equal([Helper, Ada, Grace, Lab, Mary], await SeenByAsync(app, Ada, onlyTeam: Ada));
        Assert.Equal([Helper, Ada, Alan, Grace, Lab, Mary], await SeenByAsync(app, Ada, onlyTeam: Lab));
    }

    [Fact]
    public async Task WhomAModeratorHidOnlyTheirTeamSees()
    {
        await using var app = await StartAsync();
        Change(_cards[Lab] with { Hidden = true });
        Change(_cards[Grace] with { Hidden = true });
        await WorkAsync(app);
        Assert.Equal([Ada, Mary], await SeenByAsync(app, null)); // An agent goes with its Team.
        Assert.Equal([Helper, Ada, Alan, Lab, Mary], await SeenByAsync(app, Ada));
        Assert.Equal([Ada, Grace, Mary], await SeenByAsync(app, Grace));
        Assert.Equal(["story"], _hidden); // Not "profile": that came with the profile.
    }

    [Fact]
    public async Task ABlockHidesBothWaysAlsoInATeam()
    {
        await using var app = await StartAsync();
        Relate(Alan, "block", Ada);
        await WorkAsync(app);
        Assert.Equal([Helper, Alan, Grace, Lab, Mary], await SeenByAsync(app, Alan));
        Assert.Equal([Helper, Ada, Grace, Lab, Mary], await SeenByAsync(app, Ada));
        Relate(Alan, "block", Ada, since: null);
        await WorkAsync(app);
        Assert.Contains(Ada, await SeenByAsync(app, Alan));
    }

    [Fact]
    public async Task ABlockOnATeamIsOneOnItsAgentsToo()
    {
        await using var app = await StartAsync();
        Relate(Grace, "block", Lab);
        await WorkAsync(app);
        Assert.Equal([Ada, Grace, Mary], await SeenByAsync(app, Grace));
        Assert.Equal([Helper, Ada, Lab, Mary], await SeenByAsync(app, Helper));
        Assert.Equal([Helper, Ada, Alan, Grace, Lab, Mary], await SeenByAsync(app, Ada)); // The people of the Team aren't blocked.
        Assert.Equal(404, await SendAsync(app, "PUT helper/follow", "grace"));
    }

    [Fact]
    public async Task TheFilterIsPartOfTheAppsOwnQuery()
    {
        await using var app = await StartAsync();
        Relate(Grace, "block", Mary);
        await WorkAsync(app);
        await using var scope = app.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<TestDb>();
        var visible = scope.ServiceProvider.GetRequiredService<ProfileDirectory>().VisibleTo(Mary);
        var stories = await db.Set<Story>().Where(story => visible.Any(author => author.Id == story.AuthorId)).OrderBy(story => story.Id).ToListAsync();
        Assert.Equal(["s1", "s3", "s4"], stories.Select(story => story.Id));
        Assert.Equal(3, db.ChangeTracker.Entries<Story>().Count());
    }

    [Fact]
    public async Task APageHasWhatTheProfileSays()
    {
        await using var app = await StartAsync();
        var page = await GetAsync(app, "profiles/ada", "grace");
        Assert.Equal(("ada", "Ada Lovelace", "I count.", "pic_ada"),
            (page.GetProperty("handle").GetString(), page.GetProperty("name").GetString(), page.GetProperty("bio").GetString(), page.GetProperty("picture").GetString()));
        Assert.Equal(JsonValueKind.Null, page.GetProperty("editUrl").ValueKind);
        Assert.Equal("ada", (await GetAsync(app, "profiles/Ada-L")).GetProperty("handle").GetString());
        Assert.Equal("https://account.example.org/profiles/ws_ada?product=stories", (await GetAsync(app, "profiles/ada", "ada")).GetProperty("editUrl").GetString());
        Assert.Equal("https://account.example.org/profiles/agt_helper?product=stories", (await GetAsync(app, "profiles/helper", "ada")).GetProperty("editUrl").GetString());
        Assert.Equal("https://account.example.org/profiles/ws_lab?product=stories", (await GetAsync(app, "profiles/lab", "alan")).GetProperty("editUrl").GetString());
        Assert.Equal(JsonValueKind.Null, (await GetAsync(app, "profiles/ada", "alan")).GetProperty("editUrl").ValueKind);
        Assert.Equal("lab", (await GetAsync(app, "profiles/helper")).GetProperty("team").GetProperty("handle").GetString());
    }

    [Fact]
    public async Task ARuleThatLetsVisitorsReadOpensNothingElse()
    {
        await using var app = await StartAsync(known: false, routes => routes.RequireAuthorization(policy => policy.RequireAssertion(_ => true)));
        foreach (var request in new[] { "GET /api/profiles/me", "PUT /api/profiles/ada/follow", "DELETE /api/profiles/ada/block" })
            Assert.Equal(HttpStatusCode.Unauthorized, (await app.SendAsync(request)).StatusCode);
        Assert.Equal((404, "not-found"), await (await app.SendAsync("GET /api/profiles/nobody")).CodeAsync());
        // With such a rule the page can be the first thing that someone asks for.
        var token = TestApp.Token(workspaces: new[] { Claim(Ada, "personal", "owner") });
        Assert.Equal(HttpStatusCode.OK, (await app.SendAsync("GET /api/profiles/ada", token)).StatusCode);
    }

    [Fact]
    public async Task OnlyWhoDidSomethingPublicHasAPage()
    {
        await using var app = await StartAsync();
        Relate(Mary, "follow", Ada); // In another app.
        await WorkAsync(app);
        Assert.Equal((404, "not-found"), await (await app.SendAsync("GET /api/profiles/mary")).CodeAsync());
        Assert.Equal((404, "not-found"), await (await app.SendAsync("GET /api/profiles/nobody")).CodeAsync());
        Assert.Equal(0, (await GetAsync(app, "profiles/ada")).GetProperty("followers").GetInt32());
        Assert.Equal("mary", (await GetAsync(app, "profiles/mary", "mary")).GetProperty("handle").GetString());

        _clock.Now += TimeSpan.FromDays(1);
        Assert.Equal(204, await SendAsync(app, "PUT grace/follow", "mary"));
        Assert.Equal(1, (await GetAsync(app, "profiles/ada")).GetProperty("followers").GetInt32());
        Assert.Equal("grace ada", await HandlesAsync(app, "profiles/mary/following"));
    }

    [Fact]
    public async Task WhomSomebodySeesInAClosedPartHasAPageForThemOnly()
    {
        await using var app = await StartAsync();
        await app.UseDbAsync(db =>
        {
            // Grace and Mary, who only reads, are in a closed group. For the test it is one more Team.
            db.AddRange(new Membership(Grace, Closed), new Membership(Mary, Closed));
            return db.SaveChangesAsync();
        });
        Assert.Equal([Ada, Grace, Lab, Helper, Mary], await FoundAsync(directory => directory.KnownTo(Grace)));
        Assert.Equal("mary", (await GetAsync(app, "profiles/mary", "grace")).GetProperty("handle").GetString());
        Assert.Equal(HttpStatusCode.NoContent, (await ReportAsync("grace")).StatusCode);

        // Nobody else learns that she is here, and a search or a mention finds her for nobody.
        Assert.Equal(404, await SendAsync(app, "PUT mary/block", "ada"));
        Assert.Equal((404, "not-found"), await (await ReportAsync("ada")).CodeAsync());
        Assert.Equal(HttpStatusCode.NotFound, (await app.SendAsync("GET /api/profiles/mary")).StatusCode);
        Assert.Equal([Ada, Grace, Lab, Helper], await FoundAsync(directory => directory.PagesFor(Grace)));
        Assert.Equal([Ada, Grace, Lab, Helper], await FoundAsync(directory => directory.KnownTo(Grace, onlyTeam: Lab)));

        Assert.Equal(204, await SendAsync(app, "PUT mary/block", "grace"));
        Assert.Equal(404, await SendAsync(app, "PUT grace/follow", "mary"));
        Assert.Equal([Ada, Grace, Lab, Helper], await FoundAsync(directory => directory.KnownTo(Grace)));

        async Task<string[]> FoundAsync(Func<ProfileDirectory, IQueryable<Profile>> who) =>
            [.. (await AskAsync(app, directory => who(directory).Select(p => p.Id).ToListAsync())).OrderBy(id => Array.IndexOf([Ada, Grace, Lab, Helper, Mary], id))];

        Task<HttpResponseMessage> ReportAsync(string sub) =>
            app.SendAsync("POST /api/reports", TestApp.Token(sub), JsonContent.Create(new { kind = "profile", id = Mary, category = "spam" }));
    }

    [Fact]
    public async Task AFollowCountsAtOnceAndStaysWhenTheWorkerHearsOfIt()
    {
        await using var app = await StartAsync();
        Assert.Equal(204, await SendAsync(app, "PUT ada-l/follow", "grace"));
        Assert.Equal(204, await SendAsync(app, "PUT ada/follow", "grace"));
        Assert.Contains("PUT v1/profiles/ws_grace/follows/ws_ada", app.Accounts.Requests.Select(request => request.Line));
        Assert.True((await GetAsync(app, "profiles/ada", "grace")).GetProperty("youFollow").GetBoolean());

        Relate(Grace, "follow", Ada, "2029-05-01T00:00:00Z");
        await WorkAsync(app);
        var follow = await app.UseDbAsync(db => db.Set<ProfileRelation>().AsNoTracking().SingleAsync());
        Assert.Equal((true, 2029), (follow.MadeHere, follow.Since.Year));

        Assert.Equal(204, await SendAsync(app, "DELETE ada/follow", "grace"));
        // Again, or for a handle that nobody has: there is nothing to end.
        foreach (var request in new[] { "DELETE ada/follow", "DELETE ada/block", "DELETE nobody/follow" })
            Assert.Equal(204, await SendAsync(app, request, "grace"));
        Assert.Equal("", await HandlesAsync(app, "profiles/ada/followers"));
    }

    [Fact]
    public async Task ABlockEndsFollowsAndCanBeTakenBack()
    {
        await using var app = await StartAsync();
        await SendAsync(app, "PUT ada/follow", "grace");
        await SendAsync(app, "PUT grace/follow", "ada");
        Assert.Equal(204, await SendAsync(app, "PUT ada/block", "grace"));
        Assert.Equal(404, await SendAsync(app, "PUT grace/follow", "ada"));
        Assert.Equal((404, "not-found"), await (await app.SendAsync("GET /api/profiles/ada", TestApp.Token("grace"))).CodeAsync());
        Assert.Equal(204, await SendAsync(app, "DELETE ada/block", "grace"));
        var page = await GetAsync(app, "profiles/ada", "grace");
        Assert.Equal((false, 0), (page.GetProperty("youFollow").GetBoolean(), page.GetProperty("followers").GetInt32()));
    }

    [Fact]
    public async Task WhatAccountsRefusesChangesNothing()
    {
        await using var app = await StartAsync();
        app.AccountsApi = _ => FakeHttp.Reply(HttpStatusCode.NotFound, """{"code":"profile-not-found","detail":"There is no such profile."}""");
        Assert.Equal((404, "profile-not-found"), await (await app.SendAsync("PUT /api/profiles/ada/follow", TestApp.Token("grace"))).CodeAsync());
        app.Away = true;
        Assert.Equal((503, "accounts-unavailable"), await (await app.SendAsync("PUT /api/profiles/ada/follow", TestApp.Token("grace"))).CodeAsync());
        Assert.False((await GetAsync(app, "profiles/ada", "grace")).GetProperty("youFollow").GetBoolean());
        Assert.Equal((401, "unauthorized"), await (await app.SendAsync("PUT /api/profiles/ada/follow")).CodeAsync());
        Assert.Equal((403, "insufficient-scope"), await (await app.SendAsync("PUT /api/profiles/ada/follow", TestApp.Key)).CodeAsync());
    }

    [Fact]
    public async Task ListsAreNewestFirstAndPaged()
    {
        await using var app = await StartAsync();
        Relate(Ada, "follow", Grace, "2030-01-01T00:00:00Z");
        Relate(Ada, "follow", Lab, "2030-01-03T00:00:00Z");
        Relate(Ada, "follow", Helper, "2030-01-03T00:00:00Z");
        Relate(Ada, "follow", Mary, "2030-01-04T00:00:00Z"); // Has no page here.
        await WorkAsync(app);
        var first = await GetAsync(app, "profiles/ada/following?limit=2");
        Assert.Equal("helper lab", Handles(first));
        var rest = await GetAsync(app, "profiles/ada/following?limit=2&cursor=" + first.GetProperty("nextCursor").GetString());
        Assert.Equal("grace", Handles(rest));
        Assert.Equal(JsonValueKind.Null, rest.GetProperty("nextCursor").ValueKind);
        Assert.Equal((400, "invalid-request"), await (await app.SendAsync("GET /api/profiles/ada/following?cursor=yesterday")).CodeAsync());
    }

    [Fact]
    public async Task EachOfTheFirstRequestsOfSomeoneNewKnowsThem()
    {
        await using var app = await StartAsync(known: false);
        var token = TestApp.Token("alan", workspaces: new[] { Claim(Alan, "personal", "owner") });
        HttpResponseMessage? second = null;
        var asked = false;
        app.AccountsApi = request =>
        {
            // The second request comes while Accounts still answers the first.
            if (request.Line == "POST v1/profiles" && !asked)
            {
                asked = true;
                second = app.SendAsync("GET /api/profiles/me", token).GetAwaiter().GetResult();
            }
            return Answer(request);
        };
        await app.SendAsync("GET /api/me", token);
        var me = await second!.Content.ReadFromJsonAsync<JsonElement>();
        Assert.True(me.GetProperty("needsHandle").GetBoolean());
    }

    [Fact]
    public async Task RequestsStoreTheSamePeopleWhileTheWorkerReadsAboutThem()
    {
        await using var app = await StartAsync(known: false);
        await app.UseDbAsync(async db =>
        {
            var follow = new RelationChanged(2, Grace, RelationKinds.Follow, Ada, _clock.Now);
            await ProfileCopies.ApplyAsync(db, [new ProfileChanged(1, Ada, _cards[Ada]), follow], Ct);
            var requests = app.Services.GetRequiredService<ProfileCopies>();
            await requests.KnowAsync([Ada, Grace], Ct);
            await requests.SetAsync(Grace, RelationKinds.Follow, Ada, on: true, Ct);
            return await db.SaveChangesAsync(Ct);
        });
        Assert.Equal((2, 1), await app.UseDbAsync(async db =>
            (await db.Set<Profile>().CountAsync(Ct), await db.Set<ProfileRelation>().CountAsync(r => r.MadeHere, Ct))));
    }

    [Fact]
    public async Task WhoHasJustChosenAHandleIsNotSentBack()
    {
        await using var app = await StartAsync();
        Assert.True((await GetAsync(app, "profiles/me", "alan")).GetProperty("needsHandle").GetBoolean());
        await Assert.ThrowsAsync<HandleNeededException>(() => RequireAsync(Alan));
        app.Away = true;
        Assert.False((await GetAsync(app, "profiles/me", "alan")).GetProperty("needsHandle").GetBoolean());
        await Assert.ThrowsAsync<AccountsUnavailableException>(() => RequireAsync(Alan));
        await RequireAsync(Ada);

        app.Away = false;
        _cards[Alan] = _cards[Alan] with { Handle = "alan" };
        await RequireAsync(Alan);
        var me = await GetAsync(app, "profiles/me", "alan");
        Assert.Equal((false, "alan"), (me.GetProperty("needsHandle").GetBoolean(), me.GetProperty("profile").GetProperty("handle").GetString()));

        Change(_cards[Lab] with { Hidden = true });
        await WorkAsync(app);
        await Assert.ThrowsAsync<ProfileHiddenException>(() => RequireAsync(Lab));
        await Assert.ThrowsAsync<ProfileHiddenException>(() => RequireAsync(Helper));

        Task RequireAsync(string id) => AskAsync(app, async directory =>
        {
            await directory.RequirePublicAsync(id, Ct);
            return true;
        });
    }

    [Fact]
    public async Task TheCopyFollowsAccounts()
    {
        await using var app = await StartAsync(known: false);
        await AskAsync(app, async directory =>
        {
            await directory.KnowAsync([Helper, Ada, "ws_gone"], Ct);
            return true;
        });
        Change(_cards[Ada] with { Handle = "countess", OldHandles = ["ada"], Name = null, Picture = null });
        Change(_cards[Mary]);
        Relate(Mary, "follow", Ada);
        Relate(Ada, "block", Helper);
        await WorkAsync(app);
        await WorkAsync(app);
        var ada = await app.UseDbAsync(db => db.Set<Profile>().AsNoTracking().SingleAsync(p => p.Id == Ada));
        Assert.Equal(("countess", null, null, "I count."), (ada.Handle, ada.Name, ada.Picture, ada.Bio));
        Assert.Equal(["ada"], ada.OldHandles);

        _changes.Add(new { id = _changes.Count + 1, kind = "profile", profileId = Ada, profile = (object?)null });
        await WorkAsync(app);
        Assert.Equal([Helper, Grace, Lab, Mary], await SeenByAsync(app, null)); // Grace and Lab have something public here.
        Assert.Empty(await app.UseDbAsync(db => db.Set<ProfileRelation>().ToListAsync()));
    }

    [Fact]
    public async Task AnyoneLoadsThePicturesOfTheProfilesHere()
    {
        await using var app = await StartAsync();
        var picture = await app.SendAsync("GET /api/pictures/pic_ada");
        Assert.Equal(("image/jpeg", "public, max-age=31536000, immutable"), (picture.Content.Headers.ContentType?.MediaType, picture.Headers.GetValues("Cache-Control").Single()));
        Assert.Equal([1, 2, 3], await picture.Content.ReadAsByteArrayAsync());
        Assert.Equal([1, 2, 3], await (await app.SendAsync("GET /api/pictures/pic_ada")).Content.ReadAsByteArrayAsync());
        Assert.Single(app.Accounts.Requests, request => request.Line == "GET v1/pictures/pic_ada"); // It stays in memory for some minutes.
        Assert.Equal((404, "not-found"), await (await app.SendAsync("GET /api/pictures/pic_other")).CodeAsync());
        Assert.DoesNotContain(app.Accounts.Requests, request => request.Line.EndsWith("pic_other", StringComparison.Ordinal));

        // Who may see it is asked each time.
        Change(_cards[Ada] with { Hidden = true });
        await WorkAsync(app);
        Assert.Equal((404, "not-found"), await (await app.SendAsync("GET /api/pictures/pic_ada")).CodeAsync());

        Assert.Equal(HttpStatusCode.OK, (await app.SendAsync("GET /api/pictures/pic_helper")).StatusCode);
        Change(_cards[Lab] with { Hidden = true });
        await WorkAsync(app);
        Assert.Equal((404, "not-found"), await (await app.SendAsync("GET /api/pictures/pic_helper")).CodeAsync());
    }

    [Fact]
    public async Task LookingAndFollowingHaveTheirOwnLimits()
    {
        await using var app = await StartAsync();
        var follows = new List<int>();
        for (var i = 0; i < 61; i++) follows.Add(await SendAsync(app, "PUT nobody/follow", "grace"));
        Assert.Equal([.. Enumerable.Repeat(404, 60), 429], follows);
        Assert.Equal("ada", (await GetAsync(app, "profiles/ada", "grace")).GetProperty("handle").GetString());
        for (var i = 0; i < 600; i++) Assert.Equal(HttpStatusCode.NotFound, (await app.SendAsync("GET /api/profiles/nobody")).StatusCode);
        Assert.Equal(HttpStatusCode.TooManyRequests, (await app.SendAsync("GET /api/profiles/ada")).StatusCode);
    }

    [Theory]
    [InlineData("profile", Ada)]
    [InlineData("agent", Helper)]
    public async Task AccountsReceivesTheSameSubmissionIdOnEveryRetry(string kind, string id)
    {
        await using var app = await StartAsync();
        var requestId = Guid.NewGuid();
        foreach (var attempt in new[] { requestId, requestId, Guid.NewGuid() })
        {
            using var reply = await app.SendAsync("POST /api/reports", TestApp.Token("grace"),
                JsonContent.Create(new { kind, id, category = "copyright" }), attempt);
            Assert.Equal(HttpStatusCode.NoContent, reply.StatusCode);
            var report = JsonNode.Parse(app.Accounts.Requests.Last(request => request.Line == "POST v1/reports").Body)!;
            Assert.Equal(attempt, report["requestId"]!.GetValue<Guid>());
            Assert.Equal(kind, report["item"]!["kind"]!.GetValue<string>());
        }
        Assert.Equal(3, app.Accounts.Requests.Count(request => request.Line == "POST v1/reports"));
    }

    [Fact]
    public async Task AProfileIsReportedWithWhatItShows()
    {
        await using var app = await StartAsync();
        Assert.Equal(HttpStatusCode.NoContent, (await ReportAsync("profile", Ada)).StatusCode);
        var item = JsonNode.Parse(app.Accounts.Requests.Single(request => request.Line == "POST v1/reports").Body)!["item"]!;
        Assert.Equal(("profile", Ada, TestApp.Url + "/u/ada", "Ada Lovelace (@ada)", "I count.\nhttps://ada.example"),
            ((string?)item["kind"], (string?)item["id"], (string?)item["url"], (string?)item["title"], (string?)item["text"]));
        Assert.Null(item["author"]);
        Assert.Equal("AQID", (string?)item["images"]![0]!["data"]);
        Assert.Equal((404, "not-found"), await (await ReportAsync("agent", Ada)).CodeAsync());
        Assert.Equal((404, "not-found"), await (await ReportAsync("profile", Mary)).CodeAsync());
        Assert.Equal(HttpStatusCode.NoContent, (await ReportAsync("agent", Helper)).StatusCode);

        Task<HttpResponseMessage> ReportAsync(string kind, string id) =>
            app.SendAsync("POST /api/reports", TestApp.Token("grace"), JsonContent.Create(new { kind, id, category = "spam" }));
    }

    /// <summary>What an app writes.</summary>
    private sealed class Content(TestDb db, List<string> hidden) : IPublicProfiles, IReportableContent
    {
        public IQueryable<string> Ids => db.Set<Story>().Select(story => story.AuthorId);

        public IQueryable<string> SeenBy(string viewerId) =>
            db.Set<Membership>().Where(m => m.Team == Closed && db.Set<Membership>().Any(mine => mine.Team == Closed && mine.Person == viewerId)).Select(m => m.Person);

        public IQueryable<TeamMember> Members => db.Set<Membership>().Where(m => m.Team != Closed).Select(m => new TeamMember { ProfileId = m.Person, TeamId = m.Team });

        public Task<ReportedItem?> CopyAsync(string kind, string id, string reporterSub, CancellationToken ct) => Task.FromResult<ReportedItem?>(null);

        public Task SetHiddenAsync(ReportDecision decision, CancellationToken ct)
        {
            hidden.Add(decision.Kind);
            return Task.CompletedTask;
        }
    }

    private sealed class Store : ISignInStore
    {
        public Task SaveAsync(SignedInPerson person, SignedInWorkspaces? workspaces, CancellationToken ct) => Task.CompletedTask;

        public Task SaveWorkspacesAsync(string sub, SignedInWorkspaces workspaces, CancellationToken ct) => Task.CompletedTask;
    }
}
