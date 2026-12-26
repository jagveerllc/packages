using Jagveer.Platform.Runtime.Feeds;

namespace Jagveer.Platform.Runtime.Tests;

public sealed class FeedTests
{
    private static readonly Uri Address = new("https://news.example.org/feeds/all.xml");

    [Fact]
    public void AnRssFeedIsReadAsPlainText()
    {
        var feed = Feed.Read("""
            <?xml version="1.0"?>
            <rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom"><channel>
              <title>Tide &amp; Sea</title><description>What  the
                tide did</description><atom:link rel="self" href="https://news.example.org/feeds/all.xml"/>
              <item><title>High <![CDATA[<b>water</b>]]></title><link>https://news.example.org/1</link><guid isPermaLink="false">tide-1</guid>
                <pubDate>Mon, 21 Dec 2026 09:30:00 EST</pubDate><description>&lt;p&gt;It rose &amp;amp; fell.&lt;/p&gt;&lt;script&gt;</description></item>
              <item><title>Low water</title><link>/2</link><pubDate>Tue, 22 Dec 2026 08:00:00 +0100</pubDate></item>
            </channel></rss>
            """, Address);
        Assert.Equal(("Tide & Sea", "What the tide did"), (feed.Title, feed.Description));
        Assert.Equal(2, feed.Items.Count);
        var (high, low) = (feed.Items[0], feed.Items[1]);
        Assert.Equal(("tide-1", "High water", "It rose & fell."), (high.Id, high.Title, high.Summary));
        Assert.Equal(new DateTimeOffset(2026, 12, 21, 14, 30, 0, TimeSpan.Zero), high.PublishedAt);
        Assert.Equal(high.PublishedAt, high.UpdatedAt);
        Assert.Equal("https://news.example.org/2", low.Url!.AbsoluteUri);
        Assert.Equal("https://news.example.org/2", low.Id);
        Assert.Equal(new DateTimeOffset(2026, 12, 22, 7, 0, 0, TimeSpan.Zero), low.PublishedAt);
        Assert.Equal("", low.Summary);
    }

    [Fact]
    public void AnAtomFeedIsReadWithItsPagesAndWhatItTookBack()
    {
        var feed = Feed.Read("""
            <feed xmlns="http://www.w3.org/2005/Atom" xmlns:at="http://purl.org/atompub/tombstones/1.0">
              <title>Releases</title><subtitle>Every version</subtitle>
              <entry><id>tag:1</id><title>1.0</title><link rel="edit" href="https://news.example.org/edit/1"/><link href="https://news.example.org/v1"/>
                <published>2026-12-01T10:00:00Z</published><updated>2026-12-02T10:00:00Z</updated>
                <content type="xhtml"><div xmlns="http://www.w3.org/1999/xhtml"><p>First <b>one</b></p></div></content></entry>
              <entry><id>tag:2</id><title>2.0</title><updated>2026-12-03T10:00:00Z</updated></entry>
              <at:deleted-entry ref="tag:0" when="2026-12-04T10:00:00Z"/><at:deleted-entry ref="tag:x"/>
            </feed>
            """);
        Assert.Equal("Every version", feed.Description);
        var first = feed.Items[0];
        Assert.Equal(("tag:1", "https://news.example.org/v1", "First one"), (first.Id, first.Url!.AbsoluteUri, first.Summary));
        Assert.Equal((1, 2), (first.PublishedAt!.Value.Day, first.UpdatedAt!.Value.Day));
        Assert.Equal(3, feed.Items[1].PublishedAt!.Value.Day);
        Assert.Equal(new WithdrawnFeedItem("tag:0", new DateTimeOffset(2026, 12, 4, 10, 0, 0, TimeSpan.Zero)), Assert.Single(feed.Withdrawn));
    }

    [Fact]
    public void AnRssOneFeedHasItsItemsBesideTheChannel()
    {
        var feed = Feed.Read("""
            <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#" xmlns="http://purl.org/rss/1.0/" xmlns:dc="http://purl.org/dc/elements/1.1/">
              <channel><title>Papers</title></channel>
              <item><title>A paper</title><link>https://news.example.org/p</link><dc:date>2026-12-05</dc:date></item>
            </rdf:RDF>
            """);
        Assert.Equal(("Papers", 5), (feed.Title, Assert.Single(feed.Items).PublishedAt!.Value.Day));
    }

