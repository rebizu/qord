using System.Data.Common;
using Dapper;
using Qord.Sfu.Auth;

namespace Qord.Sfu.Storage;

/// <summary>MySQL-backed chat persistence. Search rides the InnoDB FULLTEXT
/// index (natural-language mode with relevance ranking): hostile syntax
/// never errors, so the FTS5 phrase-fallback has no counterpart — the
/// degradation contract holds. Known documented caveat: words of 1–2
/// chars don't match (innodb_ft_min_token_size default 3).</summary>
public sealed class MyChatStore : IChatStore
{
    private readonly IDbConnectionFactory _db;

    public MyChatStore(IDbConnectionFactory db) => _db = db;

    // Dapper's record matcher pairs constructor parameters with columns BY
    // NAME (aliases keep their case on MySQL) and requires exact reader
    // types (BIGINT→long, INTEGER→int); NULL bigint materializes as 0 —
    // the anonymous-sender sentinel anyway.
    private sealed record MessageRow(long Id, string Sender, long SenderUid, string Text, long TsMs, int Deleted, long EditedMs);

    private sealed record MessageWithRoom(string Sender, string Text, long TsMs, long SenderUid, int Deleted, long Id, string Room, long EditedMs);

    public async Task<long> AppendAsync(string room, string sender, string text, long tsMs)
        => await AppendAsync(room, sender, null, text, tsMs);

    public async Task<long> AppendAsync(string room, string sender, long? senderUid, string text, long tsMs)
    {
        using var connection = _db.Open();
        return await connection.ExecuteScalarAsync<long>(
            """
            INSERT INTO messages (room, sender, sender_uid, text, ts_ms)
            VALUES (@room, @sender, @senderUid, @text, @tsMs);
            SELECT LAST_INSERT_ID();
            """,
            new { room, sender, senderUid, text, tsMs });
    }

    public StoredMessage? FindMessage(long id)
    {
        using var connection = _db.Open();
        var row = connection.QuerySingleOrDefault<MessageWithRoom>(
            "SELECT sender AS Sender, text AS Text, ts_ms AS TsMs, sender_uid AS SenderUid, deleted AS Deleted, edited_ms AS EditedMs, id AS Id, room AS Room FROM messages WHERE id = @id",
            new { id });
        if (row is null)
            return null;
        return new StoredMessage(
            new ChatMessage(row.Sender, row.Text, row.TsMs, row.SenderUid, row.Id, row.Deleted != 0, row.EditedMs),
            row.Room);
    }

    public async Task TombstoneAsync(long id)
    {
        using var connection = _db.Open();
        await connection.ExecuteAsync(
            "UPDATE messages SET text = '', deleted = 1 WHERE id = @id",
            new { id });
    }

    /// <summary>Edits a message (message-editing_20261005): the WHERE clause
    /// is the authorization seam — expected author, not a tombstone. InnoDB
    /// maintains the FULLTEXT index across the UPDATE.</summary>
    public async Task<bool> EditAsync(long id, long senderUid, string text, long editedMs)
    {
        using var connection = _db.Open();
        var affected = await connection.ExecuteAsync(
            "UPDATE messages SET text = @text, edited_ms = @editedMs"
            + " WHERE id = @id AND sender_uid = @senderUid AND deleted = 0",
            new { id, senderUid, text, editedMs });
        return affected > 0;
    }

    public async Task<IReadOnlyList<ChatMessage>> RecentAsync(string room, int limit)
    {
        using var connection = _db.Open();
        var rows = await connection.QueryAsync<MessageRow>(
            """
            SELECT id AS Id, sender AS Sender, sender_uid AS SenderUid, text AS Text, ts_ms AS TsMs, deleted AS Deleted, edited_ms AS EditedMs
            FROM (SELECT id, sender, sender_uid, text, ts_ms, deleted, edited_ms
                  FROM messages WHERE room = @room
                  ORDER BY id DESC LIMIT @limit) AS recent
            ORDER BY Id
            """,
            new { room, limit });
        return rows.Select(r => new ChatMessage(
            r.Sender,
            r.Text,
            r.TsMs,
            r.SenderUid,
            r.Id,
            r.Deleted != 0,
            r.EditedMs)).ToList();
    }

