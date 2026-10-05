using Dapper;
using Microsoft.Data.Sqlite;
using Qord.Sfu.Recordings;

namespace Qord.Sfu.Storage;

/// <summary>One upload row (chat-uploads_20261005): opaque byte blobs under
/// QORD_UPLOADS with a UNIQUE unguessable share id — the id IS the serving
/// key (no session at GET). Name and content type are CLIENT-DECLARED and
/// stored verbatim; the server never sniffs content.</summary>
public sealed record UploadRow(long Id, string Room, long Uploader, string ShareId,
    string Name, string ContentType, string FilePath, long SizeBytes, long CreatedMs);

/// <summary>Upload metadata persistence (chat-uploads_20261005). The bytes
/// live in flat files the UploadManager owns; the store only knows rows.</summary>
public interface IUploadStore
{
    /// <summary>Inserts one upload row; a duplicate share id rejects with
    /// StorageConflictException — the manager remints and retries.</summary>
    UploadRow Insert(string room, long uploader, string shareId, string name,
        string contentType, string filePath, long sizeBytes, long createdMs);

    UploadRow? FindByShareId(string shareId);

    /// <summary>Uploads created before the cutoff, for the retention sweeper.</summary>
    IReadOnlyList<UploadRow> ListExpired(long cutoffMs);

    /// <summary>Removes the row (the manager deletes the bytes). Idempotent.</summary>
    void Delete(long id);
}

/// <summary>SQLite-backed upload metadata (chat-uploads_20261005).</summary>
public sealed class SqliteUploadStore : IUploadStore
{
    private const string SelectUpload =
        """
        SELECT id AS Id, room AS Room, uploader AS Uploader, share_id AS ShareId,
               name AS Name, content_type AS ContentType, file_path AS FilePath,
               size_bytes AS SizeBytes, created_ms AS CreatedMs
        FROM uploads
        """;

    private readonly IDbConnectionFactory _db;

    public SqliteUploadStore(string dbPath) : this(new QordDb(dbPath))
    {
    }

    public SqliteUploadStore(IDbConnectionFactory db) => _db = db;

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
                SELECT last_insert_rowid()
                """,
                new { room, uploader, shareId, name, contentType, filePath, sizeBytes, createdMs });
        }
        catch (SqliteException e) when (StorageConflicts.IsUniqueConstraint(e))
        {
            // UNIQUE(share_id): the 40-bit id collided; the manager deletes
            // its orphan file and remints.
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
