using Jagveer.Platform.Contracts.Accounts;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace Jagveer.Platform.Runtime.Email;

/// <summary>Writes a person's regular summary of what is new in the app.</summary>
public interface IDigestWriter
{
    /// <summary>
    /// What is new for this person, or null when nothing is or the app doesn't know them. Show only what they may see now,
    /// as for a request of theirs. It can be asked twice.
    /// </summary>
    Task<Digest?> WriteAsync(string sub, DigestWindow window, CancellationToken ct);
}

/// <summary>What a summary covers: from <paramref name="From"/> up to, but not including, <paramref name="To"/>.</summary>
/// <param name="Period">How often the person wants one. After a pause of the worker, a window can be twice as long.</param>
public sealed record DigestWindow(DigestPeriod Period, DateTimeOffset From, DateTimeOffset To);

/// <summary>The content of a summary, with the limits of an <see cref="AppEmail"/>.</summary>
public sealed record Digest(string Subject)
{
    public string? Intro { get; init; }

    public IReadOnlyList<EmailItem> Items { get; init; } = [];

    public EmailAction? Action { get; init; }
}

public static class DigestSetup
{
    /// <summary>
    /// Sends summaries to the people who asked for them in Accounts, every morning (10:00 UTC) or every Monday. After
    /// <c>AddAccounts</c>, in the process that runs <c>AddAccountsWorker</c>.
    /// </summary>
    /// <typeparam name="TContext">The context that has <c>AddAccountTables</c> in its model.</typeparam>
    public static IServiceCollection AddDigests<TContext, TWriter>(this IServiceCollection services)
        where TContext : DbContext where TWriter : class, IDigestWriter =>
        services.AddScoped<IDigestWriter, TWriter>().AddHostedService<DigestWorker<TContext>>();
}
