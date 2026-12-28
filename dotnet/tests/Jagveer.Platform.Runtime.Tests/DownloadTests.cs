using System.Net;
using Jagveer.Platform.Contracts.Problems;
using Jagveer.Platform.Runtime.Accounts;
using Jagveer.Platform.Runtime.Downloads;
using Jagveer.Platform.Runtime.RateLimits;
using Jagveer.Platform.Runtime.Workspaces;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;

namespace Jagveer.Platform.Runtime.Tests;

public sealed class DownloadTests
{
    private const long Mb = 1024 * 1024;

    private readonly FakeClock _clock = new() { Now = new DateTimeOffset(2026, 12, 25, 22, 0, 0, TimeSpan.Zero) };

    [Fact]
    public async Task VisitorsStopAtTheLimitAndMembersAtTwiceTheLimit()
    {
        await using var app = await StartAsync();
        var meter = Meter(app);
        for (var file = 0; file < 10; file++) Assert.True(await meter.TryCountAsync("ws_a", 10, member: false, Mb, default));
        Assert.False(await meter.TryCountAsync("ws_a", 10, member: false, 1, default));
        for (var file = 0; file < 10; file++) Assert.True(await meter.TryCountAsync("ws_a", 10, member: true, Mb, default));
        Assert.False(await meter.TryCountAsync("ws_a", 10, member: true, 1, default));
        Assert.Equal(20 * Mb, (await meter.ReadAsync(["ws_a", "ws_b"], default))["ws_a"]);
        // Another workspace has its own, and a plan without the limit has none.
        Assert.True(await meter.TryCountAsync("ws_b", 10, member: false, Mb, default));
        Assert.True(await meter.TryCountAsync("ws_a", null, member: false, 500 * Mb, default));
        // Nothing is sent after a 304, and a file that is larger than the limit never fits.
        Assert.True(await meter.TryCountAsync("ws_a", 0, member: false, 0, default));
        Assert.False(await meter.TryCountAsync("ws_c", 1, member: false, Mb + 1, default));
    }

    [Fact]
    public async Task MemberTrafficWarnsAtThePlansLimitBeforeTheMemberExtension()
    {
        await using var app = await StartAsync();
        var meter = app.Services.GetRequiredService<DownloadMeter>();
        await meter.CountAsync("ws_a", 10, member: true, 8 * Mb, default);
        Assert.Single(app.Log.Entries, entry => entry.Message.Contains("used 80%"));
        await meter.CountAsync("ws_a", 10, member: true, 8 * Mb, default);
        Assert.Single(app.Log.Entries, entry => entry.Message.Contains("used 80%"));
    }

    [Fact]
    public async Task ANewMonthStartsAtNothing()
    {
        await using var app = await StartAsync();
        var meter = Meter(app);
        Assert.True(await meter.TryCountAsync("ws_a", 1, member: false, Mb, default));
        Assert.False(await meter.TryCountAsync("ws_a", 1, member: false, 1, default));
        Assert.Equal(new DateTimeOffset(2027, 1, 1, 0, 0, 0, TimeSpan.Zero), meter.NextMonth);
        _clock.Now = meter.NextMonth;
        Assert.True(await meter.TryCountAsync("ws_a", 1, member: false, Mb, default));
        Assert.Equal(new FilesUsage(5, Mb, new DateTimeOffset(2027, 2, 1, 0, 0, 0, TimeSpan.Zero)), await meter.UsageAsync("ws_a", 5, default));
        Assert.Equal(0, (await meter.UsageAsync("ws_b", 5, default)).DownloadedBytes);
    }

    [Fact]
    public async Task WhatAServerTookAheadIsGivenBackWhenTheWorkspaceIsQuiet()
    {
        await using var app = await StartAsync();
        var meter = Meter(app);
        await meter.CountAsync("ws_a", 1024, member: false, 1000, default);
        Assert.Equal(8 * Mb, meter.Unused("ws_a"));
        Assert.Equal(8 * Mb + 1000, (await meter.ReadAsync(["ws_a"], default))["ws_a"]);

        // The next file needs no database.
        await meter.CountAsync("ws_a", 1024, member: false, 1000, default);
        Assert.Equal(8 * Mb - 1000, meter.Unused("ws_a"));
        await meter.GiveBackAsync(all: false, default);
        Assert.Equal(8 * Mb - 1000, meter.Unused("ws_a"));

        _clock.Now += DownloadMeter.IdleReturn;
        await meter.GiveBackAsync(all: false, default);
        Assert.Equal((0, 2000), (meter.Unused("ws_a"), (await meter.ReadAsync(["ws_a"], default))["ws_a"]));

        await meter.CountAsync("ws_a", 1024, member: true, 1000, default);
        await meter.GiveBackAsync(all: true, default);
        Assert.Equal((0, 3000), (meter.Unused("ws_a"), (await meter.ReadAsync(["ws_a"], default))["ws_a"]));
    }

