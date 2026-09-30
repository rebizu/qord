using System.Net.WebSockets;
using System.Text;
using Xunit;
using Qord.Sfu;
using Qord.Sfu.Storage;

namespace Qord.Sfu.Tests;

// HOME emission (clustering_20260930 Phase 2): the JOIN ownership gate in
// the session loop. Two hosts share ONE IClusterStore (the in-memory fake
// below, semantics mirrored from the Pg/My implementations whose real
// contracts the Phase 1 parity battery pins); the two-node live gate
// (Phase 4) proves the real cross-process story on Postgres. Timers are
// Program-scoped by design — tests drive HeartbeatTick and a mutable clock
// directly, so expiry is deterministic with no sleeps.

/// <summary>In-memory IClusterStore with the documented claim semantics:
/// unique-room arbitration (loser reads the fresh winner), freshness-
/// predicated steal, owner-only heartbeat/release.</summary>
internal sealed class FakeClusterStore : IClusterStore
{
    private readonly object _gate = new();
    private readonly Dictionary<string, ClusterNodeRow> _nodes = new();
    private readonly Dictionary<string, RoomOwnerRow> _owners = new();
    private readonly List<RegistryEventRow> _events = new();
    private long _nextEventId = 1;

    public void HeartbeatNode(string nodeId, string publicUrl, long nowMs)
    {
        lock (_gate)
            _nodes[nodeId] = new ClusterNodeRow(nodeId, publicUrl, nowMs);
    }

    public ClusterNodeRow? FindNode(string nodeId)
    {
        lock (_gate)
            return _nodes.TryGetValue(nodeId, out var node) ? node : null;
    }

    public RoomOwnerRow ClaimRoom(string room, string nodeId, long nowMs, long staleBeforeMs)
    {
        lock (_gate)
        {
            if (_owners.TryGetValue(room, out var existing))
            {
                if (existing.LastHeartbeat >= staleBeforeMs)
                    return existing;
                var stolen = new RoomOwnerRow(room, nodeId, nowMs, nowMs);
                _owners[room] = stolen;
                return stolen;
            }
            var mine = new RoomOwnerRow(room, nodeId, nowMs, nowMs);
            _owners[room] = mine;
            return mine;
        }
    }

    public RoomOwnerRow? FindOwner(string room)
    {
        lock (_gate)
            return _owners.TryGetValue(room, out var owner) ? owner : null;
    }

    public void HeartbeatRoom(string room, string nodeId, long nowMs)
    {
        lock (_gate)
        {
            if (_owners.TryGetValue(room, out var owner) && owner.NodeId == nodeId)
                _owners[room] = owner with { LastHeartbeat = nowMs };
        }
    }

    public bool ReleaseRoom(string room, string nodeId)
    {
        lock (_gate)
        {
            if (!_owners.TryGetValue(room, out var owner) || owner.NodeId != nodeId)
                return false;
            _owners.Remove(room);
            return true;
        }
    }

    public long AppendRegistryEvent(string payload, long nowMs)
    {
        lock (_gate)
        {
            var id = _nextEventId++;
            _events.Add(new RegistryEventRow(id, payload));
            return id;
        }
    }

    public IReadOnlyList<RegistryEventRow> RegistryEventsSince(long cursor, int limit)
    {
        lock (_gate)
            return _events.Where(e => e.Id > cursor).OrderBy(e => e.Id).Take(limit).ToList();
    }

    public int ExpireStaleRooms(long staleBeforeMs)
    {
        lock (_gate)
        {
            var dead = _owners.Values.Where(o => o.LastHeartbeat < staleBeforeMs)
                .Select(o => o.Room).ToList();
            foreach (var room in dead)
                _owners.Remove(room);
            return dead.Count;
        }
    }
    public long RegistryHead()
    {
        lock (_gate)
            return _events.Count == 0 ? 0 : _events.Max(e => e.Id);
    }
}

public class ClusterHomeLoopbackTests : IAsyncDisposable
{
    private readonly FakeClusterStore _store = new();
    private readonly List<ClientWebSocket> _sockets = new();
    private readonly List<SfuHost> _hosts = new();

    private long _now = 1000;

    /// <summary>A cluster-mode host over the shared fake store; the clock
    /// seam makes expiry deterministic (Program.cs ticks the same runtime
    /// from a real PeriodicTimer — never tests).</summary>
    private SfuHost ClusterHost(string nodeId, string publicUrl)
    {
        var host = new SfuHost();
        host.ClusterRuntime = new ClusterRuntime(
            new ClusterConfig(nodeId, publicUrl), _store, host.Rooms,
            heartbeatMs: 5000, expiryMs: 20000, clock: () => _now);
        _hosts.Add(host);
        return host;
    }

