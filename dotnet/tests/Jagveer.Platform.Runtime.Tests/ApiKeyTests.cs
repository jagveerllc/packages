using System.Net;
using System.Net.Http.Json;
using System.Security.Claims;
using System.Text.Json;
using Jagveer.Platform.Contracts.Problems;
using Jagveer.Platform.Runtime.Accounts;
using Jagveer.Platform.Runtime.Keys;
using Jagveer.Platform.Runtime.SignIn;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Builder;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;

namespace Jagveer.Platform.Runtime.Tests;

public sealed class ApiKeyTests
{
    private const string Keys = "/api/workspaces/studio/api-keys";

    /// <summary>Ada is the Admin and Ben a Viewer of studio (<c>ws_1</c>). Nobody else is in it.</summary>
    private sealed class Rules(Log log) : IApiKeyRules
    {
        public Task<KeyPermit?> FindAsync(string sub, string workspace, bool making, CancellationToken ct)
        {
            if (making && log.NotInPlan) throw new FeatureNotIncludedException("agents");
            return Task.FromResult(workspace != "studio" ? null : sub switch
            {
                "ada" => new KeyPermit("ws_1", ["look", "change", "share"], ManagesAll: true),
                "ben" => new KeyPermit("ws_1", ["look"], ManagesAll: false),
                _ => null
            });
        }

        public Task<IReadOnlyDictionary<string, string>> ReadNamesAsync(IReadOnlyCollection<string> subs, CancellationToken ct) =>
            Task.FromResult<IReadOnlyDictionary<string, string>>(subs.ToDictionary(sub => sub, sub => sub.ToUpperInvariant()));

        public Task LogAsync(ApiKey key, bool revoked, string by, CancellationToken ct)
        {
            log.Lines.Add($"{by} {(revoked ? "revoked" : "made")} {key.Name} of {key.Subject}");
            return Task.CompletedTask;
        }
    }

    private sealed class Log
    {
        public List<string> Lines { get; } = [];
        public bool NotInPlan { get; set; }
    }

    private static Task<TestApp> StartAsync(Log? log = null, bool enabled = true) => TestApp.StartAsync(
        services =>
        {
            services.AddSingleton(log ?? new Log());
            services.AddSingleton(InstanceConfigurationReader.ReadProduct(
                new ConfigurationBuilder().AddInMemoryCollection([new("Features:apiKeys", $"{enabled}")]).Build(), "stories", "apiKeys"));
            new AuthenticationBuilder(services).AddApiKeys<Rules>("tales_key_", "look", "change", "share");
        },
        app =>
        {
            app.MapApiKeys();
            app.MapGet("/api/tales", (ClaimsPrincipal user) => $"{user.FindFirstValue("sub")} {user.AgentWorkspaceId()} {user.AgentName()}")
                .RequireAuthorization().AllowKeys("look");
            app.MapPost("/api/tales", () => "made").RequireAuthorization().AllowKeys("change");
        });

    private static async Task<JsonElement> MakeAsync(TestApp app, object body, string sub = "ada")
    {
        var answer = await app.SendAsync($"POST {Keys}", TestApp.Token(sub), JsonContent.Create(body));
        Assert.Equal(HttpStatusCode.Created, answer.StatusCode);
        Assert.Equal("no-store", answer.Headers.CacheControl?.ToString());
        return await answer.Content.ReadFromJsonAsync<JsonElement>();
    }

    private static async Task<List<JsonElement>> ListAsync(TestApp app, string sub = "ada") =>
        [.. (await (await app.SendAsync($"GET {Keys}", TestApp.Token(sub))).Content.ReadFromJsonAsync<JsonElement>()).GetProperty("items").EnumerateArray()];

