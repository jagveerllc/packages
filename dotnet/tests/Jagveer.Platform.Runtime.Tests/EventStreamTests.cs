using System.Runtime.CompilerServices;
using System.Text.Json.Nodes;
using System.Text.Json.Serialization;
using Jagveer.Platform.Contracts.Problems;
using Jagveer.Platform.Runtime.RateLimits;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;

namespace Jagveer.Platform.Runtime.Tests;

/// <summary><c>contracts/event-stream-v1.json</c> is what the browser's tests read.</summary>
public sealed class EventStreamTests
{
    private static readonly JsonNode Example = JsonNode.Parse(File.ReadAllText(Path.Join(AppContext.BaseDirectory, "fixtures/event-stream-v1.json")))!;

    private enum Mood { VeryGood }

    private sealed record Answer(string Text, Mood Mood);

    private static async IAsyncEnumerable<StreamEvent> AnswerAsync(
        Exception? fault = null, bool atOnce = false, Task? wait = null, [EnumeratorCancellation] CancellationToken ct = default)
    {
        if (atOnce) throw fault!;
        if (wait is not null) await wait.WaitAsync(ct);
        yield return new StreamEvent("step", new { label = "Read\na page" });
        if (fault is not null) throw fault;
        yield return new StreamEvent("answer", new Answer("<b>Yes</b>", Mood.VeryGood));
    }

    private static Task<TestApp> StartAsync(IResult stream) =>
        TestApp.StartAsync(
            services => services.ConfigureHttpJsonOptions(json => json.SerializerOptions.Converters.Add(new JsonStringEnumConverter())),
            routes => routes.MapPost("/api/ask", () => stream));

    [Fact]
    public async Task EachEventIsJsonLikeAnyAnswerAndTheLastOneIsTheEnd()
    {
        await using var app = await StartAsync(new EventStream(AnswerAsync()));
        var response = await app.SendAsync("POST /api/ask");
        Assert.Equal("text/event-stream", response.Content.Headers.ContentType?.ToString());
        Assert.True(response.Headers.CacheControl?.NoStore);
        Assert.Equal("no", response.Headers.GetValues("X-Accel-Buffering").Single());
        Assert.Equal((string?)Example["answered"], await response.Content.ReadAsStringAsync());
    }

    [Fact]
    public async Task ARefusalBeforeTheFirstEventIsAnOrdinaryAnswer()
    {
        await using var app = await StartAsync(new EventStream(AnswerAsync(new LimitReachedException("questions", 3), atOnce: true)));
        Assert.Equal((402, "limit-reached"), await (await app.SendAsync("POST /api/ask")).CodeAsync());
    }

    [Fact]
    public async Task ALaterOneIsAnEventWithTheSameMembers()
    {
        await using var app = await StartAsync(new EventStream(AnswerAsync(new LimitReachedException("questions", 3, "That was all."))));
        var response = await app.SendAsync("POST /api/ask");
        Assert.Equal(200, (int)response.StatusCode);
        Assert.Equal((string?)Example["refusedHalfway"], await response.Content.ReadAsStringAsync());
    }

    [Fact]
    public async Task AFaultIsLoggedAndNeverSaysWhy()
    {
        await using var app = await StartAsync(new EventStream(AnswerAsync(new InvalidOperationException("password=1"))));
        var text = await (await app.SendAsync("POST /api/ask")).Content.ReadAsStringAsync();
        Assert.Contains("\"internal-error\"", text);
        Assert.DoesNotContain("password", text);
        Assert.DoesNotContain("event: end", text);
        Assert.Contains(app.Log.Entries, entry => entry.Level == LogLevel.Error);
    }

    [Fact]
    public async Task ALongWaitKeepsTheConnection()
    {
        var wait = new TaskCompletionSource();
        await using var app = await StartAsync(new EventStream(AnswerAsync(wait: wait.Task)) { Quiet = TimeSpan.FromMilliseconds(20) });
        using var client = app.Server.CreateClient();
        using var response = await client.SendAsync(new(HttpMethod.Post, "/api/ask"), HttpCompletionOption.ResponseHeadersRead);
        using var lines = new StreamReader(await response.Content.ReadAsStreamAsync());
        Assert.Equal(": still here", await lines.ReadLineAsync());
        wait.SetResult();
        Assert.EndsWith("event: end\ndata: {}\n\n", await lines.ReadToEndAsync());
    }

    [Fact]
    public async Task WhoGoesAwayStopsIt()
    {
        var stopped = new TaskCompletionSource();
        async IAsyncEnumerable<StreamEvent> Forever([EnumeratorCancellation] CancellationToken ct)
        {
            try
            {
                yield return new StreamEvent("step", new { });
                await Task.Delay(Timeout.Infinite, ct);
            }
            finally
            {
                stopped.SetResult();
            }
        }
        await using var app = await TestApp.StartAsync(endpoints: routes =>
            routes.MapGet("/api/follow", (CancellationToken ct) => new EventStream(Forever(ct))));
        using var client = app.Server.CreateClient();
        var response = await client.GetAsync("/api/follow", HttpCompletionOption.ResponseHeadersRead);
        response.Dispose();
        await stopped.Task.WaitAsync(TimeSpan.FromSeconds(10));
        Assert.DoesNotContain(app.Log.Entries, entry => entry.Level >= LogLevel.Error);
    }

    [Fact]
    public async Task APersonHasOnlySoManyAtOnce()
    {
        var wait = new TaskCompletionSource();
        using var open = new SemaphoreSlim(0);
        await using var app = await TestApp.StartAsync(endpoints: routes => routes.MapGet("/api/follow", async () =>
        {
            open.Release();
            await wait.Task;
        }).RequireAuthorization().Limit("follow", 4, atOnce: 2));
        var two = new[] { app.SendAsync("GET /api/follow", TestApp.Token()), app.SendAsync("GET /api/follow", TestApp.Token()) };
        await open.WaitAsync();
        await open.WaitAsync();
        var third = await app.SendAsync("GET /api/follow", TestApp.Token());
        Assert.Equal((429, "rate-limited"), await third.CodeAsync());
        Assert.Equal(TimeSpan.FromSeconds(5), third.Headers.RetryAfter?.Delta);
        wait.SetResult();
        Assert.All(await Task.WhenAll(two), response => Assert.Equal(200, (int)response.StatusCode));
        // The refused one didn't count, and the two that ended made room.
        Assert.Equal(200, (int)(await app.SendAsync("GET /api/follow", TestApp.Token())).StatusCode);
        Assert.Equal(200, (int)(await app.SendAsync("GET /api/follow", TestApp.Token())).StatusCode);
        Assert.Equal(429, (int)(await app.SendAsync("GET /api/follow", TestApp.Token())).StatusCode);
    }
}
