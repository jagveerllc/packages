using System.Net;
using System.Net.Http.Headers;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using Jagveer.Platform.Runtime.Outbound;
using Microsoft.AspNetCore.Http.Extensions;

namespace Jagveer.Platform.Runtime.OutsideAccounts;

/// <summary>What a service gave. Printing it shows no token.</summary>
public sealed record OAuthTokens(string AccessToken, string? RefreshToken = null, DateTimeOffset? ExpiresAt = null, string? Scopes = null)
{
    public override string ToString() => $"OAuthTokens {{ ExpiresAt = {ExpiresAt}, Scopes = {Scopes} }}";
}

/// <param name="Id">The account's ID at the service, which stays the same when it is renamed.</param>
/// <param name="Name">What people see.</param>
/// <param name="Details">What else the app keeps about it, as JSON. Never a secret.</param>
public sealed record OutsideProfile(string Id, string Name, string? Details = null);

/// <summary>A service refused a sign-in or a token. The message is safe to log: it has the service's error code, not its answer.</summary>
/// <param name="ended">The account has to be connected again. Otherwise trying later may work.</param>
public sealed class OAuthRefusedException(string message, bool ended = false) : Exception(message)
{
    public bool Ended { get; } = ended;
}

/// <summary>
/// A service where people sign in with OAuth 2.0. A class for one says where its pages are and who signed in. It overrides
/// the rest only where the service doesn't do what the standard says. Every call goes through <see cref="OutboundHttp"/>.
/// </summary>
public abstract partial class OAuthProvider(OutboundHttp http, TimeProvider clock)
{
    /// <summary>Stored with each account and used in addresses, such as <c>slack</c>. It never changes.</summary>
    public abstract string Id { get; }

    /// <summary>What people call it.</summary>
    public abstract string Name { get; }

    /// <summary>Whether this deployment registered the app with the service.</summary>
    public bool Configured => !string.IsNullOrWhiteSpace(ClientId) && !string.IsNullOrWhiteSpace(ClientSecret);

    protected abstract string? ClientId { get; }

    protected abstract string? ClientSecret { get; }

    /// <summary>The page where people sign in.</summary>
    protected abstract string AuthorizeUrl { get; }

    /// <summary>Where a code or a refresh token becomes an access token.</summary>
    protected abstract string TokenUrl { get; }

    /// <summary>Where a token is given back (RFC 7009), or null when the service has no such address.</summary>
    protected virtual string? RevokeUrl => null;

    /// <summary>What to ask for, as the service writes it.</summary>
    protected virtual string? Scopes => null;

    /// <summary>More for the sign-in page, such as <c>access_type=offline</c>.</summary>
    protected virtual IEnumerable<KeyValuePair<string, string>> AuthorizeParameters => [];

    /// <summary>PKCE. Turn it off only for a service that refuses it.</summary>
    protected virtual bool UsesPkce => true;

    /// <summary>The app names itself in a Basic header, not in the body.</summary>
    protected virtual bool UsesBasicAuthentication => false;

    protected OutboundHttp Http { get; } = http;

    protected TimeProvider Clock { get; } = clock;

    /// <summary>Whose account it is. Called once, right after the sign-in.</summary>
    public abstract Task<OutsideProfile> DescribeAsync(OAuthTokens tokens, CancellationToken ct);

    /// <summary>Where to send the browser.</summary>
    /// <param name="callback">Where the service sends it back, exactly as registered there.</param>
    public virtual string SignInUrl(string callback, SignInTicket ticket)
    {
        var query = new QueryBuilder
        {
            { "response_type", "code" }, { "client_id", ClientId! }, { "redirect_uri", callback }, { "state", ticket.State }
        };
        if (Scopes is { } scopes) query.Add("scope", scopes);
        if (UsesPkce)
        {
            query.Add("code_challenge", System.Buffers.Text.Base64Url.EncodeToString(SHA256.HashData(Encoding.ASCII.GetBytes(ticket.Verifier))));
            query.Add("code_challenge_method", "S256");
        }
        foreach (var (name, value) in AuthorizeParameters) query.Add(name, value);
        return AuthorizeUrl + query;
    }

    /// <exception cref="OAuthRefusedException">The service gives no token for the code.</exception>
    /// <exception cref="OutboundException">It doesn't answer.</exception>
    public virtual Task<OAuthTokens> ExchangeAsync(string code, string callback, string verifier, CancellationToken ct)
    {
        var fields = new Dictionary<string, string> { ["grant_type"] = "authorization_code", ["code"] = code, ["redirect_uri"] = callback };
        if (UsesPkce) fields["code_verifier"] = verifier;
        return AskAsync(fields, ct);
    }

