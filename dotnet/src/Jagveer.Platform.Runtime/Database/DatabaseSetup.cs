using Microsoft.AspNetCore.Builder;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using Microsoft.EntityFrameworkCore.Storage;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using Npgsql;
using Npgsql.EntityFrameworkCore.PostgreSQL.Infrastructure;

namespace Jagveer.Platform.Runtime.Database;

public static class DatabaseSetup
{
    // Rewriting or indexing a large table takes minutes. Every other command keeps the 30 seconds.
    private static readonly TimeSpan MigrationTimeout = TimeSpan.FromHours(1);

    /// <summary>
    /// Adds a context on the app's PostgreSQL database, from the <c>Database</c> section. Call it once for each context, in
    /// the order in which their migrations run.
    /// </summary>
    /// <param name="postgres">What the context needs besides: a history table of its own when there are several, retries.</param>
    public static IServiceCollection AddDatabase<TContext>(
        this IServiceCollection services, IConfiguration configuration, Action<NpgsqlDbContextOptionsBuilder>? postgres = null)
        where TContext : DbContext
    {
        if (services.All(service => service.ServiceType != typeof(IValidateOptions<DatabaseOptions>)))
        {
            services.AddSingleton<IValidateOptions<DatabaseOptions>, DatabaseOptionsValidator>();
            services.AddOptions<DatabaseOptions>().Bind(configuration.GetSection(DatabaseOptions.SectionName))
                .Configure(options => options.Given = configuration.GetConnectionString("Database")).ValidateOnStart();
        }
        services.AddSingleton(new Migrated(typeof(TContext)));
        return services.AddDbContext<TContext>((provider, options) =>
            options.UseNpgsql(provider.GetRequiredService<IOptions<DatabaseOptions>>().Value.ConnectionString, postgres));
    }

    /// <summary>
    /// With <c>Database:Migrate=only</c> applies the migrations and says true: then the program ends. Call it right after the
    /// contexts are added, because the Job that runs it has the database's settings and no others.
    /// </summary>
    /// <param name="then">What comes after the migrations, such as importing bundled data. It has to be safe to run twice at once.</param>
    public static async Task<bool> MigrateOnlyAsync(
        this WebApplicationBuilder builder, Func<IServiceProvider, CancellationToken, Task>? then = null)
    {
        if (builder.Configuration.GetValue($"{DatabaseOptions.SectionName}:{nameof(DatabaseOptions.Migrate)}", MigrateMode.Startup) != MigrateMode.Only)
            return false;
        await using var app = builder.Build();
        await MigrateAsync(app, then);
        return true;
    }

    /// <summary>
    /// Checks every setting, so that a wrong one stops the start before the database changes, and applies the migrations with
    /// <c>Database:Migrate=startup</c>. Several processes may do so at once: each migration runs once.
    /// </summary>
    /// <param name="then">As in <see cref="MigrateOnlyAsync"/>.</param>
    public static async Task MigrateAtStartAsync(this WebApplication app, Func<IServiceProvider, CancellationToken, Task>? then = null)
    {
        app.Services.GetService<IStartupValidator>()?.Validate();
        if (app.Services.GetRequiredService<IOptions<DatabaseOptions>>().Value.Migrate == MigrateMode.Startup)
            await MigrateAsync(app, then);
    }

    private static async Task MigrateAsync(WebApplication app, Func<IServiceProvider, CancellationToken, Task>? then)
    {
        var ct = app.Lifetime.ApplicationStopping;
        await using var scope = app.Services.CreateAsyncScope();
        var contexts = scope.ServiceProvider.GetServices<Migrated>()
            .Select(migrated => (DbContext)scope.ServiceProvider.GetRequiredService(migrated.Context)).ToList();
        await CreateDatabaseAsync(contexts[0], ct);

        // One process at a time. EF Core's own lock is on a table that has to be there first, and it reads what is pending before
        // it has the lock. Closing this connection releases it, because it isn't of a pool.
        var options = app.Services.GetRequiredService<IOptions<DatabaseOptions>>().Value;
        await using (var connection = new NpgsqlConnection(new NpgsqlConnectionStringBuilder(options.ConnectionString) { Pooling = false }.ConnectionString))
        {
            await connection.OpenAsync(ct);
            await using (var wait = new NpgsqlCommand("select pg_advisory_lock(7001)", connection) { CommandTimeout = (int)MigrationTimeout.TotalSeconds })
                await wait.ExecuteNonQueryAsync(ct);
            foreach (var context in contexts)
            {
                // Without this, a first start logs an error: EF Core looks into the table before it makes it.
                await context.GetService<IHistoryRepository>().CreateIfNotExistsAsync(ct);
                context.Database.SetCommandTimeout(MigrationTimeout);
                await context.Database.MigrateAsync(ct);
            }
        }
        app.Logger.LogInformation("The database is up to date");
        if (then is null) return;
        await using var after = app.Services.CreateAsyncScope();
        await then(after.ServiceProvider, ct);
    }

    /// <summary>Most installations have made it before. Then this needs no right to make one.</summary>
    private static async Task CreateDatabaseAsync(DbContext context, CancellationToken ct)
    {
        var creator = context.GetService<IRelationalDatabaseCreator>();
        if (await creator.ExistsAsync(ct)) return;
        try
        {
            await creator.CreateAsync(ct);
        }
        catch (PostgresException ex) when (ex.SqlState is PostgresErrorCodes.DuplicateDatabase or PostgresErrorCodes.UniqueViolation)
        {
            // Another process was faster.
        }
    }

    private sealed record Migrated(Type Context);
}
