using Jagveer.Platform.Runtime.Accounts;
using Jagveer.Platform.Runtime.Database;
using Jagveer.Platform.Runtime.Keys;
using Jagveer.Platform.Runtime.Profiles;
using Jagveer.Platform.Runtime.Workspaces;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;

namespace Jagveer.Platform.Runtime.SignIn;

/// <summary>
/// What every app has to remember of people's workspaces besides its own rows: their former addresses, their API keys, when a
/// plan ends, and their profiles.
/// <c>UseAccounts()</c>, <see cref="WorkspaceRefresh"/> and the worker use it, each time in a scope of its own, so that nothing of
/// it is part of what the app is about to save. Tests that run an app without its database take it out of the services.
/// </summary>
public sealed class KnownWorkspaces(IServiceScopeFactory scopes, TimeProvider clock, ILogger<KnownWorkspaces> logger)
{
    /// <summary>How long to wait when Accounts still says that a plan has ended, or doesn't answer.</summary>
    internal static readonly TimeSpan AskAgain = TimeSpan.FromMinutes(1);

    /// <summary>With everything that the app's <see cref="ISignInStore"/> is given. Nobody is locked out when it fails.</summary>
    internal async Task KeepAsync(string sub, SignedInWorkspaces workspaces, CancellationToken ct)
    {
        try
        {
            await using var scope = scopes.CreateAsyncScope();
            var db = scope.ServiceProvider.GetRequiredService<AccountsDb>().Context;
            await KeepAddressesAsync(db, sub, workspaces.Entries, ct);
            await DropKeysAsync(db, sub, workspaces, ct);
            // An app without copies of the plans asks Accounts each time.
            if (scope.ServiceProvider.GetService<ISignInStore>() is not null) await KeepPlanEndAsync(db, sub, workspaces.Entries, ct);
        }
        catch (Exception ex) when (!ct.IsCancellationRequested)
        {
            logger.LogWarning(ex, "Couldn't store the addresses of someone's workspaces or when their plans end, or remove their keys of Teams they left. It is tried again with the next change");
        }
        try
        {
            await using var scope = scopes.CreateAsyncScope();
            if (scope.ServiceProvider.GetService<ProfileCopies>() is { } profiles)
                await profiles.KnowAsync(workspaces.Entries.Select(workspace => workspace.Id), ct);
        }
        catch (Exception ex) when (!ct.IsCancellationRequested)
        {
            logger.LogWarning(ex, "Couldn't get the profile of someone who signed in, or of their Teams. It is tried again later");
        }
    }

    /// <summary>The address that the workspace has now, when <paramref name="slug"/> is a former one. Null otherwise.</summary>
    internal async Task<string?> FindNewAddressAsync(string slug, CancellationToken ct)
    {
        await using var scope = scopes.CreateAsyncScope();
        var addresses = scope.ServiceProvider.GetRequiredService<AccountsDb>().Context.Set<WorkspaceAddress>();
        return await addresses.Where(old => old.Slug == slug)
            .SelectMany(old => addresses.Where(x => x.WorkspaceId == old.WorkspaceId && x.Revision > old.Revision))
            .OrderByDescending(x => x.Revision).Select(x => x.Slug).FirstOrDefaultAsync(ct);
    }

    private static async Task KeepAddressesAsync(DbContext db, string sub, IReadOnlyList<ClaimedWorkspace> workspaces, CancellationToken ct)
    {
        var addresses = db.Set<WorkspaceAddress>();
        var slugs = workspaces.Select(workspace => workspace.Slug).ToList();
        var known = await addresses.Where(x => slugs.Contains(x.Slug)).ToDictionaryAsync(x => x.Slug, ct);
        foreach (var workspace in workspaces)
        {
            if (known.TryGetValue(workspace.Slug, out var old) && old.WorkspaceId == workspace.Id && old.Revision >= workspace.Revision) continue;
            var address = new WorkspaceAddress
            {
                Slug = workspace.Slug, WorkspaceId = workspace.Id, Revision = workspace.Revision, Subject = workspace.Kind == "personal" ? sub : null
            };
            if (await db.AddIfNewAsync(address, ct)) continue;
            // Another workspace had it before, unless this list is an old one from before that workspace got it. Two workspaces'
            // revisions say nothing about each other.
            await addresses.Where(x => x.Slug == address.Slug && (x.WorkspaceId == address.WorkspaceId
                    ? x.Revision < address.Revision
                    : !addresses.Any(newer => newer.WorkspaceId == address.WorkspaceId && newer.Revision > address.Revision)))
                .ExecuteUpdateAsync(set => set.SetProperty(x => x.WorkspaceId, address.WorkspaceId)
                    .SetProperty(x => x.Subject, address.Subject).SetProperty(x => x.Revision, address.Revision), ct);
        }
    }

    /// <summary>
    /// Somebody who left a Team and comes back later doesn't get their old keys back. A list from before a key was made doesn't
    /// count: they may have joined in between.
    /// </summary>
    private static async Task DropKeysAsync(DbContext db, string sub, SignedInWorkspaces workspaces, CancellationToken ct)
    {
        var ids = workspaces.Entries.Select(workspace => workspace.Id).ToList();
        await db.Set<ApiKey>().Where(key => key.Subject == sub && key.CreatedAt < workspaces.IssuedAt && !ids.Contains(key.WorkspaceId))
            .ExecuteDeleteAsync(ct);
    }

    private async Task KeepPlanEndAsync(DbContext db, string sub, IReadOnlyList<ClaimedWorkspace> workspaces, CancellationToken ct)
    {
        var mine = db.Set<PlanEnd>().Where(x => x.Subject == sub);
        if (workspaces.Min(workspace => workspace.Entitlements.ValidUntil) is not { } end)
        {
            await mine.ExecuteDeleteAsync(ct);
            return;
        }
        var soonest = clock.GetUtcNow() + AskAgain;
        var at = (end > soonest ? end : soonest).ToUniversalTime();
        if (!await db.AddIfNewAsync(new PlanEnd { Subject = sub, At = at }, ct))
            await mine.ExecuteUpdateAsync(set => set.SetProperty(x => x.At, at), ct);
    }
}
