using System.Data.Common;
using Dapper;
using Npgsql;
using Qord.Sfu.Auth;

namespace Qord.Sfu.Storage;

/// <summary>Postgres-backed chat persistence. Search rides the generated
/// `text_tsv` tsvector (see PgDb): websearch_to_tsquery is forgiving with
/// user syntax, so the FTS5 phrase-fallback has no counterpart — unusual
/// input searches instead of erroring, matching the SQLite store's
/// degradation contract.</summary>
public sealed class PgChatStore : IChatStore
{
    private readonly IDbConnectionFactory _db;

    public PgChatStore(IDbConnectionFactory db) => _db = db;

    public async Task<long> AppendAsync(string room, string sender, string text, long tsMs)
        => await AppendAsync(room, sender, null, text, tsMs);

    public async Task<long> AppendAsync(string room, string sender, long? senderUid, string text, long tsMs)
    {
        using var connection = _db.Open();
        return await connection.ExecuteScalarAsync<long>(
            """
            INSERT INTO messages (room, sender, sender_uid, text, ts_ms)
            VALUES (@room, @sender, @senderUid, @text, @tsMs)
            RETURNING id
            """,
            new { room, sender, senderUid, text, tsMs });
    }

    // Typed intermediates: Postgres folds unquoted aliases to lowercase,
    // which breaks DapperRow dynamic casts (the SQLite store's decltype
    // trick has no PG counterpart). Constructor shapes follow the reader's
    // column order and EXACT PG types (bigint→long, integer→int) — Dapper
    // record materialization matches that signature.
    // Dapper's record matcher pairs constructor parameters with columns
    // BY NAME (case-insensitive, exact characters) — so these private rows
    // carry the PG column names verbatim. long (not long?): a NULL bigint
    // materializes as 0 — the anonymous-sender sentinel anyway.
    private sealed record MessageRow(long id, string sender, long sender_uid, string text, long ts_ms, int deleted, long edited_ms);

    private sealed record MessageWithRoom(string sender, string text, long ts_ms, long sender_uid, int deleted, long id, string room, long edited_ms);

    public StoredMessage? FindMessage(long id)
    {
        using var connection = _db.Open();
        var row = connection.QuerySingleOrDefault<MessageWithRoom>(
            "SELECT sender, text, ts_ms, sender_uid, deleted, id, room, edited_ms FROM messages WHERE id = @id",
            new { id });
        if (row is null)
            return null;
        return new StoredMessage(
            new ChatMessage(row.sender, row.text, row.ts_ms, row.sender_uid, row.id, row.deleted != 0, row.edited_ms),
            row.room);
    }

    public async Task TombstoneAsync(long id)
    {
        using var connection = _db.Open();
        await connection.ExecuteAsync(
            "UPDATE messages SET text = '', deleted = 1 WHERE id = @id",
            new { id });
    }

    /// <summary>Edits a message (message-editing_20261005): the WHERE clause
    /// is the authorization seam — expected author, not a tombstone. The
    /// generated text_tsv tracks the new text automatically (the stored
    /// GENERATED column needs no trigger).</summary>
    public async Task<bool> EditAsync(long id, long senderUid, string text, long editedMs)
    {
        using var connection = _db.Open();
        var affected = await connection.ExecuteAsync(
            """
            UPDATE messages SET text = @text, edited_ms = @editedMs
            WHERE id = @id AND sender_uid = @senderUid AND deleted = 0
            """,
            new { id, senderUid, text, editedMs });
        return affected > 0;
    }

    public async Task<IReadOnlyList<ChatMessage>> RecentAsync(string room, int limit)
    {
        using var connection = _db.Open();
        var rows = await connection.QueryAsync<MessageRow>(
            """
            SELECT id, sender, sender_uid, text, ts_ms, deleted, edited_ms
            FROM (SELECT id, sender, sender_uid, text, ts_ms, deleted, edited_ms
                  FROM messages WHERE room = @room
                  ORDER BY id DESC LIMIT @limit)
            ORDER BY id
            """,
            new { room, limit });
        return rows.Select(r => new ChatMessage(
            r.sender,
            r.text,
            r.ts_ms,
            r.sender_uid,
            r.id,
            r.deleted != 0,
            r.edited_ms)).ToList();
    }

