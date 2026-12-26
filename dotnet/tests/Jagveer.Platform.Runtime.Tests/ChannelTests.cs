using System.Net;
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Jagveer.Platform.Contracts.Problems;
using Jagveer.Platform.Runtime.Channels;
using Jagveer.Platform.Runtime.Outbound;
using Jagveer.Platform.Tests;
using Microsoft.AspNetCore.Http;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;

namespace Jagveer.Platform.Runtime.Tests;

public sealed class ChannelTests : IAsyncLifetime
{
    private const string Route = "/api/studios/one/channel";
    private const string SlackAddress = "https://hooks.slack.example.com/services/T1/B2/abcd1234";
    private const string ServerAddress = "https://receiver.example.com/stories";

    private static readonly Guid Studio = Guid.NewGuid();
    private static readonly ChannelMessage Published = new("story.published", "Ada published <Tides>")
    {
        Url = "https://stories.example.org/s/1?a=1&b=2", Place = "Stories · Studio", Detail = "Ping <!channel> & see\n<https://evil.example|here>",
        Item = new { StoryId = 1 }
    };

    private readonly FakeClock _clock = new();
    private readonly List<(string Address, string Body, Dictionary<string, string> Headers)> _posts = [];
    private TestApp _app = null!;
    private ChannelWorker<TestDb> _worker = null!;

    private Func<string, HttpResponseMessage> _answer = _ => FakeHttp.Reply(HttpStatusCode.OK, "ok");

    /// <summary>Only Ada may decide where a studio's events go.</summary>
    private sealed class StudioAccess : IChannelAccess
    {
        public Task<ChannelOwner> RequireAsync(HttpContext http, CancellationToken ct) => http.User.FindFirst("sub")!.Value == "ada"
            ? Task.FromResult(new ChannelOwner(Studio, "Studio", ["story.published", "story.removed"]))
            : throw new RuleException(403, "Only an Admin can do this.");
    }

    private sealed class Receiver(ChannelTests test) : HttpMessageHandler
    {
        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
        {
            var address = request.RequestUri!.AbsoluteUri;
            var headers = request.Headers.ToDictionary(header => header.Key, header => string.Join(",", header.Value));
            lock (test._posts) test._posts.Add((address, "", headers));
            var body = await request.Content!.ReadAsStringAsync(ct);
            lock (test._posts) test._posts[^1] = (address, body, headers);
            return test._answer(address);
        }
    }

    public async Task InitializeAsync()
    {
        _app = await TestApp.StartAsync(
            services =>
            {
                services.AddSingleton<TimeProvider>(_clock);
                services.AddOutbound(new ConfigurationBuilder().Build());
                services.AddHttpClient(OutboundHttp.ClientName).ConfigurePrimaryHttpMessageHandler(() => new Receiver(this));
                services.AddChannels<TestDb>();
            },
            app => app.MapChannel<StudioAccess>("/api/studios/{studio}/channel"));
        _worker = ActivatorUtilities.CreateInstance<ChannelWorker<TestDb>>(_app.Services);
    }

    public async Task DisposeAsync() => await _app.DisposeAsync();

    [Fact]
    public async Task APersonConnectsAChatAndItGetsWhatTheyChose()
    {
        using var none = await _app.SendAsync($"GET {Route}", TestApp.Token());
        Assert.Equal(HttpStatusCode.NoContent, none.StatusCode);

        var saved = await SaveAsync("slack", SlackAddress);
        Assert.Equal(("hooks.slack.example.com/…1234", true, JsonValueKind.Null),
            (saved.GetProperty("addressHint").GetString(), saved.GetProperty("enabled").GetBoolean(), saved.GetProperty("secret").ValueKind));

        await PostAsync(Published);
        await PostAsync(new ChannelMessage("story.removed", "Not chosen"));
        await _worker.RunAsync(default);

        var post = Assert.Single(_posts);
        Assert.Equal(SlackAddress, post.Address);
        Assert.Equal("""
            *<https://stories.example.org/s/1?a=1&amp;b=2|Ada published &lt;Tides&gt;>*
            Stories · Studio
            > Ping &lt;!channel&gt; &amp; see &lt;https://evil.example|here&gt;
            """, Json(post.Body).GetProperty("text").GetString());
        Assert.DoesNotContain("webhook-signature", post.Headers.Keys);
        Assert.Equal(_clock.Now, (await RowAsync()).LastPostedAt);

        await _worker.RunAsync(default);
        Assert.Single(_posts);
    }

