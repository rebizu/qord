using System.Net.WebSockets;
using System.Text;
using Dapper;
using Microsoft.Data.Sqlite;
using Xunit;
using Qord.Sfu;
using Qord.Sfu.Storage;

namespace Qord.Sfu.Tests;

// Registry outbox sync (clustering_20260930 Phase 3): channel/category
// mutations write a registry_events row in the SAME transaction, every node
// polls ~1/s and replays events it hasn't seen — firing the same local
// CHANNEL broadcasts its own mutation handlers would fire, and applying the
// live-room effects on the owning node (rename moves the live registry
// entry, archive kicks in place). Category ops mirror the handlers exactly:
// no broadcast, the next CHANNELS listing carries them.
//
// The pipeline is provider-neutral, so the loopback shares ONE SQLite
// database between the two hosts (the store contracts — including the
// same-transaction outbox row — are pinned on Postgres + MySQL in
// ClusterStoreTests; the real two-node story is the Phase 4 gate).

/// <summary>The loopback's cluster view: node/owner state lives in the
/// fake; the OUTBOX is the real <c>registry_events</c> table the real
/// channel store writes in its transactions — the poller must read exactly
/// what the mutations wrote (on the providers this split doesn't exist:
/// one database holds both, as ClusterStoreTests pins).</summary>
internal sealed class SplitClusterStore : IClusterStore
{
    private readonly FakeClusterStore _inner;
    private readonly IDbConnectionFactory _db;

    public SplitClusterStore(FakeClusterStore inner, IDbConnectionFactory db)
    {
        _inner = inner;
        _db = db;
    }

    public void HeartbeatNode(string nodeId, string publicUrl, long nowMs) => _inner.HeartbeatNode(nodeId, publicUrl, nowMs);
    public ClusterNodeRow? FindNode(string nodeId) => _inner.FindNode(nodeId);
    public RoomOwnerRow ClaimRoom(string room, string nodeId, long nowMs, long staleBeforeMs) => _inner.ClaimRoom(room, nodeId, nowMs, staleBeforeMs);
    public RoomOwnerRow? FindOwner(string room) => _inner.FindOwner(room);
    public void HeartbeatRoom(string room, string nodeId, long nowMs) => _inner.HeartbeatRoom(room, nodeId, nowMs);
    public bool ReleaseRoom(string room, string nodeId) => _inner.ReleaseRoom(room, nodeId);
    public int ExpireStaleRooms(long staleBeforeMs) => _inner.ExpireStaleRooms(staleBeforeMs);

    public long AppendRegistryEvent(string payload, long nowMs)
    {
        using var c = _db.Open();
        c.Execute("INSERT INTO registry_events (payload, created_ms) VALUES (@payload, @nowMs)", new { payload, nowMs });
        return c.ExecuteScalar<long>("SELECT last_insert_rowid()");
    }

    public IReadOnlyList<RegistryEventRow> RegistryEventsSince(long cursor, int limit) =>
        _db.Open().Query<RegistryEventRow>(
            "SELECT id AS Id, payload AS Payload FROM registry_events WHERE id > @cursor ORDER BY id ASC LIMIT @limit",
            new { cursor, limit }).ToList();

    public long RegistryHead()
    {
        using var c = _db.Open();
        return c.ExecuteScalar<long>("SELECT COALESCE(MAX(id), 0) FROM registry_events");
    }
}

public class ClusterRegistrySyncTests : IAsyncDisposable
{
    private readonly FakeClusterStore _store = new();
    private readonly List<ClientWebSocket> _sockets = new();
    private readonly List<SfuHost> _hosts = new();
    private readonly string _dbPath = Path.Combine(Path.GetTempPath(), $"qord-sync-{Guid.NewGuid():N}.db");
    private readonly QordDb _db;
    private long _now = 1000;

    public ClusterRegistrySyncTests()
    {
        _db = new QordDb(_dbPath);
    }

    /// <summary>A cluster host over the SHARED database (the registry is
    /// common cluster state) and the shared fake cluster store.</summary>
    private (SfuHost Host, ClusterRuntime Runtime, RegistrySync Sync) ClusterNode(string nodeId, string publicUrl)
    {
        var host = new SfuHost(db: _db);
        var runtime = new ClusterRuntime(
            new ClusterConfig(nodeId, publicUrl), _store, host.Rooms,
            heartbeatMs: 5000, expiryMs: 20000, clock: () => _now);
        host.ClusterRuntime = runtime;
        var sync = new RegistrySync(nodeId, host.Channels, host.Rooms, new SplitClusterStore(_store, _db));
        _hosts.Add(host);
        return (host, runtime, sync);
    }

