using System.Net;
using System.Security.Claims;
using System.Text.Json;
using System.Text.Json.Nodes;
using Jagveer.Platform.Runtime.Accounts;
using Jagveer.Platform.Runtime.SignIn;
using Microsoft.Extensions.DependencyInjection;

namespace Jagveer.Platform.Runtime.Tests;

public sealed class AgentTests
{
    private const string Challenge =
        "Bearer resource_metadata=\"https://stories.example.org/.well-known/oauth-protected-resource/mcp\"";

    private static readonly string Token = "jgmcp_" + new string('a', 43);

    private static Dictionary<string, object?> Connected(object? workspace = null, string scope = "stories.read offline_access") => new()
    {
        ["active"] = true, ["sub"] = "ada", ["aud"] = "https://stories.example.org/mcp", ["scope"] = scope,
        ["exp"] = DateTimeOffset.UtcNow.AddHours(1).ToUnixTimeSeconds(), ["client_id"] = "assistant", ["client_name"] = "Assistant",
        ["connection_id"] = "con_1", ["workspace"] = workspace ?? TestApp.Workspace()
    };

    private static async Task<TestApp> StartAsync(Dictionary<string, object?> answer, Dictionary<string, string?>? settings = null)
    {
        var app = await TestApp.StartAsync(settings: settings);
        app.AccountsApi = request => request.Line == "POST v1/oauth/introspect"
            ? FakeHttp.Reply(HttpStatusCode.OK, JsonSerializer.Serialize(answer))
            : FakeHttp.Reply(HttpStatusCode.NotFound);
        return app;
    }

    [Fact]
    public async Task AKeyOnlyReachesWhatIsMarkedForItsScope()
    {
        await using var app = await TestApp.StartAsync();
        var read = await app.SendAsync("GET /api/stories", TestApp.Key);
        Assert.Equal("key-1", await read.Content.ReadAsStringAsync());
        Assert.Equal("no-store, private", read.Headers.CacheControl?.ToString());
        Assert.Equal("key-1", await (await app.SendAsync("GET /mcp", TestApp.Key)).Content.ReadAsStringAsync());

        Assert.Equal((403, "insufficient-scope"), await (await app.SendAsync("GET /api/me", TestApp.Key)).CodeAsync());
        var write = await app.SendAsync("POST /api/stories", TestApp.Key);
        Assert.Equal((403, "insufficient-scope"), await write.CodeAsync());
        Assert.Equal("write", (await write.ProblemAsync()).GetProperty("scope").GetString());
        Assert.Equal((401, "unauthorized"), await (await app.SendAsync("GET /api/stories", "stories_key_other")).CodeAsync());
        Assert.Equal("person", await (await app.SendAsync("GET /api/stories", TestApp.Token())).Content.ReadAsStringAsync());
    }

    [Fact]
    public async Task AMethodThatAnAddressDoesNotHaveIsNotAMissingPermission()
    {
        await using var app = await TestApp.StartAsync();
        Assert.Equal(HttpStatusCode.MethodNotAllowed, (await app.SendAsync("DELETE /mcp", TestApp.Key)).StatusCode);
        // Nothing answers here, but a middleware could, so it stays closed.
        Assert.Equal((403, "insufficient-scope"), await (await app.SendAsync("GET /api/nothing", TestApp.Key)).CodeAsync());
    }

    private sealed class Store : ISignInStore
    {
        public List<(string Sub, SignedInWorkspaces Workspaces)> Saved { get; } = [];

        /// <summary>Whom the app got to know.</summary>
        public List<SignedInPerson> People { get; } = [];

        public Task SaveAsync(SignedInPerson person, SignedInWorkspaces? workspaces, CancellationToken ct)
        {
            People.Add(person);
            return SaveWorkspacesAsync(person.Sub, workspaces!, ct);
        }

        public Task SaveWorkspacesAsync(string sub, SignedInWorkspaces workspaces, CancellationToken ct)
        {
            Saved.Add((sub, workspaces));
            return Task.CompletedTask;
        }
    }

