using System.Text;
using System.Xml;

namespace Jagveer.Platform.Contracts.Formats;

/// <summary>What search engines ask for first: <c>/robots.txt</c> and <c>/sitemap.xml</c>.</summary>
public static class SearchFiles
{
    /// <summary>The most addresses one sitemap can have.</summary>
    public const int MaxPages = 50_000;

    /// <summary>For an installation that search engines should stay out of.</summary>
    public const string RobotsForNone = "User-agent: *\nDisallow: /\n";

    /// <param name="sitemap">The sitemap's full address.</param>
    /// <param name="paths">The start of the addresses that may be searched, such as <c>/read/</c>. Nothing else may.</param>
    public static string Robots(string sitemap, params IEnumerable<string> paths) =>
        $"User-agent: *\n{string.Concat(paths.Select(path => $"Allow: {path}\n"))}Disallow: /\nSitemap: {sitemap}\n";

    /// <param name="pages">Full addresses with when each page last changed, the newest first.</param>
    public static string Sitemap(IEnumerable<(string Url, DateTimeOffset UpdatedAt)> pages)
    {
        using var stream = new MemoryStream();
        using (var xml = XmlWriter.Create(stream, new() { Encoding = new UTF8Encoding(false), Indent = true }))
        {
            xml.WriteStartElement("urlset", "http://www.sitemaps.org/schemas/sitemap/0.9");
            foreach (var (url, updatedAt) in pages.Take(MaxPages))
            {
                xml.WriteStartElement("url");
                xml.WriteElementString("loc", url);
                xml.WriteElementString("lastmod", PublicPage.Iso(updatedAt));
                xml.WriteEndElement();
            }
            xml.WriteEndElement();
        }
        return Encoding.UTF8.GetString(stream.ToArray());
    }
}
