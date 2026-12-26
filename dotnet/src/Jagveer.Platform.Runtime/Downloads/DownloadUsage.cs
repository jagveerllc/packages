using Jagveer.Platform.Runtime.Workspaces;
using Microsoft.EntityFrameworkCore;

namespace Jagveer.Platform.Runtime.Downloads;

/// <summary>How much of a workspace's files was downloaded in a month.</summary>
public sealed class DownloadUsage
{
    /// <summary>The workspace's ID in Accounts.</summary>
    public required string WorkspaceId { get; init; }

    /// <summary>The first day of the month, in UTC.</summary>
    public DateOnly Month { get; init; }

    /// <summary>
    /// With what a running server took ahead of its next downloads (<see cref="DownloadMeter"/>), a few megabytes at the most.
    /// </summary>
    public long Bytes { get; set; }
}

/// <summary>What a workspace's files take of its plan, as the page of <c>filesPage()</c> shows it.</summary>
/// <param name="StoredBytes">All its files, which the app counts.</param>
/// <param name="DownloadedBytes">What was downloaded of them this month, in UTC.</param>
/// <param name="DownloadsResetAt">When the next month starts.</param>
public sealed record FilesUsage(long StoredBytes, long DownloadedBytes, DateTimeOffset DownloadsResetAt);

public static class DownloadTables
{
    /// <summary>
    /// The table behind <see cref="DownloadMeter"/>. Call it next to <c>AddAccountTables</c>, in the same context, and add a
    /// migration. Delete a workspace's rows with everything else of it.
    /// </summary>
    public static ModelBuilder AddDownloadTable(this ModelBuilder model) => model.Entity<DownloadUsage>(table =>
    {
        table.ToTable("DownloadUsage");
        table.HasKey(x => new { x.WorkspaceId, x.Month });
        table.Property(x => x.WorkspaceId).HasMaxLength(WorkspaceClaims.MaxExternalIdLength);
    });
}