    [Fact]
    public async Task BeforeAKeyIsUsedAccountsSaysWhereItsPersonStillIs()
    {
        var store = new Store();
        await using var app = await TestApp.StartAsync(services => services.AddSingleton<ISignInStore>(store));
        app.AccountsApi = request => request.Line == "GET v1/accounts/ada/workspaces?product=stories"
            ? FakeHttp.Reply(HttpStatusCode.OK, JsonSerializer.Serialize(new { sub = "ada", workspaces = new[] { TestApp.Workspace("viewer") } }))
            : FakeHttp.Reply(HttpStatusCode.NotFound);

        // Not when the key may not do it anyway.
        await app.SendAsync("POST /api/stories", TestApp.Key);
        Assert.Empty(store.Saved);
        Assert.Equal("key-1", await (await app.SendAsync("GET /api/stories", TestApp.Key)).Content.ReadAsStringAsync());
        await app.SendAsync("GET /mcp", TestApp.Key);

        var (sub, workspaces) = Assert.Single(store.Saved);
        Assert.Equal(("ada", "Viewer"), (sub, Assert.Single(workspaces.Entries).Role));
        Assert.Empty(store.People); // A key says nothing about its person.
        // In whole seconds, so that a token made right after it isn't older.
        Assert.InRange(workspaces.IssuedAt, TestApp.Start.AddSeconds(-1), DateTimeOffset.UtcNow);
        Assert.Equal(0, workspaces.IssuedAt.Ticks % TimeSpan.TicksPerSecond);
    }

    [Fact]
    public async Task AFirstConnectionStillSavesThePersonOnceAfterAKeyOrAnEmptyList()
    {
        var store = new Store();
        await using var app = await TestApp.StartAsync(services => services.AddSingleton<ISignInStore>(store));
        app.AccountsApi = _ => FakeHttp.Reply(HttpStatusCode.OK, """{"sub":"ada","workspaces":[]}""");
        await RefreshAsync(true);
        app.AccountsApi = _ => FakeHttp.Reply(HttpStatusCode.OK, JsonSerializer.Serialize(new { sub = "ada", workspaces = new[] { TestApp.Workspace() } }));
        await RefreshAsync(false);
        Assert.Empty(store.People);
        Assert.Equal(2, store.Saved.Count);

        await Task.WhenAll(Enumerable.Range(0, 8).Select(_ => RefreshAsync(true)));
        Assert.Single(store.People);
        Assert.Equal(3, store.Saved.Count);

        async Task RefreshAsync(bool mayBeNew)
        {
            await using var scope = app.Services.CreateAsyncScope();
            await scope.ServiceProvider.GetRequiredService<WorkspaceRefresh>().RefreshAsync("ada", TimeSpan.FromMinutes(1), default, mayBeNew);
        }
    }

    [Fact]
    public async Task AccountsIsAskedAgainAtOnceWhenAPlanHasEnded()
    {
        var (store, clock) = (new Store(), new FakeClock());
        await using var app = await TestApp.StartAsync(services => services.AddSingleton<ISignInStore>(store).AddSingleton<TimeProvider>(clock));
        var end = clock.Now.AddMinutes(3);
        app.AccountsApi = _ =>
        {
            var workspace = JsonSerializer.SerializeToNode(TestApp.Workspace("owner"))!;
            workspace["validUntil"] = clock.Now < end.AddSeconds(5) ? end.UtcDateTime : null;
            return FakeHttp.Reply(HttpStatusCode.OK, new JsonObject { ["sub"] = "ada", ["workspaces"] = new JsonArray(workspace) }.ToJsonString());
        };
        Assert.Equal(1, await AskedByAsync(TimeSpan.Zero));
        Assert.Equal(1, await AskedByAsync(TimeSpan.FromMinutes(2)));
        // The clock of Accounts is a little behind and still names the old end.
        Assert.Equal(2, await AskedByAsync(TimeSpan.FromMinutes(1)));
        Assert.Equal(2, await AskedByAsync(TimeSpan.FromSeconds(9)));
        Assert.Equal(3, await AskedByAsync(TimeSpan.FromSeconds(1)));
        Assert.Equal(3, await AskedByAsync(TimeSpan.FromMinutes(9)));
        Assert.Null(Assert.Single(store.Saved[^1].Workspaces.Entries).Entitlements.ValidUntil);

        async Task<int> AskedByAsync(TimeSpan later)
        {
            clock.Now += later;
            await using var scope = app.Services.CreateAsyncScope();
            await scope.ServiceProvider.GetRequiredService<WorkspaceRefresh>().RefreshAsync("ada", CancellationToken.None);
            return store.Saved.Count;
        }
    }