    [Fact]
    public async Task ASignedPostCanBeCheckedWithTheSecret()
    {
        var secret = (await SaveAsync("signed", ServerAddress)).GetProperty("secret").GetString()!;
        await PostAsync(Published);
        await _worker.RunAsync(default);

        var (_, body, headers) = Assert.Single(_posts);
        var message = Json(body);
        Assert.Equal(("story.published", _clock.Now), (message.GetProperty("type").GetString(), message.GetProperty("timestamp").GetDateTimeOffset()));
        Assert.Equal(("Ada published <Tides>", 1), (message.GetProperty("data").GetProperty("text").GetString(),
            message.GetProperty("data").GetProperty("item").GetProperty("storyId").GetInt32()));

        // As https://www.standardwebhooks.com says.
        Assert.StartsWith("whsec_", secret);
        Assert.Equal(_clock.Now.ToUnixTimeSeconds().ToString(), headers["webhook-timestamp"]);
        var expected = HMACSHA256.HashData(Convert.FromBase64String(secret["whsec_".Length..]),
            Encoding.UTF8.GetBytes($"{headers["webhook-id"]}.{headers["webhook-timestamp"]}.{body}"));
        Assert.Equal("v1," + Convert.ToBase64String(expected), headers["webhook-signature"]);

        using var response = await _app.SendAsync($"POST {Route}/secret", TestApp.Token());
        Assert.NotEqual(secret, Json(await response.Content.ReadAsStringAsync()).GetProperty("secret").GetString());
    }

    [Fact]
    public async Task TeamsGetsACardWhoseTextsAreNotMarkdown()
    {
        await SaveAsync("teams", "https://flows.example.com/workflows/1?sig=abcd");
        await PostAsync(Published);
        await _worker.RunAsync(default);

        var message = Json(Assert.Single(_posts).Body);
        var attachment = Assert.Single(message.GetProperty("attachments").EnumerateArray());
        Assert.Equal(("message", "application/vnd.microsoft.card.adaptive"),
            (message.GetProperty("type").GetString(), attachment.GetProperty("contentType").GetString()));
        var card = attachment.GetProperty("content");
        Assert.Equal(["RichTextBlock", "RichTextBlock", "RichTextBlock"], card.GetProperty("body").EnumerateArray().Select(block => block.GetProperty("type").GetString()));
        Assert.Equal("Ada published <Tides>", card.GetProperty("body")[0].GetProperty("inlines")[0].GetProperty("text").GetString());
        Assert.Equal(Published.Url, card.GetProperty("actions")[0].GetProperty("url").GetString());
    }

    [Theory, InlineData("slack"), InlineData("teams"), InlineData("signed")]
    public async Task ASummaryHasALineForEachThingLinkedToItsPage(string format)
    {
        await SaveAsync(format, format == "slack" ? SlackAddress : ServerAddress);
        await PostAsync(new ChannelMessage("story.published", "21 new stories")
        {
            Items = [new("<Tides>", "https://stories.example.org/s/1", "Poem · Ada\nand Bea"), new("No page"), .. Enumerable.Range(3, 19).Select(n => new ChannelItem($"Story {n}"))]
        });
        await _worker.RunAsync(default);

        var body = Json(Assert.Single(_posts).Body);
        if (format == "slack")
        {
            var lines = body.GetProperty("text").GetString()!.Split('\n');
            Assert.Equal(["*21 new stories*", "• <https://stories.example.org/s/1|&lt;Tides&gt;> · Poem · Ada and Bea", "• No page"], lines[..3]);
            Assert.Equal(21, lines.Length);
        }
        else if (format == "teams")
        {
            var blocks = body.GetProperty("attachments")[0].GetProperty("content").GetProperty("body");
            Assert.Equal(21, blocks.GetArrayLength());
            var runs = blocks[1].GetProperty("inlines");
            Assert.Equal(("<Tides>", "https://stories.example.org/s/1", " · Poem · Ada and Bea"), (runs[0].GetProperty("text").GetString(),
                runs[0].GetProperty("selectAction").GetProperty("url").GetString(), runs[1].GetProperty("text").GetString()));
            Assert.False(blocks[2].GetProperty("inlines")[0].TryGetProperty("selectAction", out _));
        }
        else
        {
            var items = body.GetProperty("data").GetProperty("items");
            Assert.Equal((20, "<Tides>", "https://stories.example.org/s/1"),
                (items.GetArrayLength(), items[0].GetProperty("text").GetString(), items[0].GetProperty("url").GetString()));
        }
    }