    [Fact]
    public async Task ChannelCreateOnOneNodeConvergesOnTheOtherAfterOnePoll()
    {
        var (hostA, _, syncA) = ClusterNode("node-a", "http://a.example");
        var (hostB, _, syncB) = ClusterNode("node-b", "http://b.example");
        var wsUrlA = await StartAsync(hostA);
        var wsUrlB = await StartAsync(hostB);

        var (admin, adminSession) = MakeAccount(hostA, "boss", UserRoles.Owner);
        var adminWs = await AuthedAsync(wsUrlA, "boss", adminSession);
        var memberWs = await JoinAsync(wsUrlB, "bea"); // B claims Lounge

        await SendLineAsync(adminWs, "CHANNEL_CREATE name=fps kind=text");
        await ExpectLineAsync(adminWs, "OK");
        // The origin's synchronous broadcast reached its own members; drain
        // it before asserting replay silence.
        await ExpectLineAsync(adminWs, "CHANNEL name=fps kind=text");

        // One poll on B replays the event exactly once: the CHANNEL row
        // broadcast reaches B's members; a second poll adds nothing.
        Assert.Equal(1, await syncB.PollOnce());
        await ExpectLineAsync(memberWs, "CHANNEL name=fps kind=text");
        Assert.False(await GotLineAsync(memberWs, 300), "replay must be exactly-once per event");

        // The origin skips its own events — its members already heard the
        // mutation synchronously from the verb handler.
        Assert.Equal(0, await syncA.PollOnce());
        Assert.False(await GotLineAsync(adminWs, 300));
        Assert.NotNull(_store.FindNode("node-a")); // sanity: cluster rows alive
        GC.KeepAlive(admin);
    }

    [Fact]
    public async Task RenameReplayMovesTheLiveRoomOnTheOwningNode()
    {
        var (hostA, _, syncA) = ClusterNode("node-a", "http://a.example");
        var (hostB, _, _) = ClusterNode("node-b", "http://b.example");
        var wsUrlA = await StartAsync(hostA);
        var wsUrlB = await StartAsync(hostB);

        var memberWs = await JoinAsync(wsUrlA, "alice", room: "general"); // A claims general
        // The admin lives on B in Lounge (standing membership matches the
        // joined room); the mutation targets the shared registry rows.
        var (admin, adminSession) = MakeAccount(hostB, "boss", UserRoles.Owner, room: "Lounge");
        var adminWs = await AuthedAsync(wsUrlB, "boss", adminSession, room: "Lounge");

        await SendLineAsync(adminWs, "CHANNEL_UPDATE name=general new_name=main");
        await ExpectLineAsync(adminWs, "OK");

        // The rename cascade moved the shared rows; A's replay applies the
        // live effect: the registry entry moves, members follow it. The
        // verb wrote TWO events (rename + attribute update) — each replays
        // exactly once.
        Assert.Equal(2, await syncA.PollOnce());
        await ExpectLineAsync(memberWs, "CHANNEL name=main");
        await ExpectLineAsync(memberWs, "CHANNEL name=main"); // second event, same row
        Assert.True(hostA.Rooms.TryGetRoom("main", out var moved));
        Assert.Equal("main", moved!.Members[0].RoomName);
        Assert.False(hostA.Rooms.TryGetRoom("general", out _));
        Assert.False(await GotLineAsync(memberWs, 300)); // exactly once per event
        GC.KeepAlive(admin);
    }

    [Fact]
    public async Task ArchiveReplayKicksLocalMembersAndReleasesTheClaim()
    {
        var (hostA, _, syncA) = ClusterNode("node-a", "http://a.example");
        var (hostB, _, _) = ClusterNode("node-b", "http://b.example");
        var wsUrlA = await StartAsync(hostA);
        var wsUrlB = await StartAsync(hostB);

        var memberWs = await JoinAsync(wsUrlA, "alice", room: "general"); // A claims general
        var (admin, adminSession) = MakeAccount(hostB, "boss", UserRoles.Owner, room: "Lounge");
        var adminWs = await AuthedAsync(wsUrlB, "boss", adminSession, room: "Lounge");

        await SendLineAsync(adminWs, "CHANNEL_ARCHIVE name=general");
        await ExpectLineAsync(adminWs, "OK");
        await ExpectLineAsync(adminWs, "CHANNEL name=general"); // own broadcast

        // The broadcast precedes the kicks (archive-kick precedent); the
        // kick's LeaveCurrentRoomAsync releases A's now-empty claim.
        Assert.Equal(1, await syncA.PollOnce());
        await ExpectLineAsync(memberWs, "CHANNEL name=general");
        await ExpectLineAsync(memberWs, "LEFT");
        Assert.False(hostA.Rooms.TryGetRoom("general", out _));
        Assert.Null(_store.FindOwner("general"));
        GC.KeepAlive(admin);
    }

