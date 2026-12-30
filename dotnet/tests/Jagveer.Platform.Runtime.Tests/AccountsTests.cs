using System.Net;
using System.Text.Json;
using Jagveer.Platform.Contracts.Accounts;
using Jagveer.Platform.Contracts.Problems;
using Jagveer.Platform.Runtime.Accounts;
using Jagveer.Platform.Runtime.Push;
using Jagveer.Platform.Runtime.SignIn;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;

namespace Jagveer.Platform.Runtime.Tests;

public sealed class AccountsTests
{
    private sealed class Eraser : IAccountEraser, ITeamEraser, IReportableContent
    {
        public List<string> Done { get; } = [];
        public List<string> Teams { get; } = [];
        public string? Failing { get; set; }

        public Task EraseAsync(string sub, CancellationToken ct) => DoAsync("person " + sub);

        public Task<IReadOnlyList<string>> ListAsync(string? after, int limit, CancellationToken ct) =>
            Task.FromResult<IReadOnlyList<string>>([.. Teams.Where(id => after is null || string.CompareOrdinal(id, after) > 0)
                .Order(StringComparer.Ordinal).Take(limit)]);

        public Task EraseAsync(string workspaceId, long? revision, CancellationToken ct) => DoAsync($"team {workspaceId} {revision}");

        public Task<ReportedItem?> CopyAsync(string kind, string id, string reporterSub, CancellationToken ct) => throw new NotSupportedException();

        public Task SetHiddenAsync(ReportDecision decision, CancellationToken ct) => DoAsync($"{decision.Kind} {decision.ItemId} {decision.Hidden}");

        private Task DoAsync(string what)
        {
            if (what == Failing) throw new InvalidOperationException("Not today");
            Done.Add(what);
            return Task.CompletedTask;
        }
    }

    private sealed record Fixture(TestApp App, Eraser Eraser, FakeClock Clock) : IAsyncDisposable
    {
        public IUsageMeter Meter => App.Services.GetRequiredService<IUsageMeter>();

        private readonly AccountsWorker<TestDb> _worker = ActivatorUtilities.CreateInstance<AccountsWorker<TestDb>>(App.Services);

        public Task WorkAsync() => _worker.RunAsync(CancellationToken.None);

        public Task<List<UsageSettlement>> ChargesAsync() => App.UseDbAsync(db => db.Set<UsageSettlement>().AsNoTracking().ToListAsync());

        public IEnumerable<string> Asked(string path) => App.Accounts.Requests.Select(r => r.Line).Where(line => line.Contains(path));

        public ValueTask DisposeAsync() => App.DisposeAsync();
    }

    private static async Task<Fixture> StartAsync(
        Func<FakeHttp.Request, (HttpStatusCode Status, object Body)?>? answer = null, Action<IServiceCollection>? more = null)
    {
        var (eraser, clock) = (new Eraser(), new FakeClock());
        var app = await TestApp.StartAsync(services =>
        {
            services.AddSingleton<TimeProvider>(clock);
            services.AddSingleton<IAccountEraser>(eraser).AddSingleton<ITeamEraser>(eraser).AddSingleton<IReportableContent>(eraser);
            more?.Invoke(services);
        });
        app.AccountsApi = request => (answer?.Invoke(request) ?? Default(request)) is var (status, body)
            ? FakeHttp.Reply(status, JsonSerializer.Serialize(body))
            : FakeHttp.Reply(HttpStatusCode.NotFound);
        return new(app, eraser, clock);
    }

    private static (HttpStatusCode, object)? Default(FakeHttp.Request request) => request.Line switch
    {
        "POST v1/usage/reservations" => (HttpStatusCode.Created, new { reservationId = "res_1", expiresAt = new DateTime(2030, 1, 1, 0, 15, 0, DateTimeKind.Utc) }),
        "POST v1/usage/reservations/res_1/commit" => (HttpStatusCode.OK, new { chargedUsd = "0.001" }),
        "POST v1/usage/reservations/res_1/release" => (HttpStatusCode.NoContent, new { }),
        _ when request.Line.StartsWith("GET ", StringComparison.Ordinal) && request.Line.Contains("after=") =>
            (HttpStatusCode.OK, new { events = Array.Empty<object>(), nextCursor = long.Parse(request.Line.Split("after=")[1].Split('&')[0], null) }),
        _ => null
    };

    private static Task<UsageHold> ReserveAsync(Fixture fixture) =>
        fixture.Meter.ReserveAsync("ws_1", "ada", "ai_tokens", 100, "answer:1", CancellationToken.None);