    [Fact]
    public async Task TeamsTakesTheLongestSummary()
    {
        await SaveAsync("teams", ServerAddress);
        var words = new string('潮', 2000);
        await PostAsync(new ChannelMessage("story.published", words)
        {
            Url = Published.Url, Place = words, Detail = words,
            Items = [.. Enumerable.Range(1, 30).Select(n => new ChannelItem(words, $"https://stories.example.org/w/team/stories/{Guid.NewGuid()}", words))]
        });
        await _worker.RunAsync(default);
        Assert.InRange(Encoding.UTF8.GetByteCount(Assert.Single(_posts).Body), 20_000, 28_000);
    }

    [Fact]
    public async Task APostThatFailsIsTriedAgainForMostOfADayWithTheSameId()
    {
        await SaveAsync("signed", ServerAddress);
        await PostAsync(Published);
        await PostAsync(Published);
        _answer = _ => FakeHttp.Reply(HttpStatusCode.ServiceUnavailable, "<html>");

        await _worker.RunAsync(default);
        Assert.Single(_posts); // The second one would meet the same silence.
        var channel = await RowAsync();
        Assert.Equal(("receiver.example.com answered 503.", _clock.Now, true), (channel.LastError, channel.LastFailedAt, channel.Enabled));
        await _app.UseDbAsync(db => db.Set<ChannelPost>().OrderBy(post => post.SendAfter).Take(1).ExecuteDeleteAsync());

        foreach (var wait in Channels<TestDb>.Waits)
        {
            _clock.Now += wait - TimeSpan.FromSeconds(1);
            var before = _posts.Count;
            await _worker.RunAsync(default);
            Assert.Equal(before, _posts.Count);
            _clock.Now += TimeSpan.FromSeconds(1);
            await _worker.RunAsync(default);
            Assert.Equal(before + 1, _posts.Count);
        }
        _clock.Now += TimeSpan.FromDays(2);
        await _worker.RunAsync(default);
        Assert.Equal(1 + Channels<TestDb>.Waits.Length, _posts.Count);
        Assert.Single(_posts.Select(post => post.Headers["webhook-id"]).Distinct());
    }

    [Fact]
    public async Task APostThatFailsInAnUnexpectedWayIsNotSentForEver()
    {
        await SaveAsync("signed", ServerAddress);
        await PostAsync(Published);
        _answer = _ => throw new NotSupportedException();
        for (var i = 0; i < 20; i++)
        {
            await _worker.RunAsync(default);
            _clock.Now += ChannelWorker<TestDb>.Mine;
        }
        Assert.Equal(ChannelWorker<TestDb>.MostAttempts, _posts.Count);
    }

    [Fact]
    public async Task AReceiverMayAskForMoreTime()
    {
        await SaveAsync("slack", SlackAddress);
        await PostAsync(Published);
        _answer = _ =>
        {
            var busy = FakeHttp.Reply(HttpStatusCode.TooManyRequests, "rate_limited");
            busy.Headers.RetryAfter = new(TimeSpan.FromMinutes(20));
            return busy;
        };
        await _worker.RunAsync(default);
        Assert.Equal(_clock.Now.AddMinutes(20), (await PostRowsAsync()).Single().SendAfter);
        Assert.Equal("hooks.slack.example.com answered 429: rate_limited", (await RowAsync()).LastError);
    }

