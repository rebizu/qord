using System.Data.Common;
using Dapper;
using MySqlConnector;
using Qord.Sfu.Recordings;

namespace Qord.Sfu.Storage;

/// <summary>MySQL-backed recording metadata. The sid read casts to SIGNED
/// (BIGINT) so Dapper's record matcher sees the same long shape the SQLite
/// family's reader reports for a byte property.</summary>
public sealed class MyRecordingStore : IRecordingStore
{
    private const string SelectRecording =
        """
        SELECT id AS Id, room AS Room, CAST(sid AS SIGNED) AS Sid, publisher AS Publisher,
               file_path AS FilePath, size_bytes AS SizeBytes,
               started_ms AS StartedMs, ended_ms AS EndedMs, state AS State,
               session_id AS SessionId
        FROM recordings
        """;

    private const string SelectSession =
        """
        SELECT id AS Id, room AS Room, started_ms AS StartedMs,
               ended_ms AS EndedMs, state AS State
        FROM recording_sessions
        """;

    private readonly IDbConnectionFactory _db;

    public MyRecordingStore(IDbConnectionFactory db) => _db = db;

    public RecordingRow Insert(string room, byte sid, long publisher, string filePath, long startedMs,
        long sessionId = 0)
    {
        using var connection = _db.Open();
        var id = connection.QuerySingle<long>(
            """
            INSERT INTO recordings (room, sid, publisher, file_path, size_bytes, started_ms, state, session_id)
            VALUES (@room, @sid, @publisher, @filePath, 0, @startedMs, 'recording', @sessionId);
            SELECT LAST_INSERT_ID();
            """,
            new { room, sid, publisher, filePath, startedMs, sessionId });
        return Find(id)!;
    }

    public void Complete(long id, long sizeBytes, long endedMs)
    {
        using var connection = _db.Open();
        connection.Execute(
            "UPDATE recordings SET size_bytes = @sizeBytes, ended_ms = @endedMs, state = 'completed' WHERE id = @id",
            new { id, sizeBytes, endedMs });
    }

    public RecordingRow? Find(long id)
    {
        using var connection = _db.Open();
        return connection.QuerySingleOrDefault<RecordingRow>($"{SelectRecording} WHERE id = @id", new { id });
    }

    public IReadOnlyList<RecordingRow> List(string room)
    {
        using var connection = _db.Open();
        return connection.Query<RecordingRow>($"{SelectRecording} WHERE room = @room ORDER BY id DESC",
            new { room }).ToList();
    }

    public IReadOnlyList<RecordingRow> ListUnfinished()
    {
        using var connection = _db.Open();
        return connection.Query<RecordingRow>($"{SelectRecording} WHERE state = 'recording' ORDER BY id").ToList();
    }

    public IReadOnlyList<RecordingRow> ListExpiredCompleted(long cutoffMs)
    {
        using var connection = _db.Open();
        return connection.Query<RecordingRow>(
            $"{SelectRecording} WHERE state = 'completed' AND ended_ms IS NOT NULL AND ended_ms < @cutoffMs ORDER BY id",
            new { cutoffMs }).ToList();
    }

    public void Delete(long id)
    {
        using var connection = _db.Open();
        connection.Execute("DELETE FROM recordings WHERE id = @id", new { id });
    }

    public RecordingSessionRow InsertSession(string room, long startedMs)
    {
        using var connection = _db.Open();
        var id = connection.QuerySingle<long>(
            """
            INSERT INTO recording_sessions (room, started_ms, state)
            VALUES (@room, @startedMs, 'recording');
            SELECT LAST_INSERT_ID();
            """,
            new { room, startedMs });
        return FindSession(id)!;
    }

    public RecordingSessionRow? CompleteSession(long id, long endedMs)
    {
        using var connection = _db.Open();
        connection.Execute(
            "UPDATE recording_sessions SET ended_ms = @endedMs, state = 'completed' WHERE id = @id",
            new { id, endedMs });
        return FindSession(id);
    }

    public RecordingSessionRow? FindSession(long id)
    {
        using var connection = _db.Open();
        return connection.QuerySingleOrDefault<RecordingSessionRow>($"{SelectSession} WHERE id = @id", new { id });
    }

    public RecordingSessionRow? FindActiveSession(string room)
    {
        using var connection = _db.Open();
        return connection.QuerySingleOrDefault<RecordingSessionRow>(
            $"{SelectSession} WHERE room = @room AND state = 'recording' ORDER BY id DESC", new { room });
    }

    public IReadOnlyList<RecordingSessionRow> ListSessions(string room)
    {
        using var connection = _db.Open();
        return connection.Query<RecordingSessionRow>($"{SelectSession} WHERE room = @room ORDER BY id DESC",
            new { room }).ToList();
    }

    public IReadOnlyList<RecordingSessionRow> ListUnfinishedSessions()
    {
        using var connection = _db.Open();
        return connection.Query<RecordingSessionRow>(
            $"{SelectSession} WHERE state = 'recording' ORDER BY id").ToList();
    }

