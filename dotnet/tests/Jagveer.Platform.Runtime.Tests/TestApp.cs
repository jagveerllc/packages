using System.Net;
using System.Net.Http.Headers;
using System.Security.Claims;
using System.Security.Cryptography;
using System.Text.Encodings.Web;
using System.Text.Json;
using Jagveer.Platform.Contracts.Accounts;
using Jagveer.Platform.Runtime.Accounts;
using Jagveer.Platform.Runtime.Channels;
using Jagveer.Platform.Runtime.Downloads;
using Jagveer.Platform.Runtime.Hosting;
using Jagveer.Platform.Runtime.OutsideAccounts;
using Jagveer.Platform.Runtime.Problems;
using Jagveer.Platform.Runtime.Profiles;
using Jagveer.Platform.Runtime.Push;
using Jagveer.Platform.Runtime.RateLimits;
using Jagveer.Platform.Runtime.SignIn;
using Jagveer.Platform.Runtime.Workspaces;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage.ValueConversion;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using Microsoft.IdentityModel.JsonWebTokens;
using Microsoft.IdentityModel.Tokens;

namespace Jagveer.Platform.Runtime.Tests;

/// <summary>The tables that every app has, and two of an app's own, in SQLite.</summary>
public sealed class TestDb(DbContextOptions<TestDb> options) : DbContext(options)
{
    protected override void OnModelCreating(ModelBuilder modelBuilder)
    {
        modelBuilder.AddAccountTables().AddOutsideAccountTable().AddChannelTables().AddProfileTables().AddPushTables().AddDownloadTable();
        modelBuilder.Entity<Story>();
        modelBuilder.Entity<Membership>().HasKey(m => new { m.Person, m.Team });
    }

    // SQLite can't compare times with an offset.
    protected override void ConfigureConventions(ModelConfigurationBuilder configurationBuilder) =>
        configurationBuilder.Properties<DateTimeOffset>().HaveConversion<DateTimeOffsetToBinaryConverter>();
}

/// <summary>Something public, by the profile of its author.</summary>
public sealed record Story(string Id, string AuthorId);

/// <summary>Who is in which Team, by their IDs in Accounts.</summary>
public sealed record Membership(string Person, string Team);

/// <summary>A small app that is set up the way the real ones are, with Accounts and its sign-in answered by the test.</summary>
internal sealed class TestApp : IAsyncDisposable
{
    public const string Issuer = "https://login.example.org/realms/example";
    public const string Url = "https://stories.example.org";
    public const string Key = "stories_key_secret";

    public static readonly DateTimeOffset Start = DateTimeOffset.UtcNow;

    private static readonly RsaSecurityKey SigningKey = new(RSA.Create(2048)) { KeyId = "one" };

    /// <summary>Keeps the database while the app runs. Each context opens a connection of its own, because the workers use several at once.</summary>
    private readonly SqliteConnection _connection = new($"Data Source={Guid.NewGuid():N};Mode=Memory;Cache=Shared");
    private readonly WebApplication _app;

