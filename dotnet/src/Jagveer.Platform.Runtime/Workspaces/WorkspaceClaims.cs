using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using Jagveer.Platform.Contracts.Accounts;

namespace Jagveer.Platform.Runtime.Workspaces;

/// <summary>One of a person's workspaces, as their access token names it.</summary>
/// <param name="Id">Accounts' ID. The name and slug change, this doesn't.</param>
/// <param name="Kind"><c>personal</c> or <c>team</c>.</param>
/// <param name="Role"><c>Owner</c>, <c>Admin</c>, <c>Member</c> or <c>Viewer</c>.</param>
/// <param name="Revision">Goes up when the name, slug or plan changes, so an older token never undoes a newer one.</param>
public sealed record ClaimedWorkspace(
    string Id, string Slug, string Name, string Kind, string Role, long Revision, WorkspaceEntitlements Entitlements);

/// <summary>Every workspace of the person, or why the claim can't be used.</summary>
public sealed record WorkspaceClaimResult(IReadOnlyList<ClaimedWorkspace>? Entries, string? Error);

/// <summary>The <c>workspaces</c> claim: Accounts writes it with <see cref="Serialize"/> and every app reads it here.</summary>
public static partial class WorkspaceClaims
{
    public const string ClaimType = "workspaces";
    public const int MaxWorkspaces = 50;
    public const int MaxExternalIdLength = 64;
    public const int MaxNameLength = 100;

    private static readonly JsonDocumentOptions Strict = new() { AllowDuplicateProperties = false };

    public static string Serialize(IReadOnlyList<WorkspaceClaim> entries) => JsonSerializer.Serialize(entries, JsonSerializerOptions.Web);

    public static string Hash(string rawJson) => Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(rawJson)));

    /// <summary>One wrong entry refuses the whole claim: with half of it, someone would lose workspaces they still have.</summary>
    /// <param name="instance">The app's ID in Accounts (<see cref="Accounts.AppInstance.Id"/>).</param>
    public static WorkspaceClaimResult Parse(string rawJson, string instance)
    {
        try
        {
            using var document = JsonDocument.Parse(rawJson, Strict);
            return document.RootElement.ValueKind == JsonValueKind.Array
                ? Parse(document.RootElement.EnumerateArray(), instance)
                : new(null, "the claim is not a JSON array");
        }
        catch (Exception ex) when (ex is JsonException or InvalidOperationException)
        {
            // InvalidOperationException: a string with half a surrogate pair.
            return new(null, "invalid JSON");
        }
    }

    /// <summary>The one workspace of a <see cref="Connection"/>.</summary>
    public static WorkspaceClaimResult Parse(JsonElement workspace, string instance) => Parse([workspace], instance);

    private static WorkspaceClaimResult Parse(IEnumerable<JsonElement> rows, string instance)
    {
        var entries = new List<ClaimedWorkspace>();
        foreach (var row in rows)
        {
            if (entries.Count == MaxWorkspaces) return new(null, $"more than {MaxWorkspaces} workspaces");
            var (entry, error) = ParseEntry(row, instance);
            if (entry is null) return new(null, $"entry {entries.Count}: {error}");
            entries.Add(entry);
        }

        if (entries.DistinctBy(e => e.Id).Count() != entries.Count) return new(null, "a workspace appears more than once");
        if (entries.DistinctBy(e => e.Slug).Count() != entries.Count) return new(null, "a slug appears more than once");
        return entries.Count(e => e.Kind == "personal") > 1 ? new(null, "more than one personal workspace") : new(entries, null);
    }

    private static (ClaimedWorkspace? Entry, string? Error) ParseEntry(JsonElement row, string instance)
    {
        if (row.ValueKind != JsonValueKind.Object) return (null, "not an object");
        string? Field(string key) =>
            row.TryGetProperty(key, out var value) && value.ValueKind == JsonValueKind.String ? value.GetString() : null;

        if (Field("id") is not { Length: > 0 and <= MaxExternalIdLength } id || string.IsNullOrWhiteSpace(id))
            return (null, $"'id' must be a string of 1 to {MaxExternalIdLength} characters");
        if (Field("slug") is not { } slug || !SlugPattern().IsMatch(slug)) return (null, "'slug' must match [a-z0-9-]{3,40}");
        if (Field("name")?.Trim() is not { Length: > 0 and <= MaxNameLength } name)
            return (null, $"'name' must be a string of 1 to {MaxNameLength} characters");
        var kind = Field("kind");
        if (kind is not ("personal" or "team")) return (null, "'kind' must be 'personal' or 'team'");
        if (Role(Field("role")) is not { } role) return (null, "'role' must be owner, admin, member or viewer");
        if (kind == "personal" && role != "Owner") return (null, "a personal workspace's role must be owner");
        if (!row.TryGetProperty("v", out var v) || v.ValueKind != JsonValueKind.Number || !v.TryGetInt64(out var revision))
            return (null, "'v' must be an integer");
        if (!row.TryGetProperty("products", out var products) || products.ValueKind != JsonValueKind.Object)
            return (null, "'products' must be an object");

        var entitlements = WorkspaceEntitlements.NotIncluded;
        if (products.TryGetProperty(instance, out var product))
        {
            var (found, error) = WorkspaceEntitlements.Parse(product, row);
            if (found is null) return (null, $"products.{instance}: {error}");
            entitlements = found;
        }
        return (new ClaimedWorkspace(id, slug, name, kind, role, revision, entitlements), null);
    }

    private static string? Role(string? value) => value switch
    {
        "owner" => "Owner",
        "admin" => "Admin",
        "member" => "Member",
        "viewer" => "Viewer",
        _ => null
    };

    [GeneratedRegex(@"\A[a-z0-9-]{3,40}\z")]
    private static partial Regex SlugPattern();
}