    /// <summary>Page-before history (history-pagination_20261005): the same
    /// inner-DESC/outer-ASC shape as RecentAsync, plus the id cursor and a
    /// limit+1 fetch for the honest remaining flag.</summary>
    public async Task<ChatPage> PageBeforeAsync(string room, long beforeId, int limit)
    {
        using var connection = _db.Open();
        var rows = await connection.QueryAsync<MessageRow>(
            """
            SELECT id, sender, sender_uid, text, ts_ms, deleted, edited_ms
            FROM (SELECT id, sender, sender_uid, text, ts_ms, deleted, edited_ms
                  FROM messages WHERE room = @room AND id < @before
                  ORDER BY id DESC LIMIT @limitPlusOne)
            ORDER BY id
            """,
            new { room, before = beforeId, limitPlusOne = limit + 1 });
        var messages = rows.Select(r => new ChatMessage(
            r.sender,
            r.text,
            r.ts_ms,
            r.sender_uid,
            r.id,
            r.deleted != 0,
            r.edited_ms)).ToList();
        var remaining = messages.Count > limit;
        return new ChatPage(remaining ? messages.TakeLast(limit).ToList() : messages, remaining);
    }

    /// <summary>Full-text search within one room, best-first (ts_rank, ties
    /// by newest id), limit clamped to 50. websearch_to_tsquery cannot fail
    /// on user input the way FTS5 MATCH could, so there is no fallback
    /// path; ordering parity with bm25 is the contract, score parity is
    /// not (spec).</summary>
    public async Task<IReadOnlyList<ChatSearchRow>> SearchAsync(string room, string query, int limit = 20)
    {
        if (string.IsNullOrWhiteSpace(query))
            throw new ArgumentException("empty query", nameof(query));
        limit = Math.Clamp(limit, 1, 50);
        using var connection = _db.Open();
        var rows = await connection.QueryAsync(
            """
            SELECT m.id AS "Id", m.room AS "Room", m.sender AS "From", m.ts_ms AS "TsMs", m.text AS "Text"
            FROM messages m
            WHERE m.room = @room
              AND m.text_tsv @@ websearch_to_tsquery('simple', @query)
            ORDER BY ts_rank(m.text_tsv, websearch_to_tsquery('simple', @query)) DESC, m.id DESC
            LIMIT @limit
            """,
            new { room, query, limit });
        return rows.Select(r => new ChatSearchRow((long)r.Id, (string)r.Room, (string)r.From,
            (long)r.TsMs, (string)r.Text)).ToList();
    }

    /// <summary>Bulk purge (moderation-completion_20260930): hard-deletes
    /// the newest matching rows; the generated tsv tracks the deletions and
    /// the reaction-cascade triggers fire per row. last clamped (wire cap
    /// 500).</summary>
    public async Task<long> PurgeAsync(string room, long? user, int last)
    {
        last = Math.Clamp(last, 1, 500);
        using var connection = _db.Open();
        return await connection.ExecuteAsync(
            """
            DELETE FROM messages WHERE id IN (
                SELECT id FROM messages
                WHERE room = @room
                  AND (@userId IS NULL OR sender_uid = @userId)
                ORDER BY id DESC LIMIT @last)
            """,
            new { room, userId = user, last });
    }
}

/// <summary>Postgres-backed room-token persistence.</summary>
public sealed class PgTokenStore : ITokenStore
{
    private readonly IDbConnectionFactory _db;

    public PgTokenStore(IDbConnectionFactory db) => _db = db;

    public string Mint(string room)
    {
        var token = $"tok_{Guid.NewGuid():N}";
        using var connection = _db.Open();
        var createdMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
        connection.Execute(
            "INSERT INTO tokens (token, room, created_ms) VALUES (@token, @room, @createdMs)",
            new { token, room, createdMs });
        connection.Execute(
            "INSERT INTO invites (token, room, max_uses, uses, created_ms) VALUES (@token, @room, -1, 0, @createdMs) ON CONFLICT DO NOTHING",
            new { token, room, createdMs });
        return token;
    }

    public bool Validate(string token, string room)
    {
        if (string.IsNullOrWhiteSpace(token) || string.IsNullOrWhiteSpace(room))
            return false;
        using var connection = _db.Open();
        var tokenRoom = connection.QuerySingleOrDefault<string>(
            "SELECT room FROM tokens WHERE token = @token", new { token });
        return tokenRoom is not null && string.Equals(tokenRoom, room, StringComparison.Ordinal);
    }

    public string GetOrCreateRoomToken(string room)
    {
        using var connection = _db.Open();
        var existing = connection.QuerySingleOrDefault<string>(
            "SELECT token FROM tokens WHERE room = @room LIMIT 1", new { room });
        if (existing is not null)
            return existing;

        var token = $"tok_{Guid.NewGuid():N}";
        var createdMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
        connection.Execute(
            "INSERT INTO tokens (token, room, created_ms) VALUES (@token, @room, @createdMs)",
            new { token, room, createdMs });
        connection.Execute(
            "INSERT INTO invites (token, room, max_uses, uses, created_ms) VALUES (@token, @room, -1, 0, @createdMs) ON CONFLICT DO NOTHING",
            new { token, room, createdMs });
        return token;
    }
}
