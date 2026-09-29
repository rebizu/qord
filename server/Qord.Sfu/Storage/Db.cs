using System.Data.Common;
using Microsoft.Data.Sqlite;
using MySqlConnector;
using Npgsql;

namespace Qord.Sfu.Storage;

/// <summary>Provider-neutral connection source (storage-providers_20260929).
/// One instance per database is composed in Program.cs and shared by every
/// store; connections are opened per operation and disposed by the caller —
/// the house pattern that keeps concurrent sessions off one connection.
/// QordDb is the SQLite implementation; server providers add their own.</summary>
public interface IDbConnectionFactory
{
    /// <summary>Opens a fresh connection; dispose when done.</summary>
    DbConnection Open();
}

/// <summary>A storage constraint conflict (UNIQUE/PK) surfaced at a store
/// seam. Store methods whose unique constraints are raced deliberately
/// (claim, session mint, identity link, bot mint, clip share mint) throw
/// this neutral type; callers answer with ERRs or bounded retries, never
/// socket aborts (track-1 storage-conflict rule). The provider exception
/// stays attached as the inner exception.</summary>
public sealed class StorageConflictException : Exception
{
    public StorageConflictException(string message, Exception innerException)
        : base(message, innerException)
    {
    }
}

/// <summary>The one place provider exception shapes are known. Store code
/// throws the neutral <see cref="StorageConflictException"/> and session-level
/// safety nets ask here, so no other file references a provider package.
/// Postgres/MySQL arms land with their providers (storage-providers_20260929
/// phases 3–4).</summary>
public static class StorageConflicts
{
    /// <summary>True for any provider storage fault — the session-level
    /// safety net answers ERR and keeps the socket, exactly as the old
    /// SqliteException catch did.</summary>
    public static bool IsStorageError(Exception e) =>
        e is SqliteException or NpgsqlException or MySqlException;

    /// <summary>True specifically for a UNIQUE/PK constraint violation
    /// (SQLite: SQLITE_CONSTRAINT, code 19; Postgres: unique_violation,
    /// 23505; MySQL: ER_DUP_ENTRY, 1062).</summary>
    public static bool IsUniqueConstraint(Exception e) => e switch
    {
        SqliteException { SqliteErrorCode: 19 } => true,
        PostgresException { SqlState: "23505" } => true,
        MySqlException { Number: 1062 } => true,
        _ => false,
    };

    /// <summary>Wraps a constraint violation into the neutral exception;
    /// non-conflict faults propagate untouched.</summary>
    public static StorageConflictException Conflict(Exception e) =>
        new("storage constraint conflict", e);
}
