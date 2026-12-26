using System.Globalization;
using System.Net;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Xml;
using System.Xml.Linq;

namespace Jagveer.Platform.Runtime.Feeds;

/// <summary>One entry of a feed, in plain text.</summary>
/// <param name="Id">What stays the same when the entry changes: its own ID, or else its address, or else a hash of its title and date.</param>
/// <param name="Title">Empty where it has none.</param>
/// <param name="Url">Its page, an address that starts with http:// or https://.</param>
/// <param name="Summary">What the feed says about it, or its text where that is all there is. Empty where it has neither.</param>
/// <param name="Element">The entry itself, for what only one app reads.</param>
public sealed record FeedItem(string Id, string Title, Uri? Url, DateTimeOffset? PublishedAt, DateTimeOffset? UpdatedAt, string Summary, XElement Element);

/// <summary>An entry that the publisher took back (RFC 6721).</summary>
public sealed record WithdrawnFeedItem(string Id, DateTimeOffset At);

/// <summary>
/// An RSS or Atom feed. Everything in it is somebody else's text: tags are gone, and nothing it names is requested.
/// An entry that is in it twice is read once.
/// Get it with <see cref="Outbound.OutboundHttp"/>, whose <c>MaxBytes</c> is also the limit for what is read here.
/// </summary>
public sealed partial record Feed(string Title, string Description, IReadOnlyList<FeedItem> Items, IReadOnlyList<WithdrawnFeedItem> Withdrawn)
{
    /// <summary>For the <c>Accept</c> header.</summary>
    public const string MediaTypes = "application/rss+xml, application/atom+xml, application/xml;q=0.9, text/xml;q=0.9, */*;q=0.1";

    // RSS and Atom need fewer than ten levels. The rest leaves room for XHTML.
    private const int MaxDepth = 32;

    /// <param name="xml">The answer's text.</param>
    /// <param name="address">Where it came from, for entries that link to a page beside it.</param>
    /// <exception cref="InvalidDataException">It isn't a feed. The message is for whoever entered the address.</exception>
    public static Feed Read(string xml, Uri? address = null)
    {
        var root = Load(xml);
        var channel = root.Name.LocalName == "feed" ? root : Child(root, "channel");
        // In RSS 1.0 the items are beside the channel.
        var entries = root.Name.LocalName switch { "feed" => root.Elements(), "rss" => channel?.Elements(), "RDF" => root.Elements(), _ => null };
        if (channel is null || entries is null) throw new InvalidDataException("That address has no RSS or Atom feed.");

        var items = new List<FeedItem>();
        var withdrawn = new List<WithdrawnFeedItem>();
        foreach (var entry in entries)
        {
            if (entry.Name.LocalName is "item" or "entry") items.Add(Item(entry, address));
            else if (entry.Name.LocalName == "deleted-entry" && Text(entry.Attribute("ref")?.Value) is { Length: > 0 } id && Date(entry.Attribute("when")?.Value) is { } at)
                withdrawn.Add(new(id, at));
        }
        return new(Text(Child(channel, "title")), Text(Child(channel, "description") ?? Child(channel, "subtitle")), [.. items.DistinctBy(item => item.Id)], withdrawn);
    }

    private static XElement Load(string xml)
    {
        // Some sites have an empty line in front, which XML doesn't allow.
        xml = xml.TrimStart('\uFEFF', ' ', '\t', '\r', '\n');
        // A character that XML doesn't allow is taken out of the text later. It isn't a reason to refuse the feed.
        var settings = new XmlReaderSettings { DtdProcessing = DtdProcessing.Ignore, XmlResolver = null, CheckCharacters = false };
        try
        {
            // The text of an element takes time and stack for each level below it, so the levels are counted first.
            using (var levels = XmlReader.Create(new StringReader(xml), settings))
                while (levels.Read())
                    if (levels.Depth > MaxDepth) throw new InvalidDataException("That feed is nested too deeply to read.");
            using var reader = XmlReader.Create(new StringReader(xml), settings);
            // A space between two words in bold is a text too.
            return XElement.Load(reader, LoadOptions.PreserveWhitespace);
        }
        catch (XmlException ex)
        {
            throw new InvalidDataException("That address has no RSS or Atom feed.", ex);
        }
    }

