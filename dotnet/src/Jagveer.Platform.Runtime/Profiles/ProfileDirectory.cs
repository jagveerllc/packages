using Jagveer.Platform.Contracts.Accounts;
using Jagveer.Platform.Contracts.Problems;
using Jagveer.Platform.Runtime.Accounts;
using Microsoft.EntityFrameworkCore;

namespace Jagveer.Platform.Runtime.Profiles;

/// <summary>What only the app knows about profiles. All of them are queries of the context named in <c>AddAccounts</c>.</summary>
public interface IPublicProfiles
{
    /// <summary>
    /// The IDs of the profiles that have something public in this app, such as the authors of its posts. Only they have a
    /// page here. Whoever followed someone in this app has one too, without being in this query. It is asked about one ID at a
    /// time, thousands of times for the followers of one profile: each column in it needs an index, and all of them the type of
    /// <see cref="Profile.Id"/>, or PostgreSQL reads whole tables instead.
    /// </summary>
    IQueryable<string> Ids { get; }

    /// <summary>Who is in which Team, people and agents. Write it with an object initializer, or it can't become SQL.</summary>
    IQueryable<TeamMember> Members { get; }

    /// <summary>
    /// The IDs of the profiles that this viewer sees in a part of the app that isn't for everyone, such as the other members of
    /// a closed group. Those have a page for this viewer only (<see cref="ProfileDirectory.KnownTo"/>), so that they can be
    /// blocked and reported. The columns need what those of <see cref="Ids"/> need. Null: the app has no such part.
    /// </summary>
    IQueryable<string>? SeenBy(string viewerId) => null;
}

public sealed class TeamMember
{
    /// <summary>A person's Personal workspace, or the agent.</summary>
    public required string ProfileId { get; init; }

    public required string TeamId { get; init; }
}

/// <summary>Who may see whom, in every app the same.</summary>
public sealed class ProfileDirectory
{
    private readonly DbContext _db;
    private readonly IPublicProfiles _app;
    private readonly ProfileCopies _copies;

    internal ProfileDirectory(AccountsDb db, IPublicProfiles app, ProfileCopies copies) => (_db, _app, _copies) = (db.Context, app, copies);

    /// <summary>
    /// The one filter for everything that shows someone, such as
    /// <c>posts.Where(post => visible.Any(author => author.Id == post.AuthorId))</c>. It has everyone with a handle whom no
    /// moderator hid, without a block either way. A block on a Team is one on its agents too. Everyone also sees themselves,
    /// and their Teams with the people and agents in them, whatever a moderator did and before they have a handle.
    /// </summary>
    /// <param name="viewerId">Who is looking: a person's or an agent's profile. Null for a visitor.</param>
    /// <param name="onlyTeam">For an assistant that is connected to one workspace: of their Teams, this one only.</param>
    public IQueryable<Profile> VisibleTo(string? viewerId, string? onlyTeam = null)
    {
        // Nothing here may be AsNoTracking: it would apply to the whole query of the app. Without a viewer, everything that
        // compares with one is false.
        var profiles = _db.Set<Profile>();
        var relations = _db.Set<ProfileRelation>();
        var teams = Teams(viewerId, onlyTeam);
        var mates = Mates(teams);
        var agentsTeam = profiles.Where(p => p.Id == viewerId).Select(p => p.TeamId);
        return profiles
            .Where(p => p.Handle != null && !p.Hidden && !profiles.Any(team => team.Id == p.TeamId && team.Hidden) ||
                p.Id == viewerId || teams.Contains(p.Id) || teams.Contains(p.TeamId) || mates.Contains(p.Id))
            .Where(p => !relations.Any(r => r.Kind == RelationKinds.Block &&
                (r.SourceId == viewerId && (r.TargetId == p.Id || r.TargetId == p.TeamId) ||
                    r.SourceId == p.Id && (r.TargetId == viewerId || r.TargetId == agentsTeam.FirstOrDefault()))));
    }

    /// <summary>
    /// Those of <see cref="VisibleTo"/> with a page in this app. For everything that finds someone by their name, such as a
    /// search or a mention: it must not say who uses another app.
    /// </summary>
    public IQueryable<Profile> PagesFor(string? viewerId, string? onlyTeam = null) => Pages(viewerId, onlyTeam, null);

    /// <summary>
    /// <see cref="PagesFor"/>, and whom the viewer sees only in a closed part of the app (<see cref="IPublicProfiles.SeenBy"/>).
    /// For somebody whose handle they have already: the page, a block, a report. Never for a search or a mention, which would tell
    /// others about them. An assistant that is connected to one workspace gets no more than from <see cref="PagesFor"/>.
    /// </summary>
    public IQueryable<Profile> KnownTo(string? viewerId, string? onlyTeam = null) =>
        Pages(viewerId, onlyTeam, viewerId is null || onlyTeam is not null ? null : _app.SeenBy(viewerId));