    [Fact]
    public async Task AKeyIsShownOnceAndActsForItsPersonInOneWorkspace()
    {
        var log = new Log();
        await using var app = await StartAsync(log);
        var made = await MakeAsync(app, new { name = " Weekly  report ", scopes = new[] { "change", "look" }, expiresInDays = 7 });
        var secret = made.GetProperty("secret").GetString()!;
        var key = made.GetProperty("key");
        Assert.StartsWith("tales_key_", secret);
        Assert.Equal(("Weekly report", secret[..16], """["look","change"]""", true, JsonValueKind.Null),
            (key.GetProperty("name").GetString(), key.GetProperty("prefix").GetString(), key.GetProperty("scopes").GetRawText(),
                key.GetProperty("mine").GetBoolean(), key.GetProperty("lastUsedAt").ValueKind));
        Assert.Equal(7, (key.GetProperty("expiresAt").GetDateTimeOffset() - key.GetProperty("createdAt").GetDateTimeOffset()).TotalDays);

        Assert.Equal("ada ws_1 Weekly report", await (await app.SendAsync("GET /api/tales", secret)).Content.ReadAsStringAsync());
        Assert.Equal(HttpStatusCode.OK, (await app.SendAsync("POST /api/tales", secret)).StatusCode);
        var listed = Assert.Single(await ListAsync(app));
        Assert.Equal(JsonValueKind.String, listed.GetProperty("lastUsedAt").ValueKind);
        Assert.DoesNotContain(secret, listed.GetRawText());
        var stored = await app.UseDbAsync(db => db.Set<ApiKey>().SingleAsync());
        Assert.Equal(SecretTokens.Hash(secret), stored.Hash);

        // It can't make, see or revoke keys.
        Assert.Equal((403, "insufficient-scope"), await (await app.SendAsync($"GET {Keys}", secret)).CodeAsync());
        Assert.Equal((403, "insufficient-scope"), await (await app.SendAsync($"POST {Keys}", secret, JsonContent.Create(new { name = "x" }))).CodeAsync());

        Assert.Equal(HttpStatusCode.NoContent, (await app.SendAsync($"DELETE {Keys}/{stored.Id}", TestApp.Token())).StatusCode);
        Assert.Equal((404, "not-found"), await (await app.SendAsync($"DELETE {Keys}/{stored.Id}", TestApp.Token())).CodeAsync());
        Assert.Equal((401, "unauthorized"), await (await app.SendAsync("GET /api/tales", secret)).CodeAsync());
        Assert.Empty(await ListAsync(app));
        Assert.Equal(["ada made Weekly report of ada", "ada revoked Weekly report of ada"], log.Lines);
    }

    [Theory]
    [InlineData("""{}""", 400, "invalid-request")]
    [InlineData("""{"name":"  "}""", 400, "invalid-request")]
    [InlineData("""{"name":"a\u0007b"}""", 400, "invalid-request")]
    [InlineData("""{"name":"a","scopes":[]}""", 400, "invalid-request")]
    [InlineData("""{"name":"a","scopes":["change"]}""", 400, "invalid-request")]
    [InlineData("""{"name":"a","scopes":["look","rule"]}""", 400, "invalid-request")]
    [InlineData("""{"name":"a","scopes":["look",null]}""", 400, "invalid-request")]
    [InlineData("""{"name":"a","expiresInDays":0}""", 400, "invalid-request")]
    [InlineData("""{"name":"a","expiresInDays":366}""", 400, "invalid-request")]
    [InlineData("""{"name":"a","scopes":["look","change"]}""", 422, "scope-not-allowed")]
    public async Task AWrongKeyIsRefused(string body, int status, string code)
    {
        await using var app = await StartAsync();
        var answer = await app.SendAsync($"POST {Keys}", TestApp.Token("ben"), new StringContent(body, null, "application/json"));
        Assert.Equal((status, code), await answer.CodeAsync());
        if (status == 422) Assert.Equal("""["look"]""", (await answer.ProblemAsync()).GetProperty("allowed").GetRawText());
    }

