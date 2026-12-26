using Jagveer.Platform.Contracts.Accounts;
using Jagveer.Platform.Contracts.Problems;

namespace Jagveer.Platform.Accounts.Client;

/// <summary>What is sold on its own, and whether a person bought it. Ask about a person each time, so a refund counts at once.</summary>
public sealed class CommerceClient(AccountsTransport accounts, string product)
{
    /// <exception cref="AccountsUnavailableException">Accounts didn't answer, so don't let them in.</exception>
    public async Task<bool> HasAccessAsync(string resource, string accountSub, CancellationToken ct)
    {
        var request = new CommerceAccessRequest(product, resource, accountSub);
        return (await accounts.SendAsync<Decision>(HttpMethod.Post, "v1/commerce/access", request, ct)).Granted ??
            throw new AccountsUnavailableException(new HttpRequestException("Accounts didn't say whether the person has access."));
    }

    /// <summary>Everything of the app that people can buy now, with its price.</summary>
    /// <exception cref="ProblemException">Accounts didn't answer.</exception>
    public async Task<IReadOnlyList<CommerceOffer>> ReadOffersAsync(CancellationToken ct)
    {
        using var response = await accounts.SendAsync(HttpMethod.Get, $"v1/commerce/offers?product={Uri.EscapeDataString(product)}", null, ct);
        if (response.StatusCode == System.Net.HttpStatusCode.NotFound) return [];
        if (!response.IsSuccessStatusCode) throw await AccountsTransport.RefusalAsync(response, ct);
        var answer = await AccountsTransport.ReadAsync<OfferList>(response, AccountsTransport.Json, ct);
        return answer?.Offers?.All(offer => offer is { Resource.Length: > 0, Label.Length: > 0, Kind.Length: > 0, Amount: > 0 } && CommerceOffer.SupportsCurrency(offer.Currency)) == true
            ? answer.Offers
            : throw new AccountsUnavailableException(new HttpRequestException("Accounts sent offers that can't be read."));
    }

    private sealed record Decision(bool? Granted);

    private sealed record OfferList(IReadOnlyList<CommerceOffer>? Offers);
}
