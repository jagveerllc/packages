using System.Runtime.CompilerServices;
using System.Text.Json.Serialization;
using Jagveer.Platform.Contracts.Accounts;
using Jagveer.Platform.Contracts.Problems;

namespace Jagveer.Platform.Accounts.Client;

/// <summary>
/// Tells people something by email. Accounts knows their address and what they want to hear about, writes the email
/// around the content and sends it. The app says what happened, and has no email settings of its own.
/// </summary>
public sealed class EmailClient(AccountsTransport accounts, string product)
{
    public const int MaxItems = 50;

    /// <summary>
    /// Hands an email to Accounts. False when there is nothing to send: the person turned this kind off, has no verified
    /// address, or is unknown. Don't try that again. Text that is too long for Accounts is cut, and only the first
    /// <see cref="MaxItems"/> items are sent.
    /// </summary>
    /// <exception cref="AccountsUnavailableException">Try again with the same key.</exception>
    public async Task<bool> SendAsync(AppEmail email, CancellationToken ct)
    {
        var body = new Message(product, email.AccountSub, email.Kind == EmailKind.Digest ? "digest" : "activity",
            Line(email.Subject, 150), Cut(email.Intro, 2000),
            [.. email.Items.Take(MaxItems).Select(item => item with { Title = Line(item.Title, 200), Text = Cut(item.Text, 1000) })],
            email.Action is { } action ? action with { Label = Line(action.Label, 60) } : null, email.IdempotencyKey);
        return (await accounts.SendAsync<Answer>(HttpMethod.Post, "v1/emails", body, ct)).Status == "queued";
    }

    /// <summary>
    /// Tells an address that someone shared an item with it. Accounts writes the email, and the app still checks that whoever
    /// opens the item has that address. False when nothing is sent: the address wants no invitations, or the sender has no
    /// verified address. The item is shared all the same, so give the sender its link to pass on.
    /// </summary>
    /// <exception cref="ProblemException">429 <c>too-many-invitations</c>, in words for the sender.</exception>
    /// <exception cref="AccountsUnavailableException">Try again with the same key.</exception>
    public async Task<bool> InviteAsync(AppInvitation invitation, CancellationToken ct)
    {
        var body = new Invitation(product, invitation.FromSub, invitation.Address, Line(invitation.Title, 200), invitation.Url, invitation.IdempotencyKey);
        return (await accounts.SendAsync<Answer>(HttpMethod.Post, "v1/emails/invitations", body, ct)).Status == "queued";
    }

    /// <summary>
    /// The people who want a summary every <paramref name="period"/>, of any app: skip who the app doesn't know, and send
    /// the others what is new as a <see cref="EmailKind.Digest"/> with a key per person and period.
    /// </summary>
    public async IAsyncEnumerable<string> DigestRecipientsAsync(
        DigestPeriod period, [EnumeratorCancellation] CancellationToken ct)
    {
        string? after = null;
        do
        {
            var path = $"v1/digests/recipients?product={Uri.EscapeDataString(product)}&period={(period == DigestPeriod.Daily ? "daily" : "weekly")}" +
                (after is null ? "" : "&after=" + Uri.EscapeDataString(after));
            var page = await accounts.SendAsync<Recipients>(HttpMethod.Get, path, null, ct);
            foreach (var sub in page.Subs ?? [])
                yield return sub;
            after = page.NextCursor;
        } while (after is not null);
    }

    private static string Line(string text, int max) =>
        Cut(string.Create(text.Length, text, (line, from) =>
        {
            for (var i = 0; i < line.Length; i++) line[i] = char.IsControl(from[i]) ? ' ' : from[i];
        }), max)!;

    /// <summary>Never between the two halves of a character.</summary>
    private static string? Cut(string? text, int max) =>
        text is null || text.Length <= max ? text : text[..(char.IsHighSurrogate(text[max - 2]) ? max - 2 : max - 1)] + "…";

    private sealed record Message(string Product, string AccountSub, string Kind, string Subject, string? Intro,
        IReadOnlyList<EmailItem> Items, EmailAction? Action, string IdempotencyKey);

    private sealed record Invitation(string Product, string FromSub, string Address, string Title, string Url, string IdempotencyKey);

    private sealed record Answer(string? Status);

    private sealed record Recipients([property: JsonPropertyName("recipients")] List<string>? Subs, string? NextCursor);
}
