using System.Xml.Linq;
using Jagveer.Platform.Contracts.Formats;

namespace Jagveer.Platform.Runtime.Tests;

public sealed class FormatTests
{
    [Theory]
    [InlineData("plain", "plain")]
    [InlineData("a, b", "\"a, b\"")]
    [InlineData("say \"hi\"", "\"say \"\"hi\"\"\"")]
    [InlineData("two\nlines", "\"two\nlines\"")]
    [InlineData("=HYPERLINK(\"x\")", "\"'=HYPERLINK(\"\"x\"\")\"")]
    [InlineData("+1 bonus", "'+1 bonus")]
    [InlineData("-2+3", "'-2+3")]
    [InlineData("@SUM(A1)", "'@SUM(A1)")]
    [InlineData("\t=1", "'\t=1")]
    [InlineData("-12.5", "-12.5")]
    [InlineData("+44", "+44")]
    [InlineData("", "")]
    [InlineData(null, "")]
    [InlineData(-3, "-3")]
    [InlineData(0.25, "0.25")]
    [InlineData(true, "true")]
    public void ACellStaysTextInASpreadsheet(object? value, string cell) => Assert.Equal(cell + "\r\n", Csv.Line([value]));

    [Fact]
    public void ALineHasTimesInUtc() => Assert.Equal("2026-12-22T08:30:00Z,2026-12-22,1.5\r\n",
        Csv.Line(new DateTimeOffset(2026, 12, 22, 9, 30, 0, TimeSpan.FromHours(1)), new DateOnly(2026, 12, 22), 1.5m));

    [Fact]
    public void APublicPageHasItsTagsAndEveryValueIsEscaped()
    {
        var page = new PublicPage("Tom & \"Jerry\"</title>", "  A <b>chase</b>\n\n in\tparts. ", "https://stories.example.org/read/1?a=1&b=2");
        Assert.Equal("""
            <title>Tom &amp; &quot;Jerry&quot;&lt;/title&gt; · Stories</title>
            <link rel="canonical" href="https://stories.example.org/read/1?a=1&amp;b=2">
            <meta name="description" content="A &lt;b&gt;chase&lt;/b&gt; in parts.">
            <meta property="og:site_name" content="Stories">
            <meta property="og:type" content="website">
            <meta property="og:title" content="Tom &amp; &quot;Jerry&quot;&lt;/title&gt;">
            <meta property="og:description" content="A &lt;b&gt;chase&lt;/b&gt; in parts.">
            <meta property="og:url" content="https://stories.example.org/read/1?a=1&amp;b=2">
            <meta name="twitter:card" content="summary">

            """, page.HeadTags("Stories"));
    }

    [Fact]
    public void AnArticleHasItsPictureAndDates()
    {
        var published = new DateTimeOffset(2026, 12, 1, 0, 0, 0, TimeSpan.Zero);
        var tags = new PublicPage("Tides", "", "https://stories.example.org/read/2")
        {
            Image = "https://stories.example.org/m/2.webp", ImageText = "A beach", PublishedAt = published, UpdatedAt = published.AddDays(1)
        }.HeadTags("Stories");
        Assert.Contains("""<meta property="og:type" content="article">""", tags, StringComparison.Ordinal);
        Assert.Contains("""<meta property="og:image:alt" content="A beach">""", tags, StringComparison.Ordinal);
        Assert.Contains("""<meta property="article:modified_time" content="2026-12-02T00:00:00Z">""", tags, StringComparison.Ordinal);
        Assert.Contains("summary_large_image", tags, StringComparison.Ordinal);
        Assert.DoesNotContain("description", tags, StringComparison.Ordinal);
    }

    [Fact]
    public void ALongDescriptionIsCutBetweenCharacters()
    {
        var tags = new PublicPage("Tides", new string('a', 298) + "🌊 and more", "https://stories.example.org/read/2").HeadTags("Stories");
        Assert.Contains($"content=\"{new string('a', 298)}…\"", tags, StringComparison.Ordinal);
    }

    [Fact]
    public void SearchEnginesLearnWhatTheyMayRead()
    {
        Assert.Equal("User-agent: *\nAllow: /read/\nAllow: /u/\nDisallow: /\nSitemap: https://stories.example.org/sitemap.xml\n",
            SearchFiles.Robots("https://stories.example.org/sitemap.xml", "/read/", "/u/"));
        var map = XDocument.Parse(SearchFiles.Sitemap([("https://stories.example.org/read/1?a=1&b=2", DateTimeOffset.UnixEpoch)]));
        XNamespace ns = "http://www.sitemaps.org/schemas/sitemap/0.9";
        var page = Assert.Single(map.Root!.Elements(ns + "url"));
        Assert.Equal("https://stories.example.org/read/1?a=1&b=2", page.Element(ns + "loc")!.Value);
        Assert.Equal("1970-01-01T00:00:00Z", page.Element(ns + "lastmod")!.Value);
    }
}
