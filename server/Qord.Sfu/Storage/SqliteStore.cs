using Dapper;
using Microsoft.Data.Sqlite;
using Qord.Sfu.Auth;

namespace Qord.Sfu.Storage;

/// <summary>Shared SQLite plumbing: connection factory plus schema bootstrap.
/// All server data access goes through Dapper (owner decision 2026-09-21).</summary>
public sealed class QordDb : IDisposable
{
    private readonly SqliteConnection _connection;

    public QordDb(string path)
    {
        _connection = new SqliteConnection($"Data Source={path}");
        _connection.Open();
        _connection.Execute("""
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
            """);
    }

    public SqliteConnection Connection => _connection;

    public void Dispose() => _connection.Dispose();
}

/// <summary>Dapper-backed chat persistence.</summary>
public sealed class SqliteChatStore : IChatStore, IDisposable
{
    private readonly QordDb _db;

    public SqliteChatStore(string dbPath) => _db = new QordDb(dbPath);

    public SqliteChatStore(QordDb db) => _db = db;

    public async Task AppendAsync(string room, string sender, string text, long tsMs)
    {
        await _db.Connection.ExecuteAsync(
            "INSERT INTO messages (room, sender, text, ts_ms) VALUES (@room, @sender, @text, @tsMs)",
            new { room, sender, text, tsMs });
    }

    public async Task<IReadOnlyList<ChatMessage>> RecentAsync(string room, int limit)
    {
        // Newest N by id, then flipped to replay order (oldest first).
        var rows = await _db.Connection.QueryAsync<ChatMessage>(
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

    public void Dispose() => _db.Dispose();
}

/// <summary>Dapper-backed room-token persistence (auth v1: tokens-only).</summary>
public sealed class SqliteTokenStore : ITokenStore, IDisposable
{
    private readonly QordDb _db;

    public SqliteTokenStore(string dbPath) => _db = new QordDb(dbPath);

    public SqliteTokenStore(QordDb db) => _db = db;

    public string Mint(string room)
    {
        var token = $"tok_{Guid.NewGuid():N}";
        _db.Connection.Execute(
            "INSERT INTO tokens (token, room, created_ms) VALUES (@token, @room, @createdMs)",
            new { token, room, createdMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() });
        return token;
    }

    public bool Validate(string token, string room)
    {
        if (string.IsNullOrWhiteSpace(token) || string.IsNullOrWhiteSpace(room))
            return false;
        var tokenRoom = _db.Connection.QuerySingleOrDefault<string>(
            "SELECT room FROM tokens WHERE token = @token", new { token });
        return tokenRoom is not null && string.Equals(tokenRoom, room, StringComparison.Ordinal);
    }

    /// <summary>Returns the room's existing invite token, minting one on first
    /// use — gives a stable invite across server restarts.</summary>
    public string GetOrCreateRoomToken(string room)
    {
        var existing = _db.Connection.QuerySingleOrDefault<string>(
            "SELECT token FROM tokens WHERE room = @room LIMIT 1", new { room });
        return existing ?? Mint(room);
    }

    public void Dispose() => _db.Dispose();
}
