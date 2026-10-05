using System.Net.WebSockets;
using System.Text;
using Xunit;
using Qord.Sfu;

namespace Qord.Sfu.Tests;

// Per-channel permissions over the wire (channel-permissions_20260923
// phase 2): SETTINGS read is member-visible, SETTINGS_SET/ROOM_ROLE are
// effective-room-admin gated with broadcasts, and the post/voice
// thresholds enforce at MSG and audio PUBLISH/SUBSCRIBE. Errors never
// kill the session.
public class RoomPermissionLoopbackTests : IAsyncDisposable
{
    private readonly string _dbPath = Path.Combine(Path.GetTempPath(), $"qord-rperm-{Guid.NewGuid():N}.db");
    private readonly SfuHost _host;
    private readonly List<ClientWebSocket> _sockets = new();

    public RoomPermissionLoopbackTests()
    {
        _host = new SfuHost(dbPath: _dbPath);
    }

    private async Task<string> StartHostAsync()
    {
        var url = await _host.StartAsync();
        return url.TrimEnd('/').Replace("http://", "ws://") + "/ws";
    }

    /// <summary>Claims an invite into general; returns (socket, userId).</summary>
    private async Task<(ClientWebSocket Ws, long UserId)> ClaimAsync(string wsUrl, string name, string invite)
    {
        var ws = new ClientWebSocket();
        await ws.ConnectAsync(new Uri(wsUrl), CancellationToken.None);
        _sockets.Add(ws);
        await SendLineAsync(ws, $"CLAIM invite={invite} name={name} room=general");
        var claimed = await ReadLineAsync(ws);
        Assert.StartsWith("CLAIMED", claimed);
        var userId = long.Parse(claimed.Split(" user=")[1].Split(' ')[0]);
        await SendLineAsync(ws, "JOIN general");
        Assert.Equal("OK", await ReadLineAsync(ws));
        await SendLineAsync(ws, $"AUTH {claimed.Split(" session=")[1]}");
        Assert.Equal("OK", await ReadLineAsync(ws));
        while (true)
        {
            var line = await ReadLineAsync(ws);
            if (line.StartsWith("PUBS"))
            {
                await ReadLineAsync(ws); // HISTORY_DONE burst terminator
                break; // IDENT/MEMBERS/PRESENCE/history consumed
            }
        }
        return (ws, userId);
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
            if (text.EndsWith('\n')) text = text[..^1];
            if (text.Length > 0) return text;
        }
    }

    [Fact]
    public async Task SettingsReadPostGateAndSetWithBroadcast()
    {
        var wsUrl = await StartHostAsync();
        var boot = _host.EnsureBootstrapToken();
        var (opa, _) = await ClaimAsync(wsUrl, "opa", boot!);
        var invAlice = _host.Invites.Mint("general", maxUses: 5);
        var (alice, _) = await ClaimAsync(wsUrl, "alice", invAlice);
        Assert.StartsWith("JOINED name=alice", await ReadLineAsync(opa));

        // Member-visible read of the open defaults.
        await SendLineAsync(alice, "SETTINGS room=general");
        Assert.Equal("SETTINGS room=general post_min=member voice_min=member you=member slowmode_s=0", await ReadLineAsync(alice));

        // Gate post to admins: a member's MSG ERRs, the owner posts fine.
        _host.RoomAccess.SetSettings("general", "admin", "member");
        await SendLineAsync(alice, "MSG text=blocked");
        Assert.StartsWith("ERR reason=", await ReadLineAsync(alice));
        await SendLineAsync(opa, "MSG text=welcome");
        Assert.StartsWith("MSG from=opa", await ReadLineAsync(opa));
        Assert.StartsWith("MSG from=opa", await ReadLineAsync(alice));

        // Owner re-opens the room: OK to the actor, then the broadcast
        // (deterministic order) reaches everyone.
        await SendLineAsync(opa, "SETTINGS_SET room=general post=member voice=member");
        Assert.Equal("OK", await ReadLineAsync(opa));
        Assert.Equal("SETTINGS room=general post_min=member voice_min=member you=member slowmode_s=0", await ReadLineAsync(alice));
        Assert.StartsWith("SETTINGS room=general post_min=member voice_min=member you=admin", await ReadLineAsync(opa)); // own copy
        await SendLineAsync(alice, "MSG text=unblocked");
        Assert.StartsWith("MSG from=alice", await ReadLineAsync(alice));

        // Member attempts the set: ERR, session alive.
        await SendLineAsync(alice, "SETTINGS_SET room=general post=admin voice=member");
        Assert.StartsWith("ERR reason=", await ReadLineAsync(alice));
        await SendLineAsync(alice, "SETTINGS room=general");
        Assert.Equal("SETTINGS room=general post_min=member voice_min=member you=member slowmode_s=0", await ReadLineAsync(alice));
    }

    [Fact]
    public async Task RoomRolesGateSettingsAndFoldPromotion()
    {
        var wsUrl = await StartHostAsync();
        var boot = _host.EnsureBootstrapToken();
        var (opa, _) = await ClaimAsync(wsUrl, "opa", boot!);
        var inv = _host.Invites.Mint("general", maxUses: 5);
        var (alice, aliceId) = await ClaimAsync(wsUrl, "alice", inv);
        Assert.StartsWith("JOINED name=alice", await ReadLineAsync(opa));

        // Owner grants a per-room role: OK to the actor, then broadcast.
        await SendLineAsync(opa, $"ROOM_ROLE room=general user={aliceId} role=moderator");
        Assert.Equal("OK", await ReadLineAsync(opa));
        Assert.Equal($"ROOM_ROLE room=general user={aliceId} role=moderator", await ReadLineAsync(alice));
        Assert.StartsWith("ROOM_ROLE room=general", await ReadLineAsync(opa)); // drain own copy

        // Moderator still cannot change settings (admin required).
        await SendLineAsync(alice, "SETTINGS_SET room=general post=admin voice=member");
        Assert.StartsWith("ERR reason=", await ReadLineAsync(alice));

        // Promote to per-room admin: the fold lets alice change settings —
        // her account role is plain member.
        await SendLineAsync(opa, $"ROOM_ROLE room=general user={aliceId} role=admin");
        Assert.Equal("OK", await ReadLineAsync(opa));
        Assert.StartsWith("ROOM_ROLE room=general", await ReadLineAsync(alice));
        Assert.StartsWith("ROOM_ROLE room=general", await ReadLineAsync(opa)); // drain own copy
        await SendLineAsync(alice, "SETTINGS_SET room=general post=moderator voice=member");
        Assert.Equal("OK", await ReadLineAsync(alice));
        Assert.StartsWith("SETTINGS room=general post_min=moderator voice_min=member you=admin", await ReadLineAsync(alice));

        // Drain opa's copy of alice's settings broadcast, then list.
        Assert.StartsWith("SETTINGS room=general", await ReadLineAsync(opa));
        await SendLineAsync(opa, "ROOM_ROLES room=general");
        Assert.Equal("ROOM_ROLES count=1", await ReadLineAsync(opa));
        var row = await ReadLineAsync(opa);
        Assert.StartsWith($"ROOM_ROLE_ROW user={aliceId} name=alice ", row);
        Assert.Contains(" role=admin", row);
    }

    [Fact]
    public async Task VoiceThresholdGatesAudioPublishAndSubscribe()
    {
        var wsUrl = await StartHostAsync();
        var boot = _host.EnsureBootstrapToken();
        var (opa, _) = await ClaimAsync(wsUrl, "opa", boot!);
        var invA = _host.Invites.Mint("general", maxUses: 5);
        var invB = _host.Invites.Mint("general", maxUses: 5);
        var (alice, _) = await ClaimAsync(wsUrl, "alice", invA);
        var (bob, _) = await ClaimAsync(wsUrl, "bob", invB);
        Assert.StartsWith("JOINED name=alice", await ReadLineAsync(opa));
        Assert.StartsWith("JOINED name=bob", await ReadLineAsync(opa));
        Assert.StartsWith("JOINED name=bob", await ReadLineAsync(alice));

        _host.RoomAccess.SetSettings("general", "member", "admin");

        // Voice join is an audio PUBLISH: member ERRs, owner passes.
        await SendLineAsync(alice, "PUBLISH 5 audio");
        Assert.StartsWith("ERR reason=", await ReadLineAsync(alice));
        await SendLineAsync(opa, "PUBLISH 5 audio");
        Assert.Equal("PUBLISHED name=opa sid=5 media=audio", await ReadLineAsync(opa));
        Assert.Equal("OK", await ReadLineAsync(opa));
        Assert.Equal("PUBLISHED name=opa sid=5 media=audio", await ReadLineAsync(alice));

        // Listening to gated voice is gated too (audio-sid SUBSCRIBE).
        await SendLineAsync(alice, "SUBSCRIBE 5 rung=auto");
        Assert.StartsWith("ERR reason=", await ReadLineAsync(alice));
        await SendLineAsync(opa, "SUBSCRIBE 5 rung=auto");
        Assert.Equal("OK", await ReadLineAsync(opa));
    }

    [Fact]
    public async Task AnonymousSessionsSitAtTheMemberFloor()
    {
        // Legacy anonymous flow (JOIN + room-token AUTH, no account): in an
        // open room they post as always; a gated room blocks them like any
        // member — the floor is not an exemption.
        var wsUrl = await StartHostAsync();
        var boot = _host.EnsureBootstrapToken();
        var (opa, _) = await ClaimAsync(wsUrl, "opa", boot!);

        var anon = new ClientWebSocket();
        await anon.ConnectAsync(new Uri(wsUrl), CancellationToken.None);
        _sockets.Add(anon);
        await SendLineAsync(anon, "JOIN general name=ghost");
        Assert.Equal("OK", await ReadLineAsync(anon));
        await SendLineAsync(anon, $"AUTH {_host.MintToken("general")}");
        Assert.Equal("OK", await ReadLineAsync(anon));
        while (true)
        {
            var line = await ReadLineAsync(anon);
            if (line.StartsWith("PUBS"))
            {
                await ReadLineAsync(anon); // HISTORY_DONE burst terminator
                break; // MEMBERS/PRESENCE backfill consumed
            }
        }
        Assert.StartsWith("JOINED name=ghost", await ReadLineAsync(opa)); // relay to the owner

        await SendLineAsync(anon, "MSG text=ghost hello");
        Assert.StartsWith("MSG from=ghost", await ReadLineAsync(anon));
        Assert.StartsWith("MSG from=ghost", await ReadLineAsync(opa)); // relay to the owner

        _host.RoomAccess.SetSettings("general", "moderator", "member");
        await SendLineAsync(anon, "MSG text=ghost blocked");
        Assert.StartsWith("ERR reason=", await ReadLineAsync(anon));
        // Session survives; the owner still posts.
        await SendLineAsync(opa, "MSG text=owner fine");
        Assert.StartsWith("MSG from=opa", await ReadLineAsync(opa));
    }

    public async ValueTask DisposeAsync()
    {
        foreach (var ws in _sockets)
            ws.Dispose();
        await _host.DisposeAsync();
        try
        {
            File.Delete(_dbPath);
        }
        catch (IOException)
        {
        }
    }
}
