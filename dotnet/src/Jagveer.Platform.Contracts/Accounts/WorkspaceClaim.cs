using System.Text.Json.Serialization;

namespace Jagveer.Platform.Contracts.Accounts;

/// <summary>Wire projection only. Each product key is an instance, and V orders workspace changes.</summary>
public record WorkspaceClaim(
    string Id,
    string Slug,
    string Name,
    string Kind,
    string Role,
    long V,
    IReadOnlyDictionary<string, ProductClaim> Products)
{
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public DateTime? ValidUntil { get; init; }
}

/// <param name="Limits">The most of each thing. What is unlimited is in <see cref="Unlimited"/> instead.</param>
public sealed record ProductClaim(string Tier, IReadOnlyList<string> Features, IReadOnlyDictionary<string, int> Limits)
{
    /// <summary>
    /// The name in <see cref="Unlimited"/> for all that a workspace uses: it belongs to who runs the installation. No plan has a limit
    /// of this name.
    /// </summary>
    public const string Usage = "usage";

    public IReadOnlyList<string> Unlimited { get; init; } = [];
}
