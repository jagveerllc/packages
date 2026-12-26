using System.Globalization;
using Jagveer.Platform.Accounts.Client;
using Jagveer.Platform.Contracts.Accounts;
using Jagveer.Platform.Contracts.Problems;
using Jagveer.Platform.Runtime.Accounts;
using Jagveer.Platform.Runtime.Hosting;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;

namespace Jagveer.Platform.Runtime.Email;

/// <summary>
/// Sends each period's summaries once it has ended. How far it is stands in <see cref="FeedCursor"/>. Every replica may run
/// it, and a round may start again from the beginning: Accounts sends one email for each person and period.
/// </summary>
internal sealed class DigestWorker<TContext>(
    IServiceScopeFactory scopes, EmailClient email, TimeProvider clock, ILogger<DigestWorker<TContext>> logger)
    : BackgroundService where TContext : DbContext
{
    /// <summary>When a period ends, in UTC: morning in Europe, and before work in America.</summary>
    private const int Hour = 10;

    private static readonly TimeSpan Pause = TimeSpan.FromMinutes(5);

    /// <summary>What was being saved when the period ended is there by then.</summary>
    internal static readonly TimeSpan Settling = TimeSpan.FromMinutes(5);

    /// <summary>How long a summary that can't be written is tried again. The others don't wait for it.</summary>
    internal static readonly TimeSpan Patience = TimeSpan.FromHours(1);

    /// <summary>The keys of an unfinished round, so that the next one doesn't write them again.</summary>
    private readonly HashSet<string> _done = [];
    private readonly FailedTries _tries = new(clock, logger);

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        using var timer = new PeriodicTimer(Pause, clock);
        do
        {
            await RunAsync(stoppingToken);
        } while (await timer.WaitForNextTickAsync(stoppingToken));
    }

    internal async Task RunAsync(CancellationToken ct)
    {
        foreach (var period in Enum.GetValues<DigestPeriod>())
        {
            try
            {
                await SendAsync(period, ct);
                _tries.Worked($"send {period} summaries");
            }
            catch (Exception ex) when (!ct.IsCancellationRequested)
            {
                _tries.Failed($"send {period} summaries", ex);
            }
        }
    }

    private async Task SendAsync(DigestPeriod period, CancellationToken ct)
    {
        var now = clock.GetUtcNow();
        var (to, length) = (LastEnd(period, now - Settling), TimeSpan.FromDays(period == DigestPeriod.Daily ? 1 : 7));
        await using var scope = scopes.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<TContext>();
        var feed = period == DigestPeriod.Daily ? "digests-daily" : "digests-weekly";
        var cursor = await db.FindAsync<FeedCursor>([feed], ct);
        if (cursor?.Position >= to.ToUnixTimeSeconds()) return;
        // An app that starts to send summaries begins with the next period.
        if (cursor is not null && !await SendAsync(new(period, From(cursor), to), now, ct)) return;
        (cursor ?? db.Add(new FeedCursor { Feed = feed }).Entity).Position = to.ToUnixTimeSeconds();
        await db.SaveChangesAsync(ct);
        _done.Clear();

        // Two periods at most: after a long pause, nobody wants all of it.
        DateTimeOffset From(FeedCursor last) =>
            DateTimeOffset.FromUnixTimeSeconds(Math.Max(last.Position, (to - 2 * length).ToUnixTimeSeconds()));
    }

    /// <summary>False when some are left to try again.</summary>
    private async Task<bool> SendAsync(DigestWindow window, DateTimeOffset now, CancellationToken ct)
    {
        var (sent, failed) = (0, 0);
        var prefix = string.Create(CultureInfo.InvariantCulture, $"digest-{window.Period}-{window.To:yyyy-MM-dd}-").ToLowerInvariant();
        await foreach (var sub in email.DigestRecipientsAsync(window.Period, ct))
        {
            var key = prefix + sub;
            if (_done.Contains(key)) continue;
            try
            {
                await using var scope = scopes.CreateAsyncScope();
                if (await scope.ServiceProvider.GetRequiredService<IDigestWriter>().WriteAsync(sub, window, ct) is { } digest &&
                    await email.SendAsync(new AppEmail(sub, EmailKind.Digest, digest.Subject, key)
                    {
                        Intro = digest.Intro, Items = digest.Items, Action = digest.Action
                    }, ct)) sent++;
                _done.Add(key);
            }
            // Without Accounts the rest would fail too.
            catch (Exception ex) when (ex is not AccountsUnavailableException && !ct.IsCancellationRequested)
            {
                failed++;
                logger.LogError(ex, "Couldn't write a {Period} summary", window.Period);
            }
        }
        if (sent > 0) logger.LogInformation("Sent {Count} {Period} summaries", sent, window.Period);
        return failed == 0 || now >= window.To + Patience;
    }

    private static DateTimeOffset LastEnd(DigestPeriod period, DateTimeOffset now)
    {
        var end = new DateTimeOffset(now.UtcDateTime.Date, TimeSpan.Zero).AddHours(Hour);
        if (end > now) end = end.AddDays(-1);
        return period == DigestPeriod.Daily ? end : end.AddDays(-(((int)end.DayOfWeek + 6) % 7)); // Monday
    }
}
