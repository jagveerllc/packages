using System.Collections.Concurrent;
using Jagveer.Platform.Accounts.Client;
using Jagveer.Platform.Contracts.Problems;
using Jagveer.Platform.Runtime.Accounts;
using Jagveer.Platform.Runtime.Workspaces;
using Microsoft.Extensions.Caching.Memory;

namespace Jagveer.Platform.Runtime.SignIn;

/// <summary>
/// Brings someone's workspaces up to date when they aren't there to sign in. <c>UseAccounts()</c> does it for API keys and
/// connected assistants. A job that works for someone calls it before it reads their role or plan.
/// </summary>
public sealed class WorkspaceRefresh(
    WorkspaceClient accounts, AppInstance app, IMemoryCache cache, TimeProvider time, KnownWorkspaces? known = null, ISignInStore? store = null)
{
    // Refreshes run in different scopes. Keep only the in-flight subjects, scoped to their app's cache.
    private static readonly ConcurrentDictionary<(IMemoryCache, string), TaskCompletionSource> Refreshing = new();

    /// <summary>How long a key goes on working where its person was removed, or without the plan they had.</summary>
    private static readonly TimeSpan AskAgain = TimeSpan.FromMinutes(10);

    /// <summary>For the seconds in which this server's clock says that a plan ended and the one of Accounts doesn't yet.</summary>
    private static readonly TimeSpan AtOnce = TimeSpan.FromSeconds(10);

    /// <summary>
    /// Asks Accounts and stores the answer, unless this server did so in the last 10 minutes and no plan in it has reached its
    /// <see cref="WorkspaceEntitlements.ValidUntil"/> since.
    /// </summary>
    /// <exception cref="AccountsUnavailableException">503. Nothing was stored.</exception>
    public Task RefreshAsync(string sub, CancellationToken ct) => RefreshAsync(sub, AskAgain, ct);

    /// <param name="mayBeNew">Whether to store the person too when the app doesn't know them. They need a workspace for it.</param>
    internal async Task RefreshAsync(string sub, TimeSpan askAgain, CancellationToken ct, bool mayBeNew = false)
    {
        var key = (typeof(WorkspaceRefresh), sub);
        if (store is null || Current()) return;
        var active = (cache, sub);
        var mine = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        while (true)
        {
            var other = Refreshing.GetOrAdd(active, mine);
            if (other == mine) break;
            await other.Task.WaitAsync(ct);
            if (Current()) return;
        }
        try
        {
            if (Current()) return;
            var asked = time.GetUtcNow();
            // Someone Accounts doesn't know is in no workspace.
            var json = await accounts.ReadWorkspacesAsync(sub, ct) ?? "[]";
            var (entries, error) = WorkspaceClaims.Parse(json, app.Id);
            if (entries is null) throw new AccountsUnavailableException(new InvalidDataException(error));
            // Tokens are dated in whole seconds. One made later in this second has to count as no older.
            var issuedAt = DateTimeOffset.FromUnixTimeSeconds(asked.ToUnixTimeSeconds());
            var workspaces = new SignedInWorkspaces(entries, WorkspaceClaims.Hash(json), issuedAt);
            if (mayBeNew && entries.Count > 0) await store.SaveAsync(new SignedInPerson(sub, null, null, false, null), workspaces, ct);
            else await store.SaveWorkspacesAsync(sub, workspaces, ct);
            if (known is not null) await known.KeepAsync(sub, workspaces, ct);
            if (entries.Count == 0)
            {
                cache.Remove(key);
                return;
            }
            var until = entries.Min(workspace => workspace.Entitlements.ValidUntil) ?? DateTimeOffset.MaxValue;
            cache.Set(key, new Snapshot(asked, until > asked ? until : asked + AtOnce, mayBeNew), AskAgain);
        }
        finally
        {
            Refreshing.TryRemove(active, out _);
            mine.SetResult();
        }

        bool Current()
        {
            var now = time.GetUtcNow();
            return cache.Get<Snapshot>(key) is { } last && (!mayBeNew || last.SavedPerson) &&
                now - last.Asked < askAgain && now < last.Until;
        }
    }

    private sealed record Snapshot(DateTimeOffset Asked, DateTimeOffset Until, bool SavedPerson);
}
