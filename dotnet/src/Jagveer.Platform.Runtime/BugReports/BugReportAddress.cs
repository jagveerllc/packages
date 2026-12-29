using Jagveer.Platform.Accounts.Client;
using Jagveer.Platform.Contracts.Problems;

namespace Jagveer.Platform.Runtime.BugReports;

/// <summary>
/// Whether Accounts has an address for bug reports, for <c>/api/config</c>. Every page asks, so the answer is kept for a
/// while. The app starts all the same while Accounts is away: it shows the menu item as before, or none.
/// </summary>
internal sealed class BugReportAddress(BugReportClient accounts, TimeProvider clock, Reports.SupportBridge? support = null)
{
    public bool TextOnly => support is { SendsCopies: false };
    public bool InSupport => support != null;
    internal static readonly TimeSpan Keep = TimeSpan.FromMinutes(5);
    internal static readonly TimeSpan Retry = TimeSpan.FromSeconds(30);
    private static readonly TimeSpan Patience = TimeSpan.FromSeconds(1);

    private volatile Answer _last = new(false, DateTimeOffset.MinValue);

    public async Task<bool> IsSetAsync(CancellationToken ct)
    {
        if (support != null) return true;
        var last = _last;
        var now = clock.GetUtcNow();
        if (now < last.Until) return last.Set;
        // One request asks. The others get the last answer meanwhile.
        _last = last with { Until = now + Retry };
        using var deadline = CancellationTokenSource.CreateLinkedTokenSource(ct);
        deadline.CancelAfter(Patience);
        try
        {
            _last = new(await accounts.IsOpenAsync(deadline.Token), now + Keep);
        }
        catch (Exception ex) when (ex is ProblemException or OperationCanceledException)
        {
            ct.ThrowIfCancellationRequested();
        }
        return _last.Set;
    }

    private sealed record Answer(bool Set, DateTimeOffset Until);
}
