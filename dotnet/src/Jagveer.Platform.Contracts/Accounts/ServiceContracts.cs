using System.Text.Json;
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

public sealed record WorkspaceStatesRequest(string? Product, IReadOnlyList<string>? WorkspaceIds);

public sealed record WorkspaceState(string WorkspaceId, bool Deleted, long? V, DateTimeOffset? CheckedAt);

public sealed record WorkspaceStates(IReadOnlyList<WorkspaceState> Workspaces, IReadOnlyList<string> Missing);

/// <summary>A person deleted their account. Erase what the app keeps about them.</summary>
public sealed record AccountDeletion(long Id, string Sub, DateTimeOffset DeletedAt);

/// <summary>Reuse all fields, including IdempotencyKey, for any replay of a usage request.</summary>
public sealed record UsageRequest(
    string? WorkspaceId,
    string? Product,
    string? AccountSub,
    string? Meter,
    decimal Quantity,
    string? IdempotencyKey);

public sealed record UsageReservation(string ReservationId, DateTimeOffset? ExpiresAt);

public sealed record ResolveEntitlementRequest(
    string? Product, string? WorkspaceId, string? AccountSub, string? Capability);

public sealed record AvailabilityRequest(string? Product, IReadOnlyList<string?>? WorkspaceIds);

public sealed record MemberWorkspacesRequest(string? Product, string? AccountSub);

/// <summary>An assistant that a person connected in Accounts to one workspace of the app.</summary>
/// <param name="Id">The connection. It stays the same when the assistant renews its token.</param>
/// <param name="Permissions">What the person allowed and their role and plan allow now, such as <c>arxtic.read</c>.</param>
/// <param name="Workspace">The workspace as the <c>workspaces</c> claim describes it.</param>
public sealed record Connection(
    string Id, string AccountSub, string ClientId, string ClientName, IReadOnlySet<string> Permissions, JsonElement Workspace);

/// <summary>Accounts keeps one choice for each kind and person, for every app.</summary>
public enum EmailKind
{
    /// <summary>Something that concerns the person: a reply, a mention, a finished run. On unless they turn it off.</summary>
    Activity,

    /// <summary>A summary. Off until they ask for it.</summary>
    Digest
}

public enum DigestPeriod { Daily, Weekly }

/// <summary>
/// An email in plain text. Accounts writes the greeting, the footer and the unsubscribe link. What is too long is cut.
/// </summary>
/// <param name="Subject">One line of up to 150 characters.</param>
/// <param name="IdempotencyKey">Names the email in the app, in up to 200 characters. The same key sends one email.</param>
public sealed record AppEmail(string AccountSub, EmailKind Kind, string Subject, string IdempotencyKey)
{
    /// <summary>Up to 2,000 characters, and line breaks.</summary>
    public string? Intro { get; init; }

    /// <summary>At most 50.</summary>
    public IReadOnlyList<EmailItem> Items { get; init; } = [];

    public EmailAction? Action { get; init; }
}

/// <param name="Title">One line of up to 200 characters.</param>
/// <param name="Text">Up to 1,000 characters, and line breaks.</param>
/// <param name="Url">An address of the app itself.</param>
public sealed record EmailItem(string Title, string? Text = null, string? Url = null);

/// <param name="Label">One line of up to 60 characters.</param>
/// <param name="Url">An address of the app itself.</param>
public sealed record EmailAction(string Label, string Url);

/// <summary>Someone shared one item of the app with an address, which may have no account.</summary>
/// <param name="FromSub">Who shared it. The email names them and their address.</param>
/// <param name="Title">What the item is called, in one line. It is cut after 200 characters.</param>
/// <param name="Url">Where it opens, an address of the app itself.</param>
/// <param name="IdempotencyKey">Names the email in the app, in up to 200 characters. The same key sends one email.</param>
public sealed record AppInvitation(string FromSub, string Address, string Title, string Url, string IdempotencyKey);

/// <summary>One page of an ordered list. <see cref="Position"/> is where the next one starts.</summary>
public sealed record FeedPage<TEvent>(IReadOnlyList<TEvent> Events, long Position);

/// <summary>What moderators decided about something an app made public.</summary>
/// <param name="Kind">The app's own word for it, or <c>profile</c> and <c>agent</c>, which every app shares.</param>
/// <param name="ItemId">The app's own ID, or the workspace's or agent's in Accounts.</param>
/// <param name="Sub">Whose profile it is, for a person's.</param>
public sealed record ReportDecision(long Id, string Kind, string ItemId, string? Sub, bool Hidden, DateTimeOffset DecidedAt);

/// <summary>Someone's report, with a copy of what they saw.</summary>
/// <param name="Reporter">The subject of the person who is signed in.</param>
/// <param name="Category">One of <see cref="ReportCategories"/>.</param>
/// <param name="Reason">Up to 1,000 characters. Needed for <c>other</c>.</param>
public sealed record Report(string Reporter, string Category, string? Reason, ReportedItem Item)
{
    /// <summary>Identifies retries of a single submission, including when Accounts forwards a profile or agent report.</summary>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public Guid? RequestId { get; init; }
}

/// <summary>
/// The copy that moderators judge. It stays as it was when the item changes or is hidden. An app gives all of it: the
/// report route leaves out what is over the limits.
/// </summary>
/// <param name="Kind">The app's word for it, in lower case, such as <c>post</c>.</param>
/// <param name="Version">Changes whenever what the public sees changes.</param>
/// <param name="Url">Where it is in the app.</param>
public sealed record ReportedItem(string Kind, string Id, string Version, string Url)
{
    /// <summary>Whose it is. Null for <c>profile</c> and <c>agent</c>, which say it themselves.</summary>
    public ReportedAuthor? Author { get; init; }

    /// <summary>Up to 200 characters.</summary>
    public string? Title { get; init; }

    /// <summary>Up to 10,000 characters.</summary>
    public string? Text { get; init; }

    /// <summary>What it answers or belongs to, in up to 2,000 characters.</summary>
    public string? Context { get; init; }

    /// <summary>At most 4, up to 300 KB each.</summary>
    public IReadOnlyList<ReportedImage> Images { get; init; } = [];
}

/// <summary>A person's subject, or a Team's workspace in Accounts.</summary>
public sealed record ReportedAuthor(string? Sub = null, string? WorkspaceId = null);

/// <param name="Type"><c>image/webp</c>, <c>image/jpeg</c> or <c>image/png</c>.</param>
public sealed record ReportedImage(string Type, byte[] Data);

/// <summary>Why something is reported: the same list in every app.</summary>
public static class ReportCategories
{
    public static readonly IReadOnlyList<string> All =
        ["spam", "harassment", "unsafe", "illegal", "copyright", "impersonation", "malware", "other"];
}
