using Jagveer.Platform.Accounts.Client;
using Jagveer.Platform.Contracts.Problems;
using Jagveer.Platform.Runtime.Database;
using Jagveer.Platform.Runtime.Hosting;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;

namespace Jagveer.Platform.Runtime.Accounts;

/// <summary>
/// Work that a workspace pays for. Hold an estimate, do the work, say what it used:
/// <code>
/// await using var hold = await meter.ReserveAsync(workspace.ExternalId, user.Sub, "ai_tokens", estimate, $"answer:{id}", ct);
/// var reply = await model.AskAsync(prompt, ct);
/// hold.Use(reply.Tokens);
/// </code>
/// Leaving the block charges what was used, or gives the hold back when nothing was. So an answer that failed is free, and
/// one that was cut off costs what the person got. Work that outlives its request keeps the hold's ID instead of disposing
/// it, and calls <see cref="CommitAsync"/> or <see cref="ReleaseAsync"/> when it ends.
/// </summary>
public interface IUsageMeter
{
    /// <param name="workspaceId">The workspace in Accounts.</param>
    /// <param name="meter">The product's name for what is measured, such as <c>ai_tokens</c>.</param>
    /// <param name="operation">Names this piece of work in the app, so that asking again gives the same hold.</param>
    /// <exception cref="ProblemException">
    /// The answer for the person: nothing left, not for this role, not in this plan, or Accounts didn't answer. Don't start.
    /// </exception>
    Task<UsageHold> ReserveAsync(string workspaceId, string accountSub, string meter, decimal quantity, string operation, CancellationToken ct);

    /// <summary>
    /// Charges what was used. Accounts may be away: the charge is stored and sent until it is confirmed. False only when it
    /// could be neither sent nor stored. It never throws, because the work is done.
    /// </summary>
    Task<bool> CommitAsync(string holdId, decimal quantity);

    /// <summary>Gives a hold back. When Accounts is away it runs out by itself after a while.</summary>
    Task ReleaseAsync(string holdId);

    /// <summary>
    /// Keeps a hold for up to 15 more minutes from now. Returns when it runs out, or null when it can't be kept longer:
    /// go on working, the charge still counts then.
    /// </summary>
    /// <exception cref="UsageUnavailableException">Try again before it runs out.</exception>
    Task<DateTimeOffset?> ExtendAsync(string holdId, int minutes, CancellationToken ct);
}

/// <summary>Usage that is set aside for work that is going on.</summary>
public sealed class UsageHold(IUsageMeter meter, string id, DateTimeOffset expiresAt) : IAsyncDisposable
{
    private bool _settled;

    public string Id { get; } = id;

    public DateTimeOffset ExpiresAt { get; } = expiresAt;

    /// <summary>What was used so far.</summary>
    public decimal Used { get; private set; }

    /// <summary>Adds to what was used. Call it as soon as it is known, before anything that can fail.</summary>
    public void Use(decimal quantity) => Used += Math.Max(0, quantity);

    public async ValueTask DisposeAsync()
    {
        if (_settled) return;
        _settled = true;
        if (Used > 0) await meter.CommitAsync(Id, Used);
        else await meter.ReleaseAsync(Id);
    }
}

internal sealed class UsageMeter<TContext>(
    UsageClient accounts, IServiceScopeFactory scopes, TimeProvider clock, ILogger<UsageMeter<TContext>> logger)
    : IUsageMeter where TContext : DbContext
{
    internal static readonly TimeSpan RetryAfter = TimeSpan.FromMinutes(1);
    private static readonly TimeSpan Patience = TimeSpan.FromSeconds(10);

    public async Task<UsageHold> ReserveAsync(
        string workspaceId, string accountSub, string meter, decimal quantity, string operation, CancellationToken ct)
    {
        try
        {
            var hold = await accounts.ReserveAsync(workspaceId, accountSub, meter, quantity, operation, ct);
            return new UsageHold(this, hold.ReservationId, hold.ExpiresAt!.Value);
        }
        catch (UsageRejectedException ex)
        {
            logger.LogError(ex, "Accounts refused to hold {Quantity} {Meter}: {Reason}", quantity, meter, ex.Reason);
            throw;
        }
    }

    public Task<DateTimeOffset?> ExtendAsync(string holdId, int minutes, CancellationToken ct) =>
        accounts.ExtendAsync(holdId, minutes, ct);

    public async Task ReleaseAsync(string holdId)
    {
        using var deadline = new CancellationTokenSource(Patience);
        try
        {
            await accounts.ReleaseAsync(holdId, deadline.Token);
        }
        catch (Exception ex)
        {
            logger.LogWarning(ex, "Reservation {ReservationId} couldn't be given back. It runs out by itself", holdId);
        }
    }

    public async Task<bool> CommitAsync(string holdId, decimal quantity)
    {
        if (quantity <= 0)
        {
            await ReleaseAsync(holdId);
            return true;
        }

        // Stored first: if the process stops now, the worker sends it.
        using var deadline = new CancellationTokenSource(Patience);
        await using var scope = scopes.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<TContext>();
        var stored = await StoreAsync(db, holdId, quantity, deadline.Token);
        if (await SendAsync(db, holdId, quantity) || stored) return true;
        logger.LogCritical(LogEvents.CorrectByHand, "Reservation {ReservationId} used {Quantity} and could be neither charged nor stored", holdId, quantity);
        return false;
    }

    /// <summary>Sends a charge that is due. True when nothing is left to do.</summary>
    internal async Task<bool> SendAsync(TContext db, string holdId, decimal quantity)
    {
        using var deadline = new CancellationTokenSource(Patience);
        try
        {
            // Refused is the end of it too. Charging it in another way could charge it twice.
            if (await accounts.CommitAsync(holdId, quantity, deadline.Token) == ChargeOutcome.Refused)
                logger.LogError(LogEvents.CorrectByHand, "Accounts refused to charge {Quantity} for reservation {ReservationId}", quantity, holdId);
        }
        catch (Exception ex)
        {
            logger.LogWarning(ex, "Reservation {ReservationId} isn't charged yet. It is sent again in a minute", holdId);
            return false;
        }

        try
        {
            await db.Set<UsageSettlement>().Where(x => x.ReservationId == holdId).ExecuteDeleteAsync(deadline.Token);
        }
        catch (Exception ex)
        {
            // Sending it once more changes nothing: Accounts knows this charge.
            logger.LogWarning(ex, "Reservation {ReservationId} is charged and will be sent once more", holdId);
        }
        return true;
    }

    private async Task<bool> StoreAsync(TContext db, string holdId, decimal quantity, CancellationToken ct)
    {
        try
        {
            // One may be there from an earlier try, for work that is finished again after a restart.
            await db.AddIfNewAsync(new UsageSettlement { ReservationId = holdId, Quantity = quantity, DueAt = clock.GetUtcNow() + RetryAfter }, ct);
            return true;
        }
        catch (Exception ex)
        {
            // It is sent now all the same. When that fails too, the caller says so.
            logger.LogWarning(ex, "The charge for reservation {ReservationId} couldn't be stored", holdId);
            return false;
        }
    }
}
