using System.Buffers.Text;
using System.Text;
using Jagveer.Platform.Contracts;
using Jagveer.Platform.Contracts.Problems;
using Jagveer.Platform.Runtime.Database;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;

namespace Jagveer.Platform.Runtime.Tests;

/// <summary>Pages of a list, on the database that every app has.</summary>
public sealed class ListOrderTests
{
    private sealed class Chore
    {
        public Guid Id { get; init; } = Guid.NewGuid();
        public required string Title { get; init; }
        public DateTimeOffset? DueAt { get; init; }
        public DateTime MadeAt { get; init; }
        public int Score { get; init; }
    }

    private sealed class Chores(DbContextOptions<Chores> options) : DbContext(options)
    {
        protected override void OnModelCreating(ModelBuilder modelBuilder) => modelBuilder.Entity<Chore>();
    }

    private static readonly DateTimeOffset Start = new(2026, 5, 4, 9, 0, 0, TimeSpan.Zero);

    private static readonly ListOrder<Chore> ByDate = ListOrder<Chore>.By(x => x.DueAt ?? DateTimeOffset.MaxValue).ThenByDescending(x => x.Score);

    private static readonly ListOrder<Chore> Newest = ListOrder<Chore>.ByDescending(x => x.MadeAt).ThenByDescending(x => x.Id);

    private static readonly ListOrder<Chore> ByTitle = ListOrder<Chore>.By(x => x.Title).ThenBy(x => x.Id);

    [PostgresFact]
    public async Task APageGoesOnWhereTheLastOneEndedWhateverChangedMeanwhile()
    {
        await using var database = new PostgresDatabase();
        await using var db = await OpenAsync(database, [1, 2, 2, 3, 0, 0, 0]);
        var first = await ByDate.PageAsync(db.Set<Chore>(), null, 2, default);
        Assert.Equal(["Task 0", "Task 1"], first.Items.Select(x => x.Title));
        // The first is gone, and a new one is due before all others.
        await db.Set<Chore>().Where(x => x.Title == "Task 0").ExecuteDeleteAsync();
        db.Add(new Chore { Title = "Urgent", DueAt = Start });
        await db.SaveChangesAsync();
        Assert.Equal(["Task 2", "Task 3", "Task 4", "Task 5", "Task 6"], (await RestAsync(db, ByDate, first.NextCursor)).Select(x => x.Title));
    }

    [PostgresFact]
    public async Task EveryKindOfKeyHasACursorAndAWrongOneIsRefused()
    {
        await using var database = new PostgresDatabase();
        await using var db = await OpenAsync(database, [1, 1, 1, 0, 0]);
        foreach (var order in new[] { ByDate, Newest, ByTitle })
        {
            var whole = await order.PageAsync(db.Set<Chore>(), null, null, default);
            Assert.Equal((5, null), (whole.Items.Count, whole.NextCursor));
            Assert.Equal(whole.Items, await RestAsync(db, order, null, 1));
            foreach (var wrong in new[] { "no-cursor", "W10", Cursor("[1]"), Cursor("[null,null]"), Cursor("{}"), Cursor("""["\u0000","\u0000"]""") })
                Assert.Equal(400, (await Assert.ThrowsAsync<RuleException>(() => order.PageAsync(db.Set<Chore>(), wrong, 1, default))).Status);
        }
        // Times that no list of ours writes.
        foreach (var time in new[] { "2026-01-01T00:00:00", "2026-01-01T00:00:00+02:00" })
            Assert.Empty((await Newest.PageAsync(db.Set<Chore>(), Cursor($"""["{time}","{Guid.Empty}"]"""), 1, default)).Items);
    }

    [PostgresFact]
    public async Task ThereIsAlwaysOneItemAndNeverMoreThanAHundred()
    {
        await using var database = new PostgresDatabase();
        await using var db = await OpenAsync(database, new int[101]);
        foreach (var (asked, given) in new (int?, int)[] { (null, 50), (0, 1), (-5, 1), (7, 7), (100, 100), (5000, 100) })
            Assert.Equal(given, (await Newest.PageAsync(db.Set<Chore>(), null, asked, default)).Items.Count);
    }

    [PostgresFact]
    public async Task AViewIsAllThatTheDatabaseSends()
    {
        await using var database = new PostgresDatabase();
        await using var db = await OpenAsync(database, [1, 2, 3]);
        var sent = new List<string>();
        await using var watched = new Chores(new DbContextOptionsBuilder<Chores>().UseNpgsql(database.Connection)
            .LogTo(sent.Add, [RelationalEventId.CommandExecuted]).Options);
        var page = await ByDate.PageAsync(watched.Set<Chore>(), x => new Due(x.Title, x.DueAt!.Value.AddDays(1)), null, 2, default);
        Assert.Equal([new Due("Task 0", Start.AddDays(2)), new Due("Task 1", Start.AddDays(3))], page.Items);
        Assert.DoesNotContain("MadeAt", Assert.Single(sent));
        Assert.Equal("Task 2", Assert.Single((await ByDate.PageAsync(watched.Set<Chore>(), x => new Due(x.Title, x.DueAt!.Value), page.NextCursor, 2, default)).Items).Title);
    }

    private sealed record Due(string Title, DateTimeOffset At);

    [Fact]
    public void AViewKeepsThePlace()
    {
        var page = new ListPage<int>([1, 2], "next");
        Assert.Equal(("1, 2", "next"), (string.Join(", ", page.Select(x => $"{x}").Items), page.Select(x => x).NextCursor));
        Assert.Equal(("a", "next"), (page.With(["a"]).Items[0], page.With(["a"]).NextCursor));
    }

    private static async Task<Chores> OpenAsync(PostgresDatabase database, int[] dueInDays)
    {
        var db = new Chores(new DbContextOptionsBuilder<Chores>().UseNpgsql(database.Connection).Options);
        await db.Database.EnsureCreatedAsync();
        db.AddRange(dueInDays.Select((day, i) => new Chore
        {
            Title = $"Task {i}", Score = -i, DueAt = day == 0 ? null : Start.AddDays(day),
            // Two at a time are as old as each other.
            MadeAt = Start.UtcDateTime.AddMinutes(i / 2)
        }));
        await db.SaveChangesAsync();
        db.ChangeTracker.Clear();
        return db;
    }

    private static async Task<List<Chore>> RestAsync(Chores db, ListOrder<Chore> order, string? cursor, int limit = 2)
    {
        var rest = new List<Chore>();
        do
        {
            var page = await order.PageAsync(db.Set<Chore>(), cursor, limit, default);
            rest.AddRange(page.Items);
            cursor = page.NextCursor;
        } while (cursor is not null);
        return rest;
    }

    private static string Cursor(string json) => Base64Url.EncodeToString(Encoding.UTF8.GetBytes(json));
}