    /// <summary>Page-before history (history-pagination_20261005): the MySQL
    /// RecentAsync shape (derived table ALIASED per the provider notes) plus
    /// the id cursor and a limit+1 fetch for the honest remaining flag.</summary>
    public async Task<ChatPage> PageBeforeAsync(string room, long beforeId, int limit)
    {
        using var connection = _db.Open();
        var rows = await connection.QueryAsync<MessageRow>(
            """
            SELECT id AS Id, sender AS Sender, sender_uid AS SenderUid, text AS Text, ts_ms AS TsMs, deleted AS Deleted, edited_ms AS EditedMs
            FROM (SELECT id, sender, sender_uid, text, ts_ms, deleted, edited_ms
                  FROM messages WHERE room = @room AND id < @before
                  ORDER BY id DESC LIMIT @limitPlusOne) AS older
            ORDER BY Id
            """,
            new { room, before = beforeId, limitPlusOne = limit + 1 });
        var messages = rows.Select(r => new ChatMessage(
            r.Sender,
            r.Text,
            r.TsMs,
            r.SenderUid,
            r.Id,
            r.Deleted != 0,
            r.EditedMs)).ToList();
        var remaining = messages.Count > limit;
        return new ChatPage(remaining ? messages.TakeLast(limit).ToList() : messages, remaining);
    }

    /// <summary>Full-text search within one room, best-first (InnoDB
    /// relevance, ties by newest id), limit clamped to 50. Natural-language
    /// mode cannot fail on user input the way FTS5 MATCH could — the
    /// phrase-degradation contract holds without a fallback path. bm25 vs
    /// InnoDB relevance: ordering parity is the contract, score parity is
    /// not (spec).</summary>
    public async Task<IReadOnlyList<ChatSearchRow>> SearchAsync(string room, string query, int limit = 20)
    {
        if (string.IsNullOrWhiteSpace(query))
            throw new ArgumentException("empty query", nameof(query));
        limit = Math.Clamp(limit, 1, 50);
        using var connection = _db.Open();
        var rows = await connection.QueryAsync(
            """
            SELECT id AS Id, room AS Room, sender AS `From`, ts_ms AS TsMs, text AS Text
            FROM messages
            WHERE room = @room
              AND MATCH(text) AGAINST (@query IN NATURAL LANGUAGE MODE)
            ORDER BY MATCH(text) AGAINST (@query IN NATURAL LANGUAGE MODE) DESC, id DESC
            LIMIT @limit
            """,
            new { room, query, limit });
        return rows.Select(r => new ChatSearchRow((long)r.Id, (string)r.Room, (string)r.From,
            (long)r.TsMs, (string)r.Text)).ToList();
    }

    /// <summary>Bulk purge (moderation-completion_20260930): hard-deletes
    /// the newest matching rows; InnoDB maintains the FULLTEXT index and
    /// the reaction-cascade triggers fire per row. last clamped (wire cap
    /// 500). The derived-table wrap defeats MySQL's target-table
    /// subquery restriction.</summary>
    public async Task<long> PurgeAsync(string room, long? user, int last)
    {
        last = Math.Clamp(last, 1, 500);
        using var connection = _db.Open();
        return await connection.ExecuteAsync(
            """
            DELETE FROM messages WHERE id IN (
                SELECT id FROM (
                    SELECT id FROM messages
                    WHERE room = @room
                      AND (@userId IS NULL OR sender_uid = @userId)
                    ORDER BY id DESC LIMIT @last
                ) AS victims
            )
            """,
            new { room, userId = user, last });
    }
}

/// <summary>MySQL-backed room-token persistence.</summary>
public sealed class MyTokenStore : ITokenStore
{
    private readonly IDbConnectionFactory _db;

    public MyTokenStore(IDbConnectionFactory db) => _db = db;

    public string Mint(string room)
    {
        var token = $"tok_{Guid.NewGuid():N}";
        using var connection = _db.Open();
        var createdMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
        connection.Execute(
            "INSERT INTO tokens (token, room, created_ms) VALUES (@token, @room, @createdMs)",
            new { token, room, createdMs });
        connection.Execute(
            "INSERT INTO invites (token, room, max_uses, uses, created_ms) VALUES (@token, @room, -1, 0, @createdMs)"
            + " ON DUPLICATE KEY UPDATE token = token",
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
            "INSERT INTO invites (token, room, max_uses, uses, created_ms) VALUES (@token, @room, -1, 0, @createdMs)"
            + " ON DUPLICATE KEY UPDATE token = token",
            new { token, room, createdMs });
        return token;
    }
}