    [Fact]
    public void AnExtensionNeverStandsInForTheEntryItself()
    {
        var entry = Assert.Single(Feed.Read("""
            <rss xmlns:media="http://search.yahoo.com/mrss/" xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd" xmlns:content="http://purl.org/rss/1.0/modules/content/"><channel>
              <item><itunes:title>Short</itunes:title><media:title>A photo</media:title><title>The episode</title><guid>https://news.example.org/3</guid>
                <media:content url="https://news.example.org/3.jpg"/><content:encoded>&lt;p&gt;All of it&lt;/p&gt;</content:encoded></item>
            </channel></rss>
            """).Items);
        Assert.Equal(("The episode", "https://news.example.org/3", "All of it"), (entry.Title, entry.Url!.AbsoluteUri, entry.Summary));
    }

    [Theory]
    [InlineData("https://news.example.org/3", "", true)]
    [InlineData("https://news.example.org/3", " isPermaLink=\"false\"", false)]
    [InlineData("tide-3", "", false)]
    [InlineData("/3", "", false)]
    [InlineData("javascript:alert(1)", "", false)]
    public void AnIdIsAPageOnlyWhereItIsAnAddress(string guid, string attribute, bool page) =>
        Assert.Equal(page, Feed.Read($"<rss><channel><item><title>A</title><guid{attribute}>{guid}</guid></item></channel></rss>", Address).Items[0].Url is not null);

    [Theory]
    [InlineData("CO&lt;sub&gt;2&lt;/sub&gt; in sea&lt;b&gt;water&lt;/b&gt;.", "CO2 in seawater.")]
    [InlineData("p &lt; 0.05 and n &gt; 100", "p < 0.05 and n > 100")]
    [InlineData("&lt;p&gt;One&lt;/p&gt;&lt;p&gt;Two&lt;br/&gt;Three&lt;/p&gt;", "One Two Three")]
    [InlineData("One&lt;script type=\"a\"&gt;if (a &lt; b) { }&lt;/script&gt;&lt;style&gt;p { }&lt;/style&gt;&lt;!-- &lt;p&gt; no --&gt;", "One")]
    [InlineData("&lt;article&gt;One&lt;/article&gt;&lt;article&gt;Two&lt;/article&gt;", "One Two")]
    [InlineData("<div xmlns=\"http://www.w3.org/1999/xhtml\"><p>H<sub>2</sub>O</p><p>1 &lt; 2 &amp;amp; 3&#1;4</p></div>", "H2O 1 < 2 &amp; 3 4")]
    [InlineData("<p><b>One</b> <i>two</i></p>", "One two")]
    [InlineData("<b>&#xD800;</b>", "")]
    public void ATextReadsAsOnItsPage(string description, string text) =>
        Assert.Equal(text, Feed.Read($"<rss><channel><item><description>{description}</description></item></channel></rss>").Items[0].Summary);

    [Theory]
    [InlineData("Tue, 22 Dec 2026 07:00:00 UT")]
    [InlineData("Tue, 22 Dec 2026 07:00:00 UTC")]
    [InlineData("Tue, 22 Dec 2026 07:00:00 Z")]
    [InlineData("Mon, 22 Dec 2026 07:00:00 GMT")]
    [InlineData("Tues, 22 Dec 2026 07:00:00 +0000")]
    [InlineData("22 Dec 26 08:00 +0100")]
    [InlineData("2026-12-22T02:00:00-05:00")]
    [InlineData("2026-12-22 07:00:00")]
    public void ADateIsReadAsSitesWriteIt(string date) =>
        Assert.Equal(new DateTimeOffset(2026, 12, 22, 7, 0, 0, TimeSpan.Zero), Feed.Read($"<rss><channel><item><pubDate>{date}</pubDate></item></channel></rss>").Items[0].PublishedAt);