    [Theory]
    [InlineData("slack", 404, false)]
    [InlineData("slack", 410, false)]
    [InlineData("signed", 410, false)]
    [InlineData("signed", 404, true)] // It may be restarting.
    public async Task AnAddressThatIsGoneTurnsTheChannelOff(string format, int status, bool enabled)
    {
        await SaveAsync(format, SlackAddress);
        await PostAsync(Published);
        await PostAsync(Published);
        _answer = _ => FakeHttp.Reply((HttpStatusCode)status, "no_service");
        await _worker.RunAsync(default);

        var channel = await RowAsync();
        Assert.Equal(enabled, channel.Enabled);
        Assert.StartsWith($"hooks.slack.example.com answered {status}: no_service", channel.LastError);
        Assert.Equal(enabled ? 2 : 0, (await PostRowsAsync()).Count(post => post.SendAfter is not null));
    }

    [Fact]
    public async Task TwoReplicasSendAPostOnce()
    {
        await SaveAsync("slack", SlackAddress);
        await PostAsync(Published);
        await _app.UseDbAsync(db => db.Set<ChannelPost>().ExecuteUpdateAsync(set => set.SetProperty(post => post.SendAfter, _clock.Now + ChannelWorker<TestDb>.Mine)));
        await _worker.RunAsync(default);
        Assert.Empty(_posts);

        // The other one stopped in the middle.
        _clock.Now += ChannelWorker<TestDb>.Mine;
        await _worker.RunAsync(default);
        Assert.Single(_posts);
    }

    [Fact]
    public async Task NobodyGetsMoreThanAHundredPostsAnHour()
    {
        await SaveAsync("slack", SlackAddress);
        for (var i = 0; i < Channels<TestDb>.MaxAnHour + 2; i++) await PostAsync(Published);
        Assert.Equal(Channels<TestDb>.MaxAnHour, (await PostRowsAsync()).Count);
        Assert.Contains("more than 100 posts in an hour", (await RowAsync()).LastError);

        for (var round = 0; round < 6; round++) await _worker.RunAsync(default);
        Assert.Equal(Channels<TestDb>.MaxAnHour, _posts.Count);
        _clock.Now += TimeSpan.FromHours(2);
        await _worker.RunAsync(default);
        Assert.Empty(await PostRowsAsync());
        await PostAsync(Published);
        Assert.Single(await PostRowsAsync());
    }

    [Fact]
    public async Task WhatWaitsIsForgottenWithANewAddressOrWhenTheChannelIsOff()
    {
        await SaveAsync("slack", SlackAddress);
        await PostAsync(Published);
        await SaveAsync("slack", null); // Only the events: the address stays.
        Assert.Single(await PostRowsAsync());
        await SaveAsync("slack", SlackAddress + "5");
        Assert.Empty(await PostRowsAsync());

        await PostAsync(Published);
        await SaveAsync("slack", null, enabled: false);
        await PostAsync(Published);
        Assert.Empty(await PostRowsAsync());
    }

    [Fact]
    public async Task AnAnswerOfTheOldAddressSaysNothingAboutTheNewOne()
    {
        await SaveAsync("slack", SlackAddress);
        await PostAsync(Published);
        _answer = _ =>
        {
            SaveAsync("slack", SlackAddress + "5").GetAwaiter().GetResult();
            return FakeHttp.Reply(HttpStatusCode.Gone, "no_service");
        };
        await _worker.RunAsync(default);

        var channel = await RowAsync();
        Assert.Equal((true, null, "hooks.slack.example.com/…2345"), (channel.Enabled, channel.LastError, channel.AddressHint));
    }

    [Fact]
    public async Task ATestSaysAtOnceWhatIsWrong()
    {
        await SaveAsync("slack", SlackAddress);
        _answer = _ => FakeHttp.Reply(HttpStatusCode.Forbidden, "action_prohibited");
        using var failed = await _app.SendAsync($"POST {Route}/test", TestApp.Token());
        Assert.Equal("hooks.slack.example.com answered 403: action_prohibited", Json(await failed.Content.ReadAsStringAsync()).GetProperty("lastError").GetString());

        _answer = _ => FakeHttp.Reply(HttpStatusCode.OK, "ok");
        using var worked = await _app.SendAsync($"POST {Route}/test", TestApp.Token());
        Assert.Equal(JsonValueKind.Null, Json(await worked.Content.ReadAsStringAsync()).GetProperty("lastError").ValueKind);
        Assert.Contains("What happens in Studio is posted here.", _posts[^1].Body);
        Assert.Empty(await PostRowsAsync());
    }

