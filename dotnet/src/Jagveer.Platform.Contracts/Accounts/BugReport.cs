namespace Jagveer.Platform.Contracts.Accounts;

/// <summary>
/// What a person says is wrong with an app, with what helps to find it. Accounts emails it to the address that the
/// installation has for all its apps.
/// </summary>
/// <param name="Reporter">The subject of the person who is signed in.</param>
/// <param name="Text">What went wrong, in the person's words.</param>
/// <param name="Path">The page that was open, such as <c>/w/lab/library</c>. Without its query, which can hold somebody's link.</param>
/// <param name="Version">The app's.</param>
public sealed record BugReport(string Reporter, string Text, string Path, string Version)
{
    public const int MaxText = 4000;

    /// <summary>Of the picture, in bytes. In JSON a whole report stays below the megabyte that a proxy lets through by default.</summary>
    public const int MaxScreenshot = 500 * 1024;

    // A UTF-16 code unit can take six JSON bytes. Leave room for the base64 JPEG and all other fields under 1 MB.
    public const int MaxLog = 42_000;

    private const int MaxLine = 1000;

    /// <summary>The browser, as it calls itself.</summary>
    public string? Browser { get; init; }

    /// <summary>The size of the window, such as <c>1280 × 800, 2x</c>.</summary>
    public string? Window { get; init; }

    /// <summary>The browser's language.</summary>
    public string? Language { get; init; }

    /// <summary>A JPEG of the page, when the person included it.</summary>
    public byte[]? Screenshot { get; init; }

    /// <summary>What the browser's console had, one entry a line, when the person included it.</summary>
    public string? Log { get; init; }

    /// <summary>Why this can't be sent, as a sentence for the person, or null.</summary>
    public string? FindError()
    {
        if (string.IsNullOrWhiteSpace(Text)) return "Say what went wrong.";
        if (Text.Length > MaxText) return $"Keep it to {MaxText:N0} characters.";
        if (Path is not ['/', ..] || Path is ['/', '/', ..] || Path.Any(char.IsWhiteSpace) ||
            Path.IndexOfAny(['\\', '?', '#']) >= 0 || !IsLine(Path)) return "The page isn't one of the app's.";
        if (new[] { Version, Browser, Window, Language }.Any(line => line is not null && !IsLine(line))) return "The report can't be read.";
        if (Screenshot is not (null or { Length: <= MaxScreenshot } and [0xFF, 0xD8, 0xFF, ..])) return $"The screenshot isn't a JPEG of up to {MaxScreenshot / 1024} KB.";
        return Log?.Length > MaxLog ? "The browser's log is too long." : null;
    }

    private static bool IsLine(string text) => text.Length <= MaxLine && !text.Any(char.IsControl);
}
