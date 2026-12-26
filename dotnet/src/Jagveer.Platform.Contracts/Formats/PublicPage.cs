using System.Globalization;
using System.Net;
using System.Text;
using System.Text.RegularExpressions;

namespace Jagveer.Platform.Contracts.Formats;

/// <summary>
/// A page that anyone can open, as search engines and other sites show it. Only for what is public: everybody who has the
/// address reads these words, without signing in.
/// </summary>
/// <param name="Title">Its name, without the app's.</param>
/// <param name="Description">What it is, in a sentence or two. Longer text is cut.</param>
/// <param name="Url">Its one full address.</param>
public sealed partial record PublicPage(string Title, string Description, string Url)
{
    private const int MaxDescription = 300;

    /// <summary>The full address of a picture that anyone can load.</summary>
    public string? Image { get; init; }

    /// <summary>What the picture shows.</summary>
    public string? ImageText { get; init; }

    /// <summary>Set for something written, such as an article.</summary>
    public DateTimeOffset? PublishedAt { get; init; }

    public DateTimeOffset? UpdatedAt { get; init; }

    /// <summary>The elements for the page's <c>head</c>, title included, every value escaped.</summary>
    public string HeadTags(string app)
    {
        var html = new StringBuilder();
        var description = Short(Description);
        html.Append(CultureInfo.InvariantCulture, $"<title>{Html(Title)} · {Html(app)}</title>\n");
        html.Append(CultureInfo.InvariantCulture, $"<link rel=\"canonical\" href=\"{Html(Url)}\">\n");
        Tag("name", "description", description);
        Tag("property", "og:site_name", app);
        Tag("property", "og:type", PublishedAt is null ? "website" : "article");
        Tag("property", "og:title", Title);
        Tag("property", "og:description", description);
        Tag("property", "og:url", Url);
        Tag("property", "og:image", Image);
        Tag("property", "og:image:alt", Image is null ? null : ImageText);
        Tag("property", "article:published_time", Iso(PublishedAt));
        Tag("property", "article:modified_time", PublishedAt is null ? null : Iso(UpdatedAt));
        // X takes the rest of its card from the tags above.
        Tag("name", "twitter:card", Image is null ? "summary" : "summary_large_image");
        return html.ToString();

        void Tag(string attribute, string name, string? value)
        {
            if (!string.IsNullOrWhiteSpace(value))
                html.Append(CultureInfo.InvariantCulture, $"<meta {attribute}=\"{name}\" content=\"{Html(value)}\">\n");
        }
    }

    internal static string? Iso(DateTimeOffset? time) => time?.UtcDateTime.ToString("yyyy-MM-dd'T'HH:mm:ss'Z'", CultureInfo.InvariantCulture);

    private static string Html(string text) => WebUtility.HtmlEncode(text);

    private static string Short(string text)
    {
        text = Whitespace().Replace(text, " ").Trim();
        if (text.Length <= MaxDescription) return text;
        // Not through the middle of an emoji.
        var end = char.IsHighSurrogate(text[MaxDescription - 2]) ? MaxDescription - 2 : MaxDescription - 1;
        return text[..end].TrimEnd() + "…";
    }

    [GeneratedRegex(@"\s+")]
    private static partial Regex Whitespace();
}
