using Dapper;
using MySqlConnector;

namespace Qord.Sfu.Storage;

/// <summary>MySQL-backed cluster coordination state (clustering_20260930).
/// Claim arbitration leans on the room's PRIMARY KEY: the loser's INSERT
/// raises ER_DUP_ENTRY and it reads (or, when the winner is stale, steals
/// from) the winner in the same call.</summary>
public sealed class MyClusterStore : IClusterStore
{
    private readonly IDbConnectionFactory _db;

    public MyClusterStore(IDbConnectionFactory db) => _db = db;

    public void HeartbeatNode(string nodeId, string publicUrl, long nowMs)
    {
        using var connection = _db.Open();
        connection.Execute(
            """
            INSERT INTO cluster_nodes (node_id, public_url, last_heartbeat)
            VALUES (@nodeId, @publicUrl, @nowMs)
            ON DUPLICATE KEY UPDATE
                public_url = VALUES(public_url),
                last_heartbeat = VALUES(last_heartbeat)
            """,
            new { nodeId, publicUrl, nowMs });
    }

    public ClusterNodeRow? FindNode(string nodeId)
    {
        using var connection = _db.Open();
        return connection.QuerySingleOrDefault<ClusterNodeRow>(
            "SELECT node_id AS \"NodeId\", public_url AS \"PublicUrl\", last_heartbeat AS \"LastHeartbeat\" " +
            "FROM cluster_nodes WHERE node_id = @nodeId",
            new { nodeId });
    }

    public RoomOwnerRow ClaimRoom(string room, string nodeId, long nowMs, long staleBeforeMs)
    {
        using var connection = _db.Open();
        try
        {
            connection.Execute(
                "INSERT INTO room_owners (room, node_id, claimed_ms, last_heartbeat) VALUES (@room, @nodeId, @nowMs, @nowMs)",
                new { room, nodeId, nowMs });
            return new RoomOwnerRow(room, nodeId, nowMs, nowMs);
        }
        catch (MySqlException e) when (StorageConflicts.IsUniqueConstraint(e))
        {
            var existing = ReadOwner(connection, room);
            if (existing is null)
            {
                // Another node's expiry sweep deleted the stale claim
                // between our conflict and this read — the room is
                // unowned now. Retry: the INSERT cannot conflict on a
                // stale row again (a fresh winner would have been read
                // above), so the recursion is bounded at one level.
                return ClaimRoom(room, nodeId, nowMs, staleBeforeMs);
            }
            if (existing.LastHeartbeat >= staleBeforeMs)
                return existing; // fresh foreign winner — the caller HOMEs
            // Dead claim (its node died): steal it. The freshness predicate
            // re-checks atomically, so a last-gasp heartbeat beats the steal.
            var stolen = connection.Execute(
                """
                UPDATE room_owners SET node_id = @nodeId, claimed_ms = @nowMs, last_heartbeat = @nowMs
                WHERE room = @room AND last_heartbeat < @staleBeforeMs
                """,
                new { room, nodeId, nowMs, staleBeforeMs });
            return stolen == 1 ? new RoomOwnerRow(room, nodeId, nowMs, nowMs) : ReadOwner(connection, room)!;
        }
    }

    public RoomOwnerRow? FindOwner(string room)
    {
        using var connection = _db.Open();
        return ReadOwner(connection, room);
    }

    private static RoomOwnerRow? ReadOwner(System.Data.Common.DbConnection connection, string room) =>
        connection.QuerySingleOrDefault<RoomOwnerRow>(
            "SELECT room AS \"Room\", node_id AS \"NodeId\", claimed_ms AS \"ClaimedMs\", " +
            "last_heartbeat AS \"LastHeartbeat\" FROM room_owners WHERE room = @room",
            new { room });

    public void HeartbeatRoom(string room, string nodeId, long nowMs)
    {
        using var connection = _db.Open();
        connection.Execute(
            "UPDATE room_owners SET last_heartbeat = @nowMs WHERE room = @room AND node_id = @nodeId",
            new { room, nodeId, nowMs });
    }

    public bool ReleaseRoom(string room, string nodeId)
    {
        using var connection = _db.Open();
        return connection.Execute(
            "DELETE FROM room_owners WHERE room = @room AND node_id = @nodeId",
            new { room, nodeId }) > 0;
    }

    public int ExpireStaleRooms(long staleBeforeMs)
    {
        using var connection = _db.Open();
        return connection.Execute(
            "DELETE FROM room_owners WHERE last_heartbeat < @staleBeforeMs",
            new { staleBeforeMs });
    }

    public long AppendRegistryEvent(string payload, long nowMs)
    {
        using var connection = _db.Open();
        return connection.QuerySingle<long>(
            "INSERT INTO registry_events (payload, created_ms) VALUES (@payload, @nowMs); " +
            "SELECT LAST_INSERT_ID()",
            new { payload, nowMs });
    }

    public IReadOnlyList<RegistryEventRow> RegistryEventsSince(long cursor, int limit)
    {
        using var connection = _db.Open();
        return connection.Query<RegistryEventRow>(
                "SELECT id AS \"Id\", payload AS \"Payload\" FROM registry_events " +
                "WHERE id > @cursor ORDER BY id ASC LIMIT @limit",
                new { cursor, limit })
            .ToList();
    }

    public long RegistryHead()
    {
        using var connection = _db.Open();
        return connection.ExecuteScalar<long>("SELECT COALESCE(MAX(id), 0) FROM registry_events");
    }
}
