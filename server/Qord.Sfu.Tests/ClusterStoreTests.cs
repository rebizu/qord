using Dapper;
using MySqlConnector;
using Npgsql;
using Xunit;
using Qord.Sfu.Storage;

namespace Qord.Sfu.Tests;

// Cluster state store contract (clustering_20260930 Phase 1). The same
// scenario battery runs against Postgres and MySQL — clustering requires a
// server provider, so there is no SQLite arm here (SQLite deployments are
// single-node by definition and never get the tables). Gated on
// QORD_TEST_PG / QORD_TEST_MY exactly like the storage-providers parity
// suites; without them every test returns immediately.
//
//   QORD_TEST_PG="Host=127.0.0.1;Username=postgres;Password=qord;Database=postgres"
//   QORD_TEST_MY="Server=127.0.0.1;Port=3308;User=root;Password=qord"
//
public abstract class ClusterStoreContract
{
    protected abstract bool Skip { get; }

    protected abstract IDbConnectionFactory Factory { get; }

    protected abstract IClusterStore CreateStore();

    protected abstract IChannelStore CreateChannelStore();

    private IClusterStore Store => CreateStore();

    private IDbConnectionFactory Db => Factory;

    [Fact]
    public void NodeRegistryHeartbeatUpserts()
    {
        if (Skip) return;
        var store = Store;
        Assert.Null(store.FindNode("alpha"));

        store.HeartbeatNode("alpha", "http://n1:8080", nowMs: 100);
        var node = store.FindNode("alpha");
        Assert.NotNull(node);
        Assert.Equal("alpha", node!.NodeId);
        Assert.Equal("http://n1:8080", node.PublicUrl);
        Assert.Equal(100, node.LastHeartbeat);

        // A later heartbeat updates in place — the node row is a singleton.
        store.HeartbeatNode("alpha", "http://n1-moved:8080", nowMs: 250);
        var moved = store.FindNode("alpha");
        Assert.Equal("http://n1-moved:8080", moved!.PublicUrl);
        Assert.Equal(250, moved.LastHeartbeat);
        Assert.Equal(1, CountNodes());
    }

    [Fact]
    public void ClaimArbitratesAndLoserReadsTheFreshWinner()
    {
        if (Skip) return;
        var store = Store;
        Assert.Null(store.FindOwner("general"));

        // staleBeforeMs models "heartbeat older than now − 20 expiry window".
        var a = store.ClaimRoom("general", "alpha", nowMs: 100, staleBeforeMs: 80);
        Assert.Equal("alpha", a.NodeId);
        Assert.Equal("general", a.Room);
        Assert.Equal(100, a.ClaimedMs);

        // Beta's insert loses the unique-room race and reads alpha's row —
        // the caller turns that into HOME, never a join.
        var b = store.ClaimRoom("general", "beta", nowMs: 110, staleBeforeMs: 90);
        Assert.Equal("alpha", b.NodeId);
        Assert.Equal("alpha", store.FindOwner("general")!.NodeId);

        // The owner re-claiming (e.g. a second local session) is a no-op.
        var again = store.ClaimRoom("general", "alpha", nowMs: 112, staleBeforeMs: 92);
        Assert.Equal("alpha", again.NodeId);
    }

    [Fact]
    public void RoomHeartbeatRefreshesOnlyTheOwner()
    {
        if (Skip) return;
        var store = Store;
        store.ClaimRoom("general", "alpha", nowMs: 100, staleBeforeMs: 80);

        // A foreign node's heartbeat must not refresh alpha's claim.
        store.HeartbeatRoom("general", "beta", nowMs: 150);
        Assert.Equal(100, store.FindOwner("general")!.LastHeartbeat);

        store.HeartbeatRoom("general", "alpha", nowMs: 150);
        Assert.Equal(150, store.FindOwner("general")!.LastHeartbeat);
        Assert.Equal("alpha", store.FindOwner("general")!.NodeId);
    }