    [Fact]
    public async Task MembersSeeTheirOwnAndAdminsEveryones()
    {
        var log = new Log();
        await using var app = await StartAsync(log);
        await MakeAsync(app, new { name = "Ada's" });
        var ben = (await MakeAsync(app, new { name = "Ben's" }, "ben")).GetProperty("key");
        Assert.Equal(["Ben's"], (await ListAsync(app, "ben")).Select(key => key.GetProperty("name").GetString()));
        Assert.Equal([("BEN", false), ("ADA", true)],
            (await ListAsync(app)).Select(key => (key.GetProperty("owner").GetString(), key.GetProperty("mine").GetBoolean())));

        var ada = (await ListAsync(app)).Single(key => key.GetProperty("mine").GetBoolean()).GetProperty("id").GetString();
        Assert.Equal(404, (await (await app.SendAsync($"DELETE {Keys}/{ada}", TestApp.Token("ben"))).CodeAsync()).Status);
        Assert.Equal(404, (await (await app.SendAsync($"GET {Keys}", TestApp.Token("eve"))).CodeAsync()).Status);
        Assert.Equal(404, (await (await app.SendAsync("GET /api/workspaces/other/api-keys", TestApp.Token())).CodeAsync()).Status);

        // Whoever loses the plan can still see and revoke keys.
        Assert.All(await ListAsync(app), key => Assert.True(key.GetProperty("available").GetBoolean()));
        log.NotInPlan = true;
        Assert.All(await ListAsync(app), key => Assert.False(key.GetProperty("available").GetBoolean()));
        Assert.Equal((402, "feature-not-included"), await (await app.SendAsync($"POST {Keys}", TestApp.Token(), JsonContent.Create(new { name = "x" }))).CodeAsync());
        Assert.Equal(HttpStatusCode.NoContent, (await app.SendAsync($"DELETE {Keys}/{ben.GetProperty("id").GetString()}", TestApp.Token())).StatusCode);
        Assert.Contains("ada revoked Ben's of ben", log.Lines);
    }

    [Fact]
    public async Task NoKeyWorksWhileTheyAreOff()
    {
        var secret = SecretTokens.Create("tales_key_");
        await using var app = await StartAsync(enabled: false);
        await app.SaveAsync(Row("old", "ws_1", secret: secret));
        Assert.Equal((401, "unauthorized"), await (await app.SendAsync("GET /api/tales", secret)).CodeAsync());
        Assert.Equal((404, "feature-disabled"), await (await app.SendAsync($"POST {Keys}", TestApp.Token(), JsonContent.Create(new { name = "x" }))).CodeAsync());
        var key = Assert.Single(await ListAsync(app));
        Assert.False(key.GetProperty("available").GetBoolean());
        await using var scope = app.Services.CreateAsyncScope();
        Assert.Null(await scope.ServiceProvider.GetRequiredService<ApiKeys>().FindAsync(key.GetProperty("id").GetGuid(), default));
        Assert.Equal(HttpStatusCode.NoContent, (await app.SendAsync($"DELETE {Keys}/{key.GetProperty("id").GetString()}", TestApp.Token())).StatusCode);
    }

    [Fact]
    public async Task OnePersonHasTwentyThatWork()
    {
        await using var app = await StartAsync();
        for (var i = 0; i < 20; i++) await app.SaveAsync(Row($"{i}", "ws_1"));
        await app.SaveAsync(Row("elsewhere", "ws_2"));
        var refused = await app.SendAsync($"POST {Keys}", TestApp.Token(), JsonContent.Create(new { name = "x" }));
        Assert.Equal((409, "too-many-api-keys"), await refused.CodeAsync());
        await app.UseDbAsync(db => db.Set<ApiKey>().Where(key => key.Name == "3").ExecuteUpdateAsync(set => set.SetProperty(key => key.ExpiresAt, TestApp.Start)));
        await MakeAsync(app, new { name = "x" });
    }

    [Fact]
    public async Task AnExpiredKeyStaysInTheListForAMonth()
    {
        var secret = SecretTokens.Create("tales_key_");
        await using var app = await StartAsync();
        var now = DateTimeOffset.UtcNow;
        await app.SaveAsync(Row("expired", "ws_1", secret: secret, expiresAt: now.AddDays(-29)));
        await app.SaveAsync(Row("long gone", "ws_1", expiresAt: now.AddDays(-31)));
        Assert.Equal((401, "unauthorized"), await (await app.SendAsync("GET /api/tales", secret)).CodeAsync());
        await using var scope = app.Services.CreateAsyncScope();
        var expired = await app.UseDbAsync(db => db.Set<ApiKey>().SingleAsync(key => key.Name == "expired"));
        Assert.Null(await scope.ServiceProvider.GetRequiredService<ApiKeys>().FindAsync(expired.Id, default));

        await new AccountsWorker<TestDb>(app.Services.GetRequiredService<IServiceScopeFactory>(), TimeProvider.System,
            NullLogger<AccountsWorker<TestDb>>.Instance).RunAsync(default);
        Assert.Equal(["expired"], await app.UseDbAsync(db => db.Set<ApiKey>().Select(key => key.Name).ToListAsync()));
    }

