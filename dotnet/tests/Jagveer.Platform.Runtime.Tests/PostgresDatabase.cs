using Npgsql;

namespace Jagveer.Platform.Runtime.Tests;

/// <summary>A test for a real server, whose connection string is in PLATFORM_TEST_POSTGRES. CI has one.</summary>
public sealed class PostgresFact : FactAttribute
{
    public PostgresFact() => Skip = PostgresDatabase.Server is null ? "PLATFORM_TEST_POSTGRES isn't set" : null!;
}

/// <summary>The name of a database that no other test has. It is dropped in the end. Whoever uses it makes it.</summary>
internal sealed class PostgresDatabase : IAsyncDisposable
{
    public static readonly string? Server = Environment.GetEnvironmentVariable("PLATFORM_TEST_POSTGRES");

    private readonly string _name = $"platform_{Guid.NewGuid():N}";

    public string Connection => new NpgsqlConnectionStringBuilder(Server!) { Database = _name }.ConnectionString;

    public async ValueTask DisposeAsync()
    {
        NpgsqlConnection.ClearAllPools();
        await using var server = new NpgsqlConnection(Server);
        await server.OpenAsync();
        await using var drop = new NpgsqlCommand($"""drop database if exists "{_name}" with (force)""", server);
        await drop.ExecuteNonQueryAsync();
    }
}
