using Dapper;
using Qord.Sfu.Recordings;

namespace Qord.Sfu.Storage;

/// <summary>Dapper-backed recording metadata (m4-vod-selfhost_20260922):
/// rows live in the shared QordDb, bytes live in flat files under
/// QORD_RECORDINGS. `state` is 'recording' until finalize writes END.</summary>
public sealed class SqliteRecordingStore
{
    private const string SelectRecording =
        """
        SELECT id AS Id, room AS Room, sid AS Sid, publisher AS Publisher,
               file_path AS FilePath, size_bytes AS SizeBytes,
               started_ms AS StartedMs, ended_ms AS EndedMs, state AS State
        FROM recordings
        """;

    private readonly QordDb _db;

    public SqliteRecordingStore(string dbPath) => _db = new QordDb(dbPath);

    public SqliteRecordingStore(QordDb db) => _db = db;

    public RecordingRow Insert(string room, byte sid, long publisher, string filePath, long startedMs)
    {
        using var connection = _db.OpenConnection();
        var id = connection.QuerySingle<long>(
            """
            INSERT INTO recordings (room, sid, publisher, file_path, size_bytes, started_ms, state)
            VALUES (@room, @sid, @publisher, @filePath, 0, @startedMs, 'recording');
            SELECT last_insert_rowid()
            """,
            new { room, sid, publisher, filePath, startedMs });
        return Find(id)!;
    }

    /// <summary>Finalizes a row: final size, end timestamp, state completed.</summary>
    public void Complete(long id, long sizeBytes, long endedMs)
    {
        using var connection = _db.OpenConnection();
        connection.Execute(
            "UPDATE recordings SET size_bytes = @sizeBytes, ended_ms = @endedMs, state = 'completed' WHERE id = @id",
            new { id, sizeBytes, endedMs });
    }

    public RecordingRow? Find(long id)
    {
        using var connection = _db.OpenConnection();
        return connection.QuerySingleOrDefault<RecordingRow>($"{SelectRecording} WHERE id = @id", new { id });
    }

    /// <summary>Lists a room's recordings, newest first.</summary>
    public IReadOnlyList<RecordingRow> List(string room)
    {
        using var connection = _db.OpenConnection();
        return connection.Query<RecordingRow>($"{SelectRecording} WHERE room = @room ORDER BY id DESC",
            new { room }).ToList();
    }

    /// <summary>Rows still in state 'recording'. After a restart these are
    /// orphans from an unclean shutdown — no active recording survives a
    /// process death — and get finalized by RecordingManager.RecoverOrphans.</summary>
    public IReadOnlyList<RecordingRow> ListUnfinished()
    {
        using var connection = _db.OpenConnection();
        return connection.Query<RecordingRow>($"{SelectRecording} WHERE state = 'recording' ORDER BY id").ToList();
    }

    /// <summary>Completed recordings whose end precedes the cutoff, for the
    /// retention sweeper (in-progress rows never expire).</summary>
    public IReadOnlyList<RecordingRow> ListExpiredCompleted(long cutoffMs)
    {
        using var connection = _db.OpenConnection();
        return connection.Query<RecordingRow>(
            $"{SelectRecording} WHERE state = 'completed' AND ended_ms IS NOT NULL AND ended_ms < @cutoffMs ORDER BY id",
            new { cutoffMs }).ToList();
    }

    public void Delete(long id)
    {
        using var connection = _db.OpenConnection();
        connection.Execute("DELETE FROM recordings WHERE id = @id", new { id });
    }
}