    [Fact]
    public async Task ARefusalSaysWhenDownloadsStartAgain()
    {
        await using var app = await StartAsync(routes => routes.MapGet("/file", async (DownloadMeter meter, CancellationToken ct) =>
        {
            await meter.CountAsync("ws_a", 0, member: false, 5, ct);
            return "never";
        }).AllowAnonymous());
        using var answer = await app.SendAsync("GET /file");
        Assert.Equal(HttpStatusCode.TooManyRequests, answer.StatusCode);
        Assert.Equal(TimeSpan.FromHours(6 * 24 + 2), answer.Headers.RetryAfter!.Delta);
        var problem = await answer.Content.ReadAsStringAsync();
        Assert.Contains("\"code\":\"download-limit\"", problem);
        Assert.Contains("Downloads start again on January 1.", problem);
    }

    [Fact]
    public void APlanThatDoesNotNameTheLimitHasNone()
    {
        Assert.Null(DownloadMeter.LimitOf(WorkspaceEntitlements.NotIncluded));
        var limits = new Dictionary<string, int?> { [DownloadMeter.PlanLimit] = 2048 };
        Assert.Equal(2048, DownloadMeter.LimitOf(new WorkspaceEntitlements("free", new HashSet<string>(), limits)));
    }

    [PostgresFact]
    public async Task SeveralServersNeverGoPastTheLimitTogether()
    {
        await using var database = new PostgresDatabase();
        await using var services = new ServiceCollection()
            .AddDbContext<DownloadDb>(options => options.UseNpgsql(database.Connection))
            .AddScoped(provider => new AccountsDb(provider.GetRequiredService<DownloadDb>()))
            .BuildServiceProvider();
        await using (var scope = services.CreateAsyncScope())
            await scope.ServiceProvider.GetRequiredService<DownloadDb>().Database.EnsureCreatedAsync();

        const int limit = 64;
        var servers = Enumerable.Range(0, 4).Select(_ => Meter(services)).ToArray();
        long sent = 0;
        await Task.WhenAll(Enumerable.Range(0, 40).Select(async client =>
        {
            await Task.Yield();
            for (var file = 0; file < 20; file++)
                if (await servers[client % 4].TryCountAsync("ws_a", limit, member: false, 100_000 + client, default))
                    Interlocked.Add(ref sent, 100_000 + client);
        }));
        var used = (await servers[0].ReadAsync(["ws_a"], default))["ws_a"];
        Assert.True(used <= limit * Mb, $"{used}");
        Assert.Equal(sent, used - servers.Sum(server => server.Unused("ws_a")));
        foreach (var server in servers) await server.GiveBackAsync(all: true, default);
        Assert.Equal(sent, (await servers[0].ReadAsync(["ws_a"], default))["ws_a"]);
        // What is left over once all have given back can still be used.
        Assert.InRange(limit * Mb - sent, 0, 9 * Mb);
    }

    [Fact]
    public async Task AVisitorHasAShareOfWhatHasNoLimit()
    {
        const int all = 512;
        await using var app = await StartAsync(routes => routes.MapGet("/file/{workspace}", async (
            string workspace, int mb, int? limit, bool? member, DownloadMeter meter, CancellationToken ct) =>
        {
            await meter.CountAsync(workspace, limit, member is true, mb * Mb, ct);
            return "sent";
        }).AllowAnonymous(), new() { ["RateLimits:VisitorDownloadsMb"] = $"{all}" });
        Assert.Equal(HttpStatusCode.OK, (await app.SendAsync("GET /file/ws_a?mb=500")).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await app.SendAsync("GET /file/ws_a?mb=12")).StatusCode);
        var refused = await app.SendAsync("GET /file/ws_a?mb=1");
        Assert.Equal((429, "rate-limited"), await refused.CodeAsync());
        Assert.InRange(refused.Headers.RetryAfter!.Delta!.Value, TimeSpan.FromSeconds(1), TimeSpan.FromHours(1));

