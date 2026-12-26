using System.Buffers;
using System.Text.Json;
using System.Text.Json.Serialization;
using Jagveer.Platform.Contracts.Accounts;
using Jagveer.Platform.Contracts.Problems;

namespace Jagveer.Platform.Accounts.Client;

/// <summary>What an assistant that someone connected in Accounts may do. Ask on every request: people disconnect them.</summary>
public sealed class ConnectionClient(AccountsTransport accounts, string product, TimeProvider clock)
{
    /// <summary>How the token of a connected assistant starts.</summary>
    public const string TokenPrefix = "jgmcp_";

    private const int TokenLength = 49;

    private static readonly SearchValues<char> Base64Url =
        SearchValues.Create("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_");

    public static bool IsToken(string? token) =>
        token is { Length: TokenLength } && token.StartsWith(TokenPrefix, StringComparison.Ordinal) &&
        token.AsSpan(TokenPrefix.Length).IndexOfAnyExcept(Base64Url) < 0;

    /// <summary>The connection behind a token, or null when it doesn't open this address of the app (anymore).</summary>
    /// <param name="resource">The address that the assistant was connected to, such as <c>https://app.example.org/mcp</c>.</param>
    /// <exception cref="AccountsUnavailableException">Accounts didn't answer, so don't let the assistant in.</exception>
    public async Task<Connection?> FindAsync(string token, string resource, CancellationToken ct) =>
        IsToken(token) ? await AskAsync(new { product, resource, token }, resource, ct) : null;

    /// <summary>The same for a connection that asked for something earlier and whose person now decides about it in the app.</summary>
    /// <param name="accountSub">The person who is signed in. It must be the one who made the connection.</param>
    public async Task<Connection?> FindAsync(string connectionId, string accountSub, string resource, CancellationToken ct) =>
        await AskAsync(new { product, resource, connectionId, sub = accountSub }, resource, ct) is { } found &&
        found.Id == connectionId && found.AccountSub == accountSub ? found : null;

    private async Task<Connection?> AskAsync(object question, string resource, CancellationToken ct)
    {
        var reply = await accounts.SendAsync<Reply>(HttpMethod.Post, "v1/oauth/introspect", question, ct);
        if (reply.Active is false) return null;
        if (reply is { Active: true, Sub.Length: > 0, ConnectionId.Length: > 0, ClientId.Length: > 0, Exp: { } expires } &&
            reply.Audience == resource && reply.Workspace.ValueKind == JsonValueKind.Object)
            return expires <= clock.GetUtcNow().ToUnixTimeSeconds() ? null : new Connection(
                reply.ConnectionId, reply.Sub, reply.ClientId, reply.ClientName ?? "",
                (reply.Scope ?? "").Split(' ', StringSplitOptions.RemoveEmptyEntries).ToHashSet(StringComparer.Ordinal), reply.Workspace);
        throw new AccountsUnavailableException(new HttpRequestException("Accounts sent an unreadable connection."));
    }

    private sealed record Reply(bool? Active, string? Sub, long? Exp, string? Scope, JsonElement Workspace,
        [property: JsonPropertyName("aud")] string? Audience,
        [property: JsonPropertyName("client_id")] string? ClientId,
        [property: JsonPropertyName("client_name")] string? ClientName,
        [property: JsonPropertyName("connection_id")] string? ConnectionId);
}
