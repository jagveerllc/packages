using System.Net;
using Jagveer.Platform.Contracts.Problems;

namespace Jagveer.Platform.Accounts.Client.Tests;

public sealed class UsageClientTests
{
    private static readonly CancellationToken Ct = CancellationToken.None;

    private static Task ReserveAsync(FakeHttp http) => http.Usage().ReserveAsync("ws_lab", "example-user", "ai_tokens", 42, "answer-7", Ct);

    [Theory]
    [InlineData(402, "usage-limit", typeof(UsageLimitException))]
    [InlineData(403, "role-not-allowed", typeof(UsageForbiddenException))]
    [InlineData(403, "not-a-member", typeof(UsageForbiddenException))]
    [InlineData(403, "product-not-included", typeof(ProductNotIncludedException))]
    [InlineData(400, "unknown-meter", typeof(UsageRejectedException))]
    [InlineData(409, "idempotency-key-reused", typeof(UsageRejectedException))]
    [InlineData(403, "product-mismatch", typeof(UsageUnavailableException))]
    [InlineData(401, "", typeof(UsageUnavailableException))]
    [InlineData(429, "rate-limited", typeof(UsageUnavailableException))]
    [InlineData(500, "", typeof(UsageUnavailableException))]
    public async Task ARefusedHoldSaysWhy(int status, string code, Type expected)
    {
        var http = new FakeHttp((HttpStatusCode)status, """{"code":"_","detail":"Accounts says no.","links":{"usage":"https://account.example.org/usage"}}""".Replace("_", code, StringComparison.Ordinal));
        var problem = Assert.IsAssignableFrom<ProblemException>(await Record.ExceptionAsync(() => ReserveAsync(http)));
        Assert.IsType(expected, problem);
        if (problem is not UsageLimitException) return;
        Assert.Equal(("Accounts says no.", "https://account.example.org/usage"), (problem.Message, problem.Links["usage"]));
    }

    [Theory]
    [InlineData("{}")]
    [InlineData("""{"reservationId":"hold_7"}""")]
    [InlineData("""{"reservationId":"..","expiresAt":"2040-01-01T00:00:00Z"}""")]
    [InlineData("""{"reservationId":"hold_7","expiresAt":"2029-01-01T00:00:00Z"}""")]
    public async Task AHoldThatCannotBeUsedIsNone(string json) =>
        await Assert.ThrowsAsync<UsageUnavailableException>(() => ReserveAsync(new FakeHttp(HttpStatusCode.Created, json)));

    [Theory]
    [InlineData(404, "reservation-not-found")]
    [InlineData(409, "reservation-released")]
    [InlineData(409, "reservation-committed")]
    [InlineData(400, "invalid-request")]
    public async Task AChargeThatCanNeverWorkIsRefused(int status, string code) =>
        Assert.Equal(ChargeOutcome.Refused,
            await new FakeHttp((HttpStatusCode)status, $$"""{"code":"{{code}}"}""").Usage().CommitAsync("hold_7", 10, Ct));

    [Theory]
    [InlineData(200, "{}")]
    [InlineData(200, """{"chargedUsd":"1","chargedUsd":"0"}""")]
    [InlineData(401, "")]
    [InlineData(403, """{"code":"product-mismatch"}""")]
    [InlineData(429, "")]
    [InlineData(502, "")]
    public async Task AChargeWithoutAClearAnswerIsTriedAgain(int status, string json) =>
        await Assert.ThrowsAsync<UsageUnavailableException>(() => new FakeHttp((HttpStatusCode)status, json).Usage().CommitAsync("hold_7", 10, Ct));

    [Fact]
    public async Task AHoldThatIsGoneCannotBeKeptOrGivenBack()
    {
        var gone = new FakeHttp(HttpStatusCode.Conflict, """{"code":"reservation-max-lifetime"}""").Usage();
        Assert.Null(await gone.ExtendAsync("hold_7", 15, Ct));
        await gone.ReleaseAsync("hold_7", Ct);
        var down = new FakeHttp(HttpStatusCode.BadGateway).Usage();
        await Assert.ThrowsAsync<UsageUnavailableException>(() => down.ExtendAsync("hold_7", 15, Ct));
        await Assert.ThrowsAsync<UsageUnavailableException>(() => down.ReleaseAsync("hold_7", Ct));
    }
}
