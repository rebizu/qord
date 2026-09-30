using System.Data.Common;
using Dapper;
using Microsoft.Data.Sqlite;

namespace Qord.Sfu.Storage;

/// <summary>One channel row: the name IS the identity (the wire carries
/// room names everywhere), kind is advisory (text|voice — no enforcement),
/// and Archived hides a channel without touching its data (archive-only:
/// no hard delete exists). CategoryId/CategoryName ride the listing for
/// the sidebar's grouping; Uncategorized sorts first.</summary>
public sealed record ChannelRow(
    string Name,
    string Kind,
    string? Topic,
    long Position,
    long? CategoryId,
    string? CategoryName,
    long CategoryPosition,
    long AllowAnonymous,
    long Discoverable,
    long Archived)
{
    public bool IsArchived => Archived != 0;
    /// <summary>Entry policy (moderation-completion_20260930): false
    /// refuses name-only (unauthenticated) JOINs; true lists the channel
    /// to unauthenticated visitors.</summary>
    public bool IsAnonymousAllowed => AllowAnonymous != 0;
    public bool IsDiscoverable => Discoverable != 0;
}

/// <summary>One sidebar category, ordered by position.</summary>
public sealed record ChannelCategoryRow(long Id, string Name, long Position);

/// <summary>Channel registry persistence (channel-lifecycle_20260929):
/// CRUD + the rename cascade across every name-keyed table (messages,
/// room_members, room_settings, room_roles, mod_actions, recordings,
/// recording_sessions, clips, bots, edits, invites, tokens) in one
/// transaction. Admin verbs live at the wire; this store is the data.
///
/// Clustering (clustering_20260930): every mutating method takes an
/// optional <c>outboxEvent</c> descriptor — when non-null it lands in
/// <c>registry_events</c> IN THE SAME TRANSACTION as the mutation, so a
/// visible mutation is always a replayable one. Only cluster-mode callers
/// pass it; SQLite has no outbox table and single-node callers never
/// set it.</summary>
public interface IChannelStore
{
    /// <summary>Creates a channel (appended at the end of the order); a
    /// duplicate name surfaces as StorageConflictException, an unknown
    /// category as InvalidOperationException.</summary>
    void Create(string name, string kind, string? topic = null, long? categoryId = null,
        string? outboxEvent = null);

    ChannelRow? Find(string name);

    /// <summary>All channels (archived included), ordered: uncategorized
    /// first, then categories by position, channels by position within.</summary>
    IReadOnlyList<ChannelRow> List();

    bool Exists(string name);

    /// <summary>Renames a channel and cascades the change through every
    /// name-keyed table in one transaction.</summary>
    void Rename(string oldName, string newName, string? outboxEvent = null);

    /// <summary>Partial attribute update; null keeps the stored value and
    /// categoryId 0 clears it (uncategorize). An empty topic string clears
    /// the topic (wire: topic=). anonymous/discoverable ride the same
    /// COALESCE semantics (null = keep).</summary>
    void Update(string name, string? topic, string? kind, long? position, long? categoryId,
        bool? anonymous = null, bool? discoverable = null, string? outboxEvent = null);

    void SetArchived(string name, bool archived, string? outboxEvent = null);

    long CreateCategory(string name, string? outboxEvent = null);

    void UpdateCategory(long id, string? newName, long? position, string? outboxEvent = null);

    /// <summary>Deletes a category; its channels become uncategorized.</summary>
    void DeleteCategory(long id, string? outboxEvent = null);

    IReadOnlyList<ChannelCategoryRow> ListCategories();
}

/// <summary>Dapper-backed channel registry (SQLite family).</summary>
public sealed class SqliteChannelStore : IChannelStore
{
    /// <summary>Every table carrying a room name column — the rename
    /// cascade updates them all in one transaction.</summary>
    internal static readonly string[] NameKeyedTables =
    [
        "messages", "room_members", "room_settings", "room_roles",
        "mod_actions", "recordings", "recording_sessions", "clips",
        "bots", "edits", "invites", "tokens",
    ];

    private const string ValidKinds = "text,voice";

