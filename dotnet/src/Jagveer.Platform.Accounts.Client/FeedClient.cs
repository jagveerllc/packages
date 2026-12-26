using System.Globalization;
using System.Net;
using System.Text.Json.Serialization;
using Jagveer.Platform.Contracts.Accounts;
using Jagveer.Platform.Contracts.Problems;

namespace Jagveer.Platform.Accounts.Client;

/// <summary>
/// Reads the lists in which Accounts says, in order, what an app has to act on. A page is checked as a whole before any
/// of it is returned, so a broken one deletes nothing and nothing is skipped.
/// </summary>
public sealed class FeedClient(AccountsTransport accounts)
{
    /// <summary>The most events in a page.</summary>
    public const int PageSize = 100;

    /// <summary>People who deleted their account, after the event <paramref name="after"/>.</summary>
    public async Task<FeedPage<AccountDeletion>> ReadAccountDeletionsAsync(long after, CancellationToken ct)
    {
        var page = await ReadAsync<Deletion>("v1/account-deletions", after, ct);
        return Check(page, after, e => e.Id, e =>
            e is { Kind: "account_deleted", Sub: { } sub } && WireCard.IsText(sub, 255) && e.DeletedAt != default
                ? new AccountDeletion(e.Id, sub, e.DeletedAt)
                : null);
    }

    /// <summary>What to hide and what to show again, after the event <paramref name="after"/>.</summary>
    public async Task<FeedPage<ReportDecision>> ReadReportDecisionsAsync(long after, CancellationToken ct)
    {
        var page = await ReadAsync<Decision>("v1/report-decisions", after, ct);
        return Check(page, after, e => e.Id, e =>
            e is { Kind: { } kind, ItemId: { } item, Hidden: { } hidden } && WireCard.IsText(kind, 32) && WireCard.IsText(item, 64) &&
            (e.Sub is null || WireCard.IsText(e.Sub, 255))
                ? new ReportDecision(e.Id, kind, item, e.Sub, hidden, e.DecidedAt)
                : null);
    }

    /// <summary>
    /// What changed about the profiles that the app knows (<see cref="ProfileClient.KnowAsync"/>), after the event
    /// <paramref name="after"/>. The position can be past the last event, over changes that don't concern the app.
    /// </summary>
    public async Task<FeedPage<ProfileChange>> ReadProfileChangesAsync(long after, CancellationToken ct)
    {
        var page = await ReadAsync<Change>("v1/profile-changes", after, ct);
        return Check(page, after, e => e.Id, ReadChange, runsAhead: true);
    }

    private static ProfileChange? ReadChange(Change e)
    {
        if (!WireCard.IsText(e.ProfileId, 64)) return null;
        if (e.Kind == "profile")
            return e.Profile is null ? new ProfileChanged(e.Id, e.ProfileId!, null)
                : e.Profile.Read() is { } card && card.Id == e.ProfileId ? new ProfileChanged(e.Id, card.Id, card) : null;
        return e is { Kind: RelationKinds.Follow or RelationKinds.Block, On: { } on } && on == e.Since is not null && WireCard.IsText(e.TargetId, 64)
            ? new RelationChanged(e.Id, e.ProfileId!, e.Kind, e.TargetId!, e.Since)
            : null;
    }

    private async Task<Page<TWire>?> ReadAsync<TWire>(string path, long after, CancellationToken ct) where TWire : class
    {
        ArgumentOutOfRangeException.ThrowIfNegative(after);
        var address = string.Create(CultureInfo.InvariantCulture, $"{path}?after={after}&limit={PageSize}");
        using var response = await accounts.SendAsync(HttpMethod.Get, address, null, ct);
        return response.StatusCode == HttpStatusCode.OK
            ? await AccountsTransport.ReadAsync<Page<TWire>>(response, AccountsTransport.Strict, ct)
            : throw new AccountsUnavailableException((await AccountsTransport.ReadRefusalAsync(response, ct)).AsException());
    }

    private static FeedPage<TEvent> Check<TWire, TEvent>(
        Page<TWire>? page, long after, Func<TWire, long> id, Func<TWire, TEvent?> read, bool runsAhead = false)
        where TWire : class where TEvent : class
    {
        if (page?.Events is not { Count: <= PageSize } wire) throw Broken("the page can't be read");
        var position = after;
        var events = new List<TEvent>(wire.Count);
        foreach (var e in wire)
        {
            if (e is null || id(e) <= position || read(e) is not { } valid) throw Broken($"the event after {position} isn't valid");
            events.Add(valid);
            position = id(e);
        }
        return page.NextCursor is { } next && (next == position || runsAhead && next > position)
            ? new(events, next)
            : throw Broken("the cursor isn't the last event");

        static AccountsUnavailableException Broken(string how) => new(new HttpRequestException($"Accounts sent a list where {how}."));
    }

    private sealed record Page<TWire>(List<TWire?>? Events, long? NextCursor) where TWire : class;

    private sealed record Deletion(long Id, string? Sub, string? Kind, DateTimeOffset DeletedAt);

    private sealed record Decision(long Id, string? Kind, string? ItemId, string? Sub, bool? Hidden, DateTimeOffset DecidedAt);

    /// <param name="Profile">Null deletes the copy, so a page that leaves it out can't be read.</param>
    private sealed record Change(long Id, string? Kind, string? ProfileId, string? TargetId, bool? On, DateTimeOffset? Since,
        [property: JsonRequired] WireCard? Profile);
}
