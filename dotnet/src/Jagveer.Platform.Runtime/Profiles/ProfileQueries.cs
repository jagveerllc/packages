using System.Globalization;
using FluentValidation;
using Jagveer.Platform.Accounts.Client;
using Jagveer.Platform.Contracts.Accounts;
using Jagveer.Platform.Contracts.Problems;
using Jagveer.Platform.Runtime.Accounts;
using MediatR;
using Microsoft.EntityFrameworkCore;

namespace Jagveer.Platform.Runtime.Profiles;

/// <summary>Someone next to what they made: <c>&lt;app-profile-name&gt;</c> of <c>@jagveerllc/platform/profiles</c> shows it.</summary>
/// <param name="Handle">Null only for the viewer and the people in their Teams.</param>
/// <param name="Name">Null: the handle is the name.</param>
/// <param name="Picture">For <c>GET /api/pictures/{picture}</c>.</param>
public sealed record ProfileSummary(string Id, string Kind, string? Handle, string? Name, string? Picture);

/// <summary>The top of someone's page. What they made is the app's own list below it.</summary>
/// <param name="Handle">The one they have now, also when an old one was asked for.</param>
/// <param name="Bio">Plain text.</param>
/// <param name="Team">Of an agent.</param>
/// <param name="Followers">As many as the viewer finds in the list.</param>
/// <param name="Hidden">A moderator hid it. Only the viewer's own and their Teams' can be.</param>
/// <param name="EditUrl">
/// In the account center, when it is the viewer's own or that of their Team or its agents. There only an Owner or Admin may
/// change those of a Team, whose role the page knows. Null: someone else's, to block or report.
/// </param>
public sealed record ProfilePage(
    string Id, string Kind, string? Handle, string? Name, string? Picture, string? Bio, IReadOnlyList<string> Links, ProfileSummary? Team,
    int Followers, int Following, bool YouFollow, bool Hidden, string? EditUrl);

public sealed record ProfileList(IReadOnlyList<ProfileSummary> Items, string? NextCursor);

/// <summary>Who is signed in, for the app's frame.</summary>
/// <param name="NeedsHandle">They have to choose one in Accounts first. False while Accounts can't say.</param>
public sealed record OwnProfile(bool NeedsHandle, ProfileSummary? Profile);

/// <param name="ViewerId">Who is looking, or null for a visitor. See <see cref="ProfileDirectory.VisibleTo"/>.</param>
/// <param name="Handle">Theirs, now or before.</param>
public sealed record GetProfileQuery(string? ViewerId, string Handle) : IRequest<ProfilePage>;

/// <summary>Who follows someone, or whom they follow: the newest first, and only those with a page in this app.</summary>
public sealed record ListFollowsQuery(string? ViewerId, string Handle, bool Followers, string? Cursor, int Limit = 50) : IRequest<ProfileList>
{
    public const int MaxLimit = 100;
}

internal sealed record GetOwnProfileQuery(string Sub) : IRequest<OwnProfile>;

internal sealed record GetPictureQuery(string Picture) : IRequest<byte[]>;

internal sealed class ListFollowsQueryValidator : AbstractValidator<ListFollowsQuery>
{
    public ListFollowsQueryValidator()
    {
        RuleFor(q => q.Limit).InclusiveBetween(1, ListFollowsQuery.MaxLimit);
        RuleFor(q => q.Cursor).Must(cursor => cursor is null || FollowCursor.Read(cursor) is not null).WithMessage("There is no such page.");
    }
}

/// <summary>The last one of a page: when, and who.</summary>
internal sealed record FollowCursor(DateTimeOffset Since, string Id)
{
    public override string ToString() => string.Create(CultureInfo.InvariantCulture, $"{Since.UtcTicks}.{Id}");

    public static FollowCursor? Read(string cursor) =>
        cursor.Split('.', 2) is [var ticks, { Length: > 0 and <= 64 } id] && long.TryParse(ticks, NumberStyles.None, CultureInfo.InvariantCulture, out var at) &&
        at <= DateTimeOffset.MaxValue.UtcTicks
            ? new(new DateTimeOffset(at, TimeSpan.Zero), id)
            : null;
}

