using Dapper;
using Microsoft.Data.Sqlite;
using Qord.Sfu.Recordings;

namespace Qord.Sfu.Storage;

/// <summary>Clip metadata persistence: opaque byte blobs with a UNIQUE
/// public share id; bytes live in flat files under QORD_CLIPS. Listing
/// joins the uploader's account for the name#discrim label.</summary>
public interface IClipStore
{
    /// <summary>Inserts one clip row; a duplicate share id rejects with
    /// StorageConflictException — the manager regenerates and retries.</summary>
    ClipRow Insert(string room, long recordingId, long uploader, string shareId,
        string filePath, long sizeBytes, long durationMs, long createdMs);

    ClipRow? Find(long id);

    ClipRow? FindByShareId(string shareId);

    /// <summary>A recording's clips, newest first.</summary>
    IReadOnlyList<ClipRow> ListByRecording(long recordingId);

    /// <summary>Clips created before the cutoff, for the retention sweeper.</summary>
    IReadOnlyList<ClipRow> ListExpired(long cutoffMs);

    void Delete(long id);
}

/// <summary>Dapper-backed clip metadata (vod-completion_20260923): opaque
/// byte blobs with a UNIQUE public share id; bytes live in flat files under
/// QORD_CLIPS. Listing joins the uploader's account for the name#discrim
/// label.</summary>
public sealed class SqliteClipStore : IClipStore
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

    public SqliteClipStore(string dbPath) : this(new QordDb(dbPath))
    {
    }

    public SqliteClipStore(IDbConnectionFactory db) => _db = db;

    /// <summary>Inserts one clip row; a duplicate share id rejects with
    /// StorageConflictException — the manager regenerates and retries.</summary>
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
                SELECT last_insert_rowid()
                """,
                new { room, recordingId, uploader, shareId, filePath, sizeBytes, durationMs, createdMs });
        }
        catch (SqliteException e) when (StorageConflicts.IsUniqueConstraint(e))
        {
            // UNIQUE(share_id): the 40-bit id collided; the manager deletes
            // its orphan file and remints.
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

    /// <summary>A recording's clips, newest first.</summary>
    public IReadOnlyList<ClipRow> ListByRecording(long recordingId)
    {
        using var connection = _db.Open();
        return connection.Query<ClipRow>($"{SelectClip} WHERE c.recording_id = @recordingId ORDER BY c.id DESC",
            new { recordingId }).ToList();
    }

    /// <summary>Clips created before the cutoff, for the retention sweeper.</summary>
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