    [Fact]
    public async Task ForeignOwnedRoomAnswersHomeAndNeverJoins()
    {
        var hostA = ClusterHost("node-a", "http://10.0.0.1:8080");
        var hostB = ClusterHost("node-b", "http://10.0.0.2:8080");
        var wsA = await ConnectAsync(await StartAsync(hostA));
        await SendLineAsync(wsA, "JOIN general name=alice");
        Assert.Equal("OK", await ReadLineAsync(wsA)); // unowned → claimed + joined

        var wsB = await ConnectAsync(await StartAsync(hostB));
        await SendLineAsync(wsB, "JOIN general name=bob");
        Assert.Equal("HOME room=general node=http://10.0.0.1:8080", await ReadLineAsync(wsB));

        // NO join happened on B: the same socket can join another room
        // (RequireNotJoined would refuse if the session had joined).
        await SendLineAsync(wsB, "JOIN Lounge name=bob");
        Assert.Equal("OK", await ReadLineAsync(wsB));
        Assert.Equal("node-b", _store.FindOwner("Lounge")!.NodeId);
    }

    [Fact]
    public async Task ClaimRaceLoserHomesToTheWinner()
    {
        // Sequential arbitration (the simultaneous race is pinned at the
        // store level in Phase 1): A claims; B's insert loses and reads the
        // fresh winner — HOME, never a join.
        var hostA = ClusterHost("node-a", "http://a.example");
        var hostB = ClusterHost("node-b", "http://b.example");
        var wsA = await ConnectAsync(await StartAsync(hostA));
        await SendLineAsync(wsA, "JOIN general name=alice");
        Assert.Equal("OK", await ReadLineAsync(wsA));

        var wsB = await ConnectAsync(await StartAsync(hostB));
        await SendLineAsync(wsB, "JOIN general name=bob");
        Assert.Equal("HOME room=general node=http://a.example", await ReadLineAsync(wsB));
    }

    [Fact]
    public async Task SecondLocalSessionJoinsWithoutHome()
    {
        var hostA = ClusterHost("node-a", "http://a.example");
        var wsUrl = await StartAsync(hostA);
        var wsA = await ConnectAsync(wsUrl);
        await SendLineAsync(wsA, "JOIN general name=alice");
        Assert.Equal("OK", await ReadLineAsync(wsA));

        var wsA2 = await ConnectAsync(wsUrl);
        await SendLineAsync(wsA2, "JOIN general name=aileen");
        Assert.Equal("OK", await ReadLineAsync(wsA2)); // owner re-read = me → join
    }

    [Fact]
    public async Task LastLeaveReleasesTheClaimButNotBefore()
    {
        var hostA = ClusterHost("node-a", "http://a.example");
        var wsUrl = await StartAsync(hostA);
        var wsA = await ConnectAsync(wsUrl);
        await SendLineAsync(wsA, "JOIN general name=alice");
        Assert.Equal("OK", await ReadLineAsync(wsA));
        var wsA2 = await ConnectAsync(wsUrl);
        await SendLineAsync(wsA2, "JOIN general name=aileen");
        // A second joiner receives her own JOINED relay before the OK.
        await ExpectLineAsync(wsA2, "OK");

        // First member leaves: a live member remains → claim stays. LEFT is
        // sent after the release seam, so reading it syncs the asserts.
        await SendLineAsync(wsA, "LEAVE");
        await ExpectLineAsync(wsA, "OK");
        await ExpectLineAsync(wsA, "LEFT");
        Assert.Equal("node-a", _store.FindOwner("general")!.NodeId);

        // Last member leaves → the room is released for anyone else.
        await SendLineAsync(wsA2, "LEAVE");
        await ExpectLineAsync(wsA2, "OK");
        await ExpectLineAsync(wsA2, "LEFT");
        Assert.Null(_store.FindOwner("general"));

        // And the room is joinable (re-claimable) again.
        var again = await ConnectAsync(wsUrl);
        await SendLineAsync(again, "JOIN general name=round2");
        await ExpectLineAsync(again, "OK");
        Assert.Equal("node-a", _store.FindOwner("general")!.NodeId);
    }

    [Fact]
    public async Task HeartbeatTickRefreshesNodeAndLiveRoomsAndSweepsStale()
    {
        var hostA = ClusterHost("node-a", "http://a.example");
        var wsA = await ConnectAsync(await StartAsync(hostA));
        await SendLineAsync(wsA, "JOIN general name=alice");
        Assert.Equal("OK", await ReadLineAsync(wsA));

        // A foreign node claimed "ghost" and died at t=1000.
        _store.ClaimRoom("ghost", "ghost-node", nowMs: 1000, staleBeforeMs: 0);

        hostA.ClusterRuntime!.HeartbeatTick();
        Assert.Equal(1000, _store.FindOwner("general")!.LastHeartbeat);
        Assert.Equal(1000, _store.FindNode("node-a")!.LastHeartbeat);
        Assert.NotNull(_store.FindOwner("ghost")); // inside the expiry window

        // 21s later the ghost is past now − expiry and is swept, while the
        // live room (refreshed first in the same tick) survives.
        _now = 30001;
        hostA.ClusterRuntime!.HeartbeatTick();
        Assert.Equal(30001, _store.FindOwner("general")!.LastHeartbeat);
        Assert.Equal(30001, _store.FindNode("node-a")!.LastHeartbeat);
        Assert.Null(_store.FindOwner("ghost"));
    }

