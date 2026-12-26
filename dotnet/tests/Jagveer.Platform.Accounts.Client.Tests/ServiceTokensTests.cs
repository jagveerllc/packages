using System.Net;

namespace Jagveer.Platform.Accounts.Client.Tests;

public sealed class ServiceTokensTests
{
    private static readonly CancellationToken Ct = CancellationToken.None;

    private readonly FakeClock _clock = new();

    private ServiceTokens Tokens(HttpMessageHandler http) => new(() => new HttpClient(http, disposeHandler: false),
        _ => Task.FromResult("https://login.example.org/token"), "lab-east-service", "synthetic", TimeSpan.FromSeconds(4), _clock);

    private static HttpResponseMessage Token(string token, int seconds = 120) =>
        FakeHttp.Reply(HttpStatusCode.OK, $$"""{"access_token":"{{token}}","expires_in":{{seconds}}}""");

    [Fact]
    public async Task CallersShareOneFetchAndALateRejectionKeepsTheNewToken()
    {
        var count = 0;
        var http = new FakeHttp(_ => Token($"t{Interlocked.Increment(ref count)}"));
        var tokens = Tokens(http);
        Assert.All(await Task.WhenAll(Enumerable.Range(0, 20).Select(_ => tokens.GetTokenAsync(Ct))), token => Assert.Equal("t1", token));
        Assert.Equal(new("POST token", "grant_type=client_credentials&client_id=lab-east-service&client_secret=synthetic", null), http.Requests[0]);

        _clock.Now += TimeSpan.FromSeconds(90);
        Assert.Equal("t2", await tokens.GetTokenAsync(Ct));
        tokens.Invalidate("t1");
        Assert.Equal("t2", await tokens.GetTokenAsync(Ct));
        Assert.Equal(2, count);
    }

    private sealed class WaitingHttp(Task<HttpResponseMessage> answer) : HttpMessageHandler
    {
        public int Requests { get; private set; }

        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            Requests++;
            return answer;
        }
    }

    [Fact]
    public async Task OneCallerGivingUpDoesNotEndTheFetchForTheOthers()
    {
        var answer = new TaskCompletionSource<HttpResponseMessage>(TaskCreationOptions.RunContinuationsAsynchronously);
        var http = new WaitingHttp(answer.Task);
        var tokens = Tokens(http);
        using var stop = new CancellationTokenSource();
        var impatient = tokens.GetTokenAsync(stop.Token);
        var waiting = Enumerable.Range(0, 10).Select(_ => tokens.GetTokenAsync(Ct)).ToArray();
        await stop.CancelAsync();
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => impatient);
        Assert.All(waiting, task => Assert.False(task.IsCompleted));

        answer.SetResult(FakeHttp.Reply(HttpStatusCode.ServiceUnavailable));
        foreach (var task in waiting) await Assert.ThrowsAsync<HttpRequestException>(() => task);
        Assert.Equal(1, http.Requests);
    }

    [Fact]
    public async Task AValidTokenOutlivesAFailedRefreshButARejectedOneDoesNot()
    {
        var up = true;
        var http = new FakeHttp(_ => up ? Token("t1") : FakeHttp.Reply(HttpStatusCode.BadGateway));
        var tokens = Tokens(http);
        Assert.Equal("t1", await tokens.GetTokenAsync(Ct));

        up = false;
        _clock.Now += TimeSpan.FromSeconds(95);
        Assert.Equal("t1", await tokens.GetTokenAsync(Ct));
        Assert.Equal("t1", await tokens.GetTokenAsync(Ct));
        Assert.Equal(2, http.Requests.Count); // not asked again for five seconds
        _clock.Now += TimeSpan.FromSeconds(26);
        await Assert.ThrowsAsync<HttpRequestException>(() => tokens.GetTokenAsync(Ct)); // expired

        up = true;
        Assert.Equal("t1", await tokens.GetTokenAsync(Ct));
        up = false;
        _clock.Now += TimeSpan.FromSeconds(95);
        tokens.Invalidate("t1");
        await Assert.ThrowsAsync<HttpRequestException>(() => tokens.GetTokenAsync(Ct));
    }

    [Theory]
    [InlineData("""{"access_token":"x","expires_in":0}""")]
    [InlineData("""{"access_token":"x"}""")]
    [InlineData("""{"access_token":"x","access_token":"x","expires_in":60}""")]
    [InlineData("""{"access_token":"bad\rvalue","expires_in":60}""")]
    [InlineData("""{"access_token":"ä","expires_in":60}""")]
    [InlineData("""{"access_token":"two values","expires_in":60}""")]
    [InlineData("invalid")]
    public async Task AnAnswerThatIsNotATokenIsNeverKept(string json)
    {
        var first = true;
        var tokens = Tokens(new FakeHttp(_ =>
        {
            var reply = first ? FakeHttp.Reply(HttpStatusCode.OK, json) : Token("ok");
            first = false;
            return reply;
        }));
        await Assert.ThrowsAsync<HttpRequestException>(() => tokens.GetTokenAsync(Ct));
        Assert.Equal("ok", await tokens.GetTokenAsync(Ct));
    }
}