    [Fact]
    public async Task AKeyOfSomeoneAccountsDoesNotKnowIsInNoWorkspace()
    {
        var store = new Store();
        await using var app = await TestApp.StartAsync(services => services.AddSingleton<ISignInStore>(store));
        app.AccountsApi = _ => FakeHttp.Reply(HttpStatusCode.NotFound, """{"code":"account-not-found"}""");
        await app.SendAsync("GET /api/stories", TestApp.Key);
        Assert.Empty(Assert.Single(store.Saved).Workspaces.Entries);
    }

    [Theory]
    [InlineData("""{"sub":"ada","workspaces":[{"id":"ws_1"}]}""")]
    [InlineData("""{"sub":"grace","workspaces":[]}""")]
    [InlineData(null)]
    public async Task WithoutAReadableAnswerAKeyWaitsAndNothingIsStored(string? answer)
    {
        var store = new Store();
        await using var app = await TestApp.StartAsync(services => services.AddSingleton<ISignInStore>(store));
        app.AccountsApi = _ => FakeHttp.Reply(HttpStatusCode.OK, answer ?? "");
        app.Away = answer is null;
        Assert.Equal((503, "accounts-unavailable"), await (await app.SendAsync("GET /api/stories", TestApp.Key)).CodeAsync());
        Assert.Empty(store.Saved);
    }

    [Fact]
    public async Task AnAgentThatIsAMemberOfItsOwnIsNobodyToAskAbout()
    {
        var store = new Store();
        await using var app = await TestApp.StartAsync(services => services.AddSingleton<ISignInStore>(store));
        app.KeyOf = null;
        Assert.Equal("key-1", await (await app.SendAsync("GET /api/stories", TestApp.Key)).Content.ReadAsStringAsync());
        Assert.Empty(store.Saved);
        Assert.Empty(app.Accounts.Requests);
    }

    [Fact]
    public async Task AnAssistantLearnsWhereToConnect()
    {
        await using var app = await TestApp.StartAsync();
        var anonymous = await app.SendAsync("GET /mcp");
        Assert.Equal(401, (int)anonymous.StatusCode);
        Assert.Equal(Challenge, anonymous.Headers.WwwAuthenticate.ToString());
        // A person's token isn't for assistants.
        Assert.Equal(401, (int)(await app.SendAsync("GET /mcp", TestApp.Token())).StatusCode);

        foreach (var path in new[] { "", "/mcp" })
        {
            var document = JsonDocument.Parse(await (await app.SendAsync("GET /.well-known/oauth-protected-resource" + path)).Content.ReadAsStringAsync());
            Assert.Equal("https://stories.example.org/mcp", document.RootElement.GetProperty("resource").GetString());
            Assert.Equal("https://account.example.org", document.RootElement.GetProperty("authorization_servers")[0].GetString());
            Assert.Equal(2, document.RootElement.GetProperty("scopes_supported").GetArrayLength());
            Assert.Equal("Stories", document.RootElement.GetProperty("resource_name").GetString());
        }
    }

    [Fact]
    public async Task AConnectionActsForItsPersonInItsWorkspaceOnly()
    {
        await using var app = await StartAsync(Connected());
        app.Admit = (connection, workspace) =>
        {
            Assert.Equal(("ada", "ws_1", "Admin"), (connection.AccountSub, workspace.Id, workspace.Role));
            Assert.True(workspace.Entitlements.HasFeature("publish"));
            return [new Claim("workspace", "1")];
        };
        Assert.Equal("con_1", await (await app.SendAsync("GET /mcp", Token)).Content.ReadAsStringAsync());
        Assert.Contains("https://stories.example.org/mcp", app.Accounts.Requests.Single(r => r.Line == "POST v1/oauth/introspect").Body);
        Assert.Equal((403, "insufficient-scope"), await (await app.SendAsync("GET /api/stories", Token)).CodeAsync());
    }

