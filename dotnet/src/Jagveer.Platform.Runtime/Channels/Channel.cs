using Jagveer.Platform.Runtime.Outbound;
using Microsoft.EntityFrameworkCore;

namespace Jagveer.Platform.Runtime.Channels;

/// <summary>
/// Where what happens to one thing in the app is posted: a chat of Slack or Teams, or somebody's own server. People set it
/// up on <c>&lt;app-channel-card&gt;</c>. The app only reads the rows.
/// </summary>
public sealed class Channel
{
    public Guid Id { get; init; } = Guid.NewGuid();

    /// <summary>What it belongs to in the app: a workspace, a project, an agent. Each has one at most.</summary>
    public required Guid OwnerId { get; init; }

    /// <summary><c>slack</c>, <c>teams</c> or <c>signed</c>.</summary>
    public string Format { get; internal set; } = "";

    /// <summary>What people see of the address: its host and its last four characters. Whoever has all of it can post there.</summary>
    public string AddressHint { get; internal set; } = "";

    /// <summary>Which of the owner's events are posted.</summary>
    public string[] Events { get; internal set; } = [];

    public bool Enabled { get; internal set; }

    public DateTimeOffset ChangedAt { get; internal set; }

    public DateTimeOffset? LastPostedAt { get; internal set; }

    public DateTimeOffset? LastFailedAt { get; internal set; }

    /// <summary>What went wrong last, until a post goes through.</summary>
    public string? LastError { get; internal set; }

    internal string Address { get; set; } = "";

    /// <summary>What signed posts are signed with.</summary>
    internal string Secret { get; set; } = "";
}

/// <summary>A <see cref="ChannelMessage"/> on its way.</summary>
internal sealed class ChannelPost : OutgoingPost;

public static class ChannelTables
{
    /// <summary>
    /// The tables behind <see cref="ChannelSetup.AddChannels{TContext}"/>. Call it in <c>OnModelCreating</c> of the context
    /// named there, and add a migration.
    /// </summary>
    public static ModelBuilder AddChannelTables(this ModelBuilder model) => model
        .Entity<Channel>(table =>
        {
            table.ToTable("Channels");
            table.HasKey(x => x.Id);
            table.Property(x => x.Id).ValueGeneratedNever();
            table.Property(x => x.Format).HasMaxLength(20);
            table.Property(x => x.AddressHint).HasMaxLength(300);
            table.Property(x => x.LastError).HasMaxLength(500);
            // What came of a post to the old address says nothing about a new one.
            table.Property(x => x.Address).IsConcurrencyToken();
            table.Property(x => x.Secret);
            table.HasIndex(x => x.OwnerId).IsUnique();
        })
        .Entity<ChannelPost>(table =>
        {
            table.ToTable("ChannelPosts");
            table.AddPostColumns("ChannelId");
            table.HasOne<Channel>().WithMany().HasForeignKey(x => x.ReceiverId).OnDelete(DeleteBehavior.Cascade);
        });
}
