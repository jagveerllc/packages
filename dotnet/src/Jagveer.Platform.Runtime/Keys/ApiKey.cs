namespace Jagveer.Platform.Runtime.Keys;

/// <summary>With it a script or an assistant acts for a person, in one workspace. The key itself is shown once and not kept.</summary>
public sealed class ApiKey
{
    public required Guid Id { get; init; }

    /// <summary>Whose key it is.</summary>
    public required string Subject { get; init; }

    /// <summary>The workspace's ID in Accounts.</summary>
    public required string WorkspaceId { get; init; }

    public required string Name { get; init; }

    /// <summary>Its first characters, which tell the keys in a list apart.</summary>
    public required string Prefix { get; init; }

    public required string Hash { get; init; }

    public required string[] Scopes { get; init; }

    public required DateTimeOffset CreatedAt { get; init; }

    public required DateTimeOffset ExpiresAt { get; init; }

    /// <summary>To the minute.</summary>
    public DateTimeOffset? LastUsedAt { get; init; }
}