    [Theory]
    [InlineData("stories.write")]
    [InlineData("stories.read stories.admin")]
    [InlineData("")]
    public async Task UnknownOrMissingPermissionsOpenNothing(string scope)
    {
        await using var app = await StartAsync(Connected(scope: scope));
        Assert.Equal(401, (int)(await app.SendAsync("GET /mcp", Token)).StatusCode);
    }

    [Fact]
    public async Task ADisconnectedAssistantHasToConnectAgain()
    {
        await using var app = await StartAsync(new() { ["active"] = false });
        var response = await app.SendAsync("GET /mcp", Token);
        Assert.Equal(401, (int)response.StatusCode);
        Assert.Contains("invalid_token", response.Headers.WwwAuthenticate.ToString());
        Assert.Contains("resource_metadata", response.Headers.WwwAuthenticate.ToString());
    }

    [Fact]
    public async Task AWorkspaceThatIsUnreadableOpensNothing()
    {
        await using var app = await StartAsync(Connected(new { id = "ws_1" }));
        Assert.Equal(401, (int)(await app.SendAsync("GET /mcp", Token)).StatusCode);
    }

    /// <summary>Lets in whom the app knows, and at first that is nobody.</summary>
    private static async Task<(TestApp App, List<SignedInPerson> People)> StartWithNobodyAsync(object[] workspaces)
    {
        var store = new Store();
        var app = await TestApp.StartAsync(services => services.AddSingleton<ISignInStore>(store));
        app.AccountsApi = request => FakeHttp.Reply(HttpStatusCode.OK, request.Line == "POST v1/oauth/introspect"
            ? JsonSerializer.Serialize(Connected())
            : JsonSerializer.Serialize(new { sub = "ada", workspaces }));
        app.Admit = (connection, _) => store.People.Exists(person => person.Sub == connection.AccountSub) ? [] : null;
        return (app, store.People);
    }

    [Fact]
    public async Task SomeoneWhoConnectsBeforeTheyOpenTheAppIsKnownFromThenOn()
    {
        var (app, people) = await StartWithNobodyAsync([TestApp.Workspace()]);
        await using var _ = app;
        for (var request = 0; request < 2; request++)
            Assert.Equal("con_1", await (await app.SendAsync("GET /mcp", Token)).Content.ReadAsStringAsync());
        // Only their first visit says who they are.
        Assert.Equal(new SignedInPerson("ada", null, null, false, null), Assert.Single(people));
    }

    [Fact]
    public async Task WhomAccountsDoesNotConfirmHearsThatTheyHaveToOpenTheApp()
    {
        var (app, people) = await StartWithNobodyAsync([]);
        await using var _ = app;
        // Not a 401, for which the assistant would ask them to connect again.
        var response = await app.SendAsync("GET /mcp", Token);
        Assert.Equal((403, "connection-needs-sign-in"), await response.CodeAsync());
        Assert.StartsWith("Stories", (await response.ProblemAsync()).GetProperty("detail").GetString());
        Assert.Empty(people);
    }

    [Fact]
    public async Task ADeletedPersonDoesNotComeBackWithAConnection()
    {
        var (app, people) = await StartWithNobodyAsync([TestApp.Workspace()]);
        await using var _ = app;
        await app.SaveAsync(new DeletedAccount { Subject = "ada", DeletedAt = DateTimeOffset.UtcNow });
        Assert.Equal((403, "account-deleted"), await (await app.SendAsync("GET /mcp", Token)).CodeAsync());
        Assert.Empty(people);
    }

    [Fact]
    public async Task AWorkspaceWithoutTheAppSaysSo()
    {
        await using var app = await StartAsync(Connected(TestApp.Workspace(product: "poems")));
        var response = await app.SendAsync("GET /mcp", Token);
        Assert.Equal((403, "product-not-included"), await response.CodeAsync());
    }

    [Theory]
    [InlineData("Admin", 7, "publish", 200)]
    [InlineData("Admin", 6, "publish", 200)]
    [InlineData("Admin", 8, "publish", 403)]
    [InlineData("Viewer", 7, "publish", 403)]
    [InlineData("Admin", 7, "ai", 403)]
    public async Task TheCopyInTheAppHasToAgree(string role, long revision, string feature, int status)
    {
        await using var app = await StartAsync(Connected());
        app.Admit = (_, workspace) =>
        {
            workspace.Require("Stories", role, revision, workspace.Entitlements with { Features = new HashSet<string> { feature } });
            return [];
        };
        var response = await app.SendAsync("GET /mcp", Token);
        Assert.Equal(status, (int)response.StatusCode);
        if (status == 403) Assert.Equal((403, "connection-needs-sign-in"), await response.CodeAsync());
    }

