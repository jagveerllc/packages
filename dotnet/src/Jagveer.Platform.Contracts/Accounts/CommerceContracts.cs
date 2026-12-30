using System.Text.Json.Serialization;

namespace Jagveer.Platform.Contracts.Accounts;

/// <summary>In service payloads Product is the unique installation instance key.</summary>
public sealed record CommerceAccessRequest(string Product, string Resource, string AccountSub);

/// <summary>What a person can buy now to open a resource. Its price is before tax.</summary>
/// <param name="Label">What the operator calls it, in up to 120 characters.</param>
/// <param name="Kind"><c>sale</c> (paid once), <c>monthly</c> or <c>yearly</c>.</param>
/// <param name="Amount">In Stripe's minor units: 1500 in <c>usd</c> is $15.00.</param>
/// <param name="Currency">Three lowercase letters.</param>
public sealed record CommerceOffer(string Resource, string Label, string Kind, long Amount, string Currency)
{
    // Presentment currencies, including the three-decimal ones. See https://docs.stripe.com/currencies.
    private static readonly HashSet<string> Currencies = new((
        "aed afn all amd ang aoa ars aud awg azn bam bbd bdt bhd bif bmd bnd bob brl bsd bwp byn bzd cad cdf " +
        "chf clp cny cop crc cve czk djf dkk dop dzd egp etb eur fjd fkp gbp gel gip gmd gnf gtq gyd hkd hnl " +
        "htg huf idr ils inr isk jmd jod jpy kes kgs khr kmf krw kwd kyd kzt lak lbp lkr lrd lsl mad mdl mga " +
        "mkd mmk mnt mop mur mvr mwk mxn myr mzn nad ngn nio nok npr nzd omr pab pen pgk php pkr pln pyg qar " +
        "ron rsd rub rwf sar sbd scr sek sgd shp sle sos srd std szl thb tjs tnd top try ttd twd tzs uah ugx " +
        "usd uyu uzs vnd vuv wst xaf xcd xcg xof xpf yer zar zmw").Split(' '), StringComparer.Ordinal);

    /// <summary>Whether Stripe accepts this lowercase currency code. The operator still needs a route for it.</summary>
    public static bool SupportsCurrency(string? code) => code is { Length: 3 } && Currencies.Contains(code);
}

// Below: what people sell through an app. Accounts keeps the sellers, prices, payments and payouts. The app says who owns a
// resource and which version of it people get, and it alone decides whether that can be delivered.

/// <summary>What a sale is worth to its seller, and the prices that are allowed. 100 basis points are one percent.</summary>
/// <param name="PayoutCents">A seller's share is sent once it adds up to this.</param>
/// <param name="HoldDays">How long a share waits before it is sent.</param>
/// <param name="RefundDays">How long a buyer gets everything back without a reason.</param>
/// <param name="Revision">Goes with each offer and price, so nobody sells under terms that they haven't seen.</param>
public sealed record CreatorPolicy(int BasisPoints, long MinimumCents, long MaximumCents, long PayoutCents,
    int HoldDays, int RefundDays, int Revision);

/// <summary>What a seller still has to do in the account center before anybody can pay them.</summary>
public static class SellerStep
{
    public const string Apply = "apply", Review = "review", Attention = "attention", Payouts = "payouts", Ready = "ready";
}

/// <summary>Asks where the sale of a resource, or the tips for it, stand, or changes that.</summary>
/// <param name="Resource">A permanent name of the app's for what is sold, at most 63 lowercase letters, digits, - and _.</param>
/// <param name="Kind"><c>sale</c> (paid once, for a personal license) or <c>tip</c> (gives no access).</param>
/// <param name="AccountSub">An owner of the workspace that has the resource.</param>
/// <param name="Version">What people get. Another one needs another review.</param>
public sealed record CommerceListingRequest(string Resource, string Kind, string AccountSub, string WorkspaceId, string Version)
{
    public string Product { get; init; } = "";

    /// <summary><c>offer</c>, <c>price</c> or <c>pause</c>. The rest is for these.</summary>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? Action { get; init; }

    /// <summary>What it is called, in 1 to 120 characters.</summary>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? Label { get; init; }

    /// <summary>One of the types of <c>marketplace.items</c> in the app's <c>deploy/product.json</c>.</summary>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? ArtifactType { get; init; }

