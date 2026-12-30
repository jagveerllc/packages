using Jagveer.Platform.Contracts.Accounts;
using Jagveer.Platform.Contracts.Problems;

namespace Jagveer.Platform.Accounts.Client;

/// <summary>
/// What is sold on its own, by the operator or by people, and whether a person bought it. Ask about a person each time, so a
/// refund counts at once. What Accounts refuses is a <see cref="ProblemException"/> in its own words.
/// </summary>
public sealed class CommerceClient(AccountsTransport accounts, string product)
{
    /// <exception cref="AccountsUnavailableException">Accounts didn't answer, so don't let them in.</exception>
    public async Task<bool> HasAccessAsync(string resource, string accountSub, CancellationToken ct)
    {
        var request = new CommerceAccessRequest(product, resource, accountSub);
        return (await accounts.SendAsync<Decision>(HttpMethod.Post, "v1/commerce/access", request, ct)).Granted ??
            throw Unclear("whether the person has access");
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
            : throw Unclear("what is for sale");
    }

    /// <summary>What the person bought and can open now, the latest first. None where Accounts has no marketplace.</summary>
    /// <exception cref="AccountsUnavailableException">Accounts didn't answer.</exception>
    public async Task<IReadOnlyList<string>> ReadPurchasesAsync(string accountSub, CancellationToken ct)
    {
        using var response = await accounts.SendAsync(HttpMethod.Post, "v1/commerce/purchases", new CommercePurchasesRequest(product, accountSub), ct);
        if (response.StatusCode == System.Net.HttpStatusCode.NotFound) return [];
        if (!response.IsSuccessStatusCode) throw await AccountsTransport.RefusalAsync(response, ct);
        return (await AccountsTransport.ReadAsync<Owned>(response, AccountsTransport.Json, ct))?.Resources is { } resources &&
            resources.All(resource => !string.IsNullOrEmpty(resource)) ? resources : throw Unclear("what the person bought");
    }

    /// <summary>Where the sale of a resource, or the tips for it, stand. One that nobody offered yet has the state <c>new</c>.</summary>
    public Task<CommerceListing> ReadListingAsync(CommerceListingRequest listing, CancellationToken ct) =>
        ListAsync("v1/commerce/listings/status", listing with { Action = null }, ct);

    /// <summary>
    /// Offers a resource, changes its price or pauses it. After a 409, or without an answer, read it again before the next try.
    /// </summary>
    public Task<CommerceListing> ChangeListingAsync(CommerceListingRequest listing, CancellationToken ct) =>
        ListAsync("v1/commerce/listings", listing, ct);

    private async Task<CommerceListing> ListAsync(string path, CommerceListingRequest listing, CancellationToken ct)
    {
        var answer = await accounts.SendAsync<CommerceListing>(HttpMethod.Post, path, listing with { Product = product }, ct);
        return answer.Product == product && answer.Resource == listing.Resource && answer.Kind == listing.Kind && answer.Policy is not null &&
            (answer.State == "new" ? answer.Revision == 0 : IsListing(answer.Id) && answer.Revision > 0 && !string.IsNullOrEmpty(answer.State))
            ? answer : throw Unclear("where the sale stands");
    }

    /// <summary>
    /// Stops the sale of a version that the app can't deliver any more. Keep the receipt until this returns, and try again with
    /// the same one.
    /// </summary>
    public async Task WithdrawAsync(string resource, string version, Guid receipt, CancellationToken ct)
    {
        var request = new CommerceWithdrawal(product, resource, version, receipt);
        if ((await accounts.SendAsync<Withdrawal>(HttpMethod.Post, "v1/commerce/listings/withdraw", request, ct)).Withdrawn is not true)
            throw Unclear("whether the sale stopped");
    }

    /// <summary>
    /// What the person can buy, for a page of the resource that they may open. For somebody who is signed in it also lets them
    /// buy at this price for 15 minutes, so ask only after every check of the app's own.
    /// </summary>
    /// <param name="accountSub">Null for a price that anyone can see, such as in a list.</param>
    public async Task<CommerceQuote> QuoteAsync(string resource, string version, string? accountSub, CancellationToken ct)
    {
        var answer = await accounts.SendAsync<Quote>(HttpMethod.Post, "v1/commerce/quote",
            new CommerceQuoteRequest(product, resource, version, accountSub), ct);
        return answer is { Granted: { } granted, Offers: { Count: <= 2 } offers } && offers.All(offer =>
                offer is { Kind: "sale" or "tip", Label.Length: > 0, Amount: > 0, Revision: > 0 } && offer.Product == product &&
                offer.Resource == resource && IsListing(offer.Id) && CommerceOffer.SupportsCurrency(offer.Currency)) &&
            offers.DistinctBy(offer => offer.Kind).Count() == offers.Count
            ? new(granted, offers, answer.Own) : throw Unclear("what the person can buy");
    }

    /// <summary>What this seller sold of a resource. Another owner of its workspace gets nothing, because the money isn't theirs.</summary>
    public async Task<IReadOnlyList<CommerceSales>> ReadSalesAsync(string resource, string accountSub, string workspaceId, int days, CancellationToken ct)
    {
        var request = new CommerceSalesRequest(product, resource, accountSub, workspaceId, days);
        return (await accounts.SendAsync<Sold>(HttpMethod.Post, "v1/commerce/sales", request, ct)).Sales is { } sales &&
            sales.All(sale => sale is { Kind: "sale" or "tip", Currency.Length: 3, Period: not null, AllTime: not null })
            ? sales : throw Unclear("what was sold");
    }

    private static bool IsListing(string? id) => id?.StartsWith("listing-", StringComparison.Ordinal) == true &&
        Guid.TryParseExact(id.AsSpan("listing-".Length), "N", out _);

    private static AccountsUnavailableException Unclear(string what) =>
        new(new HttpRequestException($"Accounts didn't say {what}."));

    private sealed record Decision(bool? Granted);

    private sealed record Owned(IReadOnlyList<string>? Resources);

    private sealed record Withdrawal(bool? Withdrawn);

    private sealed record Quote(bool? Granted, IReadOnlyList<CommerceQuotedOffer>? Offers, bool Own);

    private sealed record Sold(IReadOnlyList<CommerceSales>? Sales);

    private sealed record OfferList(IReadOnlyList<CommerceOffer>? Offers);
}