    private const string SelectChannel =
        """
        SELECT c.name AS Name, c.kind AS Kind, c.topic AS Topic,
               c.position AS Position, c.category_id AS CategoryId,
               cat.name AS CategoryName, COALESCE(cat.position, -1) AS CategoryPosition,
               c.allow_anonymous AS AllowAnonymous, c.discoverable AS Discoverable,
               c.archived AS Archived
        FROM channels c LEFT JOIN channel_categories cat ON cat.id = c.category_id
        """;

    private readonly IDbConnectionFactory _db;

    public SqliteChannelStore(string dbPath) : this(new QordDb(dbPath))
    {
    }

    public SqliteChannelStore(IDbConnectionFactory db) => _db = db;

    public void Create(string name, string kind, string? topic = null, long? categoryId = null,
        string? outboxEvent = null)
    {
        if (kind is not ("text" or "voice"))
            throw new ArgumentException($"unknown channel kind '{kind}'", nameof(kind));
        using var connection = _db.Open();
        if (categoryId is not null && connection.ExecuteScalar<long>(
                "SELECT COUNT(*) FROM channel_categories WHERE id = @categoryId",
                new { categoryId }) == 0)
            throw new InvalidOperationException("no such channel category");
        try
        {
            // The outbox row lands in the SAME transaction as the mutation
            // (clustering_20260930). Single-node callers never pass an
            // event, so the table stays untouched on plain SQLite.
            using var transaction = connection.BeginTransaction();
            connection.Execute(
                """
                INSERT INTO channels (name, kind, topic, position, category_id)
                VALUES (@name, @kind, @topic, (SELECT COALESCE(MAX(position), -1) + 1 FROM channels), @categoryId)
                """,
                new { name, kind, topic, categoryId }, transaction);
            if (outboxEvent is not null)
                connection.Execute("INSERT INTO registry_events (payload, created_ms) VALUES (@outboxEvent, @nowMs)",
                    new { outboxEvent, nowMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() }, transaction);
            transaction.Commit();
        }
        catch (SqliteException e) when (StorageConflicts.IsUniqueConstraint(e))
        {
            throw StorageConflicts.Conflict(e);
        }
    }

    public ChannelRow? Find(string name)
    {
        using var connection = _db.Open();
        return connection.QuerySingleOrDefault<ChannelRow>($"{SelectChannel} WHERE c.name = @name", new { name });
    }

    public IReadOnlyList<ChannelRow> List()
    {
        using var connection = _db.Open();
        return connection.Query<ChannelRow>($"{SelectChannel} ORDER BY COALESCE(cat.position, -1), c.position, c.name").ToList();
    }

    public bool Exists(string name)
    {
        using var connection = _db.Open();
        return connection.ExecuteScalar<long>("SELECT COUNT(*) FROM channels WHERE name = @name", new { name }) > 0;
    }

    public void Rename(string oldName, string newName, string? outboxEvent = null)
    {
        using var connection = _db.Open();
        using var transaction = connection.BeginTransaction();
        try
        {
            foreach (var table in NameKeyedTables)
            {
                connection.Execute($"UPDATE {table} SET room = @newName WHERE room = @oldName",
                    new { oldName, newName }, transaction);
            }
            if (connection.Execute("UPDATE channels SET name = @newName WHERE name = @oldName",
                    new { oldName, newName }, transaction) == 0)
                throw new InvalidOperationException("no such channel");
            if (outboxEvent is not null)
                connection.Execute("INSERT INTO registry_events (payload, created_ms) VALUES (@outboxEvent, @nowMs)",
                    new { outboxEvent, nowMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() }, transaction);
            transaction.Commit();
        }
        catch (SqliteException e) when (StorageConflicts.IsUniqueConstraint(e))
        {
            throw StorageConflicts.Conflict(e);
        }
    }