    public long? MaxEndedForSession(long sessionId)
    {
        using var connection = _db.Open();
        return connection.QuerySingleOrDefault<long?>(
            "SELECT MAX(ended_ms) FROM recordings WHERE session_id = @sessionId", new { sessionId });
    }

    public IReadOnlyDictionary<long, int> RecordingCounts(string room)
    {
        using var connection = _db.Open();
        var rows = connection.Query<(long SessionId, int N)>(
            """
            SELECT session_id, COUNT(*) AS n FROM recordings
            WHERE room = @room AND session_id > 0
            GROUP BY session_id
            """,
            new { room });
        return rows.ToDictionary(r => r.SessionId, r => r.N);
    }
}

/// <summary>MySQL-backed clip metadata. The UNIQUE share id surfaces as
/// StorageConflictException on a collision — the manager regenerates and
/// retries (identical to the other families).</summary>
public sealed class MyClipStore : IClipStore
{
    private const string SelectClip =
        """
        SELECT c.id AS Id, c.room AS Room, c.recording_id AS RecordingId,
               c.uploader AS Uploader, u.name AS UploaderName,
               u.discrim AS UploaderDiscrim, c.share_id AS ShareId,
               c.file_path AS FilePath, c.size_bytes AS SizeBytes,
               c.duration_ms AS DurationMs, c.created_ms AS CreatedMs
        FROM clips c LEFT JOIN users u ON u.id = c.uploader
        """;

    private readonly IDbConnectionFactory _db;

    public MyClipStore(IDbConnectionFactory db) => _db = db;

    public ClipRow Insert(string room, long recordingId, long uploader, string shareId,
        string filePath, long sizeBytes, long durationMs, long createdMs)
    {
        using var connection = _db.Open();
        long id;
        try
        {
            id = connection.QuerySingle<long>(
                """
                INSERT INTO clips (room, recording_id, uploader, share_id, file_path, size_bytes, duration_ms, created_ms)
                VALUES (@room, @recordingId, @uploader, @shareId, @filePath, @sizeBytes, @durationMs, @createdMs);
                SELECT LAST_INSERT_ID();
                """,
                new { room, recordingId, uploader, shareId, filePath, sizeBytes, durationMs, createdMs });
        }
        catch (MySqlException e) when (StorageConflicts.IsUniqueConstraint(e))
        {
            throw StorageConflicts.Conflict(e);
        }
        return Find(id)!;
    }

    public ClipRow? Find(long id)
    {
        using var connection = _db.Open();
        return connection.QuerySingleOrDefault<ClipRow>($"{SelectClip} WHERE c.id = @id", new { id });
    }

    public ClipRow? FindByShareId(string shareId)
    {
        using var connection = _db.Open();
        return connection.QuerySingleOrDefault<ClipRow>($"{SelectClip} WHERE c.share_id = @shareId", new { shareId });
    }

    public IReadOnlyList<ClipRow> ListByRecording(long recordingId)
    {
        using var connection = _db.Open();
        return connection.Query<ClipRow>($"{SelectClip} WHERE c.recording_id = @recordingId ORDER BY c.id DESC",
            new { recordingId }).ToList();
    }

    public IReadOnlyList<ClipRow> ListExpired(long cutoffMs)
    {
        using var connection = _db.Open();
        return connection.Query<ClipRow>($"{SelectClip} WHERE c.created_ms < @cutoffMs ORDER BY c.id",
            new { cutoffMs }).ToList();
    }

    public void Delete(long id)
    {
        using var connection = _db.Open();
        connection.Execute("DELETE FROM clips WHERE id = @id", new { id });
    }
}

/// <summary>MySQL-backed message reactions (reactions_20260929 parity:
/// ON DUPLICATE KEY UPDATE self-assignment makes the UNIQUE race the
/// idempotent path — never INSERT IGNORE, which would swallow unrelated
/// errors; the cascade triggers in MyDb mirror the SQLite ones).</summary>
public sealed class MyReactionStore : IReactionStore
{
    private readonly IDbConnectionFactory _db;

    public MyReactionStore(IDbConnectionFactory db) => _db = db;

    public ReactResult React(long messageId, long userId, string emoji, long createdMs)
    {
        if (userId <= 0)
            throw new ArgumentException("reactions require a claimed account", nameof(userId));
        using var connection = _db.Open();
        // MySqlConnector defaults to found-rows semantics, so the upsert's
        // affected count cannot distinguish insert from duplicate — ask
        // first instead (the pair is per-user, so concurrent reactors of
        // DIFFERENT accounts don't interfere; a same-account double-fire
        // could over-report added once — a spurious relay, never bad data).
        var existed = connection.ExecuteScalar<long>(
            "SELECT COUNT(*) FROM reactions WHERE message_id = @messageId AND user_id = @userId AND emoji = @emoji",
            new { messageId, userId, emoji }) > 0;
        connection.Execute(
            "INSERT INTO reactions (message_id, user_id, emoji, created_ms)"
            + " VALUES (@messageId, @userId, @emoji, @createdMs)"
            + " ON DUPLICATE KEY UPDATE message_id = message_id",
            new { messageId, userId, emoji, createdMs });
        var added = !existed;
        return new ReactResult(added, emoji,
            Count(connection, messageId, emoji), Names(connection, messageId, emoji));
    }

