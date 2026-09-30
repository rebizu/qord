using Qord.Sfu.Rooms;
using Qord.Sfu.Storage;

namespace Qord.Sfu;

/// <summary>One node's live cluster role (clustering_20260930): identity,
/// the shared-database store, and the tuning constants. Null everywhere =
/// single-node — every cluster seam checks for this first, so a deployment
/// without QORD_NODE_ID behaves byte-for-byte as before. The runtime owns
/// the ownership lifecycle the session loop consults (JOIN gate, release on
/// last leave) and the tick Program.cs drives (node + room heartbeats, then
/// the stale sweep — refresh first, or the sweep would eat live rooms whose
/// heartbeat is one tick old).</summary>
public sealed class ClusterRuntime
{
    private readonly ClusterConfig _config;
    private readonly IClusterStore _store;
    private readonly RoomRegistry _rooms;
    private readonly Func<long> _clock;

    /// <summary>Heartbeat cadence (node row + owned rooms), ms.</summary>
    public long HeartbeatMs { get; }

    /// <summary>A claim whose heartbeat is older than this window is dead
    /// (its node died) and re-claimable — auto re-home.</summary>
    public long ExpiryMs { get; }

    public ClusterRuntime(ClusterConfig config, IClusterStore store, RoomRegistry rooms,
        long heartbeatMs = 5000, long expiryMs = 20000, Func<long>? clock = null)
    {
        _config = config;
        _store = store;
        _rooms = rooms;
        HeartbeatMs = heartbeatMs;
        ExpiryMs = expiryMs;
        _clock = clock ?? (() => DateTimeOffset.UtcNow.ToUnixTimeMilliseconds());
        // Register immediately: a JOIN can arrive before the first heartbeat
        // tick, and the HOME path must resolve this node's URL for the
        // rooms it wins.
        _store.HeartbeatNode(_config.NodeId, _config.PublicUrl, _clock());
    }

    public string NodeId => _config.NodeId;

    /// <summary>The URL clients receive in HOME lines (QORD_PUBLIC_URL or
    /// the first bound address — operator's own reachable config).</summary>
    public string PublicUrl => _config.PublicUrl;

    public IClusterStore Store => _store;

    /// <summary>The JOIN ownership gate: claims the room for this node (an
    /// unowned or expired room is claimable; the unique-PK insert
    /// arbitrates a cross-node race) and returns the effective owner. A
    /// foreign row means "no join happens" — the session answers HOME with
    /// that node's public URL and the client relocates.</summary>
    public RoomOwnerRow Claim(string room)
    {
        var now = _clock();
        // Refresh the node row in the same call: the losing side resolves
        // the winner's URL from it, so it must exist however long ago the
        // last tick ran.
        _store.HeartbeatNode(NodeId, PublicUrl, now);
        return _store.ClaimRoom(room, NodeId, now, now - ExpiryMs);
    }

    /// <summary>After a leave/disconnect: a room with no live members
    /// releases its claim so another node can take it immediately (expired
    /// claims would also re-home, but why wait).</summary>
    public void ReleaseIfEmpty(string room)
    {
        if (_rooms.MembersSnapshot(room).Count == 0)
            _store.ReleaseRoom(room, NodeId);
    }

    /// <summary>One heartbeat cadence: the node row, then every room with
    /// live local members, then the stale sweep. Program.cs drives this
    /// from a PeriodicTimer; loopback tests call it directly.</summary>
    public void HeartbeatTick()
    {
        var now = _clock();
        _store.HeartbeatNode(NodeId, PublicUrl, now);
        foreach (var room in _rooms.RoomNames())
            _store.HeartbeatRoom(room, NodeId, now);
        // The sweep runs AFTER the refresh: only claims that stayed dead
        // across the whole window are dropped.
        _store.ExpireStaleRooms(now - ExpiryMs);
    }
}
