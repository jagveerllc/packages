using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;

namespace Jagveer.Platform.Runtime.Downloads;

public static class DownloadSetup
{
    /// <summary>
    /// Adds <see cref="DownloadMeter"/> and <see cref="VisitorShares"/>, in every process that sends files. The context named in
    /// <c>AddAccounts</c> needs <see cref="DownloadTables.AddDownloadTable"/>.
    /// </summary>
    public static IServiceCollection AddDownloads(this IServiceCollection services)
    {
        services.TryAddSingleton(TimeProvider.System);
        services.AddHttpContextAccessor();
        services.TryAddSingleton<VisitorShares>();
        services.TryAddSingleton<DownloadMeter>();
        services.AddHostedService<DownloadReturns>();
        return services;
    }
}

/// <summary>Gives back what the meter took and didn't use.</summary>
internal sealed class DownloadReturns(DownloadMeter meter, TimeProvider clock, ILogger<DownloadReturns> logger) : BackgroundService
{
    private static readonly TimeSpan Every = TimeSpan.FromSeconds(15);

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        using var timer = new PeriodicTimer(Every, clock);
        while (await timer.WaitForNextTickAsync(stoppingToken)) await GiveBackAsync(all: false, stoppingToken);
    }

    public override async Task StopAsync(CancellationToken cancellationToken)
    {
        await base.StopAsync(cancellationToken);
        await GiveBackAsync(all: true, cancellationToken);
    }

    private async Task GiveBackAsync(bool all, CancellationToken ct)
    {
        try
        {
            await meter.GiveBackAsync(all, ct);
        }
        catch (Exception ex) when (ex is not OperationCanceledException || !ct.IsCancellationRequested)
        {
            // It stays with the meter until the next round.
            logger.LogWarning(ex, "Unused downloads couldn't be given back");
        }
    }
}