    [Fact]
    public async Task WhatWasUsedIsChargedAtTheEnd()
    {
        await using var fixture = await StartAsync();
        await using (var hold = await ReserveAsync(fixture))
        {
            hold.Use(20);
            hold.Use(-5);
            hold.Use(10);
            Assert.Equal((30, "res_1"), (hold.Used, hold.Id));
        }
        var commit = fixture.App.Accounts.Requests.Single(r => r.Line.EndsWith("/commit", StringComparison.Ordinal));
        Assert.Equal(30, JsonDocument.Parse(commit.Body).RootElement.GetProperty("quantity").GetDecimal());
        Assert.Empty(await fixture.ChargesAsync());
    }

    [Fact]
    public async Task AStepThatKeepsFailingBecomesAnError()
    {
        await using var fixture = await StartAsync();
        IEnumerable<LogLevel> Levels() => fixture.App.Log.Entries.Where(entry => entry.Message.Contains("read deleted accounts")).Select(entry => entry.Level);

        async Task WorkAfterAsync(int minutes, bool away)
        {
            fixture.App.Away = away;
            fixture.Clock.Now += TimeSpan.FromMinutes(minutes);
            await fixture.WorkAsync();
        }

        await WorkAfterAsync(0, away: true);
        await WorkAfterAsync(9, away: true);
        await WorkAfterAsync(1, away: false);
        await WorkAfterAsync(1, away: true);
        await WorkAfterAsync(9, away: true);
        Assert.Equal(Enumerable.Repeat(LogLevel.Warning, 4), Levels());
        await WorkAfterAsync(1, away: true);
        Assert.Equal(LogLevel.Error, Levels().Last());
    }

    [Fact]
    public async Task WorkThatFailedCostsNothing()
    {
        await using var fixture = await StartAsync();
        await Assert.ThrowsAsync<InvalidOperationException>(async () =>
        {
            await using var hold = await ReserveAsync(fixture);
            throw new InvalidOperationException("The model failed");
        });
        Assert.Single(fixture.Asked("/release"));
        Assert.Empty(fixture.Asked("/commit"));
    }

    [Fact]
    public async Task AChargeIsKeptUntilAccountsTakesIt()
    {
        await using var fixture = await StartAsync();
        await using (var hold = await ReserveAsync(fixture))
        {
            hold.Use(30);
            fixture.App.Away = true;
        }
        Assert.Equal(30, Assert.Single(await fixture.ChargesAsync()).Quantity);

        await fixture.WorkAsync(); // not due yet
        fixture.Clock.Now += TimeSpan.FromMinutes(2);
        await fixture.WorkAsync(); // still away
        Assert.Single(await fixture.ChargesAsync());

        fixture.App.Away = false;
        fixture.Clock.Now += TimeSpan.FromMinutes(2);
        await fixture.WorkAsync();
        Assert.Empty(await fixture.ChargesAsync());
        await fixture.WorkAsync();
        Assert.Equal(3, fixture.Asked("/commit").Count()); // at the end, while away, and the one that arrived
    }

    [Fact]
    public async Task NothingStartsWithoutUsageLeft()
    {
        await using var fixture = await StartAsync(request => request.Line == "POST v1/usage/reservations"
            ? (HttpStatusCode.PaymentRequired, new { code = "usage-limit", detail = "Used up", links = new { usage = "https://account.example.org/usage" } })
            : null);
        Assert.Equal("Used up", (await Assert.ThrowsAsync<UsageLimitException>(() => ReserveAsync(fixture))).Message);
        fixture.App.Away = true;
        await Assert.ThrowsAsync<UsageUnavailableException>(() => ReserveAsync(fixture));
    }