        // It is this visitor's, of this workspace, and only where the plan has no limit of its own. Nothing that was refused is counted.
        Assert.Equal(HttpStatusCode.OK, (await app.SendAsync("GET /file/ws_a?mb=1", TestApp.Token())).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await app.SendAsync("GET /file/ws_b?mb=1")).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await app.SendAsync("GET /file/ws_a?mb=1&member=true")).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await app.SendAsync("GET /file/ws_a?mb=1&limit=2000")).StatusCode);
        var meter = app.Services.GetRequiredService<DownloadMeter>();
        await meter.GiveBackAsync(all: true, default);
        Assert.Equal((all + 3) * Mb, (await meter.ReadAsync(["ws_a"], default))["ws_a"]);
    }

    [Fact]
    public void AShareIsAPartOfTheMonthOrTheSettingWithoutALimit()
    {
        const int month = 50 * 1024;
        using var shares = Shares(1024);
        Assert.True(shares.TryTake("visitor", "ws_a", month, month / VisitorShares.Part * Mb));
        Assert.False(shares.TryTake("visitor", "ws_a", month, Mb));
        Assert.False(shares.HasLeft("visitor", "ws_a", month));
        Assert.True(shares.TryTake("another", "ws_a", month, Mb));
        // Without a limit it is what the setting says. A file larger than all of it can be opened once.
        Assert.True(shares.HasLeft("visitor", "ws_a", null));
        Assert.True(shares.TryTake("visitor", "ws_a", null, 2048 * Mb));
        Assert.False(shares.TryTake("visitor", "ws_a", null, 1));
        // Without the setting there is no end.
        using var none = Shares(null);
        for (var file = 0; file < 10; file++) Assert.True(none.TryTake("visitor", "ws_a", null, long.MaxValue / 2));
        Assert.True(none.HasLeft("visitor", "ws_a", null));

        // A small plan: enough to open any file, but not more than a quarter of its month.
        Assert.Equal(1024 * VisitorShares.LeastMb, VisitorShares.Of(2048).TokenLimit);
        Assert.Equal(1024 * 256, VisitorShares.Of(1024).TokenLimit);
        Assert.Equal(1024 * VisitorShares.MostMb, VisitorShares.Of(VisitorShares.MostMb * VisitorShares.Part).TokenLimit);
    }

    [Theory]
    [InlineData(1)]
    [InlineData(1000)]
    [InlineData(5120)]
    [InlineData(102_400)]
    [InlineData(int.MaxValue)]
    public void AVisitorNeverGetsAWorkspacesWholeMonth(int limitMb)
    {
        var share = VisitorShares.Of(limitMb);
        var month = 1024L * Math.Min(limitMb, 1024 * 1024);
        var most = share.TokenLimit + 31L * (TimeSpan.FromDays(1) / share.ReplenishmentPeriod) * share.TokensPerPeriod;
        // From one server. In a small plan the share itself is up to a quarter.
        Assert.InRange(most, 0.15 * month, limitMb switch { < 5120 => 0.99, 5120 => 0.21, _ => 0.16 } * month);
    }

    [Theory]
    [InlineData(null, true)]
    [InlineData(VisitorShares.LeastMb, true)]
    [InlineData(VisitorShares.MostMb, true)]
    [InlineData(VisitorShares.LeastMb - 1, false)]
    [InlineData(VisitorShares.MostMb + 1, false)]
    public void TheSettingHasItsBounds(int? mb, bool valid) =>
        Assert.Equal(valid, new RateLimitOptionsValidator().Validate(null, new RateLimitOptions { VisitorDownloadsMb = mb }).Succeeded);

    private Task<TestApp> StartAsync(Action<WebApplication>? endpoints = null, Dictionary<string, string?>? settings = null) =>
        TestApp.StartAsync(services => services.AddSingleton<TimeProvider>(_clock).AddDownloads(), endpoints, settings);

    private DownloadMeter Meter(TestApp app) => Meter(app.Services);

    private DownloadMeter Meter(IServiceProvider services) =>
        new(services.GetRequiredService<IServiceScopeFactory>(), Shares(null), _clock, NullLogger<DownloadMeter>.Instance);

    private static VisitorShares Shares(int? mb) =>
        new(Options.Create(new RateLimitOptions { VisitorDownloadsMb = mb }), new HttpContextAccessor());

    private sealed class DownloadDb(DbContextOptions<DownloadDb> options) : DbContext(options)
    {
        protected override void OnModelCreating(ModelBuilder modelBuilder) => modelBuilder.AddDownloadTable();
    }
}
