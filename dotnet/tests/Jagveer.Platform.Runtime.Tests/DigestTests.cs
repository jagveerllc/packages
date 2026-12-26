using System.Net;
using System.Text.Json.Nodes;
using Jagveer.Platform.Contracts.Accounts;
using Jagveer.Platform.Runtime.Accounts;
using Jagveer.Platform.Runtime.Email;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;

namespace Jagveer.Platform.Runtime.Tests;

public sealed class DigestTests
{
    private sealed class Writer(List<(string Sub, DigestWindow Window)> asked, Func<string, Digest?> write) : IDigestWriter
    {
        public Task<Digest?> WriteAsync(string sub, DigestWindow window, CancellationToken ct)
        {
            asked.Add((sub, window));
            return Task.FromResult(write(sub));
        }
    }

    private sealed class Fixture : IAsyncDisposable
    {
        private DigestWorker<TestDb> _worker = null!;

        public TestApp App { get; private set; } = null!;

        public FakeClock Clock { get; } = new() { Now = At(1, 12) }; // 1 January 2030 is a Tuesday

        public List<(string Sub, DigestWindow Window)> Asked { get; } = [];

        public Func<string, Digest?> Write { get; set; } = sub => new Digest($"News for {sub}");

        public string[] Daily { get; set; } = [];

        public string[] Weekly { get; set; } = [];

        public static async Task<Fixture> StartAsync()
        {
            var fixture = new Fixture();
            fixture.App = await TestApp.StartAsync(services => services.AddSingleton<TimeProvider>(fixture.Clock)
                .AddScoped<IDigestWriter>(_ => new Writer(fixture.Asked, sub => fixture.Write(sub))));
            fixture.App.AccountsApi = request => request.Line switch
            {
                "POST v1/emails" => FakeHttp.Reply(HttpStatusCode.Accepted, """{"status":"queued"}"""),
                _ when request.Line.Contains("period=daily") => Recipients(fixture.Daily),
                _ when request.Line.Contains("period=weekly") => Recipients(fixture.Weekly),
                _ => FakeHttp.Reply(HttpStatusCode.NotFound)
            };
            fixture.Restart();
            await fixture.WorkAsync();
            return fixture;
        }

        public void Restart() => _worker = ActivatorUtilities.CreateInstance<DigestWorker<TestDb>>(App.Services);

        public Task WorkAsync() => _worker.RunAsync(CancellationToken.None);

        public Task WorkAsync(DateTimeOffset now)
        {
            Clock.Now = now;
            return WorkAsync();
        }

        public IReadOnlyList<JsonNode> Sent =>
            [.. App.Accounts.Requests.Where(r => r.Line == "POST v1/emails").Select(r => JsonNode.Parse(r.Body)!)];

        public ValueTask DisposeAsync() => App.DisposeAsync();

        private static HttpResponseMessage Recipients(string[] people) =>
            FakeHttp.Reply(HttpStatusCode.OK, new JsonObject { ["recipients"] = new JsonArray([.. people]), ["nextCursor"] = null }.ToJsonString());
    }

    private static DateTimeOffset At(int day, int hour, int minute = 0) => new(2030, 1, day, hour, minute, 0, TimeSpan.Zero);

    [Fact]
    public async Task ASummaryIsSentOnceItsPeriodHasEnded()
    {
        await using var fixture = await Fixture.StartAsync();
        (fixture.Daily, fixture.Weekly) = (["ada"], ["grace"]);
        await fixture.WorkAsync(At(1, 23)); // the app begins with the next period
        await fixture.WorkAsync(At(2, 10, 4)); // what was being saved at ten isn't there yet
        Assert.Empty(fixture.Asked);

        await fixture.WorkAsync(At(2, 10, 5));
        await fixture.WorkAsync(At(2, 10, 10));
        fixture.Restart();
        await fixture.WorkAsync(At(2, 20));
        Assert.Equal([("ada", new DigestWindow(DigestPeriod.Daily, At(1, 10), At(2, 10)))], fixture.Asked);
        var email = Assert.Single(fixture.Sent);
        Assert.Equal(("ada", "digest", "News for ada", "digest-daily-2030-01-02-ada"),
            ((string?)email["accountSub"], (string?)email["kind"], (string?)email["subject"], (string?)email["idempotencyKey"]));

        fixture.Asked.Clear();
        fixture.Daily = [];
        foreach (var day in new[] { 3, 4, 5, 6, 7, 8 }) await fixture.WorkAsync(At(day, 11));
        Assert.Equal([("grace", new DigestWindow(DigestPeriod.Weekly, At(1, 10).AddDays(-1), At(7, 10)))], fixture.Asked);
    }

