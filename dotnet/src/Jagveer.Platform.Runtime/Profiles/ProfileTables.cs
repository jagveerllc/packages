using Jagveer.Platform.Contracts.Accounts;
using Microsoft.EntityFrameworkCore;

namespace Jagveer.Platform.Runtime.Profiles;

/// <summary>
/// The app's copy of a person, Team or agent it knows. Only the shared packages write it. Show one only when
/// <see cref="ProfileDirectory.VisibleTo"/> has it.
/// </summary>
public sealed class Profile
{
    /// <summary>In Accounts, and in the app's own rows about the workspace or agent.</summary>
    public required string Id { get; init; }

    /// <summary>One of <see cref="ProfileKinds"/>.</summary>
    public required string Kind { get; init; }

    /// <summary>Of a person.</summary>
    public string? Sub { get; private set; }

    /// <summary>Of an agent.</summary>
    public string? TeamId { get; private set; }

    /// <summary>Null until they choose one.</summary>
    public string? Handle { get; private set; }

    public List<string> OldHandles { get; private set; } = [];

    /// <summary>Null for a person who shows only the handle.</summary>
    public string? Name { get; private set; }

    public string? Bio { get; private set; }

    public List<string> Links { get; private set; } = [];

    /// <summary>For <c>GET /api/pictures/{picture}</c>.</summary>
    public string? Picture { get; private set; }

    /// <summary>A moderator hid it.</summary>
    public bool Hidden { get; private set; }

    public static Profile From(ProfileCard card)
    {
        var profile = new Profile { Id = card.Id, Kind = card.Kind };
        profile.Take(card);
        return profile;
    }

    internal void Take(ProfileCard card)
    {
        (Sub, TeamId, Handle, Name, Bio, Picture, Hidden) = (card.Sub, card.TeamId, card.Handle, card.Name, card.Bio, card.Picture, card.Hidden);
        (OldHandles, Links) = ([.. card.OldHandles], [.. card.Links]);
    }
}

/// <summary>Someone follows or blocks someone else. Only those between profiles that the app knows are here.</summary>
public sealed class ProfileRelation
{
    public required string SourceId { get; init; }

    /// <summary>One of <see cref="RelationKinds"/>.</summary>
    public required string Kind { get; init; }

    public required string TargetId { get; init; }

    public DateTimeOffset Since { get; set; }

    /// <summary>It was made in this app. Following someone is something public, so the follower has a profile here.</summary>
    public bool MadeHere { get; set; }
}

public static class ProfileTables
{
    /// <summary>
    /// The two tables behind <see cref="ProfileSetup.AddProfiles{TContent}"/>. Call it next to <c>AddAccountTables</c>, in
    /// the same context, and add a migration.
    /// </summary>
    public static ModelBuilder AddProfileTables(this ModelBuilder model)
    {
        model.Entity<Profile>(table =>
        {
            table.ToTable("Profiles");
            table.HasKey(x => x.Id);
            table.Property(x => x.Id).HasMaxLength(64);
            table.Property(x => x.Kind).HasMaxLength(10);
            table.Property(x => x.Sub).HasMaxLength(255);
            table.Property(x => x.TeamId).HasMaxLength(64);
            // Someone's new handle is asked for while the worker may be storing a newer one.
            table.Property(x => x.Handle).HasMaxLength(40).IsConcurrencyToken();
            table.Property(x => x.Name).HasMaxLength(200);
            table.Property(x => x.Bio).HasMaxLength(2000);
            table.Property(x => x.Picture).HasMaxLength(64);
            // Not unique: Accounts decides who has which, and a copy must never stop the worker.
            table.HasIndex(x => x.Handle);
            table.HasIndex(x => x.Sub);
            table.HasIndex(x => x.Picture);
        });
        model.Entity<ProfileRelation>(table =>
        {
            table.ToTable("ProfileRelations");
            table.HasKey(x => new { x.SourceId, x.Kind, x.TargetId });
            table.Property(x => x.SourceId).HasMaxLength(64);
            table.Property(x => x.Kind).HasMaxLength(10);
            table.Property(x => x.TargetId).HasMaxLength(64);
            table.HasIndex(x => new { x.TargetId, x.Kind });
        });
        return model;
    }
}
