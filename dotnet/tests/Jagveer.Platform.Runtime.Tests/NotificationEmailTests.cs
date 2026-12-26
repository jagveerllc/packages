using System.Net;
using System.Text.Json.Nodes;
using Jagveer.Platform.Contracts.Notifications;
using Jagveer.Platform.Runtime.Email;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;

namespace Jagveer.Platform.Runtime.Tests;

public sealed class NotificationEmailTests
{
    /// <summary>An app where everyone has one list, and a person's state is when they saw it and what was emailed.</summary>
    private sealed class Fixture : IUnseenNotifications, IAsyncDisposable
    {
        private readonly List<(string Sub, NotificationItem Item)> _items = [];
        private readonly Dictionary<string, DateTimeOffset> _seen = [];
        private readonly Dictionary<string, DateTimeOffset> _mailed = [];
        private NotificationEmailWorker _worker = null!;

        public TestApp App { get; private set; } = null!;

        public FakeClock Clock { get; } = new();

        public Func<string, NotificationItem, bool> MaySee { get; set; } = (_, _) => true;

        public static async Task<Fixture> StartAsync()
        {
            var fixture = new Fixture();
            fixture.App = await TestApp.StartAsync(services => services.AddSingleton<TimeProvider>(fixture.Clock)
                .AddSingleton<IUnseenNotifications>(fixture));
            fixture.App.AccountsApi = request => request.Line == "POST v1/emails"
                ? FakeHttp.Reply(HttpStatusCode.Accepted, """{"status":"queued"}""") : FakeHttp.Reply(HttpStatusCode.NotFound);
            fixture._worker = ActivatorUtilities.CreateInstance<NotificationEmailWorker>(fixture.App.Services);
            return fixture;
        }

        public void Notify(string sub, string text, string? quote = null, string? place = null) =>
            _items.Add((sub, new(Guid.NewGuid(), text, Clock.Now, null) { Quote = quote, Place = place, Url = "/stories/1" }));

        public void Open(string sub) => _seen[sub] = Clock.Now;

        public void Forget(string sub) => _mailed.Remove(sub);

        /// <summary>The subjects of the emails that this round sent.</summary>
        public async Task<string[]> WorkAsync(TimeSpan later)
        {
            Clock.Now += later;
            var before = Sent.Count;
            await _worker.RunAsync(CancellationToken.None);
            return [.. Sent.Skip(before).Select(email => $"{email["accountSub"]}: {email["subject"]}")];
        }

        public IReadOnlyList<JsonNode> Sent =>
            [.. App.Accounts.Requests.Where(r => r.Line == "POST v1/emails").Select(r => JsonNode.Parse(r.Body)!)];

        public Task<IReadOnlyList<NotificationReader>> PeopleAsync(DateTimeOffset from, DateTimeOffset to, CancellationToken ct) =>
            Task.FromResult<IReadOnlyList<NotificationReader>>([.. _items.Where(x => x.Item.CreatedAt > from && x.Item.CreatedAt <= to)
                .GroupBy(x => x.Sub, (sub, items) => new NotificationReader(sub, items.Max(x => x.Item.CreatedAt), At(_seen, sub), At(_mailed, sub)))]);

        public Task<IReadOnlyList<NotificationItem>> ReadAsync(string sub, DateTimeOffset from, DateTimeOffset to, CancellationToken ct) =>
            Task.FromResult<IReadOnlyList<NotificationItem>>([.. _items.Where(x => x.Sub == sub && MaySee(sub, x.Item))
                .Select(x => x.Item).Where(x => x.CreatedAt > from && x.CreatedAt <= to).OrderByDescending(x => x.CreatedAt)]);

        public Task SetMailedAsync(string sub, DateTimeOffset to, CancellationToken ct)
        {
            _mailed[sub] = to;
            return Task.CompletedTask;
        }

        public ValueTask DisposeAsync() => App.DisposeAsync();

        private static DateTimeOffset? At(Dictionary<string, DateTimeOffset> times, string sub) => times.TryGetValue(sub, out var at) ? at : null;
    }

    private static TimeSpan Minutes(int count) => TimeSpan.FromMinutes(count);

    private static TimeSpan Hours(int count) => TimeSpan.FromHours(count);

