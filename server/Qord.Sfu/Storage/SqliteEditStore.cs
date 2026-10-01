using Dapper;
using Microsoft.Data.Sqlite;

namespace Qord.Sfu.Storage;

/// <summary>One saved edit-decision list: the owning account, its room, a
/// display title, and the EDL JSON body (stored verbatim — the server never
/// interprets media semantics inside it, envelope-only). Share is the public
/// /e/&lt;share&gt; replay id (editor-share-mix_20261001); null = not yet
/// shared.</summary>
public sealed record EditRow(long Id, string Room, long UserId, string Title, string Edl, long CreatedMs, long UpdatedMs, string? Share = null);

/// <summary>Clip-editor EDL persistence: CRUD for saved timelines.
/// Ownership and membership are enforced at the endpoint layer; the store
/// is the verbatim-JSON persistence.</summary>
public interface IEditStore
{
    /// <summary>Creates an edit; returns the new row.</summary>
    EditRow Create(string room, long userId, string title, string edl);

    /// <summary>Lists a room's edits, newest first.</summary>
    IReadOnlyList<EditRow> List(string room);

    /// <summary>Looks an edit up by id, or null.</summary>
    EditRow? Find(long id);

    /// <summary>Replaces the EDL body (and optional title); true when the
    /// edit existed.</summary>
    bool Update(long id, string edl, string? title = null);

    /// <summary>Deletes an edit; true when it existed.</summary>
    bool Delete(long id);

    /// <summary>Sets the edit's public share id (the /e/&lt;share&gt; key);
    /// false when the edit vanished. A duplicate share id surfaces as
    /// StorageConflictException — the endpoint remints (track-1
    /// storage-conflict rule).</summary>
    bool SetShare(long id, string share);

    /// <summary>Looks an edit up by its public share id, or null.</summary>
    EditRow? FindByShare(string share);
}

/// <summary>Dapper-backed edit store (clip-editor_20260924): CRUD for the
/// clip editor's saved timelines. Ownership and membership are enforced at
/// the endpoint layer; the store is the verbatim-JSON persistence.</summary>
public sealed class SqliteEditStore : IEditStore
{
    private const string SelectEdit =
        """
        SELECT id AS Id, room AS Room, user_id AS UserId, title AS Title,
               edl AS Edl, created_ms AS CreatedMs, updated_ms AS UpdatedMs,
               share AS Share
        FROM edits
        """;

    private readonly IDbConnectionFactory _db;

    public SqliteEditStore(string dbPath) : this(new QordDb(dbPath))
    {
    }

    public SqliteEditStore(IDbConnectionFactory db) => _db = db;

    /// <summary>Creates an edit; returns the new row.</summary>
    public EditRow Create(string room, long userId, string title, string edl)
    {
        var nowMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
        using var connection = _db.Open();
        var id = connection.QuerySingle<long>(
            """
            INSERT INTO edits (room, user_id, title, edl, created_ms, updated_ms)
            VALUES (@room, @userId, @title, @edl, @nowMs, @nowMs);
            SELECT last_insert_rowid()
            """,
            new { room, userId, title, edl, nowMs });
        return new EditRow(id, room, userId, title, edl, nowMs, nowMs);
    }

    /// <summary>Lists a room's edits, newest first (listing shape only —
    /// the caller joins the owner's name for labels).</summary>
    public IReadOnlyList<EditRow> List(string room)
    {
        using var connection = _db.Open();
        return connection.Query<EditRow>($"{SelectEdit} WHERE room = @room ORDER BY id DESC", new { room }).ToList();
    }

    /// <summary>Looks an edit up by id, or null.</summary>
    public EditRow? Find(long id)
    {
        using var connection = _db.Open();
        return connection.QuerySingleOrDefault<EditRow>($"{SelectEdit} WHERE id = @id", new { id });
    }

    /// <summary>Replaces the EDL body (and optional title); true when the
    /// edit existed.</summary>
    public bool Update(long id, string edl, string? title = null)
    {
        using var connection = _db.Open();
        return title is null
            ? connection.Execute(
                "UPDATE edits SET edl = @edl, updated_ms = @nowMs WHERE id = @id",
                new { edl, id, nowMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() }) > 0
            : connection.Execute(
                "UPDATE edits SET edl = @edl, title = @title, updated_ms = @nowMs WHERE id = @id",
                new { edl, title, id, nowMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() }) > 0;
    }

    /// <summary>Deletes an edit; true when it existed.</summary>
    public bool Delete(long id)
    {
        using var connection = _db.Open();
        return connection.Execute("DELETE FROM edits WHERE id = @id", new { id }) > 0;
    }

    /// <summary>Sets the edit's public share id; false when the edit
    /// vanished. A duplicate share id throws the neutral storage conflict —
    /// the endpoint remints (clip Insert precedent). Affected-count note:
    /// MySQL's found-rows default reports 0 for a same-value update, so
    /// callers treat false as "gone" only — the mint flow reads the row
    /// first and short-circuits on an existing share.</summary>
    public bool SetShare(long id, string share)
    {
        using var connection = _db.Open();
        try
        {
            return connection.Execute(
                "UPDATE edits SET share = @share WHERE id = @id",
                new { share, id }) > 0;
        }
        catch (SqliteException e) when (StorageConflicts.IsUniqueConstraint(e))
        {
            throw StorageConflicts.Conflict(e);
        }
    }

    /// <summary>Looks an edit up by its public share id, or null.</summary>
    public EditRow? FindByShare(string share)
    {
        using var connection = _db.Open();
        return connection.QuerySingleOrDefault<EditRow>($"{SelectEdit} WHERE share = @share", new { share });
    }
}
