using Dapper;
using Qord.Sfu.Recordings;

namespace Qord.Sfu.Storage;

/// <summary>Recording metadata persistence: rows live in the shared db,
/// bytes in flat files under QORD_RECORDINGS. `state` is 'recording' until
/// finalize writes END. Since recording-mixing_20260924 rows carry
/// `session_id` (0 = standalone) and room sessions live in
/// recording_sessions (pure metadata).</summary>
public interface IRecordingStore
{
    RecordingRow Insert(string room, byte sid, long publisher, string filePath, long startedMs,
        long sessionId = 0);

    /// <summary>Finalizes a row: final size, end timestamp, state completed.</summary>
    void Complete(long id, long sizeBytes, long endedMs);

    RecordingRow? Find(long id);

    /// <summary>Lists a room's recordings, newest first.</summary>
    IReadOnlyList<RecordingRow> List(string room);

    /// <summary>Rows still in state 'recording' — restart orphans for
    /// RecordingManager.RecoverOrphans.</summary>
    IReadOnlyList<RecordingRow> ListUnfinished();

    /// <summary>Completed recordings whose end precedes the cutoff, for the
    /// retention sweeper (in-progress rows never expire).</summary>
    IReadOnlyList<RecordingRow> ListExpiredCompleted(long cutoffMs);

    void Delete(long id);

    RecordingSessionRow InsertSession(string room, long startedMs);

    RecordingSessionRow? CompleteSession(long id, long endedMs);

    RecordingSessionRow? FindSession(long id);

    /// <summary>The room's session still in state 'recording', if any.</summary>
    RecordingSessionRow? FindActiveSession(string room);

    /// <summary>A room's sessions, newest first.</summary>
    IReadOnlyList<RecordingSessionRow> ListSessions(string room);

    /// <summary>Sessions still in state 'recording' (crash orphans).</summary>
    IReadOnlyList<RecordingSessionRow> ListUnfinishedSessions();

    /// <summary>The latest end among a session's finalized tracks; null when
    /// the session has no tracks.</summary>
    long? MaxEndedForSession(long sessionId);

    /// <summary>Recording counts per session id for a room (wire listing's
    /// recordings=N); sessions without tracks are simply absent.</summary>
    IReadOnlyDictionary<long, int> RecordingCounts(string room);
}

/// <summary>Dapper-backed recording metadata (m4-vod-selfhost_20260922):
/// rows live in the shared QordDb, bytes live in flat files under
/// QORD_RECORDINGS. `state` is 'recording' until finalize writes END.
/// Since recording-mixing_20260924 rows carry `session_id` (0 = standalone)
/// and room sessions live in recording_sessions (pure metadata).</summary>
public sealed class SqliteRecordingStore : IRecordingStore
{
    private const string SelectRecording =
        """
        SELECT id AS Id, room AS Room, sid AS Sid, publisher AS Publisher,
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

    public SqliteRecordingStore(string dbPath) : this(new QordDb(dbPath))
    {
    }

    public SqliteRecordingStore(IDbConnectionFactory db) => _db = db;

    public RecordingRow Insert(string room, byte sid, long publisher, string filePath, long startedMs,
        long sessionId = 0)
    {
        using var connection = _db.Open();
        var id = connection.QuerySingle<long>(
            """
            INSERT INTO recordings (room, sid, publisher, file_path, size_bytes, started_ms, state, session_id)
            VALUES (@room, @sid, @publisher, @filePath, 0, @startedMs, 'recording', @sessionId);
            SELECT last_insert_rowid()
            """,
            new { room, sid, publisher, filePath, startedMs, sessionId });
        return Find(id)!;
    }

    /// <summary>Finalizes a row: final size, end timestamp, state completed.</summary>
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

    /// <summary>Lists a room's recordings, newest first.</summary>
    public IReadOnlyList<RecordingRow> List(string room)
    {
        using var connection = _db.Open();
        return connection.Query<RecordingRow>($"{SelectRecording} WHERE room = @room ORDER BY id DESC",
            new { room }).ToList();
    }

    /// <summary>Rows still in state 'recording'. After a restart these are
    /// orphans from an unclean shutdown — no active recording survives a
    /// process death — and get finalized by RecordingManager.RecoverOrphans.</summary>
    public IReadOnlyList<RecordingRow> ListUnfinished()
    {
        using var connection = _db.Open();
        return connection.Query<RecordingRow>($"{SelectRecording} WHERE state = 'recording' ORDER BY id").ToList();
    }

    /// <summary>Completed recordings whose end precedes the cutoff, for the
    /// retention sweeper (in-progress rows never expire).</summary>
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

    // ----- Sessions (recording-mixing_20260924).

    public RecordingSessionRow InsertSession(string room, long startedMs)
    {
        using var connection = _db.Open();
        var id = connection.QuerySingle<long>(
            """
            INSERT INTO recording_sessions (room, started_ms, state)
            VALUES (@room, @startedMs, 'recording');
            SELECT last_insert_rowid()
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

    /// <summary>The room's session still in state 'recording', if any.</summary>
    public RecordingSessionRow? FindActiveSession(string room)
    {
        using var connection = _db.Open();
        return connection.QuerySingleOrDefault<RecordingSessionRow>(
            $"{SelectSession} WHERE room = @room AND state = 'recording' ORDER BY id DESC", new { room });
    }

    /// <summary>A room's sessions, newest first.</summary>
    public IReadOnlyList<RecordingSessionRow> ListSessions(string room)
    {
        using var connection = _db.Open();
        return connection.Query<RecordingSessionRow>($"{SelectSession} WHERE room = @room ORDER BY id DESC",
            new { room }).ToList();
    }

    /// <summary>Sessions still in state 'recording' (crash orphans).</summary>
    public IReadOnlyList<RecordingSessionRow> ListUnfinishedSessions()
    {
        using var connection = _db.Open();
        return connection.Query<RecordingSessionRow>(
            $"{SelectSession} WHERE state = 'recording' ORDER BY id").ToList();
    }

    /// <summary>The latest end among a session's finalized tracks; null when
    /// the session has no tracks (recovery then falls back to StartedMs).</summary>
    public long? MaxEndedForSession(long sessionId)
    {
        using var connection = _db.Open();
        return connection.QuerySingleOrDefault<long?>(
            "SELECT MAX(ended_ms) FROM recordings WHERE session_id = @sessionId", new { sessionId });
    }

    /// <summary>Recording counts per session id for a room (wire listing's
    /// recordings=N); sessions without tracks are simply absent.</summary>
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
