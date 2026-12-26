using Jagveer.Platform.Runtime.Hosting;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;

namespace Jagveer.Platform.Runtime.Outbound;

/// <summary>Something on its way to a receiver. It is written with the change it is about, so neither is there without the other.</summary>
internal abstract class OutgoingPost
{
    /// <summary>The same for each try, so that a receiver can tell that it has it already.</summary>
    public Guid Id { get; init; } = Guid.NewGuid();

    public required Guid ReceiverId { get; init; }

    /// <summary>What it says, as JSON.</summary>
    public required string Message { get; init; }

    public required DateTimeOffset CreatedAt { get; init; }

    /// <summary>When it is tried next. Null once it went through or was given up.</summary>
    public DateTimeOffset? SendAfter { get; set; }

    public int Attempts { get; set; }

    /// <summary>After a try that failed: waits for the next one, or gives up after the last.</summary>
    /// <param name="waits">How long to wait after each try.</param>
    /// <param name="asked">How long the receiver asks to wait.</param>
    public void TryLater(DateTimeOffset now, TimeSpan[] waits, TimeSpan? asked)
    {
        if (Attempts > waits.Length)
        {
            SendAfter = null;
            return;
        }
        var wait = waits[Math.Max(Attempts, 1) - 1];
        SendAfter = now + (asked > wait ? asked < waits[^1] ? asked.Value : waits[^1] : wait);
    }
}

internal static class OutgoingText
{
    /// <summary>One line of a name or a text that somebody wrote, cut to a length.</summary>
    public static string Line(string text, int max)
    {
        var line = string.Join(' ', text.Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries));
        if (line.Length <= max) return line;
        // Not in the middle of an emoji.
        return line[..(char.IsHighSurrogate(line[max - 2]) ? max - 2 : max - 1)] + "…";
    }
}

internal static class OutgoingPosts
{
    /// <summary>What the tables of all posts have. Each names the receiver's column itself.</summary>
    public static void AddPostColumns<TPost>(this EntityTypeBuilder<TPost> table, string receiver) where TPost : OutgoingPost
    {
        table.HasKey(x => x.Id);
        table.Property(x => x.Id).ValueGeneratedNever();
        table.Property(x => x.ReceiverId).HasColumnName(receiver);
        table.HasIndex(x => new { x.ReceiverId, x.CreatedAt });
        table.HasIndex(x => x.SendAfter);
    }
}

/// <summary>
/// Sends the posts that are due. Every replica may run it: a post belongs to the one that marked it first, and is tried again
/// when that one stopped in the middle. Receivers can get a post twice then, with the same ID.
/// </summary>
internal abstract class PostWorker<TContext, TPost>(IServiceScopeFactory scopes, TimeProvider clock, ILogger logger) : BackgroundService
    where TContext : DbContext where TPost : OutgoingPost
{
    private const int ReceiversAtOnce = 8;

    private readonly FailedTries _tries = new(clock, logger);

    /// <summary>One slow receiver doesn't make the others wait longer than this for the next round.</summary>
    private static readonly TimeSpan AtATime = TimeSpan.FromSeconds(30);

    private static readonly TimeSpan Pause = TimeSpan.FromSeconds(5);

    /// <summary>More than any kind of post is tried. For one that fails each time in a way nobody expected.</summary>
    internal const int MostAttempts = 10;

    /// <summary>Longer than a request may take.</summary>
    internal static readonly TimeSpan Mine = TimeSpan.FromMinutes(1);

    /// <summary>
    /// Sends one post, and saves what came of it. False: the receiver takes none now, and the others would have to wait for the
    /// same silence.
    /// </summary>
    protected abstract Task<bool> SendAsync(IServiceProvider services, TContext db, TPost post, CancellationToken ct);

    /// <summary>Removes the receivers that are not wanted any more, at the start of each round.</summary>
    protected virtual Task ForgetAsync(TContext db, DateTimeOffset now, CancellationToken ct) => Task.CompletedTask;

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        using var timer = new PeriodicTimer(Pause, clock);
        do
        {
            try
            {
                await RunAsync(stoppingToken);
                _tries.Worked("send posts");
            }
            catch (Exception ex) when (!stoppingToken.IsCancellationRequested)
            {
                _tries.Failed("send posts", ex);
            }
        } while (await timer.WaitForNextTickAsync(stoppingToken));
    }

    internal async Task RunAsync(CancellationToken ct)
    {
        List<Guid> due;
        await using (var scope = scopes.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<TContext>();
            var (posts, now) = (db.Set<TPost>(), clock.GetUtcNow());
            await ForgetAsync(db, now, ct);
            due = await posts.Where(x => x.SendAfter <= now).Select(x => x.ReceiverId).Distinct().ToListAsync(ct);
            // They were only kept to count the posts of an hour.
            var hourAgo = now.AddHours(-1);
            await posts.Where(x => x.SendAfter == null && x.CreatedAt < hourAgo).ExecuteDeleteAsync(ct);
        }
        await Parallel.ForEachAsync(due, new ParallelOptions { MaxDegreeOfParallelism = ReceiversAtOnce, CancellationToken = ct }, async (receiver, stop) =>
        {
            try
            {
                await SendAllAsync(receiver, stop);
            }
            catch (DbUpdateConcurrencyException)
            {
                // Somebody removed or changed the receiver meanwhile.
            }
            catch (Exception ex) when (!stop.IsCancellationRequested)
            {
                logger.LogError(ex, "Couldn't send a post to {Receiver}. It is tried again shortly", receiver);
            }
        });
    }

    private async Task SendAllAsync(Guid receiver, CancellationToken ct)
    {
        for (var stopAt = clock.GetUtcNow() + AtATime; clock.GetUtcNow() < stopAt;)
        {
            await using var scope = scopes.CreateAsyncScope();
            var db = scope.ServiceProvider.GetRequiredService<TContext>();
            var now = clock.GetUtcNow();
            var post = await db.Set<TPost>().Where(x => x.ReceiverId == receiver && x.SendAfter <= now).OrderBy(x => x.CreatedAt).ThenBy(x => x.Id)
                .FirstOrDefaultAsync(ct);
            if (post is null) return;
            var (seen, attempt) = (post.SendAfter, post.Attempts + 1);
            var until = attempt < MostAttempts ? now + Mine : (DateTimeOffset?)null;
            if (await db.Set<TPost>().Where(x => x.Id == post.Id && x.SendAfter == seen)
                    .ExecuteUpdateAsync(set => set.SetProperty(x => x.SendAfter, until).SetProperty(x => x.Attempts, attempt), ct) == 0) return;
            await db.Entry(post).ReloadAsync(ct);
            if (!await SendAsync(scope.ServiceProvider, db, post, ct)) return;
        }
    }
}
