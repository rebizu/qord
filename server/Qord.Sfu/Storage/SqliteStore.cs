using Dapper;
using Microsoft.Data.Sqlite;
using Qord.Sfu.Auth;

namespace Qord.Sfu.Storage;

/// <summary>
/// Shared SQLite plumbing: schema bootstrap plus a connection factory. A
/// connection is opened per operation (pooled by Microsoft.Data.Sqlite) so
/// concurrent sessions never share one connection — Microsoft.Data.Sqlite
/// does not allow overlapping commands on a single connection. All server
/// data access goes through Dapper (owner decision 2026-09-21).
/// </summary>
public sealed class QordDb
{
    public const string Schema = """
        CREATE TABLE IF NOT EXISTS messages (
            id      INTEGER PRIMARY KEY AUTOINCREMENT,
            room    TEXT    NOT NULL,
            sender  TEXT    NOT NULL,
            text    TEXT    NOT NULL,
            ts_ms   INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_messages_room ON messages(room, id);

        CREATE TABLE IF NOT EXISTS tokens (
            token      TEXT    PRIMARY KEY,
            room       TEXT    NOT NULL,
            created_ms INTEGER NOT NULL
        );
        """;

    private readonly string _connectionString;

    public QordDb(string path)
    {
        _connectionString = new SqliteConnectionStringBuilder { DataSource = path }.ToString();
        using var connection = OpenConnection();
        connection.Execute(Schema);
    }

    /// <summary>Opens a fresh (pooled) connection; dispose when done.</summary>
    public SqliteConnection OpenConnection()
    {
        var connection = new SqliteConnection(_connectionString);
        connection.Open();
        return connection;
    }
}

/// <summary>Dapper-backed chat persistence.</summary>
public sealed class SqliteChatStore : IChatStore
{
    private readonly QordDb _db;

    public SqliteChatStore(string dbPath) => _db = new QordDb(dbPath);

    public SqliteChatStore(QordDb db) => _db = db;

    public async Task AppendAsync(string room, string sender, string text, long tsMs)
    {
        using var connection = _db.OpenConnection();
        await connection.ExecuteAsync(
            "INSERT INTO messages (room, sender, text, ts_ms) VALUES (@room, @sender, @text, @tsMs)",
            new { room, sender, text, tsMs });
    }

    public async Task<IReadOnlyList<ChatMessage>> RecentAsync(string room, int limit)
    {
        using var connection = _db.OpenConnection();
        // Newest N by id, then flipped to replay order (oldest first).
        var rows = await connection.QueryAsync<ChatMessage>(
            """
            SELECT sender AS Sender, text AS Text, ts_ms AS TsMs
            FROM (SELECT id, sender, text, ts_ms
                  FROM messages WHERE room = @room
                  ORDER BY id DESC LIMIT @limit)
            ORDER BY id
            """,
            new { room, limit });
        return rows.ToList();
    }
}

/// <summary>Dapper-backed room-token persistence (auth v1: tokens-only).</summary>
public sealed class SqliteTokenStore : ITokenStore
{
    private readonly QordDb _db;

    public SqliteTokenStore(string dbPath) => _db = new QordDb(dbPath);

    public SqliteTokenStore(QordDb db) => _db = db;

    public string Mint(string room)
    {
        var token = $"tok_{Guid.NewGuid():N}";
        using var connection = _db.OpenConnection();
        connection.Execute(
            "INSERT INTO tokens (token, room, created_ms) VALUES (@token, @room, @createdMs)",
            new { token, room, createdMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() });
        return token;
    }

    public bool Validate(string token, string room)
    {
        if (string.IsNullOrWhiteSpace(token) || string.IsNullOrWhiteSpace(room))
            return false;
        using var connection = _db.OpenConnection();
        var tokenRoom = connection.QuerySingleOrDefault<string>(
            "SELECT room FROM tokens WHERE token = @token", new { token });
        return tokenRoom is not null && string.Equals(tokenRoom, room, StringComparison.Ordinal);
    }

    /// <summary>Returns the room's existing invite token, minting one on first
    /// use — gives a stable invite across server restarts.</summary>
    public string GetOrCreateRoomToken(string room)
    {
        using var connection = _db.OpenConnection();
        var existing = connection.QuerySingleOrDefault<string>(
            "SELECT token FROM tokens WHERE room = @room LIMIT 1", new { room });
        if (existing is not null)
            return existing;

        var token = $"tok_{Guid.NewGuid():N}";
        connection.Execute(
            "INSERT INTO tokens (token, room, created_ms) VALUES (@token, @room, @createdMs)",
            new { token, room, createdMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() });
        return token;
    }
}