    [Fact]
    public async Task WhoeverLeavesATeamLosesTheirKeysThere()
    {
        await using var app = await TestApp.StartAsync(services => services.AddScoped<ISignInStore, Store>());
        var now = DateTimeOffset.UtcNow;
        await app.SaveAsync(Row("left", "ws_2", createdAt: now.AddMinutes(-9)));
        await app.SaveAsync(Row("stays", "ws_1", createdAt: now.AddMinutes(-9)));
        await app.SaveAsync(Row("joined since", "ws_3", createdAt: now.AddMinutes(1)));
        await app.SaveAsync(Row("somebody else's", "ws_2", sub: "ben", createdAt: now.AddMinutes(-9)));
        Assert.Equal(HttpStatusCode.OK, (await app.SendAsync("GET /api/me", TestApp.Token(workspaces: new[] { TestApp.Workspace() }, issuedAt: now))).StatusCode);
        Assert.Equal(["joined since", "somebody else's", "stays"],
            (await app.UseDbAsync(db => db.Set<ApiKey>().Select(key => key.Name).ToListAsync())).Order());
    }

    [PostgresFact]
    public async Task TheTableWorksInPostgreSql()
    {
        await using var database = new PostgresDatabase();
        await using var db = new PostgresDb(new DbContextOptionsBuilder<PostgresDb>().UseNpgsql(database.Connection).Options);
        await db.Database.EnsureCreatedAsync();
        var clock = new FakeClock();
        var log = new Log();
        var instance = InstanceConfigurationReader.ReadProduct(new ConfigurationBuilder().Build(), "stories", "apiKeys");
        var keys = new ApiKeys(new AccountsDb(db), new Rules(log), new ApiKeySettings("tales_key_", ["look", "change"]), clock, instance);
        var made = await keys.MakeAsync("ada", "studio", new("Report", ["change", "look"], null), default);
        Assert.Equal(["look", "change"], (await keys.UseAsync(made.Secret, default))!.Scopes);
        clock.Now += TimeSpan.FromSeconds(59);
        await keys.UseAsync(made.Secret, default);
        Assert.Equal(clock.GetUtcNow().AddSeconds(-59), Assert.Single(await keys.ListAsync("ada", "studio", default)).LastUsedAt);
        clock.Now += TimeSpan.FromSeconds(1);
        await keys.UseAsync(made.Secret, default);
        Assert.Equal(clock.GetUtcNow(), Assert.Single(await keys.ListAsync("ada", "studio", default)).LastUsedAt);
        Assert.NotNull(await keys.FindAsync(made.Key.Id, default));
        clock.Now += TimeSpan.FromDays(90);
        Assert.Null(await keys.UseAsync(made.Secret, default));
        await keys.MakeAsync("ada", "studio", new("New", ["look"], null), default);
        var rows = await keys.ListAsync("ada", "studio", default);
        Assert.True(rows[0].Available);
        Assert.False(rows[1].Available);
        await keys.RevokeAsync("ada", "studio", rows[0].Id, default);
        await keys.RevokeAsync("ada", "studio", made.Key.Id, default);
        Assert.Empty(await keys.ListAsync("ada", "studio", default));
    }

    private sealed class PostgresDb(DbContextOptions<PostgresDb> options) : DbContext(options)
    {
        protected override void OnModelCreating(ModelBuilder modelBuilder) => modelBuilder.AddAccountTables();
    }

    private sealed class Store : ISignInStore
    {
        public Task SaveAsync(SignedInPerson person, SignedInWorkspaces? workspaces, CancellationToken ct) => Task.CompletedTask;

        public Task SaveWorkspacesAsync(string sub, SignedInWorkspaces workspaces, CancellationToken ct) => Task.CompletedTask;
    }

    private static ApiKey Row(string name, string workspace, string sub = "ada", string? secret = null, DateTimeOffset? createdAt = null,
        DateTimeOffset? expiresAt = null) => new()
    {
        Id = Guid.NewGuid(), Subject = sub, WorkspaceId = workspace, Name = name, Prefix = "tales_key_abcdef",
        Hash = SecretTokens.Hash(secret ?? Guid.NewGuid().ToString()), Scopes = ["look"], CreatedAt = createdAt ?? TestApp.Start.AddMinutes(-9),
        ExpiresAt = expiresAt ?? TestApp.Start.AddDays(9)
    };
}
