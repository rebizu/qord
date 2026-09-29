using System.Data.Common;
using Dapper;
using Microsoft.Data.Sqlite;

namespace Qord.Sfu.Storage;

/// <summary>One-way first-boot import from a SQLite database into the
/// target provider (storage-providers_20260929 Phase 5). Self-hosters
/// switching to Postgres/MySQL point QORD_IMPORT_DB at their old qord.db:
/// when the target is EMPTY, everything is copied on boot — ids preserved,
/// FK-safe order, batched per row (self-host history scale). The SQLite
/// file is opened read-only and never modified. Postgres sequences are
/// realigned after import (setval); MySQL's AUTO_INCREMENT counter
/// advances past explicit ids by itself.
/// </summary>
public static class SqliteImporter
{
    /// <summary>The real tables in FK-safe order. SQLite-only machinery
    /// (messages_fts + its triggers) is deliberately absent — server
    /// providers carry their own search structures.</summary>
    private static readonly string[] Tables =
    [
        "users", "sessions", "tokens", "invites", "bootstrap", "room_members",
        "identities", "bots", "messages", "reactions", "room_settings",
        "room_roles", "mod_actions", "recordings", "recording_sessions",
        "clips", "edits",
    ];

    /// <summary>The subset with an identity id column — the Postgres
    /// setval realignment pass. pg_get_serial_sequence errors on tables
    /// without the named column, so this list must be exact.</summary>
    private static readonly string[] IdentityIdTables =
    [
        "users", "sessions", "identities", "bots", "messages", "reactions",
        "mod_actions", "recordings", "recording_sessions", "clips", "edits",
    ];

    /// <summary>Copies every table row from <paramref name="sqlitePath"/>
    /// into <paramref name="target"/>. Throws InvalidOperationException
    /// when the target already holds rows (imports are first-boot only) or
    /// the source file is missing. Returns the row count copied.</summary>
    public static long Import(IDbConnectionFactory target, string sqlitePath)
    {
        if (!File.Exists(sqlitePath))
            throw new InvalidOperationException($"QORD_IMPORT_DB: source not found: {sqlitePath}");

        using var source = new SqliteConnection(
            new SqliteConnectionStringBuilder { DataSource = sqlitePath, Mode = SqliteOpenMode.ReadOnly }.ToString());
        source.Open();

        using var connection = target.Open();
        EnsureTargetEmpty(connection);
        var types = TargetColumnTypes(connection);

        long total = 0;
        foreach (var table in Tables)
        {
            var rows = source.Query($"SELECT * FROM {table}").Cast<IDictionary<string, object?>>().ToList();
            foreach (var row in rows)
            {
                var columns = string.Join(", ", row.Keys);
                var parameters = string.Join(", ", row.Keys.Select(k => "@" + k));
                var dp = new DynamicParameters();
                foreach (var (key, value) in row)
                    dp.Add(key, Coerce(value, types.GetValueOrDefault((table, key))));
                connection.Execute($"INSERT INTO {table} ({columns}) VALUES ({parameters})", dp);
            }
            total += rows.Count;
        }

        // Postgres sequences don't advance past explicit ids — align them.
        // MySQL's AUTO_INCREMENT counter self-advances; sqlite targets need
        // nothing. One probe decides the dialect, then a null-guarded setval
        // per table (plain tables without an identity return NULL and skip).
        var postgres = false;
        try
        {
            connection.Execute("SELECT pg_get_serial_sequence('users', 'id')");
            postgres = true;
        }
        catch (Exception)
        {
            // Not Postgres — nothing to realign.
        }
        if (postgres)
        {
            foreach (var table in IdentityIdTables)
            {
                connection.Execute($"""
                    SELECT CASE
                        WHEN pg_get_serial_sequence('{table}', 'id') IS NOT NULL
                        THEN setval(pg_get_serial_sequence('{table}', 'id'),
                                    GREATEST((SELECT COALESCE(MAX(id), 1) FROM {table}), 1))
                        ELSE 0 END
                    """);
            }
        }
        return total;
    }

    private static void EnsureTargetEmpty(DbConnection connection)
    {
        foreach (var table in new[] { "users", "messages", "sessions", "invites", "clips" })
        {
            var count = connection.ExecuteScalar<long>($"SELECT COUNT(*) FROM {table}");
            if (count > 0)
                throw new InvalidOperationException(
                    $"QORD_IMPORT_DB: target {table} table is not empty ({count} rows) — imports are first-boot only");
        }
    }

    /// <summary>Target column data types, so SQLite's typeless values
    /// (everything INTEGER/TEXT) coerce to what the server provider
    /// expects — INTEGER columns take ints, bigints take longs.</summary>
    private static Dictionary<(string Table, string Column), string> TargetColumnTypes(DbConnection connection)
    {
        var types = new Dictionary<(string, string), string>();
        try
        {
            FillTypes(connection,
                "SELECT table_name AS TableName, column_name AS ColumnName, data_type AS DataType FROM information_schema.columns WHERE table_schema = 'public'",
                types);
        }
        catch (Exception)
        {
            try
            {
                FillTypes(connection,
                    "SELECT table_name AS TableName, column_name AS ColumnName, data_type AS DataType FROM information_schema.columns WHERE table_schema = DATABASE()",
                    types);
            }
            catch (Exception)
            {
                // SQLite target (or unknown): no type map — values pass
                // through untyped, which SQLite accepts natively.
            }
        }
        return types;
    }

    private static void FillTypes(DbConnection connection, string sql,
        Dictionary<(string, string), string> types)
    {
        foreach (var row in connection.Query(sql))
            types[((string)row.TableName, (string)row.ColumnName)] = (string)row.DataType;
    }

    /// <summary>SQLite values arrive as long/string/long-null; narrow them
    /// to the target column's declared type.</summary>
    private static object? Coerce(object? value, string? dataType)
    {
        if (value is null)
            return null;
        return dataType switch
        {
            "integer" or "smallint" => Convert.ToInt32(value),
            "bigint" => Convert.ToInt64(value),
            _ => value, // text/varchar and everything else passes through
        };
    }

}
