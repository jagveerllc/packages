using Jagveer.Platform.Contracts.Formats;

namespace Jagveer.Platform.Runtime.Tests;

public sealed class ShownTextTests
{
    [Theory]
    [InlineData("  Ada   Lovelace ", "Ada Lovelace")]
    [InlineData("Ada\u00A0Lovelace", "Ada Lovelace")]
    [InlineData("Zoe\u0308", "Zo\u00EB")]
    [InlineData("\u0639\u0644\u06CC\u200C\u0631\u0636\u0627", "\u0639\u0644\u06CC\u200C\u0631\u0636\u0627")]
    [InlineData("Team \U0001F469\u200D\U0001F4BB \u2764\uFE0F", "Team \U0001F469\u200D\U0001F4BB \u2764\uFE0F")]
    [InlineData("1\uFE0F\u20E3 \u00A9\uFE0F \u2194\uFE0F", "1\uFE0F\u20E3 \u00A9\uFE0F \u2194\uFE0F")]
    public void What_can_be_seen_is_kept(string text, string kept) => Assert.Equal(kept, ShownText.Clean(text, 40));

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData(" \u00A0 ")]
    [InlineData("two\nlines")]
    [InlineData("two\u2028lines")]
    [InlineData("bell\u0007")]
    [InlineData("Ad\u200Ba")] // a space without width
    [InlineData("Ad\u200Da")] // a joiner that joins nothing
    [InlineData("Ada\u200D")]
    [InlineData("\u0639\u200C\u200C\u0631")]
    [InlineData("Ad\u2060a")]
    [InlineData("Ad\u00ADa")]
    [InlineData("\u202Eada")] // turns around what follows
    [InlineData("\u2066ada\u2069")]
    [InlineData("\u3164")] // a blank letter
    [InlineData("Ad\u034Fa")]
    [InlineData("\u2800")]
    [InlineData("\uE000")]
    [InlineData("Ad\uFE0Fa")] // a variation of a letter that has none
    [InlineData("1\uFE0F")]
    [InlineData("\u2764\uFE0F\uFE0F")]
    [InlineData("Ad\U000E0100a")]
    public void What_cannot_be_seen_is_refused(string? text) => Assert.Null(ShownText.Clean(text, 40));

    [Fact]
    public void Half_an_emoji_is_refused() => Assert.Null(ShownText.Clean("Ada" + "\U0001F469"[0], 40));

    [Fact]
    public void Length_is_what_a_person_counts()
    {
        var emoji = string.Concat(Enumerable.Repeat("\U0001F469\u200D\U0001F4BB", 4));
        Assert.Equal(emoji, ShownText.Clean(emoji, 4));
        Assert.Null(ShownText.Clean(emoji, 3));
        Assert.Equal("Ada", ShownText.Clean(" Ada ", 3));
        Assert.Null(ShownText.Clean("Adas", 3));
    }
}
