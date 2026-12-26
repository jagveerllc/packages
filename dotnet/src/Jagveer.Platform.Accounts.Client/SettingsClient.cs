using System.Text.Json;
using Jagveer.Platform.Contracts.Accounts;
using Jagveer.Platform.Contracts.Problems;

namespace Jagveer.Platform.Accounts.Client;

/// <summary>What people decided for themselves: <see cref="PersonSettings"/>, and what this app alone has.</summary>
public sealed class SettingsClient(AccountsTransport accounts, string product)
{
    /// <summary>The settings that the person has made. None for somebody that Accounts doesn't know.</summary>
    /// <exception cref="ProblemException">Accounts didn't answer.</exception>
    public async Task<IReadOnlyDictionary<string, JsonElement>> ReadAsync(string sub, CancellationToken ct) =>
        (await accounts.SendAsync<Answer>(HttpMethod.Get, $"{Path(sub)}?product={Uri.EscapeDataString(product)}", null, ct)).Settings ??
            throw new AccountsUnavailableException(new HttpRequestException("Accounts sent settings that can't be read."));

    /// <param name="value">What <see cref="PersonSettings.FindError"/> has nothing against.</param>
    /// <exception cref="ProblemException">There is no such account, the app has too many settings, or Accounts didn't answer.</exception>
    public async Task SetAsync(string sub, string key, JsonElement value, CancellationToken ct)
    {
        using var response = await accounts.SendAsync(HttpMethod.Put, $"{Path(sub)}/{Uri.EscapeDataString(key)}", new { product, value }, ct);
        if (!response.IsSuccessStatusCode) throw await AccountsTransport.RefusalAsync(response, ct);
    }

    private static string Path(string sub) => $"v1/accounts/{Uri.EscapeDataString(sub)}/settings";

    private sealed record Answer(Dictionary<string, JsonElement>? Settings);
}