    public void Update(string name, string? topic, string? kind, long? position, long? categoryId,
        bool? anonymous = null, bool? discoverable = null, string? outboxEvent = null)
    {
        if (kind is { Length: > 0 } k && k is not ("text" or "voice"))
            throw new ArgumentException($"unknown channel kind '{k}'", nameof(kind));
        using var connection = _db.Open();
        using var transaction = connection.BeginTransaction();
        connection.Execute(
            """
            UPDATE channels SET
                topic = COALESCE(@topic, topic),
                kind = COALESCE(@kind, kind),
                position = COALESCE(@position, position),
                category_id = CASE WHEN @categoryId = 0 THEN NULL
                                   WHEN @categoryId IS NULL THEN category_id
                                   ELSE @categoryId END,
                allow_anonymous = COALESCE(@anonymous, allow_anonymous),
                discoverable = COALESCE(@discoverable, discoverable)
            WHERE name = @name
            """,
            new
            {
                name,
                topic,
                kind,
                position,
                categoryId,
                anonymous = anonymous.HasValue ? (long?)Convert.ToInt64(anonymous.Value) : null,
                discoverable = discoverable.HasValue ? (long?)Convert.ToInt64(discoverable.Value) : null,
            }, transaction);
        if (outboxEvent is not null)
            connection.Execute("INSERT INTO registry_events (payload, created_ms) VALUES (@outboxEvent, @nowMs)",
                new { outboxEvent, nowMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() }, transaction);
        transaction.Commit();
    }

    public void SetArchived(string name, bool archived, string? outboxEvent = null)
    {
        using var connection = _db.Open();
        using var transaction = connection.BeginTransaction();
        connection.Execute("UPDATE channels SET archived = @archived WHERE name = @name",
            new { name, archived = archived ? 1L : 0L }, transaction);
        if (outboxEvent is not null)
            connection.Execute("INSERT INTO registry_events (payload, created_ms) VALUES (@outboxEvent, @nowMs)",
                new { outboxEvent, nowMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() }, transaction);
        transaction.Commit();
    }

    public long CreateCategory(string name, string? outboxEvent = null)
    {
        using var connection = _db.Open();
        try
        {
            // Category first, event second: last_insert_rowid() must be
            // read before the event's AUTOINCREMENT row overwrites it.
            using var transaction = connection.BeginTransaction();
            var id = connection.QuerySingle<long>(
                """
                INSERT INTO channel_categories (name, position)
                VALUES (@name, (SELECT COALESCE(MAX(position), -1) + 1 FROM channel_categories));
                SELECT last_insert_rowid()
                """,
                new { name }, transaction);
            if (outboxEvent is not null)
                connection.Execute("INSERT INTO registry_events (payload, created_ms) VALUES (@outboxEvent, @nowMs)",
                    new { outboxEvent, nowMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() }, transaction);
            transaction.Commit();
            return id;
        }
        catch (SqliteException e) when (StorageConflicts.IsUniqueConstraint(e))
        {
            throw StorageConflicts.Conflict(e);
        }
    }

    public void UpdateCategory(long id, string? newName, long? position, string? outboxEvent = null)
    {
        using var connection = _db.Open();
        using var transaction = connection.BeginTransaction();
        connection.Execute(
            "UPDATE channel_categories SET name = COALESCE(@newName, name), position = COALESCE(@position, position) WHERE id = @id",
            new { id, newName, position }, transaction);
        if (outboxEvent is not null)
            connection.Execute("INSERT INTO registry_events (payload, created_ms) VALUES (@outboxEvent, @nowMs)",
                new { outboxEvent, nowMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() }, transaction);
        transaction.Commit();
    }

    public void DeleteCategory(long id, string? outboxEvent = null)
    {
        using var connection = _db.Open();
        using var transaction = connection.BeginTransaction();
        connection.Execute("UPDATE channels SET category_id = NULL WHERE category_id = @id",
            new { id }, transaction);
        connection.Execute("DELETE FROM channel_categories WHERE id = @id", new { id }, transaction);
        if (outboxEvent is not null)
            connection.Execute("INSERT INTO registry_events (payload, created_ms) VALUES (@outboxEvent, @nowMs)",
                new { outboxEvent, nowMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() }, transaction);
        transaction.Commit();
    }

    public IReadOnlyList<ChannelCategoryRow> ListCategories()
    {
        using var connection = _db.Open();
        return connection.Query<ChannelCategoryRow>(
            "SELECT id AS Id, name AS Name, position AS Position FROM channel_categories ORDER BY position, id").ToList();
    }
}
