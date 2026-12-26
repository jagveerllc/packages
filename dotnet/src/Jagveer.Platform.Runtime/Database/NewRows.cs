using System.Data.Common;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Metadata;
using Microsoft.EntityFrameworkCore.Storage;

namespace Jagveer.Platform.Runtime.Database;

internal static class NewRows
{
    /// <summary>
    /// Adds a row at once, apart from what the context saves. False when there is one like it already: that is no error for the
    /// log, as it is with <c>SaveChangesAsync</c>, and doesn't end a transaction.
    /// </summary>
    public static async Task<bool> AddIfNewAsync<TRow>(this DbContext db, TRow row, CancellationToken ct) where TRow : class
    {
        var type = db.Model.FindEntityType(typeof(TRow)) ?? throw new InvalidOperationException($"{typeof(TRow).Name} has no table.");
        var table = StoreObjectIdentifier.Create(type, StoreObjectType.Table)!.Value;
        var (sql, entry) = (db.GetService<ISqlGenerationHelper>(), db.Entry(row));
        await using var command = db.Database.GetDbConnection().CreateCommand();
        var (columns, values) = (new List<string>(), new List<DbParameter>());
        foreach (var property in type.GetProperties())
        {
            columns.Add(sql.DelimitIdentifier(property.GetColumnName(table)!));
            values.Add(property.GetRelationalTypeMapping()
                .CreateParameter(command, $"value{values.Count}", entry.Property(property).CurrentValue, property.IsNullable));
        }
        var statement = $"INSERT INTO {sql.DelimitIdentifier(table.Name, table.Schema)} ({string.Join(", ", columns)}) " +
            $"VALUES ({string.Join(", ", values.Select((_, i) => $"{{{i}}}"))}) ON CONFLICT DO NOTHING";
        return await db.Database.ExecuteSqlRawAsync(statement, values, ct) == 1;
    }
}
