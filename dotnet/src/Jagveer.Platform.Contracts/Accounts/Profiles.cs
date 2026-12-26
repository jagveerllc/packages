namespace Jagveer.Platform.Contracts.Accounts;

/// <summary>A person, Team or agent as every app shows them. Accounts has the original, and an app keeps a copy.</summary>
/// <param name="Id">A person's is their Personal workspace, a Team's is its workspace.</param>
/// <param name="Kind">One of <see cref="ProfileKinds"/>.</param>
/// <param name="Handle">Null until they choose one. Then nothing about them is public.</param>
public sealed record ProfileCard(string Id, string Kind, string? Handle)
{
    /// <summary>Of a person.</summary>
    public string? Sub { get; init; }

    /// <summary>Of an agent.</summary>
    public string? TeamId { get; init; }

    /// <summary>They lead here.</summary>
    public IReadOnlyList<string> OldHandles { get; init; } = [];

    /// <summary>Null for a person who shows only the handle.</summary>
    public string? Name { get; init; }

    /// <summary>Plain text.</summary>
    public string? Bio { get; init; }

    /// <summary>Addresses that start with <c>https://</c>.</summary>
    public IReadOnlyList<string> Links { get; init; } = [];

    /// <summary>The ID of the picture. A new picture has a new one.</summary>
    public string? Picture { get; init; }

    /// <summary>A moderator hid it.</summary>
    public bool Hidden { get; init; }
}

public static class ProfileKinds
{
    public const string Person = "person";
    public const string Team = "team";
    public const string Agent = "agent";
}

/// <summary>What one profile can do to another. It counts in every app.</summary>
public static class RelationKinds
{
    public const string Follow = "follow";

    /// <summary>Neither sees the other, and nobody is told.</summary>
    public const string Block = "block";
}

/// <summary>How something about a profile is now. Applying it twice changes nothing.</summary>
public abstract record ProfileChange(long Id);

/// <param name="Card">Null when the profile was deleted. Its follows and blocks are gone with it.</param>
public sealed record ProfileChanged(long Id, string ProfileId, ProfileCard? Card) : ProfileChange(Id);

/// <param name="Kind">One of <see cref="RelationKinds"/>.</param>
/// <param name="Since">When the follow or block was made, or null when there is none any more.</param>
public sealed record RelationChanged(long Id, string SourceId, string Kind, string TargetId, DateTimeOffset? Since) : ProfileChange(Id);
