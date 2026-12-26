using Jagveer.Platform.Runtime.Keys;
using Jagveer.Platform.Runtime.Workspaces;
using Microsoft.EntityFrameworkCore;

namespace Jagveer.Platform.Runtime.Accounts;

/// <summary>A person who deleted their account. The row stays, so that a token from before never lets them in again.</summary>
public sealed class DeletedAccount
{
    public required string Subject { get; init; }

    /// <summary>The newest event about them.</summary>
    public long EventId { get; set; }

    public DateTimeOffset DeletedAt { get; init; }

    public DateTimeOffset RecordedAt { get; init; }

    /// <summary>When everything the app kept about them was gone.</summary>
    public DateTimeOffset? ErasedAt { get; set; }
}

/// <summary>How far the app has read one of Accounts' lists, or sent its summaries.</summary>
public sealed class FeedCursor
{
    public required string Feed { get; init; }

    public long Position { get; set; }
}

/// <summary>Usage that happened and that Accounts hasn't confirmed as charged.</summary>
public sealed class UsageSettlement
{
    public required string ReservationId { get; init; }

    public decimal Quantity { get; init; }

    /// <summary>When to send it again.</summary>
    public DateTimeOffset DueAt { get; set; }
}

/// <summary>
/// An address that a workspace has, or had before its handle changed: <c>studio</c> in <c>/w/studio</c>.
/// Accounts gives it to another only after an operator freed it.
/// </summary>
internal sealed class WorkspaceAddress
{
    public required string Slug { get; init; }

    /// <summary>The workspace's ID in Accounts.</summary>
    public required string WorkspaceId { get; init; }

    /// <summary>Of the newest list that had this address. The highest one of a workspace is its address now.</summary>
    public required long Revision { get; init; }

    /// <summary>Whose Personal workspace it is, so that their handle goes when they delete their account. Null for a Team's.</summary>
    public string? Subject { get; init; }
}

/// <summary>When a plan of one of someone's workspaces ends. Nobody has to open the app for it to hear what comes after.</summary>
internal sealed class PlanEnd
{
    public required string Subject { get; init; }

    public required DateTimeOffset At { get; init; }
}

public static class AccountTables
{
    /// <summary>
    /// The six tables behind <see cref="AccountsSetup.AddAccounts{TContext}"/>. Call it in <c>OnModelCreating</c> of the
    /// context named there, and add a migration.
    /// </summary>
    public static ModelBuilder AddAccountTables(this ModelBuilder model)
    {
        model.Entity<DeletedAccount>(table =>
        {
            table.ToTable("DeletedAccounts");
            table.HasKey(x => x.Subject);
            table.Property(x => x.Subject).HasMaxLength(255);
            table.HasIndex(x => x.RecordedAt).HasFilter("\"ErasedAt\" IS NULL");
        });
        model.Entity<FeedCursor>(table =>
        {
            table.ToTable("FeedCursors");
            table.HasKey(x => x.Feed);
            table.Property(x => x.Feed).HasMaxLength(40);
            table.Property(x => x.Position).IsConcurrencyToken();
        });
        model.Entity<UsageSettlement>(table =>
        {
            table.ToTable("UsageSettlements");
            table.HasKey(x => x.ReservationId);
            table.Property(x => x.ReservationId).HasMaxLength(64);
            table.Property(x => x.Quantity).HasPrecision(28, 9);
            table.HasIndex(x => x.DueAt);
        });
        model.Entity<WorkspaceAddress>(table =>
        {
            table.ToTable("WorkspaceAddresses");
            table.HasKey(x => x.Slug);
            table.Property(x => x.Slug).HasMaxLength(40);
            table.Property(x => x.WorkspaceId).HasMaxLength(WorkspaceClaims.MaxExternalIdLength);
            table.Property(x => x.Subject).HasMaxLength(255);
            table.HasIndex(x => x.WorkspaceId);
            table.HasIndex(x => x.Subject);
        });
        model.Entity<PlanEnd>(table =>
        {
            table.ToTable("PlanEnds");
            table.HasKey(x => x.Subject);
            table.Property(x => x.Subject).HasMaxLength(255);
            table.HasIndex(x => x.At);
        });
        model.Entity<ApiKey>(table =>
        {
            table.ToTable("AgentKeys");
            table.HasKey(x => x.Id);
            table.Property(x => x.Id).ValueGeneratedNever();
            table.Property(x => x.Subject).HasMaxLength(255);
            table.Property(x => x.WorkspaceId).HasMaxLength(WorkspaceClaims.MaxExternalIdLength);
            // Characters as people count them: an emoji can have several.
            table.Property(x => x.Name).HasColumnType("text");
            table.Property(x => x.Prefix).HasMaxLength(40);
            table.Property(x => x.Hash).HasMaxLength(64);
            table.HasIndex(x => x.Hash).IsUnique();
            table.HasIndex(x => new { x.WorkspaceId, x.Subject });
            table.HasIndex(x => x.Subject);
            table.HasIndex(x => x.ExpiresAt);
        });
        return model;
    }
}
