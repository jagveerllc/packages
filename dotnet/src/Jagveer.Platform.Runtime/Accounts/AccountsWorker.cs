using Jagveer.Platform.Accounts.Client;
using Jagveer.Platform.Contracts.Accounts;
using Jagveer.Platform.Runtime.Hosting;
using Jagveer.Platform.Runtime.Keys;
using Jagveer.Platform.Runtime.Profiles;
using Jagveer.Platform.Runtime.Push;
using Jagveer.Platform.Runtime.SignIn;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;

namespace Jagveer.Platform.Runtime.Accounts;

/// <summary>Erases what the app keeps about a person who deleted their account.</summary>
public interface IAccountEraser
{
    /// <summary>
    /// Erases their Personal workspace and everything about the person. Teams keep their content without their name.
    /// Repeated until it returns, so it may find some of it already gone.
    /// </summary>
    Task EraseAsync(string sub, CancellationToken ct);
}

/// <summary>Erases Teams that were deleted in Accounts. Nobody signs in to a deleted Team, so the app has to ask.</summary>
public interface ITeamEraser
{
    /// <summary>
    /// The Teams the app still keeps something about: up to <paramref name="limit"/> of their IDs in Accounts, in order,
    /// after <paramref name="after"/>. A Team stays in the list until <see cref="EraseAsync"/> has finished with it.
    /// </summary>
    Task<IReadOnlyList<string>> ListAsync(string? after, int limit, CancellationToken ct);

    /// <summary>
    /// Erases a Team. Close it first, so that an older sign-in (up to <paramref name="revision"/>) can't bring it back.
    /// </summary>
    Task EraseAsync(string workspaceId, long? revision, CancellationToken ct);
}

/// <summary>
/// What people can report in the app. Apps where nothing is public don't have one. With <c>AddProfiles</c>, profiles and
/// agents are reported, hidden and shown without it.
/// </summary>
public interface IReportableContent
{
    /// <summary>A copy of the item as this person sees it now, or null when they can't.</summary>
    Task<ReportedItem?> CopyAsync(string kind, string id, string reporterSub, CancellationToken ct);

    /// <summary>
    /// Called only for an authenticated Support lookup by stable item ID. If the public report address uses
    /// another identifier, resolve it here and apply the same visibility checks as <see cref="CopyAsync"/>. An item that
    /// only a decision hides may be answered too: then a reviewer can decide about it on another ground.
    /// </summary>
    Task<ReportedItem?> CopyForReviewAsync(string kind, string id, string reviewer, CancellationToken ct) =>
        CopyAsync(kind, id, reviewer, ct);

    /// <summary>
    /// Hides an item from everyone but its author, or puts it back as it was. The same decision can come twice, and about
    /// an item that is gone. The worker saves what it changes in the context that <c>AddAccounts</c> was given, together
    /// with how far it has read. Another context saves its own.
    /// </summary>
    Task SetHiddenAsync(ReportDecision decision, CancellationToken ct);
}