    /// <summary>The price in US cents, before tax.</summary>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public long? Amount { get; init; }

    /// <summary><c>general</c> or <c>mature</c>, for a type that has a rating.</summary>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? Rating { get; init; }

    /// <summary><see cref="CommerceListing.Revision"/> of the answer that the change is based on.</summary>
    public int Revision { get; init; }

    /// <summary><see cref="CreatorPolicy.Revision"/> of the same answer.</summary>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public int? PolicyRevision { get; init; }
}

/// <summary>Where a sale or its tips stand. An app can add to it what it shows the seller.</summary>
/// <param name="Id">Empty while the state is <c>new</c>.</param>
/// <param name="State"><c>new</c>, <c>pending</c> (in review), <c>active</c>, <c>paused</c>, <c>rejected</c> or <c>suspended</c>.</param>
/// <param name="Version">What the state is about: a new version, while that is reviewed.</param>
/// <param name="Reason">What a reviewer wrote to the seller.</param>
/// <param name="Fee">What the platform keeps of <paramref name="Amount"/>. The card fee comes on top.</param>
/// <param name="Seller">One of <see cref="SellerStep"/>, for the seller alone and only in the answer to a question.</param>
/// <param name="Shared">Another owner of the workspace sells it. Whoever asks can pause it and offer it at the same price.</param>
/// <param name="Approved">The version that a review last approved. People may have bought it.</param>
public record CommerceListing(string Id, string Product, string Resource, string Kind, string State, string Label, long Amount,
    string Currency, int Revision, string Version, string? Reason, long Fee, CreatorPolicy Policy, string? Seller = null,
    bool Shared = false, string? Approved = null);

/// <summary>The app can't deliver this version any more, so nobody may buy it.</summary>
/// <param name="Receipt">The same for each try of one withdrawal.</param>
public sealed record CommerceWithdrawal(string Product, string Resource, string Version, Guid Receipt);

/// <param name="AccountSub">Who may buy it at the answered price in the next 15 minutes; null for a price that anyone sees.</param>
public sealed record CommerceQuoteRequest(string Product, string Resource, string Version, string? AccountSub = null);

/// <param name="Granted">They bought it, and weren't refunded.</param>
/// <param name="Offers">At most one sale and one tip. None while nobody can buy it.</param>
/// <param name="Own">They sell it, so the offers are only to look at.</param>
public sealed record CommerceQuote(bool Granted, IReadOnlyList<CommerceQuotedOffer> Offers, bool Own = false);

/// <summary>Something that a person can buy in the account center. Its price is before tax.</summary>
/// <param name="License">What the buyer gets. With <paramref name="TermsVersion"/> it is what they agree to.</param>
public sealed record CommerceQuotedOffer(string Id, string Label, string Product, string Resource, string Kind, long Amount,
    string Currency, int Revision, long Fee, string? License = null, string? TermsVersion = null, string? ArtifactType = null);

/// <param name="Days">1 to 366 UTC days, today included, for <see cref="CommerceSales.Period"/>.</param>
public sealed record CommerceSalesRequest(string Product, string Resource, string AccountSub, string WorkspaceId, int Days = 30);

/// <summary>What the seller sold of a resource, or got in tips. Nobody else sees it, and it names no buyer.</summary>
public sealed record CommerceSales(string Kind, string Currency, CommerceTotal Period, CommerceTotal AllTime);

/// <summary>How many were paid, how many of them went back, and their minor units before tax and for the seller.</summary>
public sealed record CommerceTotal(int Count, int Returned, long Net, long Share);

/// <summary>Asks for the resources that a person bought and can open now, the latest first.</summary>
public sealed record CommercePurchasesRequest(string Product, string AccountSub);

/// <summary>
/// Accounts asks the app, before it takes a payment: would you open this version for this person now? The app answers 204
/// with <see cref="Id"/> in <see cref="ReceiptHeader"/>, and 404 for everything else.
/// </summary>
/// <param name="Id">New for each question, 32 hexadecimal digits.</param>
/// <param name="Subject">The buyer.</param>
public sealed record DeliveryCheckRequest(string Id, string Product, string Resource, string Kind, string Version, string Subject)
{
    /// <summary>Where every app answers.</summary>
    public const string Path = "/api/commerce/delivery-check";
    public const string KeyHeader = "X-Delivery-Key";
    public const string ReceiptHeader = "X-Delivery-Check";
}