    [Theory]
    [InlineData("Viewer", 5)] // A new role.
    [InlineData("Admin", 1)] // A limit that went up.
    public async Task AnAssistantGoesOnAfterAChangeInAccounts(string role, int members)
    {
        var store = new Store();
        await using var app = await TestApp.StartAsync(services => services.AddSingleton<ISignInStore>(store));
        app.AccountsApi = request => FakeHttp.Reply(HttpStatusCode.OK, request.Line == "POST v1/oauth/introspect"
            ? JsonSerializer.Serialize(Connected())
            : JsonSerializer.Serialize(new { sub = "ada", workspaces = new[] { TestApp.Workspace() } }));
        app.Admit = (_, workspace) =>
        {
            var copy = store.Saved.Count == 0 ? null : store.Saved[^1].Workspaces.Entries[0];
            workspace.Require("Stories", copy?.Role ?? role, 7,
                copy?.Entitlements ?? workspace.Entitlements with { Limits = new Dictionary<string, int?> { ["members"] = members } });
            return [];
        };
        foreach (var _ in new[] { 1, 2 })
            Assert.Equal("con_1", await (await app.SendAsync("GET /mcp", Token)).Content.ReadAsStringAsync());
        Assert.Single(store.Saved);
    }

    [Fact]
    public async Task ACopyThatStaysDifferentAsksAccountsOnlyOnceAMinute()
    {
        var store = new Store();
        await using var app = await TestApp.StartAsync(services => services.AddSingleton<ISignInStore>(store));
        app.AccountsApi = request => FakeHttp.Reply(HttpStatusCode.OK, request.Line == "POST v1/oauth/introspect"
            ? JsonSerializer.Serialize(Connected())
            : JsonSerializer.Serialize(new { sub = "ada", workspaces = new[] { TestApp.Workspace("viewer") } }));
        app.Admit = (_, workspace) =>
        {
            workspace.Require("Stories", "Viewer", 7, workspace.Entitlements);
            return [];
        };
        foreach (var _ in new[] { 1, 2 })
            Assert.Equal((403, "connection-needs-sign-in"), await (await app.SendAsync("GET /mcp", Token)).CodeAsync());
        Assert.Single(store.Saved);
    }

    [Fact]
    public async Task WhileAccountsIsAwayAnAssistantWaits()
    {
        await using var app = await StartAsync([]);
        app.Away = true;
        Assert.Equal((503, "accounts-unavailable"), await (await app.SendAsync("GET /mcp", Token)).CodeAsync());
    }

    [Fact]
    public async Task ConnectionsCanBeOff()
    {
        await using var app = await StartAsync(Connected(), new() { ["Features:connectors"] = "false" });
        var response = await app.SendAsync("GET /mcp", Token);
        Assert.Equal(401, (int)response.StatusCode);
        Assert.DoesNotContain("resource_metadata", response.Headers.WwwAuthenticate.ToString());
        Assert.Equal(404, (int)(await app.SendAsync("GET /.well-known/oauth-protected-resource")).StatusCode);
        Assert.Equal("key-1", await (await app.SendAsync("GET /mcp", TestApp.Key)).Content.ReadAsStringAsync());
    }

    [Fact]
    public void ASecretIsRecognizedAndStoredAsItsHash()
    {
        var secret = SecretTokens.Create("stories_key_");
        Assert.True(SecretTokens.IsWellFormed(secret, "stories_key_"));
        Assert.NotEqual(secret, SecretTokens.Create("stories_key_"));
        Assert.Equal(64, SecretTokens.Hash(secret).Length);
        foreach (var wrong in new[] { null, "", secret[..^1], secret + "a", secret[..^1] + "=", "poems_key__" + secret[12..] })
            Assert.False(SecretTokens.IsWellFormed(wrong, "stories_key_"));
    }
}
