using System.Net;
using System.Text.Json;
using Jagveer.Platform.Contracts.Accounts;
using Jagveer.Platform.Contracts.Problems;

namespace Jagveer.Platform.Accounts.Client;

/// <summary>What Accounts knows about workspaces now, for an app that would otherwise wait for someone's next sign-in.</summary>
public sealed class WorkspaceClient(AccountsTransport accounts, string product)
{
    /// <summary>The most workspaces in one question.</summary>
    public const int MaxWorkspaces = 100;

    /// <summary>
    /// Which of these workspaces were deleted, and which Accounts never had. The answer covers every one of them, or this
    /// throws, because what it says is deleted here.
    /// </summary>
    public async Task<WorkspaceStates> ReadStatesAsync(IReadOnlyCollection<string> workspaceIds, CancellationToken ct)
    {
        ArgumentOutOfRangeException.ThrowIfZero(workspaceIds.Count);
        ArgumentOutOfRangeException.ThrowIfGreaterThan(workspaceIds.Count, MaxWorkspaces);
        using var response = await accounts.SendAsync(HttpMethod.Post, "v1/workspaces/state", new { product, workspaceIds }, ct);
        if (response.StatusCode != HttpStatusCode.OK)
            throw new AccountsUnavailableException((await AccountsTransport.ReadRefusalAsync(response, ct)).AsException());

        var reply = await AccountsTransport.ReadAsync<Reply>(response, AccountsTransport.Strict, ct);
        var states = reply?.Workspaces ?? [];
        var missing = reply?.Missing ?? [];
        var asked = workspaceIds.ToHashSet(StringComparer.Ordinal);
        var answered = new HashSet<string>(StringComparer.Ordinal);
        if (states.All(s => s?.WorkspaceId is { } id && asked.Contains(id) && answered.Add(id)) &&
            missing.All(id => id is not null && asked.Contains(id) && answered.Add(id)) && answered.Count == asked.Count)
            return new(states!, missing!);
        throw new AccountsUnavailableException(new HttpRequestException(
            "Accounts didn't answer exactly once for each workspace.", null, response.StatusCode));
    }

    /// <summary>
    /// A person's workspaces now, exactly as their next access token would list them, or null when Accounts doesn't know the
    /// person. For keys and jobs, where nobody signs in. Read it with <c>WorkspaceClaims.Parse</c>.
    /// </summary>
    public async Task<string?> ReadWorkspacesAsync(string accountSub, CancellationToken ct)
    {
        var path = $"v1/accounts/{Uri.EscapeDataString(accountSub)}/workspaces?product={Uri.EscapeDataString(product)}";
        using var response = await accounts.SendAsync(HttpMethod.Get, path, null, ct);
        if (response.StatusCode != HttpStatusCode.OK)
        {
            var refusal = await AccountsTransport.ReadRefusalAsync(response, ct);
            return refusal is { Status: 404, Code: "account-not-found" } ? null : throw new AccountsUnavailableException(refusal.AsException());
        }
        return await AccountsTransport.ReadAsync<Memberships>(response, AccountsTransport.Strict, ct) is { Workspaces: { ValueKind: JsonValueKind.Array } list } found &&
            found.Sub == accountSub
                ? list.GetRawText()
                : throw new AccountsUnavailableException(new HttpRequestException(
                    "Accounts didn't answer with this person's workspaces.", null, response.StatusCode));
    }

    private sealed record Memberships(string? Sub, JsonElement? Workspaces);

    private sealed record Reply(List<WorkspaceState?>? Workspaces, List<string?>? Missing);
}
