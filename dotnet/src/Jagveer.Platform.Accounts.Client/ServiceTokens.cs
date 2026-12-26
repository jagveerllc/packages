using System.Net.Http.Json;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace Jagveer.Platform.Accounts.Client;

public interface IServiceTokens
{
    Task<string> GetTokenAsync(CancellationToken cancellationToken);
    void Invalidate(string token);
}

/// <summary>
/// The app's own token from the identity provider, kept until shortly before it expires. Callers share one fetch and its
/// outcome. While the provider is down, a token that is still valid keeps being used. The factory returns clients
/// without redirects or cookies.
/// </summary>
/// <param name="tokenUrl">Where the token comes from, asked for each time: the issuer's metadata names it.</param>
public sealed class ServiceTokens(
    Func<HttpClient> createClient,
    Func<CancellationToken, Task<string>> tokenUrl,
    string clientId,
    string clientSecret,
    TimeSpan timeout,
    TimeProvider clock) : IServiceTokens
{
    private sealed record TokenResponse(
        [property: JsonPropertyName("access_token")] string? AccessToken,
        [property: JsonPropertyName("expires_in")] int? ExpiresIn);

    private sealed record CachedToken(string Token, DateTimeOffset RefreshAt, DateTimeOffset ExpiresAt);

    // After a failed refresh a valid token is used for this long before the endpoint is asked again.
    private static readonly TimeSpan RetryDelay = TimeSpan.FromSeconds(5);

    private readonly Lock _gate = new();
    private CachedToken? _cached;
    private Task<string>? _refresh;

    public async Task<string> GetTokenAsync(CancellationToken cancellationToken)
    {
        cancellationToken.ThrowIfCancellationRequested();
        if (Volatile.Read(ref _cached) is { } cached && clock.GetUtcNow() < cached.RefreshAt)
            return cached.Token;

        Task<string> refresh;
        lock (_gate)
        {
            if (Volatile.Read(ref _cached) is { } fresh && clock.GetUtcNow() < fresh.RefreshAt)
                return fresh.Token;
            // One caller giving up must not fail the others, so the fetch has only its own timeout.
            refresh = _refresh ??= Task.Run(RefreshAsync, CancellationToken.None);
        }
        return await refresh.WaitAsync(cancellationToken);
    }

    private async Task<string> RefreshAsync()
    {
        try
        {
            var now = clock.GetUtcNow();
            var reply = await FetchAsync();
            var lifetime = TimeSpan.FromSeconds(reply.ExpiresIn!.Value);
            var margin = lifetime.TotalSeconds > 60 ? TimeSpan.FromSeconds(30) : lifetime / 2;
            Volatile.Write(ref _cached, new CachedToken(reply.AccessToken!, now + (lifetime - margin), now + lifetime));
            return reply.AccessToken!;
        }
        catch (HttpRequestException) when (Volatile.Read(ref _cached) is { } valid && clock.GetUtcNow() < valid.ExpiresAt)
        {
            // A rejected token is no longer cached (Invalidate), and must not come back here.
            Interlocked.CompareExchange(ref _cached, valid with { RefreshAt = clock.GetUtcNow() + RetryDelay }, valid);
            return valid.Token;
        }
        finally
        {
            lock (_gate)
                _refresh = null;
        }
    }

    // A late 401 from an earlier request must leave a newer token intact.
    public void Invalidate(string token)
    {
        var cached = Volatile.Read(ref _cached);
        if (cached?.Token == token)
            Interlocked.CompareExchange(ref _cached, null, cached);
    }

    private async Task<TokenResponse> FetchAsync()
    {
        using var client = createClient();
        using var form = new FormUrlEncodedContent(new Dictionary<string, string>
        {
            ["grant_type"] = "client_credentials",
            ["client_id"] = clientId,
            ["client_secret"] = clientSecret
        });
        using var deadline = new CancellationTokenSource(timeout);
        try
        {
            using var response = await client.PostAsync(new Uri(await tokenUrl(deadline.Token)), form, deadline.Token);
            if (!response.IsSuccessStatusCode)
                throw new HttpRequestException($"The token endpoint returned {(int)response.StatusCode}.", null, response.StatusCode);
            var body = await response.Content.ReadFromJsonAsync<TokenResponse>(AccountsTransport.Json, deadline.Token);
            if (string.IsNullOrWhiteSpace(body?.AccessToken) || !System.Text.Ascii.IsValid(body.AccessToken) ||
                body.AccessToken.Any(c => char.IsControl(c) || char.IsWhiteSpace(c)) || body.ExpiresIn is not > 0)
                throw new HttpRequestException("Invalid service token response.");
            return body;
        }
        catch (OperationCanceledException ex)
        {
            throw new HttpRequestException("The token endpoint timed out.", ex);
        }
        catch (Exception ex) when (ex is JsonException or NotSupportedException or InvalidOperationException or UriFormatException)
        {
            throw new HttpRequestException("The token endpoint returned an unreadable response.", ex);
        }
    }
}
