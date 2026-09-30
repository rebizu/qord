using Dapper;
using Npgsql;

namespace Qord.Sfu.Storage;

/// <summary>Postgres-backed channel registry (channel-lifecycle_20260929).
/// Materialization follows the storage-track PG rules: quoted aliases,
/// intermediate records whose constructor parameters match the reader's
/// column names and types exactly.</summary>
public sealed class PgChannelStore : IChannelStore
{
    private const string SelectChannel =
        """
        SELECT c.name AS "Name", c.kind AS "Kind", c.topic AS "Topic",
               c.position AS "Position", c.category_id AS "CategoryId",
               cat.name AS "CategoryName", COALESCE(cat.position, -1) AS "CategoryPosition",
               c.allow_anonymous::bigint AS "AllowAnonymous", c.discoverable::bigint AS "Discoverable",
               c.archived::bigint AS "Archived"
        FROM channels c LEFT JOIN channel_categories cat ON cat.id = c.category_id
        """;

    // Constructor matches the reader exactly (bigint→long, integer→int);
    // NULL bigint materializes as 0 through the non-nullable long.
    private sealed record Row(string Name, string Kind, string Topic, long Position, long CategoryId, string CategoryName, long CategoryPosition, long AllowAnonymous, long Discoverable, long Archived);

    private readonly IDbConnectionFactory _db;

    public PgChannelStore(IDbConnectionFactory db) => _db = db;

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
            // (clustering_20260930): a visible change is always replayable.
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
        catch (PostgresException e) when (StorageConflicts.IsUniqueConstraint(e))
        {
            throw StorageConflicts.Conflict(e);
        }
    }

    public ChannelRow? Find(string name)
    {
        using var connection = _db.Open();
        var row = connection.QuerySingleOrDefault<Row>($"{SelectChannel} WHERE c.name = @name", new { name });
        return row is null ? null : ToChannelRow(row);
    }

    public IReadOnlyList<ChannelRow> List()
    {
        using var connection = _db.Open();
        return connection.Query<Row>($"{SelectChannel} ORDER BY COALESCE(cat.position, -1), c.position, c.name")
            .Select(ToChannelRow).ToList();
    }

    private static ChannelRow ToChannelRow(Row r) => new(
        r.Name, r.Kind,
        Topic: r.Topic,
        Position: r.Position,
        CategoryId: r.CategoryId == 0 ? null : r.CategoryId,
        CategoryName: r.CategoryName,
        CategoryPosition: r.CategoryPosition,
        AllowAnonymous: r.AllowAnonymous,
        Discoverable: r.Discoverable,
        Archived: r.Archived);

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
            foreach (var table in SqliteChannelStore.NameKeyedTables)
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
            // Cluster claims follow the room (clustering_20260930): the
            // owning node's claim moves with the rename so its heartbeat
            // keeps refreshing the room it still serves. Server providers
            // always carry room_owners; SQLite (single-node, no cluster
            // state) skips this statement.
            connection.Execute("UPDATE room_owners SET room = @newName WHERE room = @oldName",
                new { oldName, newName }, transaction);
            transaction.Commit();
        }
        catch (PostgresException e) when (StorageConflicts.IsUniqueConstraint(e))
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
            // Category first, event second: the RETURNING id must come
            // from the category insert (clustering_20260930).
            using var transaction = connection.BeginTransaction();
            var id = connection.QuerySingle<long>(
                """
                INSERT INTO channel_categories (name, position)
                VALUES (@name, (SELECT COALESCE(MAX(position), -1) + 1 FROM channel_categories))
                RETURNING id
                """,
                new { name }, transaction);
            if (outboxEvent is not null)
                connection.Execute("INSERT INTO registry_events (payload, created_ms) VALUES (@outboxEvent, @nowMs)",
                    new { outboxEvent, nowMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() }, transaction);
            transaction.Commit();
            return id;
        }
        catch (PostgresException e) when (StorageConflicts.IsUniqueConstraint(e))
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
            "SELECT id AS \"Id\", name AS \"Name\", position AS \"Position\" FROM channel_categories ORDER BY position, id").ToList();
    }
}