    private static FeedItem Item(XElement entry, Uri? address)
    {
        var title = Text(Child(entry, "title"));
        var link = Children(entry, "link").FirstOrDefault(e => e.Attribute("rel")?.Value is null or "alternate");
        var guid = Child(entry, "guid");
        var url = Address(link?.Attribute("href")?.Value ?? link?.Value, address);
        // In RSS the ID is the page's address, unless it says otherwise.
        if (url is null && guid?.Attribute("isPermaLink")?.Value != "false" && Uri.IsWellFormedUriString(guid?.Value.Trim(), UriKind.Absolute)) url = Address(guid!.Value, null);
        var id = Text(guid ?? Child(entry, "id"));
        var updated = Date(Child(entry, "updated")?.Value);
        var published = Date((Child(entry, "pubDate") ?? Child(entry, "published") ?? Child(entry, "date"))?.Value) ?? updated;
        if (id == "") id = url?.AbsoluteUri ?? "sha256:" + Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes($"{title}\n{published:O}")));
        // "encoded" is where RSS has the whole text.
        var summary = new[] { "summary", "description", "content", "encoded" }.Select(name => Text(Child(entry, name))).FirstOrDefault(text => text != "") ?? "";
        return new(id, title, url, published, updated ?? published, summary, entry);
    }

    private static XElement? Child(XElement parent, string name) => Children(parent, name).FirstOrDefault();

    /// <summary>The format's own come before those of an extension, such as the title of a picture.</summary>
    private static IEnumerable<XElement> Children(XElement parent, string name) =>
        parent.Elements().Where(e => e.Name.LocalName == name).OrderBy(e => e.Name.Namespace == parent.Name.Namespace ? 0 : 1);

    private static Uri? Address(string? link, Uri? address)
    {
        link = link?.Trim();
        if (string.IsNullOrEmpty(link)) return null;
        // On Linux a path such as /news is an absolute address of a file.
        if (link.StartsWith('/') || !Uri.TryCreate(link, UriKind.Absolute, out var uri))
            if (address is null || !Uri.TryCreate(address, link, out uri)) return null;
        return uri.Scheme == Uri.UriSchemeHttps || uri.Scheme == Uri.UriSchemeHttp ? uri : null;
    }

    private static string Text(XElement? element)
    {
        if (element is not { HasElements: true }) return Text(element?.Value);
        // XHTML is written as HTML, because its text alone has nothing between two paragraphs.
        var html = new StringBuilder();
        using var nodes = element.CreateReader();
        while (nodes.Read())
        {
            if (nodes.NodeType is XmlNodeType.Text or XmlNodeType.CDATA) html.Append(WebUtility.HtmlEncode(nodes.Value));
            else if (nodes.NodeType is XmlNodeType.Element or XmlNodeType.EndElement) html.Append(nodes.NodeType == XmlNodeType.Element ? "<" : "</").Append(nodes.LocalName).Append('>');
        }
        return Text(html.ToString());
    }

    /// <summary>A text without tags, on one line, without characters that no text should have.</summary>
    private static string Text(string? html)
    {
        if (string.IsNullOrWhiteSpace(html)) return "";
        var text = WebUtility.HtmlDecode(Tags().Replace(Unseen().Replace(html, ""), " "));
        var clean = new StringBuilder(text.Length);
        foreach (var rune in text.EnumerateRunes())
        {
            if (Rune.IsWhiteSpace(rune) || Rune.IsControl(rune)) { if (clean.Length > 0 && clean[^1] != ' ') clean.Append(' '); }
            // The last two ranges turn the text around them.
            else if (rune != Rune.ReplacementChar && rune.Value is not ((>= 0x202A and <= 0x202E) or (>= 0x2066 and <= 0x2069))) clean.Append(rune);
        }
        return clean.ToString().TrimEnd();
    }

    private static DateTimeOffset? Date(string? value)
    {
        if (string.IsNullOrWhiteSpace(value)) return null;
        // .NET reads GMT and offsets, not the other names that RFC 822 has, and refuses a date with the wrong day of the week.
        var text = Zone().Replace(Weekday().Replace(value.Trim(), ""), zone => zone.Value.ToUpperInvariant() switch
        {
            "UT" or "UTC" => "GMT", "EDT" => "-04:00", "EST" or "CDT" => "-05:00", "CST" or "MDT" => "-06:00", "MST" or "PDT" => "-07:00", _ => "-08:00",
        });
        return DateTimeOffset.TryParse(text, CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal | DateTimeStyles.AdjustToUniversal, out var date) ? date : null;
    }

    /// <summary>
    /// What a page doesn't show, and tags inside a word, as in CO&lt;sub&gt;2&lt;/sub&gt;. A comment, script or style without an end
    /// goes on to the end of the text, as in a browser: every start has a match, so nothing is searched twice.
    /// </summary>
    [GeneratedRegex(@"<!--.*?(-->|\z)|<script\b.*?(</script\s*>|\z)|<style\b.*?(</style\s*>|\z)|</?(a|abbr|b|code|em|i|mark|s|small|span|strong|sub|sup|u)(\s[^>]*)?>", Html)]
    private static partial Regex Unseen();

    // Not every "<" is one: p < 0.05.
    [GeneratedRegex("<[a-z/!?][^>]*>", Html)]
    private static partial Regex Tags();

    private const RegexOptions Html = RegexOptions.NonBacktracking | RegexOptions.Singleline | RegexOptions.IgnoreCase | RegexOptions.CultureInvariant;

    [GeneratedRegex(@"^[a-z]+\s*,\s*", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex Weekday();

    [GeneratedRegex(@"\b(UTC?|[ECMP][SD]T)$", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex Zone();
}
