using System.Net;
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Text.Json;
using Jagveer.Platform.Contracts.Accounts;
using Jagveer.Platform.Contracts.Problems;
using Jagveer.Platform.Runtime.Accounts;
using Jagveer.Platform.Runtime.Reports;
using Microsoft.Data.Sqlite;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.EntityFrameworkCore;

namespace Jagveer.Platform.Runtime.Tests;

public sealed class SupportBridgeTests
{
    [Fact]
    public void Reject_whitespace_in_the_service_header_before_startup()
    {
        static void Register(string key)
        {
            var configuration = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["AdministrationSupport:Enabled"] = "true",
                ["AdministrationSupport:Origin"] = "https://ops.test",
                ["AdministrationSupport:ServiceKey"] = key
            }).Build();
            SupportBridge.Register(new ServiceCollection(), configuration);
        }

        var key = Convert.ToBase64String(RandomNumberGenerator.GetBytes(64));
        Register(key);
        foreach (var invalid in new[] { " " + key, key + "\n", key.Insert(76, "\r\n"), key.Insert(8, "\t") })
            Assert.Throws<InvalidOperationException>(() => Register(invalid));
    }

    [Theory]
    [InlineData("http://ops.apps.svc.cluster.local:8081", "true", true)]
    [InlineData("http://ops.apps.svc.cluster.local:8081", null, false)]
    [InlineData("https://ops.test", null, true)]
    [InlineData("ftp://ops.test", "true", false)]
    public void Http_only_where_the_installation_says_so(string origin, string? allowed, bool starts)
    {
        var configuration = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["AdministrationSupport:Enabled"] = "true",
            ["AdministrationSupport:Origin"] = origin,
            ["AdministrationSupport:AllowPrivateHttp"] = allowed,
            ["AdministrationSupport:ServiceKey"] = Convert.ToBase64String(RandomNumberGenerator.GetBytes(32))
        }).Build();
        var failure = Record.Exception(() => SupportBridge.Register(new ServiceCollection(), configuration));
        Assert.Equal(starts, failure == null);
    }

    [Fact]
    public async Task Copies_go_along_only_when_the_installation_asks_for_them()
    {
        foreach (var copies in new[] { false, true })
        {
            using var handler = new Recorder();
            var client = new SupportBridge(() => new HttpClient(handler, false), "https://ops.test", "board", "test", ["post"], copies);
            await client.BugAsync(new BugReport("reporter", "Description", "/page", "1") { Log = "log", Screenshot = [1, 2] }, default);
            Assert.Equal(copies, client.SendsCopies);
            Assert.Equal(copies, handler.Sent.TryGetProperty("copy", out var copy));
            if (!copies) continue;
            Assert.Equal("/page", copy.GetProperty("path").GetString());
            Assert.Equal("log", copy.GetProperty("log").GetString());
            Assert.Equal([1, 2], copy.GetProperty("screenshot").GetBytesFromBase64());
            Assert.False(copy.TryGetProperty("browser", out _));
        }
    }

    [Fact]
    public async Task What_support_would_refuse_is_left_out_of_pasted_text()
    {
        using var handler = new Recorder();
        var client = new SupportBridge(() => new HttpClient(handler, false), "https://ops.test", "board", "test", [], copies: true);
        await client.BugAsync(new BugReport("reporter", "\u001b[31mRed\u0007\r\n\tagain", "/page", "1") { Log = "a\u0000b" }, default);
        Assert.Equal("[31mRed\r\n\tagain", handler.Sent.GetProperty("text").GetString());
        Assert.Equal("ab", handler.Sent.GetProperty("copy").GetProperty("log").GetString());
    }

    [Theory]
    [InlineData(400, "report-refused", 400)]
    [InlineData(413, "report-refused", 413)]
    [InlineData(409, "report-received", 409)]
    [InlineData(429, "report-limit", 429)]
    [InlineData(404, "support-unavailable", 503)]
    [InlineData(500, "support-unavailable", 503)]
    public async Task The_person_learns_whether_sending_it_again_can_help(int answer, string code, int status)
    {
        using var handler = new Recorder { Answer = (HttpStatusCode)answer };
        var client = new SupportBridge(() => new HttpClient(handler, false), "https://ops.test", "board", "test", []);
        var problem = await Assert.ThrowsAsync<ProblemException>(() => client.BugAsync(new BugReport("reporter", "Text", "/", "1"), default));
        Assert.Equal((code, status), (problem.Code, problem.Status));
        // For the log: a wrong key and an outage look the same to the person, not to who runs the app.
        if (status == 503) Assert.Contains($"{answer} to bugs", problem.InnerException!.Message);
    }

    private sealed class Recorder : HttpMessageHandler
    {
        public HttpStatusCode Answer { get; init; } = HttpStatusCode.OK;
        public JsonElement Sent { get; private set; }
        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
        {
            Sent = await request.Content!.ReadFromJsonAsync<JsonElement>(ct);
            return new(Answer) { Content = JsonContent.Create(new { id = Guid.NewGuid() }) };
        }
    }

    private sealed class Storage(DbContextOptions<Storage> options) : DbContext(options)
    {
        protected override void OnModelCreating(ModelBuilder modelBuilder)
        {
            modelBuilder.Entity<FeedCursor>().HasKey(x => x.Feed);
            modelBuilder.Entity<FeedCursor>().Property(x => x.Position).IsConcurrencyToken();
        }
    }

    private sealed class Visibility : IReportableContent
    {
        public List<ReportDecision> Changes { get; } = [];
        public Task<ReportedItem?> CopyAsync(string kind, string id, string reporterSub, CancellationToken ct) =>
            throw new NotSupportedException();
        public Task SetHiddenAsync(ReportDecision decision, CancellationToken ct)
        {
            Changes.Add(decision);
            return Task.CompletedTask;
        }
    }

    private sealed class Handler : HttpMessageHandler
    {
        public Guid Epoch { get; set; } = Guid.NewGuid();
        public bool Gap { get; set; }
        public string ItemId { get; set; } = Guid.NewGuid().ToString("D");
        public int Acks { get; set; }
        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
        {
            Assert.Equal("test", Assert.Single(request.Headers.GetValues("X-Instance-Key")));
            var url = request.RequestUri!;
            Assert.Equal("https://ops.test", url.GetLeftPart(UriPartial.Authority));
            var first = url.Query == "?after=0";
            var events = first ? new[] { new SupportBridge.Event(Gap ? 2 : 1, ItemId, "post", "v1", true, DateTimeOffset.UtcNow) } : [];
            switch (url.AbsolutePath)
            {
                case "/internal/support/v1/board/decisions":
                    if (!first) Assert.Equal("?after=1&epoch=" + Epoch, url.Query);
                    return new(HttpStatusCode.OK) { Content = JsonContent.Create(new SupportBridge.Page(Epoch, 1, events)) };
                case "/internal/support/v1/board/acknowledge":
                    Assert.Equal(1, (await request.Content!.ReadFromJsonAsync<JsonElement>(ct)).GetProperty("position").GetInt64());
                    Acks++;
                    return new(HttpStatusCode.OK) { Content = JsonContent.Create(new { Epoch, acknowledged = 1 }) };
                case "/internal/support/v1/board/bugs":
                    var payload = await request.Content!.ReadFromJsonAsync<JsonElement>(ct);
                    Assert.Equal(4, payload.EnumerateObject().Count());
                    Assert.DoesNotContain("private", payload.ToString());
                    return new(HttpStatusCode.OK) { Content = JsonContent.Create(new { id = Guid.NewGuid() }) };
                default: throw new InvalidOperationException();
            }
        }
    }

    [PostgresFact]
    public async Task Visibility_commit_runs_inside_the_provider_execution_strategy()
    {
        await using var server = new PostgresDatabase();
        using var handler = new Handler();
        var client = new SupportBridge(() => new HttpClient(handler, false), "https://ops.test", "board", "test", ["post"]);
        var visibility = new Visibility();
        await using var provider = new ServiceCollection()
            .AddDbContext<Storage>(o => o.UseNpgsql(server.Connection, n => n.EnableRetryOnFailure()))
            .AddSingleton<IReportableContent>(visibility).BuildServiceProvider(validateScopes: true);
        await using var scope = provider.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<Storage>();
        await db.Database.EnsureCreatedAsync();
        using var worker = new DecisionWorker<Storage>(provider.GetRequiredService<IServiceScopeFactory>(),
            TimeProvider.System, NullLogger<DecisionWorker<Storage>>.Instance, client);
        await Task.WhenAll(worker.RunAsync(default), worker.RunAsync(default));
        await worker.RunAsync(default);
        Assert.True(Assert.Single(visibility.Changes).Hidden);
        Assert.Equal(1, (await db.Set<FeedCursor>().SingleAsync()).Position);
        Assert.True(handler.Acks >= 1);
    }

    [Fact]
    public async Task Verify_before_applying_and_ack_only_saved_visibility()
    {
        using var handler = new Handler { Gap = true };
        var client = new SupportBridge(() => new HttpClient(handler, false), "https://ops.test", "board", "test", ["post"]);
        var visibility = new Visibility();
        await using var connection = new SqliteConnection("Data Source=:memory:");
        await connection.OpenAsync();
        await using var db = new Storage(new DbContextOptionsBuilder<Storage>().UseSqlite(connection).Options);
        await db.Database.EnsureCreatedAsync();
        await Assert.ThrowsAsync<ProblemException>(() => client.SyncAsync(db, visibility, default));
        Assert.Empty(visibility.Changes);
        Assert.Equal(0, handler.Acks);
        handler.Gap = false;
        foreach (var id in new[] { "42", Guid.Empty.ToString("D"), Guid.NewGuid().ToString("N") })
        {
            handler.ItemId = id;
            await Assert.ThrowsAsync<ProblemException>(() => client.SyncAsync(db, visibility, default));
            Assert.Empty(visibility.Changes);
            Assert.Equal(0, handler.Acks);
        }
        handler.ItemId = Guid.NewGuid().ToString("D");
        await client.SyncAsync(db, visibility, default);
        db.ChangeTracker.Clear();
        await client.SyncAsync(db, visibility, default);
        Assert.True(Assert.Single(visibility.Changes).Hidden);
        Assert.Equal(2, handler.Acks);
        Assert.Equal(1, (await db.Set<FeedCursor>().SingleAsync()).Position);
        await client.BugAsync(new BugReport("reporter", "Description", "/private", "1") { Log = "private" }, default);
    }
}
