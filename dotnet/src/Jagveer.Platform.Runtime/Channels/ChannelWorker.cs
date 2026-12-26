using Jagveer.Platform.Runtime.Outbound;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;

namespace Jagveer.Platform.Runtime.Channels;

internal sealed class ChannelWorker<TContext>(IServiceScopeFactory scopes, TimeProvider clock, ILogger<ChannelWorker<TContext>> logger)
    : PostWorker<TContext, ChannelPost>(scopes, clock, logger) where TContext : DbContext
{
    protected override async Task<bool> SendAsync(IServiceProvider services, TContext db, ChannelPost post, CancellationToken ct)
    {
        var channels = services.GetRequiredService<Channels<TContext>>();
        if (await db.Set<Channel>().SingleOrDefaultAsync(x => x.Id == post.ReceiverId, ct) is not { } channel) return false;
        var worked = channel.Enabled && await channels.SendAsync(channel, post, ct);
        await db.SaveChangesAsync(ct);
        if (!channel.Enabled) await channels.ForgetPostsAsync(channel.Id, ct);
        return worked;
    }
}
