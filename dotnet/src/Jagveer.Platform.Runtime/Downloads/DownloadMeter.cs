using System.Collections.Concurrent;
using Jagveer.Platform.Contracts.Problems;
using Jagveer.Platform.Runtime.Accounts;
using Jagveer.Platform.Runtime.Hosting;
using Jagveer.Platform.Runtime.Workspaces;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;

namespace Jagveer.Platform.Runtime.Downloads;

/// <summary>
/// Counts what is downloaded of each workspace's files in a calendar month (UTC) and stops at the limit of its plan,
/// <see cref="PlanLimit"/>. People outside the workspace are stopped there. Its members go on up to
/// <see cref="MemberFactor"/> times the limit, so what others download never takes a workspace's own files away from it.
/// </summary>
/// <remarks>
/// Several servers count at once and none goes past a limit: the row is raised in one statement, and only while there is room.
/// A page has many files, so a server takes a little more than a file needs (<see cref="Ahead"/>) and serves the next ones from
/// that without the database. It gives back what it didn't need when a workspace has been quiet for
/// <see cref="IdleReturn"/>, and when it stops. One that crashes loses that little for the month.
/// </remarks>
public sealed class DownloadMeter(IServiceScopeFactory scopes, VisitorShares shares, TimeProvider clock, ILogger<DownloadMeter> logger)
{
    /// <summary>The limit's name in a plan, in MiB a month.</summary>
    public const string PlanLimit = "monthly_delivery_mb";

    /// <summary>How many times the limit a workspace's own members can download.</summary>
    public const int MemberFactor = 2;

    internal const long MostAhead = 8L * 1024 * 1024;
    internal static readonly TimeSpan IdleReturn = TimeSpan.FromSeconds(30);

    private const int NearlyPercent = 80;

    private readonly ConcurrentDictionary<(string WorkspaceId, DateOnly Month, bool Member), Taken> _taken = new();

    /// <summary>
    /// The plan's limit in MiB, or null when it has none. That is also the answer for a plan that ended or that Accounts sent before
    /// it knew this limit: what is public stays reachable until somebody of the workspace comes back.
    /// </summary>
    public static int? LimitOf(WorkspaceEntitlements plan) => plan.Limits.GetValueOrDefault(PlanLimit);

    /// <summary>When a workspace that reached its limit can be downloaded from again.</summary>
    public DateTimeOffset NextMonth => StartsAgain(clock.GetUtcNow());

    private static DateTimeOffset StartsAgain(DateTimeOffset now) => new(MonthOf(now).AddMonths(1), TimeOnly.MinValue, TimeSpan.Zero);

    private static DateOnly MonthOf(DateTimeOffset now) => new(now.UtcDateTime.Year, now.UtcDateTime.Month, 1);

    /// <summary>Call it right before sending a file, with the bytes of this answer: a part of the file, or nothing after a 304.</summary>
    /// <param name="workspaceId">Whose file it is: the workspace's ID in Accounts.</param>
    /// <param name="limitMb"><see cref="LimitOf"/> its plan.</param>
    /// <param name="member">Whether the person is in that workspace. False for a visitor and for who only has a link.</param>
    /// <exception cref="DownloadLimitException">429</exception>
    /// <exception cref="RateLimitedException">429: the plan has no limit, and this visitor had their share (<see cref="VisitorShares"/>).</exception>
    public async Task CountAsync(string workspaceId, int? limitMb, bool member, long bytes, CancellationToken ct)
    {
        if (!member && limitMb is null) shares.TakeWithoutLimit(workspaceId, bytes);
        var now = clock.GetUtcNow();
        if (!await TryCountAsync(workspaceId, limitMb, member, bytes, now, ct)) throw new DownloadLimitException(StartsAgain(now), now);
    }

    /// <summary><see cref="CountAsync"/>, for an app that answers in its own way. False when the file can't be sent.</summary>
    public Task<bool> TryCountAsync(string workspaceId, int? limitMb, bool member, long bytes, CancellationToken ct) =>
        TryCountAsync(workspaceId, limitMb, member, bytes, clock.GetUtcNow(), ct);

    private async Task<bool> TryCountAsync(string workspaceId, int? limitMb, bool member, long bytes, DateTimeOffset now, CancellationToken ct)
    {
        ArgumentOutOfRangeException.ThrowIfNegative(bytes);
        var included = limitMb is { } mb ? mb * 1024L * 1024 : long.MaxValue;
        var limit = member && limitMb is not null ? included * MemberFactor : included;
        if (bytes > limit) return false;
        if (bytes == 0) return true;
        var month = MonthOf(now);
        while (true)
        {
            var taken = _taken.GetOrAdd((workspaceId, month, member), _ => new Taken());
            await taken.Gate.WaitAsync(ct);
            try
            {
                if (taken.GivenBack) continue;
                taken.LastUsed = now;
                if (taken.Bytes >= bytes)
                {
                    taken.Bytes -= bytes;
                    return true;
                }

                var need = bytes - taken.Bytes;
                await using var scope = scopes.CreateAsyncScope();
                var db = scope.ServiceProvider.GetRequiredService<AccountsDb>().Context;
                var ahead = Ahead(limit);
                if (ahead == 0 || !await AddAsync(db, workspaceId, month, need + ahead, limit, included, ct))
                {
                    // Close to the limit only what this file needs.
                    ahead = 0;
                    if (!await AddAsync(db, workspaceId, month, need, limit, included, ct)) return false;
                }
                taken.Bytes = ahead;
                return true;
            }
            finally
            {
                taken.Gate.Release();
            }
        }
    }

