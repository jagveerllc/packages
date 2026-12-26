using Jagveer.Platform.Runtime.Database;
using Microsoft.AspNetCore.Builder;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Options;
using Npgsql;

namespace Jagveer.Platform.Runtime.Tests;

public sealed class DatabaseTests
{
    [Fact]
    public void TheConnectionComesFromThePartsOrFromOneString()
    {
        var parts = new NpgsqlConnectionStringBuilder(Options(
            ("Database:Host", "db"), ("Database:Name", "app"), ("Database:Username", "me"), ("Database:Password", "a;b='c"),
            ("Database:SslMode", "Require"), ("Database:MaxPoolSize", "4")).ConnectionString);
        Assert.Equal(("db", 5432, "app", "me", "a;b='c", SslMode.Require, 4),
            (parts.Host, parts.Port, parts.Database, parts.Username, parts.Password, parts.SslMode, parts.MaxPoolSize));

        var given = new NpgsqlConnectionStringBuilder(Options(
            ("ConnectionStrings:Database", "Host=other;Database=x"), ("Database:Host", "db"), ("Database:MaxPoolSize", "7")).ConnectionString);
        Assert.Equal(("other", "x", 7), (given.Host, given.Database, given.MaxPoolSize));

        Assert.Contains("Database:Host", Assert.Throws<InvalidOperationException>(() => Options().ConnectionString).Message);
        Assert.Contains("MaxPoolSize", Assert.Throws<OptionsValidationException>(() => Options(("Database:MaxPoolSize", "0"))).Message);
    }

    [Fact]
    public async Task AWrongSettingStopsTheStartBeforeTheDatabaseChanges()
    {
        var builder = App(("Database:Host", "nowhere.invalid"));
        builder.Services.AddOptions<Wrong>().Validate(_ => false, "Something:Else is wrong.").ValidateOnStart();
        await using var app = builder.Build();
        Assert.Contains("Something:Else", (await Assert.ThrowsAsync<OptionsValidationException>(() => app.MigrateAtStartAsync())).Message);
    }

    [Fact]
    public async Task WhoMigratesFollowsTheSetting()
    {
        // Nothing of these reaches for the database, which isn't there.
        Assert.False(await App(("Database:Host", "nowhere.invalid")).MigrateOnlyAsync());
        Assert.False(await App(("Database:Migrate", "skip")).MigrateOnlyAsync());
        await using var app = App(("Database:Migrate", "skip")).Build();
        await app.MigrateAtStartAsync((_, _) => throw new InvalidOperationException("not after skip"));
    }

    [PostgresFact]
    public async Task SeveralProcessesMigrateAtOnceAndEachMigrationRunsOnce()
    {
        await using var database = new PostgresDatabase();
        (string, string)[] settings = [("ConnectionStrings:Database", database.Connection), ("Database:MaxPoolSize", "3")];
        // The database isn't there yet. Every third is the chart's Job, which has the database's settings alone.
        var imports = 0;
        await Task.WhenAll(Enumerable.Range(0, 6).Select(async number =>
        {
            await Task.Yield();
            Task Import(IServiceProvider services, CancellationToken ct)
            {
                Assert.NotNull(services.GetRequiredService<First>());
                Interlocked.Increment(ref imports);
                return Task.CompletedTask;
            }
            if (number % 3 == 2)
            {
                Assert.True(await App([.. settings, ("Database:Migrate", "only")]).MigrateOnlyAsync(Import));
                return;
            }
            await using var app = App(settings).Build();
            await app.MigrateAtStartAsync(Import);
        }));
        Assert.Equal(6, imports);

        await using var check = new NpgsqlConnection(database.Connection);
        await check.OpenAsync();
        await using var count = new NpgsqlCommand(
            """select (select count(*) from "Steps") * 100 + (select count(*) from "__EFMigrationsHistory") * 10 + (select count(*) from "HistoryOfSecond")""", check);
        Assert.Equal(321L, await count.ExecuteScalarAsync());
    }

    private static DatabaseOptions Options(params (string Key, string Value)[] settings)
    {
        using var services = App(settings).Services.BuildServiceProvider();
        return services.GetRequiredService<IOptions<DatabaseOptions>>().Value;
    }

    private static WebApplicationBuilder App(params (string Key, string Value)[] settings)
    {
        var builder = WebApplication.CreateSlimBuilder();
        builder.Configuration.AddInMemoryCollection(settings.Select(s => KeyValuePair.Create(s.Key, (string?)s.Value)));
        builder.Services.AddDatabase<First>(builder.Configuration)
            .AddDatabase<Second>(builder.Configuration, postgres => postgres.MigrationsHistoryTable("HistoryOfSecond"));
        return builder;
    }

    private sealed class Wrong;

    internal sealed class First(DbContextOptions<First> options) : DbContext(options);

    internal sealed class Second(DbContextOptions<Second> options) : DbContext(options);

    // The second context's needs the first one's table, so the order counts.
    [DbContext(typeof(First)), Migration("20260101000000_Steps")]
    internal sealed class Steps : Migration
    {
        protected override void Up(MigrationBuilder migration) => migration.Sql("""create table "Steps" ("Name" text); insert into "Steps" values ('one')""");
    }

    [DbContext(typeof(First)), Migration("20260102000000_Another")]
    internal sealed class Another : Migration
    {
        protected override void Up(MigrationBuilder migration) => migration.Sql("""select pg_sleep(0.3); insert into "Steps" values ('two')""");
    }

    [DbContext(typeof(Second)), Migration("20260101000000_Third")]
    internal sealed class Third : Migration
    {
        protected override void Up(MigrationBuilder migration) => migration.Sql("""insert into "Steps" values ('three')""");
    }
}
