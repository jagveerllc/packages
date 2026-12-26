using Microsoft.Extensions.Options;
using Npgsql;

namespace Jagveer.Platform.Runtime.Database;

/// <summary>When migrations run (<c>Database:Migrate</c>).</summary>
public enum MigrateMode
{
    /// <summary>Before the server answers its first request.</summary>
    Startup,

    /// <summary>Then the process ends. For the chart's migration Job.</summary>
    Only,

    /// <summary>Never here: a Job or another process does it.</summary>
    Skip
}

/// <summary>The <c>Database</c> section: the app's PostgreSQL database.</summary>
public sealed class DatabaseOptions
{
    public const string SectionName = "Database";

    private string? _connectionString;

    public string? Host { get; set; }
    public int Port { get; set; } = 5432;
    public string? Name { get; set; }
    public string? Username { get; set; }

    /// <summary>Secret.</summary>
    public string? Password { get; set; }

    /// <summary>Empty is Npgsql's own, <c>Prefer</c>.</summary>
    public SslMode? SslMode { get; set; }

    /// <summary>The most connections one process keeps open. Empty is Npgsql's own, 100.</summary>
    public int? MaxPoolSize { get; set; }

    public MigrateMode Migrate { get; set; } = MigrateMode.Startup;

    /// <summary><c>ConnectionStrings:Database</c>, which wins over the parts.</summary>
    internal string? Given { get; set; }

    /// <summary>For a connection of the app's own, such as one that listens or holds a lock.</summary>
    /// <exception cref="InvalidOperationException">No database is set. Only what uses it finds out, so tests need none.</exception>
    public string ConnectionString => _connectionString ??= Build();

    private string Build()
    {
        NpgsqlConnectionStringBuilder parts;
        if (!string.IsNullOrWhiteSpace(Given))
            parts = new NpgsqlConnectionStringBuilder(Given);
        else if (string.IsNullOrWhiteSpace(Host))
            throw new InvalidOperationException(
                "No database is set: Database:Host, Name, Username and Password, or ConnectionStrings:Database.");
        else
        {
            parts = new NpgsqlConnectionStringBuilder { Host = Host, Port = Port, Database = Name, Username = Username, Password = Password };
            if (SslMode is { } mode) parts.SslMode = mode;
        }
        if (MaxPoolSize is { } size) parts.MaxPoolSize = size;
        return parts.ConnectionString;
    }
}

internal sealed class DatabaseOptionsValidator : IValidateOptions<DatabaseOptions>
{
    public ValidateOptionsResult Validate(string? name, DatabaseOptions options)
    {
        var errors = new List<string>();
        if (options.Port is < 1 or > 65535) errors.Add("Database:Port must be between 1 and 65535.");
        if (options.MaxPoolSize is < 1) errors.Add("Database:MaxPoolSize must be 1 or more.");
        return errors.Count == 0 ? ValidateOptionsResult.Success : ValidateOptionsResult.Fail(errors);
    }
}
