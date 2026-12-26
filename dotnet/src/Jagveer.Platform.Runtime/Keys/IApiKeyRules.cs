namespace Jagveer.Platform.Runtime.Keys;

/// <summary>What the app says about API keys.</summary>
public interface IApiKeyRules
{
    /// <summary>What someone's keys may do in a workspace. Null when they aren't in it: they hear 404.</summary>
    /// <param name="workspace">What the address of the request has: the workspace's own address.</param>
    /// <param name="making">
    /// They are about to make a key. Throw what is against that, such as a plan without them. Without it they only see and
    /// revoke the keys that are there, which they always may.
    /// </param>
    Task<KeyPermit?> FindAsync(string sub, string workspace, bool making, CancellationToken ct);

    /// <summary>The names of members, for those who see everyone's keys.</summary>
    Task<IReadOnlyDictionary<string, string>> ReadNamesAsync(IReadOnlyCollection<string> subs, CancellationToken ct) =>
        Task.FromResult<IReadOnlyDictionary<string, string>>(new Dictionary<string, string>());

    /// <summary>For the workspace's activity log, if it has one.</summary>
    /// <param name="by">Who made or revoked the key. An Owner or Admin can revoke somebody else's.</param>
    Task LogAsync(ApiKey key, bool revoked, string by, CancellationToken ct) => Task.CompletedTask;
}

/// <param name="WorkspaceId">The workspace's ID in Accounts.</param>
/// <param name="Scopes">What the person's role and plan allow a key to do. The first scope of the app is always among them.</param>
/// <param name="ManagesAll">They see and revoke the keys of every member: Owners and Admins.</param>
public sealed record KeyPermit(string WorkspaceId, IReadOnlyCollection<string> Scopes, bool ManagesAll);
