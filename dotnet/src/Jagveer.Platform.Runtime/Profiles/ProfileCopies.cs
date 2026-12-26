using Jagveer.Platform.Accounts.Client;
using Jagveer.Platform.Contracts.Accounts;
using Jagveer.Platform.Runtime.Accounts;
using Jagveer.Platform.Runtime.Database;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace Jagveer.Platform.Runtime.Profiles;

/// <summary>
/// Writes the app's copies of profiles, follows and blocks. Outside the worker each write has a scope of its own, so that
/// it never saves what a handler has only begun.
/// </summary>
internal sealed class ProfileCopies(IServiceScopeFactory scopes, ProfileClient accounts, TimeProvider clock)
{
    /// <summary>Gets a copy of those the app doesn't have one of yet. The worker keeps the others up to date.</summary>
    public async Task KnowAsync(IEnumerable<string> ids, CancellationToken ct)
    {
        await using var scope = scopes.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<AccountsDb>().Context;
        var asked = ids.Distinct(StringComparer.Ordinal).ToList();
        var known = await db.Set<Profile>().Where(p => asked.Contains(p.Id)).Select(p => p.Id).ToListAsync(ct);
        if (asked.Except(known).ToList() is { Count: > 0 } missing) await SaveAsync(db, await accounts.KnowAsync(missing, ct), ct);
    }

    /// <summary>
    /// Asks for someone who has no handle in the copy: they may have chosen one a moment ago, and are sent back and forth
    /// otherwise. Null when there is no such profile.
    /// </summary>
    public async Task<Profile?> RefreshAsync(string id, CancellationToken ct)
    {
        await using var scope = scopes.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<AccountsDb>().Context;
        await SaveAsync(db, await accounts.KnowAsync([id], ct), ct);
        return await db.Set<Profile>().AsNoTracking().FirstOrDefaultAsync(p => p.Id == id, ct);
    }

    /// <summary>What Accounts has just accepted, without waiting for the worker.</summary>
    public async Task SetAsync(string sourceId, string kind, string targetId, bool on, CancellationToken ct)
    {
        await using var scope = scopes.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<AccountsDb>().Context;
        try
        {
            await ApplyAsync();
        }
        catch (DbUpdateException)
        {
            // The worker stored or removed it at the same moment. It doesn't know that it was made here.
            db.ChangeTracker.Clear();
            await ApplyAsync();
        }

        async Task ApplyAsync()
        {
            var relations = db.Set<ProfileRelation>();
            var between = await relations.Where(r => r.SourceId == sourceId && r.TargetId == targetId || r.SourceId == targetId && r.TargetId == sourceId)
                .ToListAsync(ct);
            var mine = between.Find(r => r.SourceId == sourceId && r.Kind == kind);
            if (on)
            {
                mine ??= db.Add(new ProfileRelation { SourceId = sourceId, Kind = kind, TargetId = targetId, Since = clock.GetUtcNow() }).Entity;
                mine.MadeHere = true;
                if (kind == RelationKinds.Block) relations.RemoveRange(between.Where(r => r.Kind == RelationKinds.Follow));
            }
            else if (mine is not null)
            {
                relations.Remove(mine);
            }
            await db.SaveChangesAsync(ct);
        }
    }

    /// <summary>
    /// For the worker, which saves the changes together with how far it has read. New rows are there at once, because a request
    /// may be storing the same one.
    /// </summary>
    public static async Task ApplyAsync(DbContext db, IReadOnlyList<ProfileChange> changes, CancellationToken ct)
    {
        foreach (var change in changes)
        {
            switch (change)
            {
                case ProfileChanged { Card: { } card }:
                    await TakeAsync(db, card, ct);
                    break;
                case ProfileChanged { ProfileId: var id }:
                    if (await db.FindAsync<Profile>([id], ct) is { } gone) db.Remove(gone);
                    db.RemoveRange(await db.Set<ProfileRelation>().Where(r => r.SourceId == id || r.TargetId == id).ToListAsync(ct));
                    break;
                case RelationChanged relation:
                    await TakeAsync(db, relation, ct);
                    break;
            }
        }
    }

    private static async Task SaveAsync(DbContext db, IReadOnlyList<ProfileCard> cards, CancellationToken ct)
    {
        foreach (var card in cards)
        {
            // The worker's copy is at least as new as this answer, unless it is the one that was asked about.
            var known = await db.FindAsync<Profile>([card.Id], ct);
            if (known is { Handle: not null }) continue;
            if (known is null)
            {
                await db.AddIfNewAsync(Profile.From(card), ct);
                continue;
            }
            known.Take(card);
            await db.SaveChangesAsync(ct);
        }
    }

    private static async Task TakeAsync(DbContext db, ProfileCard card, CancellationToken ct)
    {
        var known = await db.FindAsync<Profile>([card.Id], ct);
        if (known is null && !await db.AddIfNewAsync(Profile.From(card), ct)) known = await db.FindAsync<Profile>([card.Id], ct);
        known?.Take(card);
    }

    private static async Task TakeAsync(DbContext db, RelationChanged change, CancellationToken ct)
    {
        object[] key = [change.SourceId, change.Kind, change.TargetId];
        var known = await db.FindAsync<ProfileRelation>(key, ct);
        if (change.Since is not { } since)
        {
            if (known is not null) db.Remove(known);
            return;
        }
        var row = new ProfileRelation { SourceId = change.SourceId, Kind = change.Kind, TargetId = change.TargetId, Since = since.ToUniversalTime() };
        if (known is null && !await db.AddIfNewAsync(row, ct)) known = await db.FindAsync<ProfileRelation>(key, ct);
        if (known is not null) known.Since = row.Since;
    }
}
