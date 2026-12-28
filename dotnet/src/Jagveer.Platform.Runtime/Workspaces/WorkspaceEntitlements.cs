using System.Text.Json;
using Jagveer.Platform.Contracts.Accounts;
using Jagveer.Platform.Contracts.Problems;

namespace Jagveer.Platform.Runtime.Workspaces;

/// <summary>
/// What a workspace's plan includes of this app. Accounts sends it in every access token, and the app keeps the newest one
/// (<see cref="Serialize"/>, <see cref="Read"/>) for the work that has no token.
/// </summary>
/// <param name="Tier"><c>free</c>, <c>pro</c>, <c>team</c> or <c>enterprise</c>. For display: ask for a feature or a limit instead.</param>
/// <param name="Limits">
/// Null is unlimited. A limit that Accounts didn't name is 0, so a new one goes into the catalog before the app that asks for it.
/// </param>
/// <param name="ValidUntil">When Accounts already knows that this changes.</param>
public sealed record WorkspaceEntitlements(
    string Tier, IReadOnlySet<string> Features, IReadOnlyDictionary<string, int?> Limits, DateTimeOffset? ValidUntil = null)
{
    private static readonly JsonDocumentOptions Strict = new() { AllowDuplicateProperties = false };

    /// <summary>The workspace doesn't have this app.</summary>
    public static WorkspaceEntitlements NotIncluded { get; } = Nothing("none") with { Included = false };

    /// <summary>
    /// After <see cref="ValidUntil"/>, until the next token says what the plan is now: people can open everything, and
    /// nothing that a plan adds.
    /// </summary>
    private static WorkspaceEntitlements Ended { get; } = Nothing("free");

    /// <summary>Whether the workspace has this app at all.</summary>
    public bool Included { get; private init; } = true;

    /// <summary>
    /// Whether nothing limits what the workspace uses, because it belongs to who runs the installation (<c>Operator:Unlimited</c> in
    /// Accounts). Then an app's own caps on that don't apply either, such as questions to a model in an hour. Limits on requests do.
    /// </summary>
    public bool UsageUnlimited => Limits.TryGetValue(ProductClaim.Usage, out var max) && max is null;

    public bool HasFeature(string feature) => Features.Contains(feature);

    /// <summary>The most the plan allows, or null when it is unlimited.</summary>
    public int? Limit(string limit) => Limits.TryGetValue(limit, out var max) ? max : 0;

    /// <exception cref="ProductNotIncludedException">403</exception>
    public void RequireIncluded()
    {
        if (!Included) throw new ProductNotIncludedException();
    }

    /// <param name="detail">The app's own sentence.</param>
    /// <exception cref="FeatureNotIncludedException">402</exception>
    public void RequireFeature(string feature, string? detail = null)
    {
        if (!HasFeature(feature)) throw new FeatureNotIncludedException(feature, detail);
    }

    /// <summary>Call it with how many there are now, before adding one.</summary>
    /// <param name="detail">The app's own sentence.</param>
    /// <exception cref="LimitReachedException">402</exception>
    public void RequireBelowLimit(string limit, int count, string? detail = null)
    {
        if (Limit(limit) is { } max && count >= max) throw new LimitReachedException(limit, max, detail);
    }

    /// <summary>Whether both allow the same, whenever they end.</summary>
    public bool Allows(WorkspaceEntitlements other) =>
        Included == other.Included && Tier == other.Tier && Features.SetEquals(other.Features) &&
        Limits.Count == other.Limits.Count && Limits.All(limit => other.Limits.TryGetValue(limit.Key, out var max) && max == limit.Value);

    /// <summary>For the workspace's row. Null when the workspace doesn't have the app.</summary>
    public string? Serialize() => !Included ? null : JsonSerializer.Serialize(new Entry(
        Tier, Features.Order(StringComparer.Ordinal), new SortedDictionary<string, int>(
            Limits.Where(limit => limit.Value is not null).ToDictionary(limit => limit.Key, limit => limit.Value!.Value), StringComparer.Ordinal),
        Limits.Where(limit => limit.Value is null).Select(limit => limit.Key).Order(StringComparer.Ordinal), ValidUntil),
        JsonSerializerOptions.Web);

    /// <summary>What <see cref="Serialize"/> wrote, as it is at <paramref name="now"/>.</summary>
    public static WorkspaceEntitlements Read(string? stored, DateTimeOffset now)
    {
        if (string.IsNullOrEmpty(stored)) return NotIncluded;
        try
        {
            using var document = JsonDocument.Parse(stored, Strict);
            var (found, _) = Parse(document.RootElement, document.RootElement);
            return found is null ? NotIncluded : found.At(now);
        }
        catch (JsonException)
        {
            return NotIncluded;
        }
    }

    /// <summary>The same plan, or what is left of it when it has ended.</summary>
    public WorkspaceEntitlements At(DateTimeOffset now) => Included && ValidUntil <= now ? Ended : this;

    /// <param name="entry">The app's entry in <c>products</c>.</param>
    /// <param name="holder">What has <c>validUntil</c>: in a claim the workspace, and in the stored form the entry itself.</param>
    internal static (WorkspaceEntitlements? Found, string? Error) Parse(JsonElement entry, JsonElement holder)
    {
        if (entry.ValueKind != JsonValueKind.Object) return (null, "must be an object");
        if (!entry.TryGetProperty("tier", out var tier) || tier.ValueKind != JsonValueKind.String || tier.GetString() is not { Length: > 0 } name)
            return (null, "'tier' must be a string");
        if (Names(entry, "features") is not { } features) return (null, "'features' must be a list of names");
        if (Names(entry, "unlimited") is not { } unlimited) return (null, "'unlimited' must be a list of names");
        if (!entry.TryGetProperty("limits", out var numbers) || numbers.ValueKind != JsonValueKind.Object)
            return (null, "'limits' must be an object");

        var limits = unlimited.ToDictionary(limit => limit, _ => (int?)null, StringComparer.Ordinal);
        foreach (var limit in numbers.EnumerateObject())
            if (limit.Value.ValueKind != JsonValueKind.Number || !limit.Value.TryGetInt32(out var max) || max < 0 || !limits.TryAdd(limit.Name, max))
                return (null, $"limit '{limit.Name}' must be one whole number, or be in 'unlimited'");

        DateTimeOffset? until = null;
        if (holder.TryGetProperty("validUntil", out var end) && end.ValueKind != JsonValueKind.Null)
        {
            // Without an offset it would be read in the server's own time zone.
            if (end.ValueKind != JsonValueKind.String || !end.TryGetDateTimeOffset(out var instant) || instant.Offset != TimeSpan.Zero ||
                end.GetString() is not { } text || !text.EndsWith('Z') && !text.EndsWith("+00:00", StringComparison.Ordinal))
                return (null, "'validUntil' must be a time in UTC");
            until = instant;
        }
        return (new WorkspaceEntitlements(name, features, limits, until), null);
    }

    private static HashSet<string>? Names(JsonElement entry, string member)
    {
        if (!entry.TryGetProperty(member, out var list) || list.ValueKind != JsonValueKind.Array) return null;
        var names = new HashSet<string>(StringComparer.Ordinal);
        foreach (var item in list.EnumerateArray())
            if (item.ValueKind != JsonValueKind.String || !names.Add(item.GetString()!)) return null;
        return names;
    }

    private static WorkspaceEntitlements Nothing(string tier) => new(tier, new HashSet<string>(), new Dictionary<string, int?>());

    private sealed record Entry(
        string Tier, IEnumerable<string> Features, IReadOnlyDictionary<string, int> Limits, IEnumerable<string> Unlimited, DateTimeOffset? ValidUntil);
}