    [Fact]
    public void ExpiredClaimIsStolenAndFreshClaimIsNot()
    {
        if (Skip) return;
        var store = Store;
        // Alpha claims at 100 and stops heartbeating.
        store.ClaimRoom("general", "alpha", nowMs: 100, staleBeforeMs: 80);

        // Beta arrives at 130: the threshold 110 is past alpha's last
        // heartbeat (100) — the claim expired and is re-claimable.
        var b = store.ClaimRoom("general", "beta", nowMs: 130, staleBeforeMs: 110);
        Assert.Equal("beta", b.NodeId);
        Assert.Equal(130, b.ClaimedMs);
        Assert.Equal("beta", store.FindOwner("general")!.NodeId);

        // Freshness boundary: a heartbeat inside the window keeps ownership.
        store.ClaimRoom("fps", "alpha", nowMs: 500, staleBeforeMs: 480);
        store.HeartbeatRoom("fps", "alpha", nowMs: 515);
        var kept = store.ClaimRoom("fps", "beta", nowMs: 518, staleBeforeMs: 498);
        Assert.Equal("alpha", kept.NodeId);
    }

    [Fact]
    public void ReleaseRemovesOnlyTheOwnersClaim()
    {
        if (Skip) return;
        var store = Store;
        store.ClaimRoom("general", "alpha", nowMs: 100, staleBeforeMs: 80);
        store.ClaimRoom("fps", "alpha", nowMs: 100, staleBeforeMs: 80);
        store.ClaimRoom("lounge", "beta", nowMs: 101, staleBeforeMs: 81);

        // A non-owner cannot release someone else's room.
        Assert.False(store.ReleaseRoom("general", "beta"));
        Assert.NotNull(store.FindOwner("general"));

        Assert.True(store.ReleaseRoom("general", "alpha"));
        Assert.Null(store.FindOwner("general"));
        Assert.False(store.ReleaseRoom("general", "alpha")); // already gone

        // Releasing one of alpha's rooms leaves beta's claim untouched.
        Assert.True(store.ReleaseRoom("fps", "alpha"));
        Assert.Equal("beta", store.FindOwner("lounge")!.NodeId);
    }

    [Fact]
    public void ExpiredClaimsAreSweptFreshOnesKept()
    {
        if (Skip) return;
        var store = Store;
        store.ClaimRoom("general", "alpha", nowMs: 100, staleBeforeMs: 80);
        store.ClaimRoom("ghost", "gone", nowMs: 40, staleBeforeMs: 20);

        // Nothing is stale at threshold 40 (both heartbeats are >= it).
        Assert.Equal(0, store.ExpireStaleRooms(staleBeforeMs: 40));
        Assert.NotNull(store.FindOwner("ghost"));

        // Past the window only the dead claim goes — never live rooms.
        Assert.Equal(1, store.ExpireStaleRooms(staleBeforeMs: 90));
        Assert.Null(store.FindOwner("ghost"));
        Assert.Equal("alpha", store.FindOwner("general")!.NodeId);
    }

    [Fact]
    public void ChannelMutationsAppendExactlyOneOutboxRowEach()
    {
        if (Skip) return;
        var cluster = Store;
        var channels = CreateChannelStore();

        Assert.Empty(cluster.RegistryEventsSince(0, 100));

        // A mutation WITH an event writes exactly one row, in the same
        // transaction as the mutation it describes.
        channels.Create("fps", "text", outboxEvent: """{"op":"channel.create","name":"fps"}""");
        var all = cluster.RegistryEventsSince(0, 100);
        Assert.Single(all);
        Assert.Contains("channel.create", all[0].Payload);

        // A mutation without an event (single-node callers) writes none.
        channels.Create("plain", "text");
        Assert.Single(cluster.RegistryEventsSince(0, 100));

        channels.Rename("fps", "fps2", outboxEvent: """{"op":"channel.update","name":"fps","to":"fps2"}""");
        channels.Update("fps2", "new topic", null, null, null, outboxEvent: """{"op":"channel.update","name":"fps2"}""");
        channels.SetArchived("fps2", true, outboxEvent: """{"op":"channel.archive","name":"fps2"}""");
        channels.SetArchived("fps2", false, outboxEvent: """{"op":"channel.unarchive","name":"fps2"}""");
        var cat = channels.CreateCategory("Work", outboxEvent: """{"op":"category.create","name":"Work"}""");
        channels.UpdateCategory(cat, "Work2", null, outboxEvent: """{"op":"category.update","name":"Work"}""");
        channels.DeleteCategory(cat, outboxEvent: """{"op":"category.delete","name":"Work"}""");

        var rows = cluster.RegistryEventsSince(1, 100);
        Assert.Equal(7, rows.Count);
        Assert.Contains("channel.update", rows[0].Payload);
        Assert.Contains("category.delete", rows[6].Payload);
    }

