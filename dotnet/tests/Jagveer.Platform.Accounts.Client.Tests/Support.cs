namespace Jagveer.Platform.Accounts.Client.Tests;

/// <summary>Tokens called <c>token-0</c>, <c>token-1</c> and so on: the next after each rejection.</summary>
internal sealed class FakeTokens : IServiceTokens
{
    public int Rejected { get; private set; }

    public Task<string> GetTokenAsync(CancellationToken cancellationToken) => Task.FromResult($"token-{Rejected}");

    public void Invalidate(string token) => Rejected++;
}

internal static class Support
{
    public const string Product = "lab-east";

    public static AccountsTransport Transport(this FakeHttp http, string apiUrl = "https://api.example.org", FakeTokens? tokens = null) =>
        new(http.CreateClient, apiUrl, tokens ?? new FakeTokens(), TimeSpan.FromSeconds(4), TimeProvider.System);

    public static UsageClient Usage(this FakeHttp http) => new(http.Transport(), Product, new FakeClock());
}