    [Fact]
    public async Task NobodyHearsAboutNothing()
    {
        await using var fixture = await Fixture.StartAsync();
        (fixture.Daily, fixture.Write) = (["ada", "stranger"], _ => null);
        await fixture.WorkAsync(At(2, 11));
        Assert.Equal(["ada", "stranger"], fixture.Asked.Select(x => x.Sub));
        Assert.Empty(fixture.Sent);
        Assert.Equal(At(2, 10).ToUnixTimeSeconds(), await PositionAsync(fixture));
    }

    [Fact]
    public async Task APauseIsMadeUpForWithAtMostTwoPeriods()
    {
        await using var fixture = await Fixture.StartAsync();
        fixture.Daily = ["ada"];
        await fixture.WorkAsync(At(5, 12));
        Assert.Equal([("ada", new DigestWindow(DigestPeriod.Daily, At(3, 10), At(5, 10)))], fixture.Asked);
    }

    [Fact]
    public async Task ASummaryThatFailsIsTriedForAnHourAndHoldsUpNobody()
    {
        await using var fixture = await Fixture.StartAsync();
        fixture.Daily = ["ada", "grace"];
        fixture.Write = sub => sub == "ada" ? throw new InvalidOperationException("Not today") : new Digest("News");
        await fixture.WorkAsync(At(2, 10, 5));
        await fixture.WorkAsync(At(2, 10, 10));
        Assert.Equal(["ada", "grace", "ada"], fixture.Asked.Select(x => x.Sub));
        Assert.Equal(At(1, 10).ToUnixTimeSeconds(), await PositionAsync(fixture));
        Assert.Contains(fixture.App.Log.Entries, entry => entry.Level == LogLevel.Error && !entry.Message.Contains("ada"));

        await fixture.WorkAsync(At(2, 11));
        await fixture.WorkAsync(At(2, 11, 5));
        Assert.Equal(4, fixture.Asked.Count);
        Assert.Single(fixture.Sent);
        Assert.Equal(At(2, 10).ToUnixTimeSeconds(), await PositionAsync(fixture));
    }

    [Fact]
    public async Task WithoutAccountsTheRestWaits()
    {
        await using var fixture = await Fixture.StartAsync();
        fixture.Daily = ["ada", "grace", "linus"];
        fixture.Write = sub =>
        {
            fixture.App.Away = sub == "grace";
            return new Digest("News");
        };
        await fixture.WorkAsync(At(2, 15));
        Assert.Equal(["ada", "grace"], fixture.Asked.Select(x => x.Sub));
        await fixture.WorkAsync(At(2, 15, 5));
        Assert.Equal(2, fixture.Asked.Count);

        (fixture.App.Away, fixture.Write) = (false, _ => new Digest("News"));
        await fixture.WorkAsync(At(2, 15, 10));
        Assert.Equal(["ada", "grace", "grace", "linus"], fixture.Asked.Select(x => x.Sub));
        Assert.Equal(At(2, 10).ToUnixTimeSeconds(), await PositionAsync(fixture));
    }

    private static Task<long> PositionAsync(Fixture fixture) => fixture.App.UseDbAsync(db =>
        db.Set<FeedCursor>().Where(x => x.Feed == "digests-daily").Select(x => x.Position).SingleAsync());
}