    [Fact]
    public async Task ADeletionCursorAheadOfAccountsStaysPutAndRetriesAfterRepair()
    {
        var repaired = false;
        await using var fixture = await StartAsync(request => request.Line switch
        {
            "GET v1/account-deletions?after=100&limit=100" when !repaired =>
                (HttpStatusCode.Conflict, new { code = "deletion-cursor-ahead" }),
            "GET v1/account-deletions?after=100&limit=100" => (HttpStatusCode.OK, new
            {
                events = new[] { new { id = 101, sub = "ada", kind = "account_deleted", deletedAt = "2030-01-01T00:00:00Z" } },
                nextCursor = 101
            }),
            _ => null
        });
        await fixture.App.SaveAsync(new FeedCursor { Feed = "account-deletions", Position = 100 });
        Task<long> PositionAsync() => fixture.App.UseDbAsync(db => db.Set<FeedCursor>()
            .Where(c => c.Feed == "account-deletions").Select(c => c.Position).SingleAsync());

        await fixture.WorkAsync();
        Assert.Equal(100, await PositionAsync());
        fixture.Clock.Now += TimeSpan.FromMinutes(10);
        await fixture.WorkAsync();
        Assert.Equal(100, await PositionAsync());
        Assert.False(await fixture.App.UseDbAsync(db => db.Set<DeletedAccount>().AnyAsync()));
        Assert.Equal([LogLevel.Warning, LogLevel.Error], fixture.App.Log.Entries
            .Where(entry => entry.Message.Contains("read deleted accounts")).Select(entry => entry.Level));

        // The operator reconciled Accounts with the app. The next round reads from the same position.
        repaired = true;
        await fixture.WorkAsync();
        Assert.Equal(3, fixture.Asked("account-deletions?after=100&").Count());
        Assert.Equal(101, await PositionAsync());
        fixture.Clock.Now += AccountsWorker<TestDb>.Settling;
        await fixture.WorkAsync();
        await fixture.WorkAsync();
        Assert.Equal(["person ada"], fixture.Eraser.Done);
        Assert.NotNull((await fixture.App.UseDbAsync(db => db.Set<DeletedAccount>().SingleAsync())).ErasedAt);
    }

    [Fact]
    public async Task ADeletedPersonIsRefusedAtOnceAndErasedAMinuteLater()
    {
        await using var fixture = await StartAsync(request => request.Line.Contains("account-deletions?after=0")
            ? (HttpStatusCode.OK, new
            {
                events = new[] { new { id = 4, sub = "ada", kind = "account_deleted", deletedAt = "2030-01-01T00:00:00Z" } }, nextCursor = 4
            })
            : null);
        foreach (var sub in new[] { "ada", "bob" })
        {
            await fixture.App.SaveAsync(new PushDevice { Subject = sub, AddressHash = sub, Subscription = "", ChangedAt = fixture.Clock.Now });
            await fixture.App.SaveAsync(new WorkspaceAddress { Slug = sub, WorkspaceId = "ws_" + sub, Revision = 1, Subject = sub });
            await fixture.App.SaveAsync(new PlanEnd { Subject = sub, At = fixture.Clock.Now.AddYears(1) });
        }
        await fixture.WorkAsync();
        Assert.Empty(fixture.Eraser.Done);
        Assert.Equal((403, "account-deleted"), await (await fixture.App.SendAsync("GET /api/me", TestApp.Token())).CodeAsync());

        fixture.Clock.Now += AccountsWorker<TestDb>.Settling;
        fixture.Eraser.Failing = "person ada";
        await fixture.WorkAsync();
        Assert.Contains(fixture.App.Log.Entries, entry => entry.Level == LogLevel.Error);
        fixture.Eraser.Failing = null;
        await fixture.WorkAsync();
        await fixture.WorkAsync();
        Assert.Equal(["person ada"], fixture.Eraser.Done);
        // The package does this itself.
        Assert.Equal("bob", (await fixture.App.UseDbAsync(db => db.Set<PushDevice>().SingleAsync())).Subject);
        Assert.Equal("bob", (await fixture.App.UseDbAsync(db => db.Set<WorkspaceAddress>().SingleAsync())).Subject);
        Assert.Equal("bob", (await fixture.App.UseDbAsync(db => db.Set<PlanEnd>().SingleAsync())).Subject);
        Assert.Equal((403, "account-deleted"), await (await fixture.App.SendAsync("GET /api/me", TestApp.Token())).CodeAsync());
        Assert.Single(fixture.Asked("account-deletions?after=0"));
    }

    private sealed class Store : ISignInStore
    {
        public List<string> Saved { get; } = [];

        public Task SaveAsync(SignedInPerson person, SignedInWorkspaces? workspaces, CancellationToken ct) => Task.CompletedTask;

        public Task SaveWorkspacesAsync(string sub, SignedInWorkspaces workspaces, CancellationToken ct)
        {
            Saved.Add($"{sub} {workspaces.Entries[0].Entitlements.Tier}");
            return Task.CompletedTask;
        }
    }