    public (bool Removed, string Emoji, int Count) Unreact(long messageId, long userId, string emoji)
    {
        if (userId <= 0)
            throw new ArgumentException("reactions require a claimed account", nameof(userId));
        using var connection = _db.Open();
        var removed = connection.Execute(
            "DELETE FROM reactions WHERE message_id = @messageId AND user_id = @userId AND emoji = @emoji",
            new { messageId, userId, emoji }) > 0;
        return (removed, emoji, Count(connection, messageId, emoji));
    }

    public IReadOnlyList<ReactionSummary> Summaries(long messageId)
        => ForMessages([messageId]).Where(r => r.MessageId == messageId).Select(r => r.Summary).ToList();

    public IReadOnlyList<MessageReactionRow> ForMessages(IReadOnlyCollection<long> messageIds)
    {
        if (messageIds.Count == 0)
            return [];
        using var connection = _db.Open();
        var counts = connection.Query(
            "SELECT message_id AS MessageId, emoji AS Emoji, COUNT(*) AS Count"
            + " FROM reactions WHERE message_id IN @ids"
            + " GROUP BY message_id, emoji ORDER BY MIN(id)",
            new { ids = messageIds });
        var names = connection.Query(
            "SELECT r.message_id AS MessageId, r.emoji AS Emoji, u.name AS Name"
            + " FROM reactions r JOIN users u ON u.id = r.user_id"
            + " WHERE r.message_id IN @ids ORDER BY r.id",
            new { ids = messageIds });
        var namesByGroup = new Dictionary<(long, string), List<string>>();
        foreach (var row in names)
        {
            var key = ((long)row.MessageId, (string)row.Emoji);
            if (!namesByGroup.TryGetValue(key, out var list))
                namesByGroup[key] = list = [];
            if (list.Count < IReactionStore.MaxNames)
                list.Add((string)row.Name);
        }
        return counts.Select(r => new MessageReactionRow(
            (long)r.MessageId,
            new ReactionSummary((string)r.Emoji, (int)(long)r.Count,
                namesByGroup.GetValueOrDefault(((long)r.MessageId, (string)r.Emoji)) ?? []))).ToList();
    }

    private static int Count(DbConnection connection, long messageId, string emoji)
        => connection.QuerySingle<int>(
            "SELECT COUNT(*) FROM reactions WHERE message_id = @messageId AND emoji = @emoji",
            new { messageId, emoji });

    private static IReadOnlyList<string> Names(DbConnection connection, long messageId, string emoji)
        => connection.Query<string>(
            "SELECT u.name FROM reactions r JOIN users u ON u.id = r.user_id"
            + " WHERE r.message_id = @messageId AND r.emoji = @emoji ORDER BY r.id LIMIT @limit",
            new { messageId, emoji, limit = IReactionStore.MaxNames }).AsList();
}

/// <summary>MySQL-backed upload metadata (chat-uploads_20261005) — the
/// SQLite family's identical contract; aliases preserved case per the
/// provider notes.</summary>
public sealed class MyUploadStore : IUploadStore
{
    private const string SelectUpload =
        """
        SELECT id AS Id, room AS Room, uploader AS Uploader, share_id AS ShareId,
               name AS Name, content_type AS ContentType, file_path AS FilePath,
               size_bytes AS SizeBytes, created_ms AS CreatedMs
        FROM uploads
        """;

    private readonly IDbConnectionFactory _db;

    public MyUploadStore(IDbConnectionFactory db) => _db = db;

    public UploadRow Insert(string room, long uploader, string shareId, string name,
        string contentType, string filePath, long sizeBytes, long createdMs)
    {
        using var connection = _db.Open();
        long id;
        try
        {
            id = connection.QuerySingle<long>(
                """
                INSERT INTO uploads (room, uploader, share_id, name, content_type, file_path, size_bytes, created_ms)
                VALUES (@room, @uploader, @shareId, @name, @contentType, @filePath, @sizeBytes, @createdMs);
                SELECT LAST_INSERT_ID()
                """,
                new { room, uploader, shareId, name, contentType, filePath, sizeBytes, createdMs });
        }
        catch (MySqlConnector.MySqlException e) when (StorageConflicts.IsUniqueConstraint(e))
        {
            throw StorageConflicts.Conflict(e);
        }
        return FindByShareId(shareId)!;
    }

    public UploadRow? FindByShareId(string shareId)
    {
        using var connection = _db.Open();
        return connection.QuerySingleOrDefault<UploadRow>($"{SelectUpload} WHERE share_id = @shareId",
            new { shareId });
    }

    public IReadOnlyList<UploadRow> ListExpired(long cutoffMs)
    {
        using var connection = _db.Open();
        return connection.Query<UploadRow>($"{SelectUpload} WHERE created_ms < @cutoffMs ORDER BY id",
            new { cutoffMs }).ToList();
    }

    public void Delete(long id)
    {
        using var connection = _db.Open();
        connection.Execute("DELETE FROM uploads WHERE id = @id", new { id });
    }
}
