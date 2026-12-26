using System.Net;
using System.Net.Http.Headers;
using Jagveer.Platform.Contracts.Problems;

namespace Jagveer.Platform.Accounts.Client.Tests;

public sealed class TransportTests
{
    private static readonly CancellationToken Ct = CancellationToken.None;

    [Theory]
    [InlineData("https://elsewhere.example.org/v1/data")]
    [InlineData("//elsewhere.example.org/v1/data")]
    [InlineData("/v1/data")]
    [InlineData("v1/../private")]
    [InlineData("v1/%2e%2e/private")]
    [InlineData("v1/data#fragment")]
    public async Task ARequestStaysUnderTheServiceApi(string path)
    {
        var http = new FakeHttp(HttpStatusCode.OK);
        await Assert.ThrowsAsync<InvalidOperationException>(() =>
            http.Transport("https://api.example.org/accounts").SendAsync(HttpMethod.Get, path, null, Ct));
        Assert.Empty(http.Requests);
    }

    [Fact]
    public async Task ARejectedTokenIsReplacedOnceAndTheSameRequestSentAgain()
    {
        var tokens = new FakeTokens();
        var http = new FakeHttp(request => FakeHttp.Reply(request.Token == "token-0" ? HttpStatusCode.Unauthorized : HttpStatusCode.OK));
        using var response = await http.Transport("https://api.example.org/accounts/", tokens).SendAsync(HttpMethod.Post, "v1/data", new { a = 1 }, Ct);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.Equal([new("POST accounts/v1/data", """{"a":1}""", "token-0"), new("POST accounts/v1/data", """{"a":1}""", "token-1")], http.Requests);

        http = new FakeHttp(HttpStatusCode.Unauthorized);
        using var refused = await http.Transport().SendAsync(HttpMethod.Get, "v1/data", null, Ct);
        Assert.Equal((HttpStatusCode.Unauthorized, 2), (refused.StatusCode, http.Requests.Count));
    }

    [Theory]
    [InlineData(true, 2)]
    [InlineData(false, 1)]
    public async Task OnlyAnAnswerThatSaysWhenIsTriedAgain(bool says, int requests)
    {
        var http = new FakeHttp(_ =>
        {
            var busy = FakeHttp.Reply(HttpStatusCode.ServiceUnavailable);
            if (says) busy.Headers.RetryAfter = new RetryConditionHeaderValue(TimeSpan.Zero);
            return busy;
        });
        using var response = await http.Transport().SendAsync(HttpMethod.Get, "v1/data", null, Ct);
        Assert.Equal((HttpStatusCode.ServiceUnavailable, requests), (response.StatusCode, http.Requests.Count));
    }

    private sealed class NeverTokens : IServiceTokens
    {
        public async Task<string> GetTokenAsync(CancellationToken cancellationToken)
        {
            await Task.Delay(Timeout.Infinite, cancellationToken);
            return "";
        }

        public void Invalidate(string token) { }
    }

    [Fact]
    public async Task NoAnswerIsUnavailableButTheCallerGivingUpIsNot()
    {
        var down = new FakeHttp(_ => throw new HttpRequestException("refused"));
        await Assert.ThrowsAsync<AccountsUnavailableException>(() => down.Transport().SendAsync(HttpMethod.Get, "v1/data", null, Ct));

        // Waiting for a token counts towards the time a request may take.
        var slow = new AccountsTransport(down.CreateClient, "https://api.example.org", new NeverTokens(), TimeSpan.FromMilliseconds(50), TimeProvider.System);
        await Assert.ThrowsAsync<AccountsUnavailableException>(() => slow.SendAsync(HttpMethod.Get, "v1/data", null, Ct));

        using var stop = new CancellationTokenSource();
        var patient = new AccountsTransport(down.CreateClient, "https://api.example.org", new NeverTokens(), TimeSpan.FromMinutes(1), TimeProvider.System);
        var waiting = patient.SendAsync(HttpMethod.Get, "v1/data", null, stop.Token);
        await stop.CancelAsync();
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => waiting);
    }

    private sealed record Answer(string Name);

    [Fact]
    public async Task ARefusalOfThePersonKeepsAccountsWordsAndLinks()
    {
        var http = new FakeHttp(HttpStatusCode.Conflict,
            """{"code":"member-limit","title":"The workspace is full","detail":"Add a seat first.","links":{"manageWorkspace":"https://account.example.org/members","none":null}}""");
        var problem = await Assert.ThrowsAsync<ProblemException>(() => http.Transport().SendAsync<Answer>(HttpMethod.Post, "v1/data", null, Ct));
        Assert.Equal(("member-limit", 409, "The workspace is full", "Add a seat first."), (problem.Code, problem.Status, problem.Title, problem.Message));
        Assert.Equal(["manageWorkspace"], problem.LinkKeys);
        Assert.Equal("https://account.example.org/members", problem.Links["manageWorkspace"]);
    }

    [Theory]
    [InlineData(HttpStatusCode.Unauthorized, "")]
    [InlineData(HttpStatusCode.Forbidden, """{"code":"product-mismatch","detail":"Another product."}""")]
    [InlineData(HttpStatusCode.Forbidden, """{"code":"unknown-client","detail":"Unknown."}""")]
    [InlineData(HttpStatusCode.NotFound, "<html></html>")]
    [InlineData(HttpStatusCode.BadGateway, """{"code":"billing-unavailable","detail":"Later."}""")]
    [InlineData(HttpStatusCode.OK, "<html></html>")]
    [InlineData(HttpStatusCode.OK, """{"name":"a","name":"b"}""")]
    public async Task EverythingElseIsUnavailable(HttpStatusCode status, string body)
    {
        var http = new FakeHttp(status, body);
        var problem = await Assert.ThrowsAsync<AccountsUnavailableException>(() => http.Transport().SendAsync<Answer>(HttpMethod.Get, "v1/data", null, Ct));
        Assert.Equal(status, Assert.IsType<HttpRequestException>(problem.InnerException).StatusCode);
    }

    [Theory]
    [InlineData("ftp://api.example.org")]
    [InlineData("https://user@api.example.org")]
    [InlineData("api.example.org")]
    public void TheAddressMustBeHttp(string address) =>
        Assert.Throws<InvalidOperationException>(() => new FakeHttp(HttpStatusCode.OK).Transport(address));
}