    [Fact]
    public async Task CategoryEventsReplayWithNoLocalBroadcast()
    {
        var (hostA, _, syncA) = ClusterNode("node-a", "http://a.example");
        var (hostB, _, _) = ClusterNode("node-b", "http://b.example");
        var wsUrlA = await StartAsync(hostA);
        var wsUrlB = await StartAsync(hostB);

        var memberWs = await JoinAsync(wsUrlA, "alice");
        var (admin, adminSession) = MakeAccount(hostB, "boss", UserRoles.Owner);
        var adminWs = await AuthedAsync(wsUrlB, "boss", adminSession);

        await SendLineAsync(adminWs, "CATEGORY_CREATE name=Gaming");
        await ExpectLineAsync(adminWs, "OK");

        // Exact mirror of the single-node handlers: category mutations fire
        // no local broadcast — the next CHANNELS listing carries them.
        Assert.Equal(1, await syncA.PollOnce());
        Assert.False(await GotLineAsync(memberWs, 300));
    }

    private (QordUser user, string session) MakeAccount(SfuHost host, string name, string role, string room = "general")
    {
        var user = host.Identity.Users.Create(name, role);
        host.Identity.Users.AddMembership(user.Id, room);
        return (user, host.Identity.Sessions.Issue(user.Id));
    }

    private async Task<string> StartAsync(SfuHost host)
    {
        var url = await host.StartAsync();
        return url.TrimEnd('/').Replace("http://", "ws://") + "/ws";
    }

    private async Task<ClientWebSocket> JoinAsync(string wsUrl, string name, string room = "Lounge")
    {
        var ws = new ClientWebSocket();
        await ws.ConnectAsync(new Uri(wsUrl), CancellationToken.None);
        _sockets.Add(ws);
        await SendLineAsync(ws, $"JOIN {room} name={name}");
        await ExpectLineAsync(ws, "OK");
        return ws;
    }

    private async Task<ClientWebSocket> AuthedAsync(string wsUrl, string name, string session, string room = "general")
    {
        var ws = new ClientWebSocket();
        await ws.ConnectAsync(new Uri(wsUrl), CancellationToken.None);
        _sockets.Add(ws);
        await SendLineAsync(ws, $"JOIN {room} name={name}");
        await ExpectLineAsync(ws, "OK");
        await SendLineAsync(ws, $"AUTH {session}");
        await ExpectLineAsync(ws, "OK");
        await ExpectLineAsync(ws, "IDENT user=");
        await ConsumeBackfillAsync(ws);
        return ws;
    }

    private static async Task ConsumeBackfillAsync(WebSocket ws)
    {
        var members = await ReadLineAsync(ws);
        Assert.StartsWith("MEMBERS names=", members);
        var count = Uri.UnescapeDataString(members["MEMBERS names=".Length..]).Split(',').Length;
        for (var i = 0; i < count; i++)
            Assert.StartsWith("PRESENCE name=", await ReadLineAsync(ws));
        Assert.StartsWith("PUBS", await ReadLineAsync(ws));
        Assert.StartsWith("HISTORY_DONE room=", await ReadLineAsync(ws)); // burst terminator (history-pagination_20261005)
    }

    private static async Task<bool> GotLineAsync(WebSocket ws, int timeoutMs)
    {
        try
        {
            var buffer = new byte[16 * 1024];
            using var cts = new CancellationTokenSource(timeoutMs);
            var result = await ws.ReceiveAsync(new ArraySegment<byte>(buffer), cts.Token);
            return result.MessageType != WebSocketMessageType.Close;
        }
        catch (OperationCanceledException)
        {
            return false;
        }
        catch (WebSocketException)
        {
            return false;
        }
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
        SqliteConnection.ClearAllPools();
        try
        {
            File.Delete(_dbPath);
        }
        catch (IOException)
        {
        }
    }
}
