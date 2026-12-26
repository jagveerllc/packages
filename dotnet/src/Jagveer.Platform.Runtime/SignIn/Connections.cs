using System.Security.Claims;
using System.Text.Encodings.Web;
using Jagveer.Platform.Accounts.Client;
using Jagveer.Platform.Contracts.Accounts;
using Jagveer.Platform.Contracts.Problems;
using Jagveer.Platform.Runtime.Accounts;
using Jagveer.Platform.Runtime.Workspaces;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Routing;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;

namespace Jagveer.Platform.Runtime.SignIn;

/// <summary>Decides whether the app knows the person and the workspace of a connected assistant.</summary>
public interface IConnectionAdmission
{
    /// <summary>
    /// What the app wants to know about the caller besides <see cref="Agents.AgentWorkspaceId"/>, as claims, or null when
    /// it doesn't know them. Then the app's <see cref="ISignInStore"/> gets the person and their workspaces from Accounts, and it
    /// is asked once more. After that the assistant hears that the person has to open the app.
    /// </summary>
    /// <param name="workspace">
    /// The workspace, role and plan as they are in Accounts now. When the app keeps a copy, compare them
    /// (<see cref="ConnectionAdmission.Require"/>), because its other checks read the copy. Don't store them: this is one
    /// workspace, not all that the person has.
    /// </param>
    Task<IEnumerable<Claim>?> AdmitAsync(Connection connection, ClaimedWorkspace workspace, CancellationToken ct);
}

public static class ConnectionAdmission
{
    /// <summary>
    /// The app's copy has the same role and plan as Accounts, and isn't newer than this answer. When it hasn't, the caller
    /// brings the copy up to date and asks <see cref="IConnectionAdmission"/> once more before anyone sees the exception.
    /// </summary>
    /// <param name="app">The app's name, for the sentence.</param>
    /// <param name="role">The person's role in the copy.</param>
    /// <exception cref="ConnectionNeedsSignInException">403</exception>
    public static void Require(this ClaimedWorkspace now, string app, string role, long revision, WorkspaceEntitlements plan)
    {
        // Every change in Accounts raises the revision, so a newer one is fine while it changed nothing here.
        if (now.Role != role || now.Revision < revision || !now.Entitlements.Allows(plan))
            throw new ConnectionNeedsSignInException(app);
    }
}

/// <summary>Connected assistants, for the app's page about them and for <c>GET /api/config</c>.</summary>
/// <param name="Name">The deployment's name, as the person sees it when they connect.</param>
/// <param name="Permissions">What a connection can be allowed. Every connection has the first.</param>
public sealed record ConnectionSettings(bool Enabled, string Name, IReadOnlyList<string> Permissions, string PublicUrl)
{
    internal const string MetadataPath = "/.well-known/oauth-protected-resource";

    /// <summary>The address to give to an assistant.</summary>
    public string Url => PublicUrl + "/mcp";

    internal string MetadataUrl => PublicUrl + MetadataPath + "/mcp";
}