    [Theory]
    [InlineData("soon")]
    [InlineData("Tue, 32 Dec 2026 07:00:00 GMT")]
    public void NoDateIsBetterThanAWrongOne(string date) =>
        Assert.Null(Feed.Read($"<rss><channel><item><pubDate>{date}</pubDate></item></channel></rss>").Items[0].PublishedAt);

    [Fact]
    public void AnEmptyLineInFrontIsNoReasonToRefuseAFeed() =>
        Assert.Equal("A", Feed.Read("\uFEFF\r\n <?xml version=\"1.0\"?><rss><channel><title>A</title></channel></rss>").Title);

    [Theory]
    [InlineData("javascript:alert(1)")]
    [InlineData("ftp://news.example.org/x")]
    [InlineData("")]
    public void OnlyAWebAddressIsAPage(string link) =>
        Assert.Null(Assert.Single(Feed.Read($"<rss><channel><item><title>A</title><link>{link}</link></item></channel></rss>", Address).Items).Url);

    [Fact]
    public void AnEntryWithoutAnIdKeepsTheOneItGot()
    {
        string Id(string title) => Feed.Read($"<rss><channel><item><title>{title}</title></item></channel></rss>").Items[0].Id;
        Assert.Equal(Id("A"), Id("A"));
        Assert.NotEqual(Id("A"), Id("B"));
        Assert.StartsWith("sha256:", Id("A"), StringComparison.Ordinal);
    }

    [Fact]
    public void AnEntryThatIsThereTwiceIsReadOnce() =>
        Assert.Equal(["New", "Other"], Feed.Read("""
            <feed><entry><id>1</id><title>New</title></entry><entry><id>2</id><title>Other</title></entry><entry><id>1</id><title>Old</title></entry></feed>
            """).Items.Select(item => item.Title));

    [Fact]
    public void ACharacterThatNoTextShouldHaveIsLeftOut() =>
        Assert.Equal("A B", Feed.Read("<rss><channel><title>A&#1;&#0;&#x202E;B&#xD800;</title></channel></rss>").Title);

    [Theory]
    [InlineData("<html><body>Not found</body></html>")]
    [InlineData("<rss></rss>")]
    [InlineData("{\"items\":[]}")]
    [InlineData("")]
    public void AnythingElseIsRefused(string text) =>
        Assert.Equal("That address has no RSS or Atom feed.", Assert.Throws<InvalidDataException>(() => Feed.Read(text)).Message);

    [Fact]
    public void NothingIsExpandedOrRequested()
    {
        const string Entities = """<!DOCTYPE rss [<!ENTITY a "aaaa"><!ENTITY b SYSTEM "file:///etc/hostname">]>""";
        Assert.Throws<InvalidDataException>(() => Feed.Read(Entities + "<rss><channel><title>&a;</title></channel></rss>"));
        Assert.Throws<InvalidDataException>(() => Feed.Read(Entities + "<rss><channel><title>&b;</title></channel></rss>"));
        Assert.Equal("A", Feed.Read("<!DOCTYPE rss><rss><channel><title>A</title></channel></rss>").Title);
    }

    [Fact]
    public void ADeepFeedIsRefusedBeforeItTakesTheStack()
    {
        var levels = string.Concat(Enumerable.Repeat("<a>", 200_000));
        Assert.Equal("That feed is nested too deeply to read.",
            Assert.Throws<InvalidDataException>(() => Feed.Read("<rss><channel><item><title>" + levels)).Message);
    }

    /// <summary>What is left open never ends. Reading two megabytes of it takes as long as reading any other text.</summary>
    [Theory]
    [InlineData("<script>")]
    [InlineData("<style>")]
    [InlineData("<!--")]
    [InlineData("<b ")]
    [InlineData("</script ")]
    public async Task AFeedThatClosesNothingIsReadInNoTime(string open)
    {
        var text = "Tide<i>s</i> " + string.Concat(Enumerable.Repeat(open + "<b>", 2 * 1024 * 1024 / (open.Length + 3)));
        var feed = await Task.Run(() => Feed.Read($"<rss><channel><item><title>x</title><description><![CDATA[{text}]]></description></item></channel></rss>"))
            .WaitAsync(TimeSpan.FromSeconds(10));
        Assert.StartsWith("Tides", Assert.Single(feed.Items).Summary);
    }
}
