using System.Globalization;
using System.Text;

namespace Jagveer.Platform.Contracts.Formats;

/// <summary>
/// Short text that other people read beside its author: a name, a title. It shows all it is made of, so that two of them
/// that look the same are the same, and none looks empty or turns around the text next to it.
/// </summary>
public static class ShownText
{
    /// <summary>
    /// <paramref name="text"/> as it is kept: normalized (NFC), trimmed, with one space where it had white space. Null when
    /// nothing is left, when it has more than <paramref name="max"/> characters as a person counts them (an emoji is one), or
    /// when a part of it can't be seen: line breaks and control characters, marks that turn the direction, blank letters, and
    /// joiners and variation selectors where they do nothing.
    /// </summary>
    public static string? Clean(string? text, int max)
    {
        if (text is null || text.Length > max * 16L)
            return null;
        string normalized;
        try
        {
            normalized = text.Normalize(NormalizationForm.FormC);
        }
        catch (ArgumentException)
        {
            return null; // Half of a surrogate pair.
        }

        var kept = new StringBuilder(normalized.Length);
        var runes = normalized.EnumerateRunes().ToArray();
        for (var i = 0; i < runes.Length; i++)
        {
            if (Rune.GetUnicodeCategory(runes[i]) == UnicodeCategory.SpaceSeparator)
            {
                if (kept.Length > 0 && kept[^1] != ' ')
                    kept.Append(' ');
            }
            else if (IsStyle(runes[i]) ? Styles(runes, i) : IsSeen(runes[i]) || IsJoiner(runes[i]) && Joins(runes, i))
                kept.Append(runes[i]);
            else
                return null;
        }
        var clean = kept.ToString().TrimEnd(' ');
        return clean.Length == 0 || new StringInfo(clean).LengthInTextElements > max ? null : clean;
    }

    private static bool IsSeen(Rune rune) =>
        Rune.GetUnicodeCategory(rune) is not (UnicodeCategory.Control or UnicodeCategory.Format or UnicodeCategory.Surrogate or
            UnicodeCategory.PrivateUse or UnicodeCategory.OtherNotAssigned or UnicodeCategory.LineSeparator or
            UnicodeCategory.ParagraphSeparator) &&
        // Letters, marks and symbols that are blank: a grapheme joiner, Hangul fillers, Khmer vowels, empty Braille.
        rune.Value is not (0x034F or 0x115F or 0x1160 or 0x17B4 or 0x17B5 or 0x2800 or 0x3164 or 0xFFA0);

    private static bool IsJoiner(Rune rune) => rune.Value is 0x200C or 0x200D;

    /// <summary>Emoji and the scripts from Arabic on are joined, or kept apart, by it. Between Latin letters it does nothing.</summary>
    private static bool Joins(Rune[] runes, int i) =>
        i > 0 && i + 1 < runes.Length && runes[i - 1].Value >= 0x0600 && runes[i + 1].Value >= 0x0600 &&
        !IsJoiner(runes[i - 1]) && !IsJoiner(runes[i + 1]);

    /// <summary>A variation selector, which has no shape of its own.</summary>
    private static bool IsStyle(Rune rune) => rune.Value is >= 0x180B and <= 0x180F or >= 0xFE00 and <= 0xFE0F or >= 0xE0100 and <= 0xE01EF;

    /// <summary>It says whether a symbol is an emoji, and makes a key of a digit. After a letter nobody sees it.</summary>
    private static bool Styles(Rune[] runes, int i) =>
        runes[i].Value is 0xFE0E or 0xFE0F && i > 0 &&
        (runes[i - 1].Value is 0xA9 or 0xAE or >= 0x203C && !Rune.IsLetter(runes[i - 1]) && !IsStyle(runes[i - 1]) && !IsJoiner(runes[i - 1]) ||
            i + 1 < runes.Length && runes[i + 1].Value == 0x20E3);
}
