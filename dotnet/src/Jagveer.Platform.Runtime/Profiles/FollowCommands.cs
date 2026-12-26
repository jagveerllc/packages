using Jagveer.Platform.Accounts.Client;
using Jagveer.Platform.Contracts.Accounts;
using Jagveer.Platform.Contracts.Problems;
using Jagveer.Platform.Runtime.Accounts;
using MediatR;
using Microsoft.EntityFrameworkCore;

namespace Jagveer.Platform.Runtime.Profiles;

/// <summary>Someone follows someone else, or no longer does. It counts in every app.</summary>
/// <param name="ProfileId">A person, or an agent of this app. A Team follows nobody.</param>
/// <param name="Handle">Whom, by their handle now or before.</param>
public sealed record SetFollowCommand(string ProfileId, string Handle, bool On) : IRequest;

/// <summary>
/// Someone blocks someone else, or no longer does. Neither sees the other in any app, follows between them end, and nobody
/// is told. Blocking a Team blocks its agents too. Everyone they block is on their profile page in Accounts.
/// </summary>
/// <param name="ProfileId">A person, or an agent of this app.</param>
public sealed record SetBlockCommand(string ProfileId, string Handle, bool On) : IRequest;

internal sealed class FollowCommandHandlers(AccountsDb accounts, ProfileDirectory directory, ProfileCopies copies, ProfileClient client) :
    IRequestHandler<SetFollowCommand>, IRequestHandler<SetBlockCommand>
{
    public async Task Handle(SetFollowCommand request, CancellationToken cancellationToken)
    {
        if (request.On) await directory.RequirePublicAsync(request.ProfileId, cancellationToken);
        if (await FindAsync(request.ProfileId, RelationKinds.Follow, request.Handle, request.On, cancellationToken) is not { } target) return;
        await client.SetFollowAsync(request.ProfileId, target, request.On, cancellationToken);
        await copies.SetAsync(request.ProfileId, RelationKinds.Follow, target, request.On, cancellationToken);
    }

    public async Task Handle(SetBlockCommand request, CancellationToken cancellationToken)
    {
        if (await FindAsync(request.ProfileId, RelationKinds.Block, request.Handle, request.On, cancellationToken) is not { } target) return;
        await client.SetBlockAsync(request.ProfileId, target, request.On, cancellationToken);
        await copies.SetAsync(request.ProfileId, RelationKinds.Block, target, request.On, cancellationToken);
    }

    /// <summary>
    /// Someone they can see. To end it, someone they follow or block already, or null: there is nothing to end, and the answer
    /// is the same whether or not anybody has that handle.
    /// </summary>
    private async Task<string?> FindAsync(string profileId, string kind, string handle, bool on, CancellationToken ct)
    {
        if (on) return (await directory.FindAsync(profileId, handle, ct)).Id;
        var mine = accounts.Context.Set<ProfileRelation>().Where(r => r.SourceId == profileId && r.Kind == kind);
        return (await directory.FindAsync(accounts.Context.Set<Profile>().Where(p => mine.Any(r => r.TargetId == p.Id)), handle, ct))?.Id;
    }
}