    [Fact]
    public async Task WhatComesAfterAPlanIsKnownWithoutAnybodySigningIn()
    {
        var store = new Store();
        var end = new DateTimeOffset(2030, 1, 1, 0, 0, 0, TimeSpan.Zero);
        var ended = false;
        await using var fixture = await StartAsync(request => request.Line == "GET v1/accounts/ada/workspaces?product=stories"
            ? (HttpStatusCode.OK, new { sub = "ada", workspaces = new[] { Plan(ended ? "pro" : "team", ended ? null : end) } })
            : null, services => services.AddSingleton<ISignInStore>(store));
        end = fixture.Clock.Now.AddDays(3);
        Assert.Equal(200, (int)(await fixture.App.SendAsync("GET /api/me", TestApp.Token(workspaces: new[] { Plan("team", end) }))).StatusCode);
        await fixture.WorkAsync();
        Assert.Empty(store.Saved);

        // The clock of Accounts is a little behind and still names the old end.
        fixture.Clock.Now = end;
        await fixture.WorkAsync();
        await fixture.WorkAsync();
        Assert.Equal(["ada team"], store.Saved);
        ended = true;
        fixture.Clock.Now += KnownWorkspaces.AskAgain;
        await fixture.WorkAsync();
        fixture.Clock.Now += TimeSpan.FromDays(30);
        await fixture.WorkAsync();
        Assert.Equal(["ada team", "ada pro"], store.Saved);

        static object Plan(string tier, DateTimeOffset? validUntil) => new
        {
            id = "ws_1", slug = "studio", name = "Studio", kind = "team", role = "owner", v = 7, validUntil = validUntil?.UtcDateTime,
            products = new { stories = new { tier, features = Array.Empty<string>(), limits = new { }, unlimited = Array.Empty<string>() } }
        };
    }

    [Fact]
    public async Task OnlyTeamsThatAccountsDeletedAreErased()
    {
        await using var fixture = await StartAsync(request => request.Line == "POST v1/workspaces/state"
            ? (HttpStatusCode.OK, new
            {
                workspaces = new object[] { new { workspaceId = "ws_1", deleted = false, v = 3 }, new { workspaceId = "ws_2", deleted = true, v = 9 } },
                missing = new[] { "ws_3" }
            })
            : null);
        fixture.Eraser.Teams.AddRange(["ws_1", "ws_2", "ws_3"]);
        foreach (var id in fixture.Eraser.Teams)
            await fixture.App.SaveAsync(new WorkspaceAddress { Slug = id, WorkspaceId = id, Revision = 1 });
        await fixture.WorkAsync();
        Assert.Equal(["team ws_2 9"], fixture.Eraser.Done);
        Assert.Equal(["ws_1", "ws_3"], await fixture.App.UseDbAsync(db => db.Set<WorkspaceAddress>().Select(x => x.WorkspaceId).Order().ToListAsync()));
        Assert.Contains(fixture.App.Log.Entries, entry => entry.Level == LogLevel.Warning && entry.Message.Contains("ws_3"));
        await fixture.WorkAsync();
        Assert.Single(fixture.Asked("v1/workspaces/state"));
        fixture.Clock.Now += TimeSpan.FromMinutes(5);
        await fixture.WorkAsync();
        Assert.Equal(2, fixture.Asked("v1/workspaces/state").Count());
    }

    [Fact]
    public async Task ADecisionIsAppliedOnceItCanBe()
    {
        await using var fixture = await StartAsync(request => request.Line.Contains("report-decisions?after=0")
            ? (HttpStatusCode.OK, new
            {
                events = new[] { new { id = 2, kind = "story", itemId = "s1", hidden = true, decidedAt = "2030-01-01T00:00:00Z" } }, nextCursor = 2
            })
            : null);
        fixture.Eraser.Failing = "story s1 True";
        await fixture.WorkAsync();
        Assert.Empty(fixture.Eraser.Done);
        fixture.Eraser.Failing = null;
        await fixture.WorkAsync();
        await fixture.WorkAsync();
        Assert.Equal(["story s1 True"], fixture.Eraser.Done);
    }

    [Theory]
    [InlineData("Accounts:Issuer", "http://login.example.org")]
    [InlineData("Accounts:Issuer", "")]
    [InlineData("Accounts:Url", "https://account.example.org/center")]
    [InlineData("Accounts:ApiUrl", "accounts-api:8080")]
    [InlineData("Accounts:ClientSecret", " ")]
    [InlineData("Accounts:MetadataAddress", "ftp://keycloak")]
    public async Task ASettingThatCannotWorkStopsTheStart(string key, string value)
    {
        var refusal = await Assert.ThrowsAsync<OptionsValidationException>(() => TestApp.StartAsync(settings: new() { [key] = value }));
        Assert.Contains(key, refusal.Message);
    }

    [Theory]
    [InlineData(null)]
    [InlineData("stories.example.org")]
    [InlineData("https://example.org/stories")]
    public async Task TheAppKnowsItsOwnAddress(string? value) => Assert.Contains("App:PublicUrl",
        (await Assert.ThrowsAsync<InvalidOperationException>(() => TestApp.StartAsync(settings: new() { ["App:PublicUrl"] = value }))).Message);
}
