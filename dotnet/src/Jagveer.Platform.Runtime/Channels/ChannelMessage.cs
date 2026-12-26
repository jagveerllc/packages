using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.Json.Serialization;
using Jagveer.Platform.Runtime.Outbound;

namespace Jagveer.Platform.Runtime.Channels;

/// <summary>What happened, for a chat or for somebody's own server.</summary>
/// <param name="Event">Which of the owner's events it is, such as <c>story.published</c>.</param>
/// <param name="Text">One line that says it, such as "Ada published The first story".</param>
public sealed record ChannelMessage(string Event, string Text)
{
    /// <summary>The page it is about, with the app's address in front.</summary>
    public string? Url { get; init; }

    /// <summary>Where it happened: "Stories · Studio".</summary>
    public string? Place { get; init; }

    /// <summary>What somebody wrote, or why something failed. A chat shows it as a quote.</summary>
    public string? Detail { get; init; }

    /// <summary>For a summary of several things: a line for each, linked to its page. The first twenty are posted.</summary>
    public IReadOnlyList<ChannelItem> Items { get; init; } = [];

    /// <summary>For programs: the IDs and names of what it is about. Only signed posts have it.</summary>
    public object? Item { get; init; }
}

/// <param name="Text">What it is called. Up to 200 characters are shown.</param>
/// <param name="Url">Its page, with the app's address in front.</param>
/// <param name="Detail">A few words beside it, such as "Phase 3 · Recruiting". Up to 80 characters are shown.</param>
public sealed record ChannelItem(string Text, string? Url = null, string? Detail = null);

/// <summary>
/// Writes a post. Names and texts come from people, so nothing in them can mention everybody in a chat or hide where a
/// link leads.
/// A signed post follows <see href="https://www.standardwebhooks.com">Standard Webhooks</see>, which has libraries for
/// receivers in most languages.
/// </summary>
internal static class ChannelFormat
{
    public const string Slack = "slack";
    public const string Teams = "teams";
    public const string Signed = "signed";

    public static readonly string[] All = [Slack, Teams, Signed];

    private const string SecretPrefix = "whsec_";

    private const int MaxItems = 20;

    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web)
    {
        DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull,
        Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping, // It never becomes part of a page.
        Converters = { new JsonStringEnumConverter(JsonNamingPolicy.CamelCase) }
    };

    // Teams refuses a card of more than 28 KB, so the longest of all these together is less, in any script.
    public static string Store(ChannelMessage message) => JsonSerializer.Serialize(message with
    {
        Text = OutgoingText.Line(message.Text, 300), Place = message.Place is null ? null : OutgoingText.Line(message.Place, 300),
        Detail = string.IsNullOrWhiteSpace(message.Detail) ? null : OutgoingText.Line(message.Detail, 1000),
        Items = [.. message.Items.Take(MaxItems).Select(item => item with
        {
            Text = OutgoingText.Line(item.Text, 200), Detail = string.IsNullOrWhiteSpace(item.Detail) ? null : OutgoingText.Line(item.Detail, 80)
        })]
    }, Json);

    public static string NewSecret() => SecretPrefix + Convert.ToBase64String(RandomNumberGenerator.GetBytes(32));

    public static OutboundRequest Write(ChannelPost post, string format, string address, string secret, DateTimeOffset now)
    {
        var message = JsonSerializer.Deserialize<ChannelMessage>(post.Message, Json)!;
        var body = JsonSerializer.Serialize(format switch
        {
            Slack => new { text = SlackText(message) },
            Teams => TeamsCard(message),
            _ => new { type = message.Event, timestamp = post.CreatedAt.UtcDateTime, data = new { message.Text, message.Url, message.Place, message.Detail, message.Items, message.Item } }
        }, Json);
        return new OutboundRequest(address, HttpMethod.Post)
        {
            Content = new StringContent(body, Encoding.UTF8, "application/json"),
            Headers = format == Signed ? [Agent, .. Signature(post.Id, now, body, secret)] : [Agent],
            MaxBytes = 64 * 1024
        };
    }

    private static readonly KeyValuePair<string, string> Agent = new("User-Agent", "Webhooks/1");

    private static KeyValuePair<string, string>[] Signature(Guid id, DateTimeOffset now, string body, string secret)
    {
        var time = now.ToUnixTimeSeconds().ToString(CultureInfo.InvariantCulture);
        var hash = HMACSHA256.HashData(Convert.FromBase64String(secret[SecretPrefix.Length..]), Encoding.UTF8.GetBytes($"{id}.{time}.{body}"));
        return [new("webhook-id", id.ToString()), new("webhook-timestamp", time), new("webhook-signature", "v1," + Convert.ToBase64String(hash))];
    }

    private static string SlackText(ChannelMessage message)
    {
        return string.Join('\n', new[]
        {
            $"*{Link(message.Text, message.Url)}*", message.Place is { } place ? Escape(place) : null, message.Detail is { } detail ? "> " + Escape(detail) : null
        }.OfType<string>().Concat(message.Items.Select(item => $"• {Link(item.Text, item.Url)}{(item.Detail is { } detail ? $" · {Escape(detail)}" : "")}")));

        static string Link(string text, string? url) =>
            url is null ? Escape(text) : $"<{Escape(url).Replace("|", "%7C", StringComparison.Ordinal)}|{Escape(text)}>";

        static string Escape(string value) => value.Replace("&", "&amp;", StringComparison.Ordinal)
            .Replace("<", "&lt;", StringComparison.Ordinal).Replace(">", "&gt;", StringComparison.Ordinal);
    }

    /// <summary>A card, because a workflow in Teams takes nothing else. A <c>TextRun</c> shows its text as it is, without Markdown.</summary>
    private static object TeamsCard(ChannelMessage message)
    {
        List<object> body = [Text(message.Text, "bolder", "default")];
        if (message.Place is { } place) body.Add(Text(place, "default", "small"));
        if (message.Detail is { } detail) body.Add(Text(detail, "default", "default"));
        body.AddRange(message.Items.Select(Item));
        return new
        {
            type = "message",
            attachments = new[]
            {
                new
                {
                    contentType = "application/vnd.microsoft.card.adaptive",
                    content = new
                    {
                        type = "AdaptiveCard", version = "1.2", body,
                        actions = message.Url is { } url ? new[] { new { type = "Action.OpenUrl", title = "Open", url } } : null
                    }
                }
            }
        };

        static object Text(string text, string weight, string size) =>
            new { type = "RichTextBlock", inlines = new[] { new { type = "TextRun", text, weight, size } } };

        static object Item(ChannelItem item) => new
        {
            type = "RichTextBlock",
            inlines = new object?[]
            {
                new { type = "TextRun", item.Text, selectAction = item.Url is { } url ? new { type = "Action.OpenUrl", url } : null },
                item.Detail is { } detail ? new { type = "TextRun", text = $" · {detail}", isSubtle = true } : null
            }.OfType<object>()
        };
    }
}