    private TestApp(Action<IServiceCollection>? services, Action<WebApplication>? endpoints, Dictionary<string, string?> settings)
    {
        Accounts = new FakeHttp(Answer);
        // As in a real one, whose own project is the app.
        var builder = WebApplication.CreateSlimBuilder(new WebApplicationOptions { ApplicationName = typeof(TestApp).Assembly.GetName().Name });
        builder.WebHost.UseTestServer();
        builder.Logging.ClearProviders().AddProvider(Log);
        builder.Configuration.AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["App:PublicUrl"] = Url,
            ["App:SigningSecret"] = "a fixture that nobody has to guess",
            ["Accounts:Url"] = "https://account.example.org",
            ["Accounts:ApiUrl"] = "http://accounts-api:8080",
            ["Accounts:Issuer"] = Issuer,
            ["Accounts:ClientSecret"] = "fixture"
        }).AddInMemoryCollection(settings);

        _connection.Open();
        builder.Services.AddDbContext<TestDb>(options => options.UseSqlite(_connection.ConnectionString));
        builder.Services.AddHosting<TestDb>(builder.Configuration);
        builder.Services.AddAppSecret(builder.Configuration);
        builder.Services.AddProblems();
        builder.Services.AddRateLimits(builder.Configuration);
        builder.Services.AddAccounts<TestDb>(builder.Configuration, "stories");
        builder.Services.AddHttpClient("accounts").ConfigurePrimaryHttpMessageHandler(() => Accounts);
        builder.Services.AddSignIn(options => options.UseKeys("stories_key_", KeyHandler.SchemeName))
            .AddConnections<Admission>("Stories", builder.Configuration.GetValue("Features:connectors", true), "stories.read", "stories.write")
            .AddScheme<AuthenticationSchemeOptions, KeyHandler>(KeyHandler.SchemeName, null);
        builder.Services.AddSingleton(this);
        services?.Invoke(builder.Services);

        _app = builder.Build();
        _app.UseHosting();
        _app.UseProblems();
        _app.UseAccounts();
        _app.MapHealth();
        _app.MapConnections();
        _app.MapGet("/api/open", () => "open");
        _app.MapGet("/api/me", (ClaimsPrincipal user) => user.FindFirstValue("sub")).RequireAuthorization();
        _app.MapGet("/api/stories", (ClaimsPrincipal user) => user.AgentId() ?? "person").RequireAuthorization().AllowKeys("read");
        _app.MapPost("/api/stories", () => "made").RequireAuthorization().AllowKeys("write");
        _app.MapGet("/mcp", (ClaimsPrincipal user) => user.AgentId()).ForAgents();
        endpoints?.Invoke(_app);
        using var scope = _app.Services.CreateScope();
        scope.ServiceProvider.GetRequiredService<TestDb>().Database.EnsureCreated();
    }

    public static async Task<TestApp> StartAsync(
        Action<IServiceCollection>? services = null, Action<WebApplication>? endpoints = null, Dictionary<string, string?>? settings = null)
    {
        var app = new TestApp(services, endpoints, settings ?? []);
        await app._app.StartAsync();
        return app;
    }

    /// <summary>What Accounts and its sign-in were asked, apart from the documents of the sign-in.</summary>
    public FakeHttp Accounts { get; }

    public TestLog Log { get; } = new();

    public IServiceProvider Services => _app.Services;

    public TestServer Server => _app.GetTestServer();

    /// <summary>What <c>/v1</c> answers. Unset, nothing is there.</summary>
    public Func<FakeHttp.Request, HttpResponseMessage>? AccountsApi { get; set; }

    /// <summary>Accounts and its sign-in don't answer.</summary>
    public bool Away { get; set; }

    /// <summary>What the app says about a connected assistant's workspace.</summary>
    public Func<Connection, ClaimedWorkspace, IEnumerable<Claim>?> Admit { get; set; } = (_, _) => [];

    /// <summary>The person that <see cref="Key"/> acts for.</summary>
    public string? KeyOf { get; set; } = "ada";

    public async Task<HttpResponseMessage> SendAsync(string request, string? token = null, HttpContent? body = null, Guid? requestId = null)
    {
        var parts = request.Split(' ');
        using var message = new HttpRequestMessage(new HttpMethod(parts[0]), parts[1]) { Content = body };
        if (token is not null) message.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
        if (requestId.HasValue) message.Headers.Add("Idempotency-Key", requestId.Value.ToString("D"));
        return await _app.GetTestClient().SendAsync(message);
    }

    public async Task<T> UseDbAsync<T>(Func<TestDb, Task<T>> use)
    {
        await using var scope = Services.CreateAsyncScope();
        return await use(scope.ServiceProvider.GetRequiredService<TestDb>());
    }

    public Task SaveAsync(object row) => UseDbAsync(db =>
    {
        db.Add(row);
        return db.SaveChangesAsync();
    });

    /// <summary>An access token as Accounts' sign-in makes it. Null removes a claim.</summary>
    public static string Token(string sub = "ada", object? workspaces = null, DateTimeOffset? issuedAt = null,
        string? audience = "stories", string issuer = Issuer, SecurityKey? key = null, Dictionary<string, object?>? claims = null, string? type = null)
    {
        var all = new Dictionary<string, object?>
        {
            ["sub"] = sub, ["typ"] = "Bearer", ["azp"] = "stories", ["name"] = "Ada", ["email"] = "ada@example.org", ["email_verified"] = true,
            ["workspaces"] = JsonSerializer.SerializeToElement(workspaces ?? Array.Empty<object>())
        };
        foreach (var (name, value) in claims ?? []) all[name] = value;
        var at = (issuedAt ?? DateTimeOffset.UtcNow).UtcDateTime;
        return new JsonWebTokenHandler { SetDefaultTimesOnTokenCreation = false }.CreateToken(new SecurityTokenDescriptor
        {
            TokenType = type, Issuer = issuer, Audience = audience, IssuedAt = at, NotBefore = at, Expires = at.AddMinutes(5),
            SigningCredentials = new SigningCredentials(key ?? SigningKey, SecurityAlgorithms.RsaSha256),
            Claims = all.Where(claim => claim.Value is not null).ToDictionary(claim => claim.Key, claim => claim.Value!)
        });
    }

    public static object Workspace(string role = "admin", int revision = 7, string[]? features = null, string product = "stories",
        string id = "ws_1", string slug = "studio", string kind = "team") => new
    {
        id, slug, name = "Studio", kind, role, v = revision,
        products = new Dictionary<string, object>
        {
            [product] = new { tier = "team", features = features ?? ["publish"], limits = new { members = 5 }, unlimited = Array.Empty<string>() }
        }
    };

    private HttpResponseMessage Answer(FakeHttp.Request request)
    {
        if (Away) throw new HttpRequestException("No route to host");
        return request.Line switch
        {
            "GET realms/example/.well-known/openid-configuration" => FakeHttp.Reply(HttpStatusCode.OK, JsonSerializer.Serialize(new
            {
                issuer = Issuer, jwks_uri = Issuer + "/certs", token_endpoint = Issuer + "/token"
            })),
            "GET realms/example/certs" => FakeHttp.Reply(HttpStatusCode.OK, JsonSerializer.Serialize(new
            {
                keys = new[] { PublicKey() }
            })),
            "POST realms/example/token" => FakeHttp.Reply(HttpStatusCode.OK, """{"access_token":"service","expires_in":300,"token_type":"Bearer"}"""),
            _ => AccountsApi?.Invoke(request) ?? FakeHttp.Reply(HttpStatusCode.NotFound)
        };
    }

    private static object PublicKey()
    {
        var parameters = SigningKey.Rsa.ExportParameters(false);
        return new
        {
            kty = "RSA", use = "sig", alg = "RS256", kid = SigningKey.KeyId,
            n = Base64UrlEncoder.Encode(parameters.Modulus), e = Base64UrlEncoder.Encode(parameters.Exponent)
        };
    }

    public async ValueTask DisposeAsync()
    {
        await _app.DisposeAsync();
        await _connection.DisposeAsync();
    }

    /// <summary>The app's own API keys.</summary>
    private sealed class KeyHandler(IOptionsMonitor<AuthenticationSchemeOptions> options, ILoggerFactory logger, UrlEncoder encoder, TestApp app)
        : AuthenticationHandler<AuthenticationSchemeOptions>(options, logger, encoder)
    {
        public const string SchemeName = "Key";

        protected override Task<AuthenticateResult> HandleAuthenticateAsync() => Task.FromResult(
            BearerChallenge.TokenOf(Request) is Key
                ? AuthenticateResult.Success(new AuthenticationTicket(Agents.ForKey(SchemeName, app.KeyOf, "key-1", ["read"]), SchemeName))
                : AuthenticateResult.Fail("No such key."));

        protected override Task HandleChallengeAsync(AuthenticationProperties properties)
        {
            BearerChallenge.Write(Context);
            return Task.CompletedTask;
        }
    }

    private sealed class Admission(TestApp app) : IConnectionAdmission
    {
        public Task<IEnumerable<Claim>?> AdmitAsync(Connection connection, ClaimedWorkspace workspace, CancellationToken ct) =>
            Task.FromResult(app.Admit(connection, workspace));
    }
}

