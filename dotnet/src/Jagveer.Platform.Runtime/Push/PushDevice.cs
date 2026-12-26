using Jagveer.Platform.Runtime.Outbound;
using Microsoft.EntityFrameworkCore;

namespace Jagveer.Platform.Runtime.Push;

/// <summary>A browser on a device where somebody wants to hear at once. The notifications page adds and removes it.</summary>
internal sealed class PushDevice
{
    public Guid Id { get; init; } = Guid.NewGuid();

    /// <summary>The person's ID in Accounts.</summary>
    public required string Subject { get; set; }

    /// <summary>Of the address, which is the browser's own.</summary>
    public required string AddressHash { get; init; }

    /// <summary>The <see cref="PushSubscription"/>, encrypted: whoever has it can write to the device.</summary>
    public required string Subscription { get; set; }

    /// <summary>When the person last opened the app there.</summary>
    public required DateTimeOffset ChangedAt { get; set; }
}

/// <summary>An entry on its way to one device.</summary>
internal sealed class PushPost : OutgoingPost;

public static class PushTables
{
    /// <summary>
    /// The tables behind <see cref="PushSetup.AddPush{TContext}"/>. Call it in <c>OnModelCreating</c> of the context named
    /// there, and add a migration.
    /// </summary>
    public static ModelBuilder AddPushTables(this ModelBuilder model) => model
        .Entity<PushDevice>(table =>
        {
            table.ToTable("PushDevices");
            table.HasKey(x => x.Id);
            table.Property(x => x.Id).ValueGeneratedNever();
            table.Property(x => x.Subject).HasMaxLength(255);
            table.Property(x => x.AddressHash).HasMaxLength(64);
            table.HasIndex(x => x.AddressHash).IsUnique();
            table.HasIndex(x => x.Subject);
        })
        .Entity<PushPost>(table =>
        {
            table.ToTable("PushPosts");
            table.AddPostColumns("DeviceId");
            table.HasOne<PushDevice>().WithMany().HasForeignKey(x => x.ReceiverId).OnDelete(DeleteBehavior.Cascade);
        });
}
