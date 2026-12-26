using System.Text.Json.Serialization;
using Jagveer.Platform.Contracts.Accounts;

namespace Jagveer.Platform.Accounts.Client;

/// <summary>
/// Reports of what people see in an app. Accounts keeps the one queue, decides, and tells the author. The app hides or
/// shows what it is told (<see cref="FeedClient.ReadReportDecisionsAsync"/>).
/// </summary>
public sealed class ReportClient(AccountsTransport accounts)
{
    /// <summary>Hands in a report. The same person can report an item again: it changes nothing while it waits.</summary>
    /// <exception cref="Contracts.Problems.ProblemException">
    /// The person's own content, too many reports today, or Accounts didn't answer. They keep what they wrote.
    /// </exception>
    public async Task SendAsync(Report report, CancellationToken ct) =>
        await accounts.SendAsync<Answer>(HttpMethod.Post, "v1/reports", report, ct);

    private sealed record Answer([property: JsonRequired] string Id);
}