/// <summary>Keeps what the app logged.</summary>
internal sealed class TestLog : ILoggerProvider, ILogger
{
    private readonly List<(LogLevel Level, string Message)> _entries = [];

    public IReadOnlyList<(LogLevel Level, string Message)> Entries
    {
        get { lock (_entries) return [.. _entries]; }
    }

    public ILogger CreateLogger(string categoryName) => this;

    public IDisposable? BeginScope<TState>(TState state) where TState : notnull => null;

    public bool IsEnabled(LogLevel logLevel) => true;

    public void Log<TState>(LogLevel logLevel, EventId eventId, TState state, Exception? exception, Func<TState, Exception?, string> formatter)
    {
        lock (_entries) _entries.Add((logLevel, formatter(state, exception)));
    }

    public void Dispose() { }
}

internal static class Answers
{
    /// <summary>The status and the problem's code, which are what clients branch on.</summary>
    public static async Task<(int Status, string? Code)> CodeAsync(this HttpResponseMessage response)
    {
        var problem = await response.ProblemAsync();
        Assert.Equal(problem.GetProperty("type").GetString(), problem.GetProperty("code").GetString());
        Assert.Equal((int)response.StatusCode, problem.GetProperty("status").GetInt32());
        return ((int)response.StatusCode, problem.GetProperty("code").GetString());
    }

    public static async Task<JsonElement> ProblemAsync(this HttpResponseMessage response)
    {
        Assert.Equal("application/problem+json", response.Content.Headers.ContentType?.MediaType);
        return JsonSerializer.Deserialize<JsonElement>(await response.Content.ReadAsStringAsync());
    }
}
