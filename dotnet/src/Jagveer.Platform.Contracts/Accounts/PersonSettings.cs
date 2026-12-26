using System.Text.Json;

namespace Jagveer.Platform.Contracts.Accounts;

/// <summary>
/// What a person decided for themselves, such as the theme. Accounts keeps it: three settings are the same in every app, and
/// each app has others that no other app sees. A value is any JSON. Only the app that shows a setting knows what it means.
/// </summary>
public static class PersonSettings
{
    /// <summary><c>system</c>, <c>light</c> or <c>dark</c>.</summary>
    public const string Theme = "theme";

    /// <summary>A language tag, or empty for the browser's.</summary>
    public const string Language = "language";

    /// <summary>Whether keys do something on their own.</summary>
    public const string SingleKeys = "singleKeys";

    public const int MaxKeyLength = 64;

    /// <summary>Of the value as JSON, in characters.</summary>
    public const int MaxValueLength = 2000;

    /// <summary>The same setting in every app.</summary>
    public static bool IsShared(string key) => key is Theme or Language or SingleKeys;

    /// <summary>Why this can't be kept, or null: a bad name, a value that is too long, or one that a shared setting doesn't have.</summary>
    public static string? FindError(string? key, JsonElement value)
    {
        if (!IsKey(key)) return $"The name of a setting has up to {MaxKeyLength} letters and digits, with dots between its parts.";
        if (value.ValueKind is JsonValueKind.Undefined or JsonValueKind.Null) return "A setting needs a value.";
        if (value.GetRawText().Length > MaxValueLength) return $"The value is longer than {MaxValueLength} characters.";
        var known = key switch
        {
            Theme => value.ValueKind == JsonValueKind.String && value.GetString() is "system" or "light" or "dark",
            Language => value.ValueKind == JsonValueKind.String && IsLanguage(value.GetString()!),
            SingleKeys => value.ValueKind is JsonValueKind.True or JsonValueKind.False,
            _ => true
        };
        return known ? null : $"The setting {key} doesn't have this value.";
    }

    /// <summary>Such as <c>explore.hiddenKinds</c>.</summary>
    private static bool IsKey(string? key) =>
        key is { Length: > 0 and <= MaxKeyLength } &&
        key.Split('.').All(part => part.Length > 0 && char.IsAsciiLetterLower(part[0]) && part.All(char.IsAsciiLetterOrDigit));

    private static bool IsLanguage(string tag) =>
        tag.Length == 0 || tag.Length <= 35 && tag.Split('-') is [{ Length: 2 or 3 } language, .. var rest] &&
        language.All(char.IsAsciiLetter) && rest.All(part => part.Length is >= 2 and <= 8 && part.All(char.IsAsciiLetterOrDigit));
}