/// <summary>Asks Accounts about the token on every request, because a person can disconnect an assistant at any time.</summary>
internal sealed class ConnectionHandler(
    IOptionsMonitor<AuthenticationSchemeOptions> options, ILoggerFactory logger, UrlEncoder encoder,
    ConnectionSettings settings, ConnectionClient accounts, AppInstance app)
    : AuthenticationHandler<AuthenticationSchemeOptions>(options, logger, encoder)
{
    public const string SchemeName = "Connection";

    /// <summary>Lets the assistant renew its token. It opens nothing here.</summary>
    private const string Renewal = "offline_access";

    /// <summary>How often someone's workspaces are asked for when the app's copy goes on being different.</summary>
    private static readonly TimeSpan AskAgain = TimeSpan.FromMinutes(1);

    protected override async Task<AuthenticateResult> HandleAuthenticateAsync()
    {
        if (BearerChallenge.TokenOf(Request) is not { } token) return AuthenticateResult.NoResult();
        if (!settings.Enabled) return Refuse();
        var ct = Context.RequestAborted;
        if (await accounts.FindAsync(token, settings.Url, ct) is not { } connection) return Refuse();

        var permissions = connection.Permissions.Where(p => p != Renewal).ToList();
        if (!permissions.Contains(settings.Permissions[0]) || permissions.Except(settings.Permissions).Any()) return Refuse();
        var (workspaces, error) = WorkspaceClaims.Parse(connection.Workspace, app.Id);
        if (workspaces is not [var workspace])
        {
            Logger.LogWarning("Accounts sent an unreadable workspace for connection {ConnectionId}: {Error}", connection.Id, error);
            return Refuse();
        }
        workspace.Entitlements.At(TimeProvider.GetUtcNow()).RequireIncluded();
        var claims = await AdmitAsync(connection, workspace, ct);
        return AuthenticateResult.Success(new AuthenticationTicket(
            Agents.ForConnection(SchemeName, connection, workspace.Id, permissions, claims), SchemeName));
    }

    protected override Task HandleChallengeAsync(AuthenticationProperties properties)
    {
        BearerChallenge.Write(Context);
        return Task.CompletedTask;
    }

    private async Task<IReadOnlyList<Claim>> AdmitAsync(Connection connection, ClaimedWorkspace workspace, CancellationToken ct)
    {
        try
        {
            if (await AskAppAsync(connection, workspace, ct) is { } claims) return claims;
        }
        catch (ConnectionNeedsSignInException)
        {
            // Below.
        }
        // A new plan, role or Team is no reason to send the person to the app, and neither is that they never opened it: they
        // may have found the assistant's connector first. Bring the copy up to date. Only a deleted account doesn't come back.
        if (await Context.RequestServices.GetRequiredService<IDeletedAccounts>().ContainsAsync(connection.AccountSub, ct))
            throw new AccountDeletedException();
        await Context.RequestServices.GetRequiredService<WorkspaceRefresh>().RefreshAsync(connection.AccountSub, AskAgain, ct, mayBeNew: true);
        return await AskAppAsync(connection, workspace, ct) ?? throw new ConnectionNeedsSignInException(settings.Name);
    }

    /// <summary>In a scope of its own, so that nothing the app read is used again after its copy has changed.</summary>
    private async Task<IReadOnlyList<Claim>?> AskAppAsync(Connection connection, ClaimedWorkspace workspace, CancellationToken ct)
    {
        await using var scope = Context.RequestServices.CreateAsyncScope();
        var claims = await scope.ServiceProvider.GetRequiredService<IConnectionAdmission>().AdmitAsync(connection, workspace, ct);
        return claims?.ToList();
    }

    private static AuthenticateResult Refuse() => AuthenticateResult.Fail("The connection was refused.");
}

public static class ConnectionEndpoints
{
    /// <summary>
    /// The document that sends an assistant to Accounts to connect (RFC 9728). Nothing is mapped while connections are off.
    /// </summary>
    public static IEndpointRouteBuilder MapConnections(this IEndpointRouteBuilder endpoints)
    {
        var settings = endpoints.ServiceProvider.GetRequiredService<ConnectionSettings>();
        if (!settings.Enabled) return endpoints;
        var accounts = endpoints.ServiceProvider.GetRequiredService<IOptions<AccountsOptions>>().Value;
        var document = new Dictionary<string, object>
        {
            ["resource"] = settings.Url,
            ["authorization_servers"] = new[] { accounts.Url.TrimEnd('/') },
            ["scopes_supported"] = settings.Permissions,
            ["bearer_methods_supported"] = new[] { "header" },
            ["resource_name"] = settings.Name
        };
        foreach (var path in new[] { ConnectionSettings.MetadataPath, ConnectionSettings.MetadataPath + "/mcp" })
            endpoints.MapGet(path, () => Results.Json(document)).AllowAnonymous().ExcludeFromDescription();
        return endpoints;
    }
}
