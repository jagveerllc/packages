using Jagveer.Platform.Contracts.Accounts;
using Jagveer.Platform.Contracts.Problems;

namespace Jagveer.Platform.Accounts.Client;

/// <summary>What people say is wrong with the app. Accounts has the address that it goes to, for all apps, and sends the email.</summary>
public sealed class BugReportClient(AccountsTransport accounts)
{
    /// <summary>Whether the installation has an address for them.</summary>
    /// <exception cref="ProblemException">Accounts didn't answer.</exception>
    public async Task<bool> IsOpenAsync(CancellationToken ct) => (await accounts.SendAsync<Answer>(HttpMethod.Get, Route, null, ct)).Open;

    /// <param name="report">One that <see cref="BugReport.FindError"/> has nothing against.</param>
    /// <exception cref="ProblemException">No address, too many today, or Accounts didn't answer. The person keeps what they wrote.</exception>
    public async Task SendAsync(BugReport report, CancellationToken ct)
    {
        using var response = await accounts.SendAsync(HttpMethod.Post, Route, report, ct);
        if (!response.IsSuccessStatusCode) throw await AccountsTransport.RefusalAsync(response, ct);
    }

    private const string Route = "v1/bug-reports";

    private sealed record Answer(bool Open);
}
