using System.Globalization;

namespace Jagveer.Platform.Contracts.Formats;

/// <summary>
/// A CSV file that is safe to open in a spreadsheet. Text that would run there as a formula starts with an apostrophe, so
/// it stays the text that somebody typed.
/// </summary>
public static class Csv
{
    public const string ContentType = "text/csv; charset=utf-8";

    /// <summary>What a file begins with, so that a spreadsheet reads the text as UTF-8.</summary>
    public const string ByteOrderMark = "\uFEFF";

    /// <summary>One line with its line break. Times are UTC, and numbers are written the same in every language.</summary>
    public static string Line(params IEnumerable<object?> values) => string.Join(',', values.Select(Field)) + "\r\n";

    private static string Field(object? value)
    {
        var text = value switch
        {
            null => "",
            string written => Neutral(written),
            DateTimeOffset time => time.UtcDateTime.ToString("yyyy-MM-dd'T'HH:mm:ss'Z'", CultureInfo.InvariantCulture),
            DateOnly day => day.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture),
            bool yes => yes ? "true" : "false",
            IFormattable other => other.ToString(null, CultureInfo.InvariantCulture),
            _ => Neutral(value.ToString() ?? "")
        };
        return text.AsSpan().IndexOfAny(",\"\r\n") < 0 ? text : $"\"{text.Replace("\"", "\"\"", StringComparison.Ordinal)}\"";
    }

    private static string Neutral(string text) => text.Length > 0 && "=+-@\t\r\n".Contains(text[0]) && !IsNumber(text) ? "'" + text : text;

    private static bool IsNumber(string text) => decimal.TryParse(
        text, NumberStyles.AllowLeadingSign | NumberStyles.AllowDecimalPoint, CultureInfo.InvariantCulture, out _);
}
