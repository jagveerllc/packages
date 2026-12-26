using Jagveer.Platform.Runtime.Outbound;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;

namespace Jagveer.Platform.Runtime.Push;

internal sealed class PushWorker<TContext>(IServiceScopeFactory scopes, TimeProvider clock, ILogger<PushWorker<TContext>> logger)
    : PostWorker<TContext, PushPost>(scopes, clock, logger) where TContext : DbContext
{
    protected override Task ForgetAsync(TContext db, DateTimeOffset now, CancellationToken ct)
    {
        var before = now - Push<TContext>.Unused;
        return db.Set<PushDevice>().Where(x => x.ChangedAt < before).ExecuteDeleteAsync(ct);
    }

    protected override async Task<bool> SendAsync(IServiceProvider services, TContext db, PushPost post, CancellationToken ct)
    {
        if (await db.Set<PushDevice>().SingleOrDefaultAsync(x => x.Id == post.ReceiverId, ct) is not { } device) return false;
        var worked = await services.GetRequiredService<Push<TContext>>().SendAsync(device, post, ct);
        await db.SaveChangesAsync(ct);
        return worked;
    }
}