    [Fact]
    public async Task ExpiredClaimReHomesToTheNextJoiner()
    {
        var hostA = ClusterHost("node-a", "http://a.example");
        var hostB = ClusterHost("node-b", "http://b.example");
        var wsA = await ConnectAsync(await StartAsync(hostA));
        await SendLineAsync(wsA, "JOIN general name=alice");
        Assert.Equal("OK", await ReadLineAsync(wsA));

        // Node A stops heartbeating (dead); the 20s expiry passes.
        _now = 30001;

        // A client lands on B: the steal succeeds and B owns the room —
        // auto re-home, the joining client simply lands on the new owner.
        var wsB = await ConnectAsync(await StartAsync(hostB));
        await SendLineAsync(wsB, "JOIN general name=bob");
        Assert.Equal("OK", await ReadLineAsync(wsB));
        Assert.Equal("node-b", _store.FindOwner("general")!.NodeId);
    }

    [Fact]
    public async Task SingleNodeCompositionNeverHomes()
    {
        // No node id → no cluster runtime → byte-for-byte today's behavior.
        var host = new SfuHost();
        _hosts.Add(host);
        var ws = await ConnectAsync(await StartAsync(host));
        await SendLineAsync(ws, "JOIN general name=alice");
        Assert.Equal("OK", await ReadLineAsync(ws)); // first reply, no HOME first
        Assert.Null(host.ClusterRuntime);
    }

    [Fact]
    public async Task HomeSessionStaysUsableButUnjoined()
    {
        // After HOME the socket stays usable but unjoined; a LEAVE on it is
        // a harmless no-op (release must not touch the owner's claim).
        var hostA = ClusterHost("node-a", "http://a.example");
        var hostB = ClusterHost("node-b", "http://b.example");
        var wsA = await ConnectAsync(await StartAsync(hostA));
        await SendLineAsync(wsA, "JOIN general name=alice");
        Assert.Equal("OK", await ReadLineAsync(wsA));

        var wsB = await ConnectAsync(await StartAsync(hostB));
        await SendLineAsync(wsB, "JOIN general name=bob");
        Assert.StartsWith("HOME", await ReadLineAsync(wsB));
        // LEAVE on a never-joined session is refused — the strongest proof
        // the HOME path performed no join.
        await SendLineAsync(wsB, "LEAVE");
        Assert.Equal("ERR reason=JOIN%20a%20room%20first", await ReadLineAsync(wsB));
        Assert.Equal("node-a", _store.FindOwner("general")!.NodeId);
    }

    private async Task<string> StartAsync(SfuHost host)
    {
        var url = await host.StartAsync();
        return url.TrimEnd('/').Replace("http://", "ws://") + "/ws";
    }

    private async Task<ClientWebSocket> ConnectAsync(string wsUrl)
    {
        var ws = new ClientWebSocket();
        await ws.ConnectAsync(new Uri(wsUrl), CancellationToken.None);
        _sockets.Add(ws);
        return ws;
    }

    private static async Task<string> ExpectLineAsync(WebSocket ws, string prefix, int timeoutMs = 5000)
    {
        var deadline = DateTime.UtcNow.AddMilliseconds(timeoutMs);
        while (true)
        {
            string line;
            try
            {
                line = await ReadLineAsync(ws, (int)Math.Max(1, (deadline - DateTime.UtcNow).TotalMilliseconds));
            }
            catch (WebSocketException)
            {
                break;
            }
            if (line.StartsWith(prefix))
                return line;
        }
        throw new TimeoutException($"no line starting '{prefix}'");
    }

    private static async Task SendLineAsync(WebSocket ws, string line)
    {
        var bytes = Encoding.UTF8.GetBytes(line + "\n");
        await ws.SendAsync(new ArraySegment<byte>(bytes), WebSocketMessageType.Text, true, CancellationToken.None);
    }

    private static async Task<string> ReadLineAsync(WebSocket ws, int timeoutMs = 5000)
    {
        var buffer = new byte[16 * 1024];
        using var cts = new CancellationTokenSource(timeoutMs);
        while (true)
        {
            var result = await ws.ReceiveAsync(new ArraySegment<byte>(buffer), cts.Token);
            Assert.NotEqual(WebSocketMessageType.Close, result.MessageType);
            var text = Encoding.UTF8.GetString(buffer, 0, result.Count);
            if (text.EndsWith('\n'))
                text = text[..^1];
            if (text.Length > 0)
                return text;
        }
    }

    public async ValueTask DisposeAsync()
    {
        foreach (var ws in _sockets)
            ws.Dispose();
        foreach (var host in _hosts)
            await host.DisposeAsync();
    }
}
