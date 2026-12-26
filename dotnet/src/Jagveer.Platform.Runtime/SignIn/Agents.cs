using System.Security.Claims;
using Jagveer.Platform.Contracts.Accounts;
using Jagveer.Platform.Contracts.Problems;
using Jagveer.Platform.Runtime.Keys;
using Microsoft.AspNetCore.Builder;

namespace Jagveer.Platform.Runtime.SignIn;

/// <summary>Who may use an endpoint besides people who are signed in.</summary>
/// <param name="Scope">What a key must be allowed to do. Null: the endpoint checks it itself.</param>
internal sealed record AgentAccess(string? Scope, bool Connections, bool People);

/// <summary>
/// An API key or a connected assistant: it acts for a person, in one workspace, and may do less than they may. It only
/// reaches the endpoints marked here, so a new endpoint is closed to it.
/// </summary>
public static class Agents
{
    private const string KeyClaim = "agent_key";
    private const string ConnectionClaim = "agent_connection";
    private const string ScopeClaim = "scope";
    private const string WorkspaceClaim = "agent_workspace_id";
    private const string NameClaim = "agent_label";

    /// <summary>API keys that have the scope may use the endpoint, as far as the person's role allows.</summary>
    public static TBuilder AllowKeys<TBuilder>(this TBuilder endpoint, string scope) where TBuilder : IEndpointConventionBuilder =>
        endpoint.WithMetadata(new AgentAccess(scope, Connections: false, People: true));

    /// <summary>For <c>/mcp</c>: only API keys and connected assistants, and each tool checks its own scope.</summary>
    public static TBuilder ForAgents<TBuilder>(this TBuilder endpoint) where TBuilder : IEndpointConventionBuilder =>
        endpoint.RequireAuthorization().WithMetadata(new AgentAccess(null, Connections: true, People: false));

    /// <summary>
    /// What a scheme of the app's own returns for a key it accepts, besides those of
    /// <see cref="Keys.ApiKeySetup.AddApiKeys{TRules}"/>. The scheme checks the key itself. Its person's role and plan are for the
    /// endpoint, as for people: they may be old until <c>UseAccounts()</c> has asked Accounts.
    /// </summary>
    /// <param name="sub">The person the key acts for. Null when it is a member of its own, such as a Team's agent.</param>
    /// <param name="keyId">The key's ID, for its limits and the logs. Never the key.</param>
    /// <param name="claims">Whatever else the app wants to know, such as the workspace.</param>
    public static ClaimsPrincipal ForKey(string scheme, string? sub, string keyId, IEnumerable<string> scopes, params IEnumerable<Claim> claims) =>
        Create(scheme, sub, new Claim(KeyClaim, keyId), scopes, claims);

    internal static ClaimsPrincipal ForKey(string scheme, ApiKey key) =>
        ForKey(scheme, key.Subject, key.Id.ToString(), key.Scopes, new(WorkspaceClaim, key.WorkspaceId), new(NameClaim, key.Name));

    internal static ClaimsPrincipal ForConnection(
        string scheme, Connection connection, string workspaceId, IEnumerable<string> permissions, IEnumerable<Claim> claims) =>
        Create(scheme, connection.AccountSub, new Claim(ConnectionClaim, connection.Id), permissions,
            [new(WorkspaceClaim, workspaceId), new(NameClaim, connection.ClientName), .. claims]);

    public static bool IsKey(this ClaimsPrincipal user) => user.HasClaim(claim => claim.Type == KeyClaim);

    public static bool IsConnection(this ClaimsPrincipal user) => user.HasClaim(claim => claim.Type == ConnectionClaim);

    /// <summary>The key's or connection's ID, or null for a person.</summary>
    public static string? AgentId(this ClaimsPrincipal user) => (user.FindFirst(KeyClaim) ?? user.FindFirst(ConnectionClaim))?.Value;

    /// <summary>
    /// The one workspace that the key or connection opens, by its ID in Accounts. Null for a person. The app checks that its person
    /// is still in it, and that the request is about this one.
    /// </summary>
    public static string? AgentWorkspaceId(this ClaimsPrincipal user) => user.FindFirst(WorkspaceClaim)?.Value;

    /// <summary>What the person called the key, or the name of the connected assistant. Null for a person. It is their text, not ours.</summary>
    public static string? AgentName(this ClaimsPrincipal user) => user.FindFirst(NameClaim)?.Value;

    /// <summary>Whether a key or connection may do this.</summary>
    public static bool HasScope(this ClaimsPrincipal user, string scope) => user.HasClaim(ScopeClaim, scope);

    /// <exception cref="InsufficientScopeException">403</exception>
    internal static void Require(this AgentAccess? access, ClaimsPrincipal user)
    {
        if (access is null || user.IsConnection() && !access.Connections) throw new InsufficientScopeException(null);
        if (access.Scope is { } scope && !user.HasScope(scope)) throw new InsufficientScopeException(scope);
    }

    private static ClaimsPrincipal Create(string scheme, string? sub, Claim id, IEnumerable<string> scopes, IEnumerable<Claim> claims) =>
        new(new ClaimsIdentity(
            [.. sub is null ? [] : new[] { new Claim("sub", sub) }, id, .. scopes.Select(scope => new Claim(ScopeClaim, scope)), .. claims],
            scheme, "name", "role"));
}
