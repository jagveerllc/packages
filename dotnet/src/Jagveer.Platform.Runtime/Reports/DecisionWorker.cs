using Jagveer.Platform.Runtime.Accounts;
using Jagveer.Platform.Runtime.Hosting;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;

namespace Jagveer.Platform.Runtime.Reports;

/// <summary>Item enforcement must keep working when billing or account erasure is busy.</summary>
internal sealed class DecisionWorker<TContext>(
    IServiceScopeFactory scopes, TimeProvider clock, ILogger<DecisionWorker<TContext>> logger, SupportBridge? bridge = null)
    : BackgroundService where TContext : DbContext
{
    private readonly FailedTries _tries = new(clock, logger);

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        if (bridge?.Moderates != true) return;
        using var timer = new PeriodicTimer(TimeSpan.FromSeconds(5));
        do
        {
            try
            {
                await RunAsync(stoppingToken);
                _tries.Worked("read decisions of Support");
            }
            catch (Exception error) when (!stoppingToken.IsCancellationRequested)
            {
                _tries.Failed("read decisions of Support", error);
            }
        } while (await timer.WaitForNextTickAsync(stoppingToken));
    }

    internal async Task RunAsync(CancellationToken ct)
    {
        if (bridge?.Moderates != true) return;
        await using var root = scopes.CreateAsyncScope();
        var strategy = root.ServiceProvider.GetRequiredService<TContext>().Database.CreateExecutionStrategy();
        await strategy.ExecuteAsync(async token =>
        {
            // Retry the read and commit as one unit. Reconstruct the adapter too, since it
            // can have its own tracked entities or staged operations from a failed commit.
            await using var attempt = scopes.CreateAsyncScope();
            var services = attempt.ServiceProvider;
            await bridge.SyncAsync(services.GetRequiredService<TContext>(),
                services.GetRequiredService<IReportableContent>(), token);
        }, ct);
    }
}
