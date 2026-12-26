using System.Net;
using Jagveer.Platform.Contracts.Problems;
using Jagveer.Platform.Runtime.Accounts;
using Jagveer.Platform.Runtime.Downloads;
using Jagveer.Platform.Runtime.Workspaces;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;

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

    private Task<TestApp> StartAsync(Action<WebApplication>? endpoints = null) =>
        TestApp.StartAsync(services => services.AddSingleton<TimeProvider>(_clock).AddDownloads(), endpoints);

    private DownloadMeter Meter(TestApp app) => Meter(app.Services);

    private DownloadMeter Meter(IServiceProvider services) =>
        new(services.GetRequiredService<IServiceScopeFactory>(), _clock, NullLogger<DownloadMeter>.Instance);

    private sealed class DownloadDb(DbContextOptions<DownloadDb> options) : DbContext(options)
    {
        protected override void OnModelCreating(ModelBuilder modelBuilder) => modelBuilder.AddDownloadTable();
    }
}