    [Fact]
    public void ClaimSurvivesASweptStaleClaim()
    {
        if (Skip) return;
        var cluster = Store;
        // A dead node's claim is swept before the next claimant arrives:
        // the room is simply unowned and claims cleanly. (The narrower
        // mid-claim window — sweep between a lost INSERT and the owner
        // read — is the retry branch in ClaimRoom; not injectable without
        // a fault hook, covered by the null-tolerant retry.)
        cluster.ClaimRoom("general", "ghost", nowMs: 100, staleBeforeMs: 500);
        Assert.Equal(1, cluster.ExpireStaleRooms(staleBeforeMs: 600));

        var claimed = cluster.ClaimRoom("general", "alpha", nowMs: 700, staleBeforeMs: 500);
        Assert.Equal("alpha", claimed.NodeId);
        Assert.Equal("alpha", cluster.FindOwner("general")!.NodeId);
    }

    [Fact]
    public void RenameCascadesTheRoomClaim()
    {
        if (Skip) return;
        var cluster = Store;
        var channels = CreateChannelStore();
        // The migration bootstraps 'Lounge' on a fresh database; MySQL's
        // case-insensitive collation would collide with a lowercase twin.
        cluster.ClaimRoom("Lounge", "node-a", nowMs: 100, staleBeforeMs: 80);

        // The owning node's claim follows the rename — its heartbeat keeps
        // refreshing the room it still serves (the gate's live-rename
        // scenario depends on this).
        channels.Rename("Lounge", "main", outboxEvent: """{"op":"channel.update","name":"Lounge","to":"main"}""");
        Assert.Equal("node-a", cluster.FindOwner("main")!.NodeId);
        Assert.Null(cluster.FindOwner("Lounge"));
    }

    [Fact]
    public void RegistryOutboxAppendsAndFetchesSinceCursor()
    {
        if (Skip) return;
        var store = Store;
        Assert.Empty(store.RegistryEventsSince(cursor: 0, limit: 100));

        var id1 = store.AppendRegistryEvent("""{"v":1,"op":"channel.create","name":"fps"}""", nowMs: 10);
        var id2 = store.AppendRegistryEvent("weird \"payload\" with \\ chars, commas", nowMs: 20);
        var id3 = store.AppendRegistryEvent("third", nowMs: 30);
        Assert.True(id1 < id2 && id2 < id3, "outbox ids must be strictly ascending");

        var all = store.RegistryEventsSince(cursor: 0, limit: 100);
        Assert.Equal(3, all.Count);
        Assert.Equal(new[] { id1, id2, id3 }, all.Select(e => e.Id));
        Assert.Equal("third", all[2].Payload);
        Assert.Equal("weird \"payload\" with \\ chars, commas", all[1].Payload);

        // The poll cursor: exactly-once replay of everything after it.
        Assert.Equal(new[] { id2, id3 }, store.RegistryEventsSince(id1, 100).Select(e => e.Id));
        Assert.Empty(store.RegistryEventsSince(id3, 100));
        Assert.Single(store.RegistryEventsSince(0, limit: 1));
    }

    private long CountNodes()
    {
        using var c = Db.Open();
        return c.ExecuteScalar<long>("SELECT COUNT(*) FROM cluster_nodes");
    }
}

public sealed class PostgresClusterTests : ClusterStoreContract, IDisposable
{
    private static readonly string? BaseConn = Environment.GetEnvironmentVariable("QORD_TEST_PG");

    private readonly string? _dbName;
    private readonly PgDb? _db;

    public PostgresClusterTests()
    {
        if (BaseConn is null)
            return;
        _dbName = "qord_cluster_" + Guid.NewGuid().ToString("N")[..12];
        var admin = new NpgsqlConnectionStringBuilder(BaseConn) { Database = "postgres" }.ConnectionString;
        using var c = new NpgsqlConnection(admin);
        // The name is guid-derived, never user input; CREATE DATABASE
        // cannot take bound parameters.
        c.Execute($"CREATE DATABASE {_dbName}");
        _db = new PgDb(new NpgsqlConnectionStringBuilder(BaseConn) { Database = _dbName }.ConnectionString);
    }

    protected override bool Skip => BaseConn is null;
    protected override IDbConnectionFactory Factory => _db!;
    protected override IClusterStore CreateStore() => new PgClusterStore(_db!);
    protected override IChannelStore CreateChannelStore() => new PgChannelStore(_db!);

