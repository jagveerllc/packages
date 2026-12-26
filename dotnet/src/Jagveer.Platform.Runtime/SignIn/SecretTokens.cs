using System.Buffers;
using System.Buffers.Text;
using System.Security.Cryptography;
using System.Text;

namespace Jagveer.Platform.Runtime.SignIn;

/// <summary>
/// Secrets that open something without signing in: API keys, invitation links, private feeds. Show the value once and
/// store its hash. They have 256 random bits, so a plain hash is enough and a lookup by it is safe.
/// </summary>
public static class SecretTokens
{
    private const int Length = 43;

    private static readonly SearchValues<char> Alphabet =
        SearchValues.Create("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_");

    /// <param name="prefix">Says what it is for, such as <c>arxtic_key_</c>, so that scanners recognize a leaked one.</param>
    public static string Create(string prefix) => prefix + Base64Url.EncodeToString(RandomNumberGenerator.GetBytes(32));

    /// <summary>Whether it can be one at all. Ask before looking it up.</summary>
    public static bool IsWellFormed(string? value, string prefix) =>
        value is not null && value.Length == prefix.Length + Length && value.StartsWith(prefix, StringComparison.Ordinal) &&
        value.AsSpan(prefix.Length).IndexOfAnyExcept(Alphabet) < 0;

    public static string Hash(string value) => Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(value)));
}