    [Theory]
    [InlineData("slack", null, "Enter the address to post to.")]
    [InlineData("slack", "hooks.example.com", "Enter an address that starts with https://.")]
    [InlineData("slack", "http://hooks.example.com/x", "Enter an address that starts with https://.")]
    [InlineData("signed", "https://127.0.0.1/x", "That address isn't on the public internet.")]
    [InlineData("signed", "https://ada:secret@example.com/x", "The address can't contain a user name or password.")]
    [InlineData("fax", SlackAddress, "The format is one of slack, teams, signed.")]
    public async Task WhatCannotWorkIsRefused(string format, string? address, string detail)
    {
        using var response = await PutAsync(format, address, ["story.published"]);
        Assert.Equal((HttpStatusCode.BadRequest, detail), (response.StatusCode, (await response.ProblemAsync()).GetProperty("detail").GetString()));
    }

    [Fact]
    public async Task AnotherFormatNeedsAnotherAddressAndEventsHaveToExist()
    {
        await SaveAsync("slack", SlackAddress);
        using var format = await PutAsync("signed", null, []);
        Assert.Equal(HttpStatusCode.BadRequest, format.StatusCode);
        using var events = await PutAsync("slack", null, ["story.eaten"]);
        Assert.Equal("There is no event “story.eaten”.", (await events.ProblemAsync()).GetProperty("detail").GetString());
    }

    [Fact]
    public async Task OnlyAPersonWhoMayDecidesAndNobodySeesTheAddress()
    {
        await SaveAsync("slack", SlackAddress);
        foreach (var (token, status) in new[] { (null, 401), (TestApp.Key, 403), (TestApp.Token("bob"), 403) })
        {
            using var read = await _app.SendAsync($"GET {Route}", token);
            Assert.Equal(status, (int)read.StatusCode);
        }
        using var response = await _app.SendAsync($"GET {Route}", TestApp.Token());
        Assert.DoesNotContain("services", await response.Content.ReadAsStringAsync());
        Assert.DoesNotContain("abcd1234", (await RowAsync()).Address);
        Assert.DoesNotContain(_app.Log.Entries, entry => entry.Message.Contains("abcd1234"));
    }

    [Fact]
    public async Task AChannelGoesWithItsPosts()
    {
        await SaveAsync("slack", SlackAddress);
        await PostAsync(Published);
        using var removed = await _app.SendAsync($"DELETE {Route}", TestApp.Token());
        Assert.Equal(HttpStatusCode.NoContent, removed.StatusCode);
        Assert.Empty(await PostRowsAsync());
        using var test = await _app.SendAsync($"POST {Route}/test", TestApp.Token());
        Assert.Equal(HttpStatusCode.NotFound, test.StatusCode);
    }

    private async Task<HttpResponseMessage> PutAsync(string format, string? address, string[] events, bool enabled = true) =>
        await _app.SendAsync($"PUT {Route}", TestApp.Token(), JsonContent.Create(new { format, address, events, enabled }));

    private async Task<JsonElement> SaveAsync(string format, string? address, bool enabled = true)
    {
        using var response = await PutAsync(format, address, ["story.published"], enabled);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        return Json(await response.Content.ReadAsStringAsync());
    }

    private async Task PostAsync(ChannelMessage message)
    {
        await using var scope = _app.Services.CreateAsyncScope();
        await scope.ServiceProvider.GetRequiredService<IChannels>().PostAsync(Studio, message, default);
        await scope.ServiceProvider.GetRequiredService<TestDb>().SaveChangesAsync();
    }

    private Task<Channel> RowAsync() => _app.UseDbAsync(db => db.Set<Channel>().SingleAsync());

    private Task<List<ChannelPost>> PostRowsAsync() => _app.UseDbAsync(db => db.Set<ChannelPost>().ToListAsync());

    private static JsonElement Json(string text) => JsonSerializer.Deserialize<JsonElement>(text);
}