    public void Dispose()
    {
        if (_dbName is null)
            return;
        try
        {
            NpgsqlConnection.ClearAllPools();
            var admin = new NpgsqlConnectionStringBuilder(BaseConn!) { Database = "postgres" }.ConnectionString;
            using var c = new NpgsqlConnection(admin);
            c.Execute($"DROP DATABASE IF EXISTS {_dbName} WITH (FORCE)");
        }
        catch (PostgresException)
        {
            // Best-effort cleanup; a leaked cluster database is harmless.
        }
    }
}

public sealed class MySqlClusterTests : ClusterStoreContract, IDisposable
{
    private static readonly string? BaseConn = Environment.GetEnvironmentVariable("QORD_TEST_MY");

    private readonly string? _dbName;
    private readonly MyDb? _db;

    public MySqlClusterTests()
    {
        if (BaseConn is null)
            return;
        _dbName = "qord_cluster_" + Guid.NewGuid().ToString("N")[..12];
        var admin = new MySqlConnectionStringBuilder(BaseConn) { Database = "mysql" }.ConnectionString;
        using var c = new MySqlConnection(admin);
        c.Execute($"CREATE DATABASE {_dbName}");
        _db = new MyDb(new MySqlConnectionStringBuilder(BaseConn) { Database = _dbName }.ConnectionString);
    }

    protected override bool Skip => BaseConn is null;
    protected override IDbConnectionFactory Factory => _db!;
    protected override IClusterStore CreateStore() => new MyClusterStore(_db!);
    protected override IChannelStore CreateChannelStore() => new MyChannelStore(_db!);

    public void Dispose()
    {
        if (_dbName is null)
            return;
        try
        {
            MySqlConnection.ClearAllPools();
            var admin = new MySqlConnectionStringBuilder(BaseConn!) { Database = "mysql" }.ConnectionString;
            using var c = new MySqlConnection(admin);
            c.Execute($"DROP DATABASE IF EXISTS {_dbName}");
        }
        catch (MySqlException)
        {
            // Best-effort cleanup; a leaked cluster database is harmless.
        }
    }
}

// Config activation rules run everywhere (no providers needed): sqlite +
// QORD_NODE_ID is a startup ERR; no node id is single-node, byte-for-byte
// today's behavior.
public class ClusterConfigTests
{
    [Fact]
    public void SqlitePlusNodeIdIsAStartupError()
    {
        var cfg = ClusterConfig.Resolve("sqlite", "node-a", null, null, out var error);
        Assert.Null(cfg);
        Assert.NotNull(error);
        Assert.Contains("QORD_NODE_ID", error);
    }

    [Theory]
    [InlineData("sqlite")]
    [InlineData("postgres")]
    [InlineData("mysql")]
    public void NoNodeIdMeansSingleNode(string provider)
    {
        Assert.Null(ClusterConfig.Resolve(provider, null, "https://x.example", null, out var error));
        Assert.Null(error);
        // Blank counts as unset (env vars are often set to "").
        Assert.Null(ClusterConfig.Resolve(provider, "  ", "https://x.example", null, out error));
        Assert.Null(error);
    }

    [Fact]
    public void NodeIdActivatesClusterWithExplicitPublicUrl()
    {
        var cfg = ClusterConfig.Resolve("postgres", "node-a", "https://q1.example", "http://ignored:1", out var error);
        Assert.Null(error);
        Assert.NotNull(cfg);
        Assert.Equal("node-a", cfg!.NodeId);
        Assert.Equal("https://q1.example", cfg.PublicUrl);
    }

    [Fact]
    public void PublicUrlDefaultsToTheFirstBoundAddress()
    {
        var cfg = ClusterConfig.Resolve("mysql", "node-a", null, "http://a:1;http://b:2", out _);
        Assert.Equal("http://a:1", cfg!.PublicUrl);

        // No QORD_URLS either → the loopback default the server binds.
        var fallback = ClusterConfig.Resolve("mysql", "node-a", null, null, out _);
        Assert.Equal("http://127.0.0.1:8080", fallback!.PublicUrl);
    }

    [Fact]
    public void NodeIdAndUrlsAreTrimmed()
    {
        var cfg = ClusterConfig.Resolve("postgres", " node-a ", " https://q1.example/ ", null, out _);
        Assert.Equal("node-a", cfg!.NodeId);
        Assert.Equal("https://q1.example/", cfg.PublicUrl);
    }
}