/// <summary>
/// Keeps the app in step with Accounts: sends charges that aren't confirmed, erases deleted people and Teams, asks what comes
/// after a plan that ended, hides what moderators hid, updates the copies of profiles, and removes API keys that expired long ago.
/// Every replica may run it. Each step can happen twice without harm.
/// <see cref="AccountsSetup.AddAccountsWorker{TContext}"/> adds it. A test of the app makes one and calls
/// <see cref="RunAsync"/>.
/// </summary>
public sealed class AccountsWorker<TContext>(
    IServiceScopeFactory scopes, TimeProvider clock, ILogger<AccountsWorker<TContext>> logger)
    : BackgroundService where TContext : DbContext
{
    private const string Deletions = "account-deletions";
    private const string Decisions = "report-decisions";
    private const string Changes = "profile-changes";
    private const int Batch = 50;

    private static readonly TimeSpan Pause = TimeSpan.FromSeconds(30);
    private static readonly TimeSpan TeamPause = TimeSpan.FromMinutes(5);

    /// <summary>Requests that began before the person was recorded as deleted have ended by then.</summary>
    internal static readonly TimeSpan Settling = TimeSpan.FromMinutes(1);

    private DateTimeOffset _nextTeams = DateTimeOffset.MinValue;
    private bool _knowsAuthors;
    private readonly FailedTries _tries = new(clock, logger);

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        using var timer = new PeriodicTimer(Pause, clock);
        do
        {
            await RunAsync(stoppingToken);
        } while (await timer.WaitForNextTickAsync(stoppingToken));
    }

    /// <summary>One round. The first of each worker asks about the Teams too, then one every 5 minutes.</summary>
    public async Task RunAsync(CancellationToken ct)
    {
        await StepAsync("send charges", SettleAsync, ct);
        await StepAsync("read deleted accounts", ReadDeletionsAsync, ct);
        await StepAsync("erase deleted accounts", EraseAccountsAsync, ct);
        await StepAsync("ask what comes after a plan", RenewPlansAsync, ct);
        await StepAsync("read decisions about reports", ReadDecisionsAsync, ct);
        await StepAsync("ask who the authors are", KnowAuthorsAsync, ct);
        await StepAsync("read changed profiles", ReadProfilesAsync, ct);
        if (clock.GetUtcNow() < _nextTeams) return;
        _nextTeams = clock.GetUtcNow() + TeamPause;
        await StepAsync("erase deleted Teams", EraseTeamsAsync, ct);
        await StepAsync("remove expired API keys", RemoveKeysAsync, ct);
    }

    /// <summary>One step failing doesn't stop the others. Each has its own scope.</summary>
    private async Task StepAsync(string what, Func<IServiceProvider, TContext, CancellationToken, Task> step, CancellationToken ct)
    {
        try
        {
            await using var scope = scopes.CreateAsyncScope();
            await step(scope.ServiceProvider, scope.ServiceProvider.GetRequiredService<TContext>(), ct);
            _tries.Worked(what);
        }
        catch (Exception ex) when (!ct.IsCancellationRequested)
        {
            _tries.Failed(what, ex);
        }
    }

    private async Task SettleAsync(IServiceProvider services, TContext db, CancellationToken ct)
    {
        var meter = services.GetRequiredService<UsageMeter<TContext>>();
        var now = clock.GetUtcNow();
        var due = await db.Set<UsageSettlement>().AsNoTracking().Where(x => x.DueAt <= now)
            .OrderBy(x => x.DueAt).Take(Batch).ToListAsync(ct);
        foreach (var charge in due)
        {
            // Whoever moves the time sends it. The others skip it.
            var next = clock.GetUtcNow() + UsageMeter<TContext>.RetryAfter;
            if (await db.Set<UsageSettlement>().Where(x => x.ReservationId == charge.ReservationId && x.DueAt == charge.DueAt)
                .ExecuteUpdateAsync(set => set.SetProperty(x => x.DueAt, next), ct) == 1 &&
                !await meter.SendAsync(db, charge.ReservationId, charge.Quantity))
                return; // Accounts is away. The rest waits too.
        }
    }

    private async Task ReadDeletionsAsync(IServiceProvider services, TContext db, CancellationToken ct)
    {
        var feeds = services.GetRequiredService<FeedClient>();
        await ReadAsync(db, Deletions, feeds.ReadAccountDeletionsAsync, async events =>
        {
            foreach (var deletion in events)
                if (await db.FindAsync<DeletedAccount>([deletion.Sub], ct) is { } known) known.EventId = deletion.Id;
                else
                    db.Add(new DeletedAccount
                    {
                        Subject = deletion.Sub, EventId = deletion.Id, DeletedAt = deletion.DeletedAt.ToUniversalTime(),
                        RecordedAt = clock.GetUtcNow()
                    });
        }, ct);
    }

    private async Task EraseAccountsAsync(IServiceProvider services, TContext db, CancellationToken ct)
    {
        var settled = clock.GetUtcNow() - Settling;
        var people = await db.Set<DeletedAccount>().AsNoTracking().Where(x => x.ErasedAt == null && x.RecordedAt <= settled)
            .OrderBy(x => x.RecordedAt).Select(x => new { x.Subject, x.EventId }).Take(Batch).ToListAsync(ct);
        foreach (var person in people)
        {
            await EachAsync("account deletion", person.EventId.ToString(System.Globalization.CultureInfo.InvariantCulture), async scope =>
            {
                await scope.GetRequiredService<IAccountEraser>().EraseAsync(person.Subject, ct);
                await db.Set<WorkspaceAddress>().Where(x => x.Subject == person.Subject).ExecuteDeleteAsync(ct);
                await db.Set<PlanEnd>().Where(x => x.Subject == person.Subject).ExecuteDeleteAsync(ct);
                await db.Set<ApiKey>().Where(x => x.Subject == person.Subject).ExecuteDeleteAsync(ct);
                if (db.Model.FindEntityType(typeof(PushDevice)) is not null)
                    await db.Set<PushDevice>().Where(x => x.Subject == person.Subject).ExecuteDeleteAsync(ct);
                var now = clock.GetUtcNow();
                await db.Set<DeletedAccount>().Where(x => x.Subject == person.Subject && x.ErasedAt == null)
                    .ExecuteUpdateAsync(set => set.SetProperty(x => x.ErasedAt, now), ct);
            }, ct);
        }
    }

    /// <summary>
    /// Until someone opens the app, its copy of a plan that ended says that nothing is included. Accounts knows what the
    /// workspace has now. <see cref="KnownWorkspaces"/> stores the next time, or removes the row.
    /// </summary>
    private async Task RenewPlansAsync(IServiceProvider services, TContext db, CancellationToken ct)
    {
        if (services.GetService<ISignInStore>() is null) return;
        var now = clock.GetUtcNow();
        var due = await db.Set<PlanEnd>().AsNoTracking().Where(x => x.At <= now).OrderBy(x => x.At).Take(Batch).ToListAsync(ct);
        foreach (var end in due)
        {
            // Whoever moves the time asks. The others skip it.
            var next = clock.GetUtcNow() + KnownWorkspaces.AskAgain;
            if (await db.Set<PlanEnd>().Where(x => x.Subject == end.Subject && x.At == end.At)
                    .ExecuteUpdateAsync(set => set.SetProperty(x => x.At, next), ct) == 0) continue;
            await using var scope = scopes.CreateAsyncScope();
            await scope.ServiceProvider.GetRequiredService<WorkspaceRefresh>().RefreshAsync(end.Subject, TimeSpan.Zero, ct);
        }
    }

    private async Task ReadDecisionsAsync(IServiceProvider services, TContext db, CancellationToken ct)
    {
        if (services.GetService<IReportableContent>() is not { } content) return;
        var support = services.GetService<Reports.SupportBridge>();
        var feeds = services.GetRequiredService<FeedClient>();
        // With AddProfiles, whether a profile is hidden comes with the profile.
        var profiles = services.GetService<ProfileCopies>() is not null;
        await ReadAsync(db, Decisions, feeds.ReadReportDecisionsAsync, async events =>
        {
            foreach (var decision in events.Where(e => (!profiles || !ProfileReports.Has(e.Kind)) && support?.Handles(e.Kind) != true)) await content.SetHiddenAsync(decision, ct);
        }, ct);
    }

    private async Task ReadProfilesAsync(IServiceProvider services, TContext db, CancellationToken ct)
    {
        if (services.GetService<ProfileCopies>() is null) return;
        var feeds = services.GetRequiredService<FeedClient>();
        await ReadAsync(db, Changes, feeds.ReadProfileChangesAsync, events => ProfileCopies.ApplyAsync(db, events, ct), ct);
    }

    /// <summary>
    /// Once for each worker: whoever has something public here is shown again without having to sign in first, such as after
    /// the app began to use profiles, or lost its copies.
    /// </summary>
    private async Task KnowAuthorsAsync(IServiceProvider services, TContext db, CancellationToken ct)
    {
        if (_knowsAuthors || services.GetService<ProfileCopies>() is not { } copies) return;
        // Those that Accounts doesn't know either stay in this query, so it goes on after the last one.
        var unknown = services.GetRequiredService<IPublicProfiles>().Ids.Where(id => !db.Set<Profile>().Any(p => p.Id == id)).Distinct();
        var after = "";
        while (await unknown.Where(id => string.Compare(id, after) > 0).OrderBy(id => id).Take(ProfileClient.MaxProfiles).ToListAsync(ct) is { Count: > 0 } page)
        {
            await copies.KnowAsync(page, ct);
            after = page[^1];
        }
        _knowsAuthors = true;
    }

    private async Task EraseTeamsAsync(IServiceProvider services, TContext db, CancellationToken ct)
    {
        if (services.GetService<ITeamEraser>() is not { } teams) return;
        var accounts = services.GetRequiredService<WorkspaceClient>();
        string? after = null;
        while (await teams.ListAsync(after, WorkspaceClient.MaxWorkspaces, ct) is { Count: > 0 } page)
        {
            var states = await accounts.ReadStatesAsync(page, ct);
            foreach (var team in states.Workspaces.Where(state => state.Deleted))
                await EachAsync("Team", team.WorkspaceId, async scope =>
                {
                    await scope.GetRequiredService<ITeamEraser>().EraseAsync(team.WorkspaceId, team.V, ct);
                    await db.Set<WorkspaceAddress>().Where(x => x.WorkspaceId == team.WorkspaceId).ExecuteDeleteAsync(ct);
                    await db.Set<ApiKey>().Where(x => x.WorkspaceId == team.WorkspaceId).ExecuteDeleteAsync(ct);
                }, ct);
            // Never erase these: this may be the wrong Accounts.
            if (states.Missing.Count > 0)
                logger.LogWarning("Accounts doesn't know {Count} Teams, such as {WorkspaceId}. They stay. Check Accounts:ApiUrl",
                    states.Missing.Count, states.Missing[0]);
            after = page[^1];
        }
    }

    private async Task RemoveKeysAsync(IServiceProvider services, TContext db, CancellationToken ct)
    {
        var before = clock.GetUtcNow() - ApiKeys.KeepExpired;
        await db.Set<ApiKey>().Where(key => key.ExpiresAt < before).ExecuteDeleteAsync(ct);
    }

    /// <summary>Erases one thing in a scope of its own, so that a failure keeps neither the others nor their changes.</summary>
    private async Task EachAsync(string what, string id, Func<IServiceProvider, Task> erase, CancellationToken ct)
    {
        try
        {
            await using var scope = scopes.CreateAsyncScope();
            await erase(scope.ServiceProvider);
            logger.LogInformation("Erased {What} {Id}", what, id);
        }
        catch (Exception ex) when (!ct.IsCancellationRequested)
        {
            logger.LogError(ex, "Erasing {What} {Id} failed. It is tried again", what, id);
        }
    }

    /// <summary>
    /// Reads a list from where the app is. What a page leads to and the new position are saved together, and the position
    /// is a concurrency token, so a replica that read the same page saves nothing.
    /// </summary>
    private static async Task ReadAsync<TEvent>(TContext db, string feed,
        Func<long, CancellationToken, Task<FeedPage<TEvent>>> read, Func<IReadOnlyList<TEvent>, Task> apply, CancellationToken ct)
    {
        var cursor = await db.FindAsync<FeedCursor>([feed], ct) ?? db.Add(new FeedCursor { Feed = feed }).Entity;
        while (await read(cursor.Position, ct) is var page && page.Position > cursor.Position)
        {
            await apply(page.Events);
            cursor.Position = page.Position;
            await db.SaveChangesAsync(ct);
        }
    }
}