    [Fact]
    public async Task WhatSomeoneHasNotSeenAfterTenMinutesIsOneEmail()
    {
        await using var fixture = await Fixture.StartAsync();
        fixture.Notify("ada", "Grace replied to you.", "Tomorrow", "Research");
        Assert.Empty(await fixture.WorkAsync(Minutes(9)));
        Assert.Equal(["ada: Grace replied to you in Research"], await fixture.WorkAsync(Minutes(1)));
        var email = Assert.Single(fixture.Sent);
        Assert.Equal(("activity", "Tomorrow", "Open it", TestApp.Url + "/stories/1"),
            ((string?)email["kind"], (string?)email["intro"], (string?)email["action"]!["label"], (string?)email["action"]!["url"]));

        fixture.Notify("grace", "Ada liked your story");
        fixture.Clock.Now += Minutes(1);
        fixture.Notify("grace", "Linus shared a story with you", place: "Research");
        Assert.Equal(["grace: Linus shared a story with you in Research, and 1 more"], await fixture.WorkAsync(Minutes(10)));
        email = fixture.Sent[1];
        Assert.Equal(["Linus shared a story with you in Research", "Ada liked your story"], email["items"]!.AsArray().Select(x => (string?)x!["title"]));
        Assert.Equal(TestApp.Url + "/notifications", (string?)email["action"]!["url"]);
    }

    [Fact]
    public async Task TheNextEmailWaitsADayOrAnHourAfterAVisit()
    {
        await using var fixture = await Fixture.StartAsync();
        fixture.Notify("ada", "One");
        Assert.Single(await fixture.WorkAsync(Minutes(10)));
        fixture.Notify("ada", "Two");
        Assert.Empty(await fixture.WorkAsync(Hours(23)));
        Assert.Equal(["ada: Two"], await fixture.WorkAsync(Hours(1)));

        fixture.Open("ada");
        fixture.Notify("ada", "Seen at once");
        fixture.Open("ada");
        fixture.Clock.Now += Minutes(1);
        fixture.Notify("ada", "Three");
        Assert.Empty(await fixture.WorkAsync(Minutes(30)));
        Assert.Equal(["ada: Three"], await fixture.WorkAsync(Minutes(30)));
    }

    [Fact]
    public async Task WhatIsSeenHiddenOrOldIsNotEmailed()
    {
        await using var fixture = await Fixture.StartAsync();
        fixture.Notify("ada", "Seen");
        fixture.Open("ada");
        fixture.Notify("grace", "Not for you any more");
        fixture.MaySee = (sub, _) => sub != "grace";
        Assert.Empty(await fixture.WorkAsync(Minutes(10)));
        fixture.MaySee = (_, _) => true;
        Assert.Empty(await fixture.WorkAsync(Minutes(10)));

        // No email went out, so the next one doesn't wait for a day.
        fixture.Notify("grace", "For you again");
        Assert.Equal(["grace: For you again"], await fixture.WorkAsync(Minutes(10)));

        fixture.Notify("linus", "Long ago");
        Assert.Empty(await fixture.WorkAsync(Hours(49)));
    }

    [Fact]
    public async Task TheSameNewsHasTheSameKey()
    {
        await using var fixture = await Fixture.StartAsync();
        fixture.Notify("ada", "One");
        await fixture.WorkAsync(Minutes(10));
        fixture.Forget("ada"); // The process stopped before it kept that the email went out
        fixture.Notify("ada", "Two");
        await fixture.WorkAsync(Minutes(10));
        Assert.Equal(2, fixture.Sent.Count);
        Assert.Single(fixture.Sent.Select(email => (string?)email["idempotencyKey"]).Distinct());
    }

    [Fact]
    public async Task OneFailureHoldsUpNobodyAndWithoutAccountsAllWait()
    {
        await using var fixture = await Fixture.StartAsync();
        fixture.Notify("ada", "One");
        fixture.Notify("grace", "Two");
        fixture.MaySee = (sub, _) => sub == "ada" ? throw new InvalidOperationException("Not today") : true;
        Assert.Equal(["grace: Two"], await fixture.WorkAsync(Minutes(10)));
        Assert.Contains(fixture.App.Log.Entries, entry => entry.Level == LogLevel.Error && !entry.Message.Contains("ada"));

        (fixture.MaySee, fixture.App.Away) = ((_, _) => true, true);
        await Assert.ThrowsAnyAsync<Exception>(() => fixture.WorkAsync(Minutes(5)));
        fixture.App.Away = false;
        Assert.Equal(["ada: One"], await fixture.WorkAsync(Minutes(5)));
    }
}