    /// <summary>What was downloaded this month of each of these workspaces. One without downloads isn't in the answer.</summary>
    public async Task<IReadOnlyDictionary<string, long>> ReadAsync(IReadOnlyCollection<string> workspaceIds, CancellationToken ct)
    {
        if (workspaceIds.Count == 0) return new Dictionary<string, long>();
        await using var scope = scopes.CreateAsyncScope();
        var month = MonthOf(clock.GetUtcNow());
        return await scope.ServiceProvider.GetRequiredService<AccountsDb>().Context.Set<DownloadUsage>().AsNoTracking()
            .Where(x => x.Month == month && workspaceIds.Contains(x.WorkspaceId)).ToDictionaryAsync(x => x.WorkspaceId, x => x.Bytes, ct);
    }

    /// <summary>What a workspace's files take of its plan, for the app's page about it.</summary>
    public async Task<FilesUsage> UsageAsync(string workspaceId, long storedBytes, CancellationToken ct) =>
        new(storedBytes, (await ReadAsync([workspaceId], ct)).GetValueOrDefault(workspaceId), NextMonth);

    /// <summary>What a server takes at a time beyond what a file needs.</summary>
    internal static long Ahead(long limit) => Math.Min(MostAhead, limit / 32);

    /// <summary>What this server has taken and not used.</summary>
    internal long Unused(string workspaceId) => _taken.Where(x => x.Key.WorkspaceId == workspaceId).Sum(x => x.Value.Bytes);

    /// <summary>Gives back what is unused of quiet workspaces and earlier months, or of all when the server stops.</summary>
    internal async Task GiveBackAsync(bool all, CancellationToken ct)
    {
        var now = clock.GetUtcNow();
        var month = MonthOf(now);
        foreach (var (key, taken) in _taken)
        {
            if (!Due()) continue;
            await taken.Gate.WaitAsync(ct);
            try
            {
                if (taken.GivenBack || !Due()) continue;
                if (taken.Bytes > 0)
                {
                    await using var scope = scopes.CreateAsyncScope();
                    await scope.ServiceProvider.GetRequiredService<AccountsDb>().Context.Set<DownloadUsage>()
                        .Where(x => x.WorkspaceId == key.WorkspaceId && x.Month == key.Month)
                        .ExecuteUpdateAsync(row => row.SetProperty(x => x.Bytes, x => x.Bytes > taken.Bytes ? x.Bytes - taken.Bytes : 0), ct);
                    taken.Bytes = 0;
                }
                taken.GivenBack = true;
                _taken.TryRemove(KeyValuePair.Create(key, taken));
            }
            finally
            {
                taken.Gate.Release();
            }

            bool Due() => all || key.Month != month || now - taken.LastUsed >= IdleReturn;
        }
    }

    /// <summary>Adds to the month's row when the sum stays within the limit.</summary>
    private async Task<bool> AddAsync(DbContext db, string workspaceId, DateOnly month, long bytes, long limit, long included, CancellationToken ct)
    {
        // The new sum comes from the statement that made it: another server may add the next moment.
        var sums = await db.Database.SqlQuery<long>($"""
            INSERT INTO "DownloadUsage" ("WorkspaceId", "Month", "Bytes")
            SELECT {workspaceId}, {month}, {bytes} WHERE {bytes} <= {limit}
            ON CONFLICT ("WorkspaceId", "Month") DO UPDATE SET "Bytes" = "DownloadUsage"."Bytes" + EXCLUDED."Bytes"
            WHERE "DownloadUsage"."Bytes" <= {limit} - EXCLUDED."Bytes"
            RETURNING "Bytes" AS "Value"
            """).ToListAsync(ct);
        if (sums.Count == 0) return false;
        // Members get extra room, but warn when the plan itself is close to its limit.
        if (included != long.MaxValue && IsNearly(sums[0]) && !IsNearly(sums[0] - bytes))
            logger.LogInformation(LogEvents.DownloadsNearLimit, "Workspace {WorkspaceId} used {Percent}% of what its plan lets be downloaded this month",
                workspaceId, NearlyPercent);
        return true;

        bool IsNearly(long sum) => sum * 100 >= included * NearlyPercent;
    }

    /// <summary>What this server took from a row and hasn't used. The gate lets one request at a time change it.</summary>
    private sealed class Taken
    {
        public SemaphoreSlim Gate { get; } = new(1, 1);

        public long Bytes { get; set; }

        public DateTimeOffset LastUsed { get; set; }

        /// <summary>No longer in the list: take a new one.</summary>
        public bool GivenBack { get; set; }
    }
}
