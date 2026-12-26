using Jagveer.Platform.Contracts.Problems;
using Microsoft.AspNetCore.Http;
using Microsoft.EntityFrameworkCore;

namespace Jagveer.Platform.Runtime.Channels;

/// <summary>The routes of <see cref="ChannelSetup.MapChannel{TAccess}"/>, without the app's context in their types.</summary>
internal interface IChannelRoutes
{
    /// <summary>204 when there is no channel.</summary>
    Task<IResult> ReadAsync(ChannelOwner owner, CancellationToken ct);

    Task<IResult> SaveAsync(ChannelOwner owner, ChannelChange change, CancellationToken ct);

    Task<IResult> RenewSecretAsync(ChannelOwner owner, CancellationToken ct);

    /// <summary>What came of it is in the channel's last error and the time of its last post.</summary>
    Task<IResult> TestAsync(ChannelOwner owner, CancellationToken ct);

    Task<IResult> RemoveAsync(ChannelOwner owner, CancellationToken ct);
}

internal sealed class ChannelRoutes<TContext>(TContext db, Channels<TContext> channels, TimeProvider clock) : IChannelRoutes where TContext : DbContext
{
    private sealed record View(
        string Format, string AddressHint, string[] Events, bool Enabled, string? Secret, DateTimeOffset? LastPostedAt, DateTimeOffset? LastFailedAt, string? LastError);

    public async Task<IResult> ReadAsync(ChannelOwner owner, CancellationToken ct) =>
        await channels.FindAsync(owner.Id, ct) is { } channel ? Show(channel) : Results.NoContent();

    public async Task<IResult> SaveAsync(ChannelOwner owner, ChannelChange change, CancellationToken ct) => Show(await channels.SaveAsync(owner, change, ct));

    public async Task<IResult> RenewSecretAsync(ChannelOwner owner, CancellationToken ct) =>
        Show(await channels.RenewSecretAsync(await RequireAsync(owner, ct), ct));

    public async Task<IResult> TestAsync(ChannelOwner owner, CancellationToken ct)
    {
        var channel = await RequireAsync(owner, ct);
        var message = new ChannelMessage("test", $"This is a test. What happens in {owner.Name} is posted here.");
        await channels.SendAsync(channel, new ChannelPost { ReceiverId = channel.Id, Message = ChannelFormat.Store(message), CreatedAt = clock.GetUtcNow() }, ct);
        await db.SaveChangesAsync(ct);
        return Show(channel);
    }

    public async Task<IResult> RemoveAsync(ChannelOwner owner, CancellationToken ct)
    {
        await channels.RemoveAsync(owner.Id, ct);
        return Results.NoContent();
    }

    private async Task<Channel> RequireAsync(ChannelOwner owner, CancellationToken ct) =>
        await channels.FindAsync(owner.Id, ct) ?? throw new RuleException(404, "Nothing is connected here any more.");

    private IResult Show(Channel channel) => Results.Ok(new View(
        channel.Format, channel.AddressHint, channel.Events, channel.Enabled, channels.SecretOf(channel), channel.LastPostedAt, channel.LastFailedAt, channel.LastError));
}