    private IQueryable<Profile> Pages(string? viewerId, string? onlyTeam, IQueryable<string>? seen)
    {
        var relations = _db.Set<ProfileRelation>();
        var ids = _app.Ids;
        var teams = Teams(viewerId, onlyTeam);
        var mates = Mates(teams);
        if (seen is not null) ids = ids.Concat(seen);
        // Asked about each profile: "in the whole set" would first read every public item of the app.
        return VisibleTo(viewerId, onlyTeam).Where(p => ids.Where(id => id == p.Id).Any() ||
            relations.Any(r => r.SourceId == p.Id && r.MadeHere && r.Kind == RelationKinds.Follow) ||
            p.Id == viewerId || teams.Contains(p.Id) || teams.Contains(p.TeamId) || mates.Contains(p.Id));
    }

    /// <summary>
    /// Call it before anything becomes public: a post, a published game, a comment. Drafts and work inside a Team need no
    /// handle.
    /// </summary>
    /// <param name="profileId">Who publishes: the person's Personal workspace, the Team or the agent.</param>
    /// <exception cref="HandleNeededException">409. The answer links to the page where they choose one.</exception>
    /// <exception cref="ProfileHiddenException">403</exception>
    /// <exception cref="AccountsUnavailableException">503. The copy has no handle, and Accounts didn't answer.</exception>
    public async Task RequirePublicAsync(string profileId, CancellationToken ct)
    {
        var profiles = _db.Set<Profile>().AsNoTracking();
        var profile = await profiles.FirstOrDefaultAsync(p => p.Id == profileId, ct);
        if (profile?.Handle is null) profile = await _copies.RefreshAsync(profileId, ct);
        if (profile?.Handle is null) throw new HandleNeededException();
        if (profile.Hidden || profile.TeamId is { } team && await profiles.AnyAsync(p => p.Id == team && p.Hidden, ct))
            throw new ProfileHiddenException();
    }

    /// <summary>
    /// The app has a new agent. People and Teams become known by themselves when someone signs in. Nothing is asked about
    /// those it knows already.
    /// </summary>
    /// <exception cref="AccountsUnavailableException">503. Call it again: the agent's own work is public only after this.</exception>
    public Task KnowAsync(IEnumerable<string> profileIds, CancellationToken ct) => _copies.KnowAsync(profileIds, ct);

    /// <summary>The profile of a person who is signed in, or null when Accounts couldn't be asked about them yet.</summary>
    public Task<string?> FindIdAsync(string? sub, CancellationToken ct) => sub is null
        ? Task.FromResult<string?>(null)
        : _db.Set<Profile>().Where(p => p.Sub == sub).Select(p => p.Id).FirstOrDefaultAsync(ct);

    /// <summary>Like <see cref="FindIdAsync"/>, for someone who does something.</summary>
    /// <exception cref="AccountsUnavailableException">503. They signed in while Accounts was away.</exception>
    internal async Task<string> RequireIdAsync(string sub, CancellationToken ct) =>
        await FindIdAsync(sub, ct) ?? throw new AccountsUnavailableException();

    /// <summary>The page of whoever has this handle, or had it before.</summary>
    /// <exception cref="RuleException">404</exception>
    internal async Task<Profile> FindAsync(string? viewerId, string handle, CancellationToken ct) =>
        await FindAsync(KnownTo(viewerId), handle, ct) ?? throw new RuleException(404);

    /// <summary>The one of these who has this handle, or had it before, or null. Links with an old handle lead to them for good.</summary>
    /// <param name="among">What <see cref="KnownTo"/> gives, for everything that has a handle in its address.</param>
    public async Task<Profile?> FindAsync(IQueryable<Profile> among, string handle, CancellationToken ct)
    {
        // Who that is comes first and from the bare table: the search in the old handles reads all of it, and must not ask
        // about each row whether the viewer may see it.
        var name = handle.ToLowerInvariant();
        var profiles = _db.Set<Profile>();
        var id = await profiles.Where(p => p.Handle == name).Select(p => p.Id).FirstOrDefaultAsync(ct) ??
            await profiles.Where(p => p.OldHandles.Contains(name)).Select(p => p.Id).FirstOrDefaultAsync(ct);
        return id is null ? null : await among.AsNoTracking().FirstOrDefaultAsync(p => p.Id == id, ct);
    }

    /// <summary>The viewer, their Teams and the agents of those.</summary>
    internal IQueryable<Profile> Own(string? viewerId)
    {
        var teams = Teams(viewerId);
        return _db.Set<Profile>().Where(p => p.Id == viewerId || teams.Contains(p.Id) || teams.Contains(p.TeamId));
    }

    private IQueryable<string?> Teams(string? viewerId, string? onlyTeam = null)
    {
        var teams = _app.Members.Where(m => m.ProfileId == viewerId).Select(m => (string?)m.TeamId);
        return onlyTeam is null ? teams : teams.Where(id => id == onlyTeam);
    }

    /// <summary>The people and agents in these Teams.</summary>
    private IQueryable<string> Mates(IQueryable<string?> teams) => _app.Members.Join(teams, m => m.TeamId, id => id, (m, _) => m.ProfileId);
}
