namespace Qord.Sfu.Storage;

/// <summary>One node in the cluster (clustering_20260930): its client-reachable
/// URL and the last time it proved aliveness. Server-provider tables only —
/// a SQLite file cannot be shared, so single-node deployments never see them.</summary>
public sealed record ClusterNodeRow(string NodeId, string PublicUrl, long LastHeartbeat);

/// <summary>Who owns a room right now. A room lives entirely on one node;
/// a JOIN on a foreign node answers HOME with the owner's public URL.</summary>
public sealed record RoomOwnerRow(string Room, string NodeId, long ClaimedMs, long LastHeartbeat);

/// <summary>One registry-outbox event: the serialized channel/category
/// mutation every node replays (exactly once, after its cursor) to converge
/// its sidebar and live-room state.</summary>
public sealed record RegistryEventRow(long Id, string Payload);

/// <summary>Cluster coordination state in the shared server database
/// (clustering_20260930): node heartbeats, room ownership with expiry
/// re-homing, and the registry event outbox. There is deliberately no
/// node-to-node messaging — rows in the shared database ARE the protocol.
/// SQLite deployments have no implementation of this family (single-node
/// by construction); the runtime consults <see cref="ClusterConfig"/> to
/// know whether cluster mode is active at all.</summary>
public interface IClusterStore
{
    /// <summary>Registers the node or refreshes its liveness (idempotent
    /// upsert — the URL may change across restarts).</summary>
    void HeartbeatNode(string nodeId, string publicUrl, long nowMs);

    ClusterNodeRow? FindNode(string nodeId);

    /// <summary>Attempts to own <paramref name="room"/>. The unique-room
    /// insert arbitrates a race: on success the caller's row comes back;
    /// on a loss the winner's row is returned. A claim whose heartbeat is
    /// older than <paramref name="staleBeforeMs"/> is dead (its node died)
    /// and is stolen instead — auto re-home. Callers HOME on any foreign
    /// row they get back.</summary>
    RoomOwnerRow ClaimRoom(string room, string nodeId, long nowMs, long staleBeforeMs);

    /// <summary>The current owner, or null when the room is unowned.</summary>
    RoomOwnerRow? FindOwner(string room);

    /// <summary>Refreshes MY claim's liveness; a foreign node's call is a
    /// no-op (ownership is never created here, only kept alive).</summary>
    void HeartbeatRoom(string room, string nodeId, long nowMs);

    /// <summary>Releases MY claim (last member left). Only the owning
    /// node's release removes the row.</summary>
    bool ReleaseRoom(string room, string nodeId);

    /// <summary>Drops claims whose heartbeat is older than the threshold —
    /// the hygiene half of auto re-home (dead nodes' rooms stop
    /// accumulating; the JOIN-time steal already handles re-homing).
    /// Returns the number of rows removed.</summary>
    int ExpireStaleRooms(long staleBeforeMs);

    /// <summary>Appends one outbox event in the caller's scope (the writer
    /// runs it in the mutation's transaction) and returns its id — the
    /// poll cursor advances to it.</summary>
    long AppendRegistryEvent(string payload, long nowMs);

    /// <summary>Outbox events after the cursor, oldest first — the
    /// exactly-once feed every node polls.</summary>
    IReadOnlyList<RegistryEventRow> RegistryEventsSince(long cursor, int limit);

    /// <summary>The outbox's current head id (0 when empty) — a syncing
    /// node starts its cursor here: the registry tables are shared, so a
    /// booting node is already consistent and skips dead history.</summary>
    long RegistryHead();
}