    /// <exception cref="OAuthRefusedException">Without <see cref="OAuthRefusedException.Ended"/>, it may work later.</exception>
    /// <exception cref="OutboundException">It doesn't answer.</exception>
    public virtual Task<OAuthTokens> RefreshAsync(string refreshToken, CancellationToken ct) =>
        AskAsync(new Dictionary<string, string> { ["grant_type"] = "refresh_token", ["refresh_token"] = refreshToken }, ct);

    /// <summary>
    /// Ends the access at the service. By default it gives back the refresh token, which ends everything, or else the access
    /// token. It may throw: nothing waits for it.
    /// </summary>
    public virtual async Task RevokeAsync(OAuthTokens tokens, CancellationToken ct)
    {
        if (RevokeUrl is { } url)
            await Http.SendAsync(Request(url, new Dictionary<string, string> { ["token"] = tokens.RefreshToken ?? tokens.AccessToken }), ct);
    }

    /// <summary>The body of a request to <see cref="TokenUrl"/> and <see cref="RevokeUrl"/>: a form.</summary>
    protected virtual HttpContent Body(IReadOnlyDictionary<string, string> fields) => new FormUrlEncodedContent(fields);

    /// <summary>More headers for those requests, such as a version of the service's API.</summary>
    protected virtual IEnumerable<KeyValuePair<string, string>> Headers => [];

    /// <summary>Whether an error code means that the refresh token no longer works.</summary>
    protected virtual bool Ends(string error) => error == "invalid_grant";

    /// <summary>Reads a successful answer.</summary>
    protected virtual OAuthTokens Read(JsonElement answer) => new(
        Text(answer, "access_token") ?? throw new OAuthRefusedException($"{Name} gave no access token."),
        Text(answer, "refresh_token"),
        answer.TryGetProperty("expires_in", out var seconds) && seconds.TryGetInt64(out var lifetime) && lifetime > 0
            ? Clock.GetUtcNow().AddSeconds(Math.Min(lifetime, 10L * 365 * 86400))
            : null,
        Text(answer, "scope"));

    /// <summary>A text in an answer. Null when it isn't there, is empty or is something else.</summary>
    protected static string? Text(JsonElement answer, string name) =>
        answer.TryGetProperty(name, out var value) && value.ValueKind == JsonValueKind.String && value.GetString() is { Length: > 0 } text ? text : null;

    private OutboundRequest Request(string url, Dictionary<string, string> fields)
    {
        var headers = new List<KeyValuePair<string, string>> { new("Accept", "application/json") };
        if (UsesBasicAuthentication)
        {
            var client = Encoding.UTF8.GetBytes($"{Uri.EscapeDataString(ClientId!)}:{Uri.EscapeDataString(ClientSecret!)}");
            headers.Add(new("Authorization", new AuthenticationHeaderValue("Basic", Convert.ToBase64String(client)).ToString()));
        }
        else
        {
            fields["client_id"] = ClientId!;
            fields["client_secret"] = ClientSecret!;
        }
        return new OutboundRequest(url, HttpMethod.Post) { Content = Body(fields), Headers = [.. headers, .. Headers], MaxBytes = 64 * 1024 };
    }

    private async Task<OAuthTokens> AskAsync(Dictionary<string, string> fields, CancellationToken ct)
    {
        var response = await Http.SendAsync(Request(TokenUrl, fields), ct);
        JsonElement answer = default;
        try
        {
            answer = JsonSerializer.Deserialize<JsonElement>(response.Body);
        }
        catch (JsonException)
        {
            // An error page. The status says enough.
        }

        // Some services refuse with status 200. Notion calls it "code".
        var error = answer.ValueKind != JsonValueKind.Object ? null : Text(answer, "error") ?? (response.IsSuccess ? null : Text(answer, "code"));
        if (response.IsSuccess && error is null && answer.ValueKind == JsonValueKind.Object) return Read(answer);
        if (response.Status == HttpStatusCode.TooManyRequests) throw new OAuthRefusedException($"{Name} is busy.");
        throw error is not null && ErrorCode().IsMatch(error)
            ? new OAuthRefusedException($"{Name} refused: {error}.", Ends(error))
            : new OAuthRefusedException($"{Name} answered {(int)response.Status}.");
    }

    [GeneratedRegex("^[A-Za-z0-9_.-]{1,60}$")]
    private static partial Regex ErrorCode();
}
