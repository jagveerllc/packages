using Microsoft.EntityFrameworkCore;

namespace Jagveer.Platform.Runtime.OutsideAccounts;

/// <summary>
/// An account at another service that the app may use for a workspace: who it is there, and its tokens, encrypted. Only
/// <see cref="IOutsideAccounts"/> reads and writes the tokens. Everything else is for people to see.
/// </summary>
public sealed class OutsideAccount
{
    public Guid Id { get; init; } = Guid.NewGuid();

    /// <summary>What it belongs to in the app: a workspace, or one project or product in it.</summary>
    public required Guid OwnerId { get; init; }

    /// <summary>The service, such as <c>slack</c>.</summary>
    public required string Provider { get; init; }

    /// <summary>The account's ID at the service.</summary>
    public string ExternalId { get; internal set; } = "";

    /// <summary>What the service calls it. Never an email address of somebody who didn't connect it.</summary>
    public string Name { get; internal set; } = "";

    /// <summary>What else the app keeps about it, as JSON. Never a secret.</summary>
    public string? Details { get; internal set; }

    /// <summary>What the service allowed, separated by spaces.</summary>
    public string? Scopes { get; internal set; }

    /// <summary>Someone signed in at the service. Otherwise they pasted a key, or the account needs none.</summary>
    public bool SignedIn { get; internal set; }

    public Guid ConnectedBy { get; internal set; }

    public DateTimeOffset ConnectedAt { get; internal set; }

    /// <summary>When the token it has now stops working. Null when it doesn't, or when the service doesn't say.</summary>
    public DateTimeOffset? ExpiresAt { get; internal set; }

    /// <summary>When the service stopped accepting it. Someone has to connect it again.</summary>
    public DateTimeOffset? RefusedAt { get; set; }

    internal string? Token { get; set; }

    internal string? RefreshToken { get; set; }

    internal DateTimeOffset? RefreshedAt { get; set; }

    /// <summary>Until then, the process that wrote this is getting a new token.</summary>
    internal DateTimeOffset? RefreshingUntil { get; set; }

    /// <summary>Whether the app can use it, or someone has to connect it again.</summary>
    public bool Works(DateTimeOffset now) => RefusedAt is null && (ExpiresAt is null || ExpiresAt > now || RefreshToken is not null);
}

public static class OutsideAccountTable
{
    /// <summary>
    /// The table behind <see cref="OutsideAccountSetup.AddOutsideAccounts{TContext}"/>. Call it in <c>OnModelCreating</c> of
    /// the context named there, and add a migration.
    /// </summary>
    public static ModelBuilder AddOutsideAccountTable(this ModelBuilder model) => model.Entity<OutsideAccount>(table =>
    {
        table.ToTable("OutsideAccounts");
        table.HasKey(x => x.Id);
        table.Property(x => x.Id).ValueGeneratedNever();
        table.Property(x => x.Provider).HasMaxLength(40);
        table.Property(x => x.ExternalId).HasMaxLength(200);
        table.Property(x => x.Name).HasMaxLength(200);
        table.Property(x => x.Scopes).HasMaxLength(2000);
        table.Property(x => x.Token);
        table.Property(x => x.RefreshToken);
        table.Property(x => x.RefreshedAt);
        table.Property(x => x.RefreshingUntil);
        table.HasIndex(x => new { x.OwnerId, x.Provider, x.ExternalId }).IsUnique();
        table.HasIndex(x => new { x.Provider, x.ExternalId });
    });
}
