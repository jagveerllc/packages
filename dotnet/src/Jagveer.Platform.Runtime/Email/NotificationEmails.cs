using Jagveer.Platform.Accounts.Client;
using Jagveer.Platform.Contracts.Accounts;
using Jagveer.Platform.Contracts.Notifications;
using Jagveer.Platform.Contracts.Problems;
using Jagveer.Platform.Runtime.Accounts;
using Jagveer.Platform.Runtime.SignIn;
using Jagveer.Platform.Runtime.Hosting;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;

namespace Jagveer.Platform.Runtime.Email;

/// <summary>An app's notifications, for the emails about those that a person hasn't seen.</summary>
public interface IUnseenNotifications
{
    /// <summary>
    /// Everyone with an unread notification that is worth an email and came after <paramref name="from"/>, up to
    /// <paramref name="to"/>. What repeats, and what nobody has to act on, isn't worth one.
    /// </summary>
    Task<IReadOnlyList<NotificationReader>> PeopleAsync(DateTimeOffset from, DateTimeOffset to, CancellationToken ct);

    /// <summary>
    /// Those of one person, the newest first, without what they may no longer see. Their workspaces are up to date.
    /// </summary>
    Task<IReadOnlyList<NotificationItem>> ReadAsync(string sub, DateTimeOffset from, DateTimeOffset to, CancellationToken ct);

    /// <summary>Keeps <paramref name="to"/> as the person's <see cref="NotificationReader.MailedAt"/>.</summary>
    Task SetMailedAsync(string sub, DateTimeOffset to, CancellationToken ct);
}

/// <param name="LatestAt">When the newest of the notifications came.</param>
/// <param name="SeenAt">When the person last had the list in front of them.</param>
/// <param name="MailedAt">The emails so far cover what came up to here.</param>
public sealed record NotificationReader(string Sub, DateTimeOffset LatestAt, DateTimeOffset? SeenAt, DateTimeOffset? MailedAt);

public static class NotificationEmailSetup
{
    /// <summary>
    /// Emails people what they haven't seen after ten minutes, all of it in one email, unless they turned that off in
    /// Accounts. After <c>AddAccounts</c>, in the process that runs <c>AddAccountsWorker</c>.
    /// </summary>
    public static IServiceCollection AddNotificationEmails<TNotifications>(this IServiceCollection services)
        where TNotifications : class, IUnseenNotifications =>
        services.AddScoped<IUnseenNotifications, TNotifications>().AddHostedService<NotificationEmailWorker>();
}

/// <summary>
/// After an email the next one comes a day later, or an hour later to someone who looked at their notifications since.
/// Every replica may run it: Accounts sends one email for each key.
/// </summary>
internal sealed class NotificationEmailWorker(
    IServiceScopeFactory scopes, EmailClient email, AppInstance app, TimeProvider clock, ILogger<NotificationEmailWorker> logger)
    : BackgroundService
{
    /// <summary>The page of <c>@jagveerllc/platform/notifications</c>.</summary>
    private const string Page = "/notifications";

    private static readonly TimeSpan Pause = TimeSpan.FromMinutes(5);

    /// <summary>Whoever is in the app sees it there.</summary>
    private static readonly TimeSpan Patience = TimeSpan.FromMinutes(10);

    /// <summary>What is older is no news: the person was here since, or the app couldn't send it for days.</summary>
    private static readonly TimeSpan Oldest = TimeSpan.FromDays(2);

    private static readonly TimeSpan AfterVisit = TimeSpan.FromHours(1);
    private static readonly TimeSpan WithoutVisit = TimeSpan.FromDays(1);

    private readonly FailedTries _tries = new(clock, logger);

    /// <summary>
    /// Up to where nothing was left to say to a person, because it was hidden or they left the Team. That is no email, so
    /// the next notification doesn't wait for a day. After a restart it is only looked at once more.
    /// </summary>
    private readonly Dictionary<string, DateTimeOffset> _nothing = [];

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        using var timer = new PeriodicTimer(Pause, clock);
        do
        {
            try
            {
                await RunAsync(stoppingToken);
                _tries.Worked("email people their notifications");
            }
            catch (Exception ex) when (!stoppingToken.IsCancellationRequested)
            {
                _tries.Failed("email people their notifications", ex);
            }
        } while (await timer.WaitForNextTickAsync(stoppingToken));
    }

    internal async Task RunAsync(CancellationToken ct)
    {
        var to = clock.GetUtcNow() - Patience;
        IReadOnlyList<NotificationReader> people;
        await using (var scope = scopes.CreateAsyncScope())
            people = await scope.ServiceProvider.GetRequiredService<IUnseenNotifications>().PeopleAsync(to - Oldest, to, ct);
        foreach (var (sub, _) in _nothing.Where(x => x.Value <= to - Oldest).ToList()) _nothing.Remove(sub);
        foreach (var person in people)
        {
            DateTimeOffset? nothing = _nothing.TryGetValue(person.Sub, out var at) ? at : null;
            var from = new[] { to - Oldest, person.SeenAt, person.MailedAt, nothing }.Max()!.Value;
            if (person.LatestAt <= from || person.MailedAt > to - (person.SeenAt > person.MailedAt ? AfterVisit : WithoutVisit)) continue;
            try
            {
                await SendAsync(person.Sub, from, to, ct);
            }
            // Without Accounts the rest would fail too.
            catch (Exception ex) when (ex is not AccountsUnavailableException && !ct.IsCancellationRequested)
            {
                logger.LogError(ex, "Couldn't email someone their notifications");
            }
        }
    }

    private async Task SendAsync(string sub, DateTimeOffset from, DateTimeOffset to, CancellationToken ct)
    {
        await using var scope = scopes.CreateAsyncScope();
        await scope.ServiceProvider.GetRequiredService<WorkspaceRefresh>().RefreshAsync(sub, ct);
        var notifications = scope.ServiceProvider.GetRequiredService<IUnseenNotifications>();
        var unseen = await notifications.ReadAsync(sub, from, to, ct);
        if (unseen.Count == 0)
        {
            _nothing[sub] = to;
            return;
        }
        await email.SendAsync(Write(sub, unseen), ct);
        // Also when they want no email: it isn't tried again.
        await notifications.SetMailedAsync(sub, to, ct);
    }

    private AppEmail Write(string sub, IReadOnlyList<NotificationItem> unseen)
    {
        // The oldest one names the email, so that one sent just before the process stopped isn't sent again with what came since.
        var (newest, oldest) = (unseen[0], unseen[^1]);
        var key = $"notifications-{oldest.Id:N}-{oldest.CreatedAt.ToUnixTimeMilliseconds()}";
        if (unseen.Count == 1)
            return new(sub, EmailKind.Activity, Heading(newest), key) { Intro = newest.Quote, Action = new("Open it", Url(newest)) };
        return new(sub, EmailKind.Activity, $"{Heading(newest)}, and {unseen.Count - 1} more", key)
        {
            Items = [.. unseen.Select(item => new EmailItem(Heading(item), item.Quote, Url(item)))],
            Action = new("See all notifications", app.PublicUrl + Page)
        };
    }

    // "Ada replied to you in Research"
    private static string Heading(NotificationItem item) => item.Text.TrimEnd('.') + (item.Place is null ? "" : $" in {item.Place}");

    private string Url(NotificationItem item) => app.PublicUrl + (item.Url ?? Page);
}
