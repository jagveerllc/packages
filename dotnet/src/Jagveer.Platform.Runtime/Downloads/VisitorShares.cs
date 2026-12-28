using System.Threading.RateLimiting;
using Jagveer.Platform.Runtime.RateLimits;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Options;

namespace Jagveer.Platform.Runtime.Downloads;

/// <summary>
/// What one visitor may download of one workspace's files, so that one address can't use up a month in minutes, or run up a bill
/// without an end. Under a plan with a limit it is a part of that. Without one it is <see cref="RateLimitOptions.VisitorDownloadsMb"/>,
/// and nothing where that isn't set. Each server counts on its own. A workspace's own members have no share.
/// </summary>
/// <remarks>
/// <see cref="DownloadMeter.CountAsync"/> applies it where a plan has no limit. An app that gives shares of a limit too calls
/// <see cref="TryTake"/> itself, and then <see cref="DownloadMeter.TryCountAsync(string, int?, bool, long, CancellationToken)"/>.
/// </remarks>
public sealed class VisitorShares(IOptions<RateLimitOptions> options, IHttpContextAccessor http) : IDisposable
{
    /// <summary>
    /// A share is never less, so that any file can be opened once, unless that is itself more than a quarter of a small plan's month.
    /// </summary>
    public const int LeastMb = 512;

    /// <summary>The largest share: a part of the largest month that a limiter can count.</summary>
    internal const int MostMb = LargestMonthMb / Part;

    /// <summary>
    /// One in so many of a month at once, and as much again over <see cref="Days"/>: three twentieths of a month. With four servers
    /// that is six tenths at most, so something is left for everybody else.
    /// </summary>
    internal const int Part = 20;

    private const int Days = 15;

    private const int LargestMonthMb = 1024 * 1024;

    private readonly PartitionedRateLimiter<Share> _shares = PartitionedRateLimiter.Create<Share, Share>(
        share => RateLimitPartition.GetTokenBucketLimiter(share, _ => Of(share.LimitMb)));

    /// <summary>In KiB: the unit that a limiter can count in.</summary>
    private readonly record struct Share(string Visitor, string WorkspaceId, int LimitMb)
    {
        public int Kib { get; } = Of(LimitMb).TokenLimit;
    }

    /// <summary>The share under a plan with this limit, in KiB.</summary>
    internal static TokenBucketRateLimiterOptions Of(int limitMb)
    {
        var month = 1024 * Math.Clamp(limitMb, 1, LargestMonthMb);
        var part = month / Part;
        return new()
        {
            TokenLimit = Math.Max(part, Math.Min(1024 * LeastMb, month / 4)),
            TokensPerPeriod = Math.Max(1, part / (24 * Days)), ReplenishmentPeriod = TimeSpan.FromHours(1), QueueLimit = 0
        };
    }

    /// <summary>Takes <paramref name="bytes"/> from a visitor's share. False when it has no room for them.</summary>
    /// <param name="visitor">Who it is: a person, or the address of someone who isn't signed in.</param>
    /// <param name="workspaceId">Whose files they are.</param>
    /// <param name="limitMb"><see cref="DownloadMeter.LimitOf"/> its plan.</param>
    public bool TryTake(string visitor, string workspaceId, int? limitMb, long bytes)
    {
        if (ShareOf(visitor, workspaceId, limitMb) is not { } share) return true;
        using var lease = Take(share, bytes);
        return lease.IsAcquired;
    }

    /// <summary>Whether enough of it is left to open something: a sixteenth.</summary>
    public bool HasLeft(string visitor, string workspaceId, int? limitMb) =>
        ShareOf(visitor, workspaceId, limitMb) is not { } share ||
        _shares.GetStatistics(share) is not { } now || now.CurrentAvailablePermits >= share.Kib / 16;

    /// <summary>For the request that is being answered, of a workspace whose plan has no limit.</summary>
    /// <exception cref="Contracts.Problems.RateLimitedException">429</exception>
    internal void TakeWithoutLimit(string workspaceId, long bytes)
    {
        if (http.HttpContext is not { } context ||
            ShareOf(RateLimitSetup.CallerOf(context), workspaceId, null) is not { } share) return;
        using var lease = Take(share, bytes);
        if (!lease.IsAcquired) throw lease.Refusal();
    }

    private Share? ShareOf(string visitor, string workspaceId, int? limitMb) =>
        (limitMb ?? options.Value.VisitorDownloadsMb * Part) is { } limit ? new Share(visitor, workspaceId, limit) : null;

    // A file larger than the whole share takes all of it.
    private RateLimitLease Take(Share share, long bytes) =>
        _shares.AttemptAcquire(share, (int)Math.Min((bytes + 1023) / 1024, share.Kib));

    public void Dispose() => _shares.Dispose();
}