internal sealed class ProfileQueryHandlers(
    AccountsDb accounts, ProfileDirectory directory, ProfileCopies copies, ProfileClient client, AccountLinks links) :
    IRequestHandler<GetProfileQuery, ProfilePage>,
    IRequestHandler<ListFollowsQuery, ProfileList>,
    IRequestHandler<GetOwnProfileQuery, OwnProfile>,
    IRequestHandler<GetPictureQuery, byte[]>
{
    private readonly DbContext _db = accounts.Context;

    public async Task<ProfilePage> Handle(GetProfileQuery request, CancellationToken cancellationToken)
    {
        var profile = await directory.FindAsync(request.ViewerId, request.Handle, cancellationToken);
        var team = profile.TeamId is { } id
            ? await directory.VisibleTo(request.ViewerId).Where(p => p.Id == id).Select(p => new ProfileSummary(p.Id, p.Kind, p.Handle, p.Name, p.Picture))
                .FirstOrDefaultAsync(cancellationToken)
            : null;
        var youFollow = await _db.Set<ProfileRelation>().AnyAsync(
            r => r.SourceId == request.ViewerId && r.Kind == RelationKinds.Follow && r.TargetId == profile.Id, cancellationToken);
        var own = await directory.Own(request.ViewerId).AnyAsync(p => p.Id == profile.Id, cancellationToken);
        return new ProfilePage(profile.Id, profile.Kind, profile.Handle, profile.Name, profile.Picture, profile.Bio, profile.Links, team,
            await Follows(request.ViewerId, profile.Id, followers: true).CountAsync(cancellationToken),
            await Follows(request.ViewerId, profile.Id, followers: false).CountAsync(cancellationToken),
            youFollow, profile.Hidden, own ? links.Profile(profile.Id) : null);
    }

    public async Task<ProfileList> Handle(ListFollowsQuery request, CancellationToken cancellationToken)
    {
        var profile = await directory.FindAsync(request.ViewerId, request.Handle, cancellationToken);
        var follows = Follows(request.ViewerId, profile.Id, request.Followers);
        if (request.Cursor is { } cursor)
        {
            var (since, id) = FollowCursor.Read(cursor)!;
            follows = follows.Where(f => f.Since < since || f.Since == since && string.Compare(f.Profile.Id, id) > 0);
        }
        var page = await follows.OrderByDescending(f => f.Since).ThenBy(f => f.Profile.Id).Take(request.Limit + 1)
            .Select(f => new { f.Since, Item = new ProfileSummary(f.Profile.Id, f.Profile.Kind, f.Profile.Handle, f.Profile.Name, f.Profile.Picture) })
            .ToListAsync(cancellationToken);
        var next = page.Count > request.Limit ? new FollowCursor(page[request.Limit - 1].Since, page[request.Limit - 1].Item.Id).ToString() : null;
        return new ProfileList([.. page.Take(request.Limit).Select(f => f.Item)], next);
    }

    public async Task<OwnProfile> Handle(GetOwnProfileQuery request, CancellationToken cancellationToken)
    {
        var profile = await _db.Set<Profile>().AsNoTracking().FirstOrDefaultAsync(p => p.Sub == request.Sub, cancellationToken);
        if (profile is null) return new OwnProfile(false, null);
        var needsHandle = false;
        if (profile.Handle is null)
        {
            try
            {
                profile = await copies.RefreshAsync(profile.Id, cancellationToken) ?? profile;
                needsHandle = profile.Handle is null;
            }
            catch (AccountsUnavailableException)
            {
                // They can't choose one now either. The app opens, and publishing asks again.
            }
        }
        return new OwnProfile(needsHandle, new ProfileSummary(profile.Id, profile.Kind, profile.Handle, profile.Name, profile.Picture));
    }

    /// <summary>
    /// Pictures are loaded without signing in. Their IDs can't be guessed. One that was replaced is gone, and so is that of
    /// someone a moderator hid, and of a hidden Team's agents.
    /// </summary>
    public async Task<byte[]> Handle(GetPictureQuery request, CancellationToken cancellationToken) =>
        await _db.Set<Profile>().AnyAsync(p => p.Picture == request.Picture && !p.Hidden &&
            !_db.Set<Profile>().Any(team => team.Id == p.TeamId && team.Hidden), cancellationToken)
            ? await client.ReadPictureAsync(request.Picture, cancellationToken) ?? throw new RuleException(404)
            : throw new RuleException(404);

    private IQueryable<Follow> Follows(string? viewerId, string profileId, bool followers)
    {
        var follows = _db.Set<ProfileRelation>().Where(r => r.Kind == RelationKinds.Follow);
        var others = directory.PagesFor(viewerId);
        return followers
            ? follows.Where(r => r.TargetId == profileId).Join(others, r => r.SourceId, p => p.Id, (r, p) => new Follow { Since = r.Since, Profile = p })
            : follows.Where(r => r.SourceId == profileId).Join(others, r => r.TargetId, p => p.Id, (r, p) => new Follow { Since = r.Since, Profile = p });
    }

    private sealed class Follow
    {
        public DateTimeOffset Since { get; init; }

        public required Profile Profile { get; init; }
    }
}
