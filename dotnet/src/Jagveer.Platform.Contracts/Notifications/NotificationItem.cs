namespace Jagveer.Platform.Contracts.Notifications;

/// <summary>
/// One entry of the notifications page of <c>@jagveerllc/platform/notifications</c>, in the answer
/// <c>{ items, nextCursor }</c> of <c>GET /api/notifications</c>. An app may add fields for its API and its assistants.
/// </summary>
/// <param name="Id">What <c>POST /api/notifications/read</c> takes in <c>ids</c>.</param>
/// <param name="Text">The whole sentence: "Ada and 3 others liked your post". Email and chat channels can use the same one.</param>
/// <param name="CreatedAt">When it happened, for several people the last time.</param>
/// <param name="ReadAt">When the person opened it. Null: it is still marked.</param>
public record NotificationItem(Guid Id, string Text, DateTimeOffset CreatedAt, DateTimeOffset? ReadAt)
{
    /// <summary>The name of who did it. Null when nobody did, such as for a file that is ready.</summary>
    public string? By { get; init; }

    /// <summary>What they wrote, or why something failed.</summary>
    public string? Quote { get; init; }

    /// <summary>The workspace or document it happened in, when that isn't clear from the sentence.</summary>
    public string? Place { get; init; }

    /// <summary>Where it leads: an address in the app that starts with a slash.</summary>
    public string? Url { get; init; }
}

/// <summary>One kind of notification that a person can choose about, in <c>{ items }</c> of <c>GET /api/notifications/choices</c>.</summary>
/// <param name="Id">Names it in <c>PUT /api/notifications/choices/{id}</c>.</param>
/// <param name="Label">What the person reads: "Likes".</param>
/// <param name="Value">The <see cref="NotificationOption.Id"/> that is chosen now.</param>
/// <param name="Options">What there is to choose.</param>
public sealed record NotificationChoice(string Id, string Label, string Value, IReadOnlyList<NotificationOption> Options)
{
    /// <summary>What counts as this kind, when the label doesn't say it.</summary>
    public string? Hint { get; init; }
}

public sealed record NotificationOption(string Id, string Label);
