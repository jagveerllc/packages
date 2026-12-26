using Microsoft.Extensions.Logging;

namespace Jagveer.Platform.Runtime.Hosting;

/// <summary>
/// The log of a worker whose steps are tried again by themselves. A step that fails is a warning, and an error once nothing
/// has worked for ten minutes, because nobody sees from outside that it stands still.
/// </summary>
/// <example><code>
/// private readonly FailedTries _tries = new(clock, logger);
///
/// try { await SendAsync(ct); _tries.Worked("send the summaries"); }
/// catch (Exception ex) when (!ct.IsCancellationRequested) { _tries.Failed("send the summaries", ex); }
/// </code></example>
public sealed class FailedTries(TimeProvider clock, ILogger logger)
{
    internal static readonly TimeSpan Patience = TimeSpan.FromMinutes(10);

    private readonly Dictionary<string, DateTimeOffset> _since = [];

    /// <summary>Logs "Couldn't {step}. It is tried again shortly".</summary>
    /// <param name="step">Always the same words for the same step, without anything that people wrote.</param>
    public void Failed(string step, Exception reason)
    {
        var now = clock.GetUtcNow();
        if (!_since.TryGetValue(step, out var since)) _since[step] = since = now;
        logger.Log(now - since < Patience ? LogLevel.Warning : LogLevel.Error, reason, "Couldn't {Step}. It is tried again shortly", step);
    }

    public void Worked(string step) => _since.Remove(step);
}
