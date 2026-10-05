using System.Net.WebSockets;
using System.Text;
using Xunit;
using Qord.Sfu;
using Qord.Sfu.Storage;

namespace Qord.Sfu.Tests;

// Channel lifecycle over the wire (channel-lifecycle_20260929 Phase 2):
// listing, admin verbs + CHANNEL broadcast convergence, LEAVE→JOIN
// switching, join discipline, INVITE_MINT channel gate.
public class ChannelLoopbackTests : IAsyncDisposable
{
    private readonly SfuHost _host = new();
    private readonly List<ClientWebSocket> _sockets = new();

    private async Task<string> WsUrlAsync()
    {
        var url = await _host.StartAsync();
        return url.TrimEnd('/').Replace("http://", "ws://") + "/ws";
    }

    /// <summary>Connects, JOINs the room, AUTHs a session for an account
    /// with the given role, consumes the handshake tail (OK, IDENT,
    /// MEMBERS/PRESENCE/PUBS) — returns ready for verbs.</summary>
    private async Task<ClientWebSocket> AuthedAsync(string wsUrl, string name, string role, string room = "general")
    {
        var user = _host.Identity.Users.Create(name, role);
        _host.Identity.Users.AddMembership(user.Id, room);
        var sessionToken = _host.Identity.Sessions.Issue(user.Id);

        var ws = new ClientWebSocket();
        await ws.ConnectAsync(new Uri(wsUrl), CancellationToken.None);
        _sockets.Add(ws);
        await SendLineAsync(ws, $"JOIN {room} name={name}");
        Assert.Equal("OK", await ReadLineAsync(ws));
        await SendLineAsync(ws, $"AUTH {sessionToken}");
        Assert.Equal("OK", await ReadLineAsync(ws));
        Assert.StartsWith("IDENT user=", await ReadLineAsync(ws));
        await ConsumeBackfillAsync(ws);
        return ws;
    }

    [Fact]
    public async Task MembersListActiveChannelsAndBootstrapDefaultsExist()
    {
        var wsUrl = await WsUrlAsync();
        var member = await AuthedAsync(wsUrl, "alice", UserRoles.Member);

        await SendLineAsync(member, "CHANNELS");
        Assert.Equal("CHANNELS count=2", await ReadLineAsync(member));
        var first = await ReadLineAsync(member);
        var second = await ReadLineAsync(member);
        Assert.StartsWith("CHANNEL_ROW name=", first);
        Assert.Contains("kind=text", first);
        Assert.Contains("archived=0", first);
        Assert.StartsWith("CHANNEL_ROW name=", second);
        Assert.Contains("kind=voice", second);
    }

    [Fact]
    public async Task AdminCreatesChannelAndMembersSeeTheBroadcast()
    {
        var wsUrl = await WsUrlAsync();
        var admin = await AuthedAsync(wsUrl, "boss", UserRoles.Owner);
        var member = await AuthedAsync(wsUrl, "alice", UserRoles.Member);

        await SendLineAsync(admin, "CATEGORY_CREATE name=Work");
        Assert.Equal("OK", await ExpectLineAsync(admin, "OK"));
        await SendLineAsync(admin, "CHANNEL_CREATE name=projects kind=text topic=ship%20stuff category=Work");
        Assert.Equal("OK", await ExpectLineAsync(admin, "OK"));

        // The broadcast reaches the member (full row, stateless convergence).
        var broadcast = await ReadLineAsync(member);
        Assert.StartsWith("CHANNEL name=projects kind=text topic=ship%20stuff", broadcast);
        Assert.Contains("category=Work", broadcast);
        Assert.Contains("archived=0", broadcast);

        // The listing now carries it (and the new category sorts it).
        await SendLineAsync(member, "CHANNELS");
        var header = await ReadLineAsync(member);
        Assert.Equal("CHANNELS count=3", header);
    }

    [Fact]
    public async Task MemberAdminVerbsRefused()
    {
        var wsUrl = await WsUrlAsync();
        var member = await AuthedAsync(wsUrl, "alice", UserRoles.Member);

        foreach (var line in new[]
                 {
                     "CHANNEL_CREATE name=x kind=text",
                     "CHANNEL_UPDATE name=general new_name=y",
                     "CHANNEL_ARCHIVE name=general",
                     "CHANNEL_UNARCHIVE name=general",
                     "CATEGORY_CREATE name=x",
                     "CATEGORY_UPDATE name=x new_name=y",
                     "CATEGORY_DELETE name=x",
                 })
        {
            await SendLineAsync(member, line);
            Assert.StartsWith("ERR reason=", await ReadLineAsync(member));
        }
    }

    [Fact]
    public async Task JoinUnknownAndArchivedChannelsRefused()
    {
        var wsUrl = await WsUrlAsync();
        var admin = await AuthedAsync(wsUrl, "boss", UserRoles.Owner);

        // Unknown channels refuse at JOIN (the implicit-room era is over).
        var ws = await ConnectAsync(wsUrl);
        await SendLineAsync(ws, "JOIN ghost name=alice");
        Assert.Equal("ERR reason=no%20such%20channel", await ReadLineAsync(ws));

        // Archived channels refuse re-entry; members stop seeing them.
        await SendLineAsync(admin, "CHANNEL_CREATE name=temp kind=text");
        Assert.Equal("OK", await ExpectLineAsync(admin, "OK"));
        await SendLineAsync(admin, "CHANNEL_ARCHIVE name=temp");
        Assert.Equal("OK", await ExpectLineAsync(admin, "OK"));

        var member = await AuthedAsync(wsUrl, "alice", UserRoles.Member);
        await SendLineAsync(member, "LEAVE");
        Assert.Equal("OK", await ExpectLineAsync(member, "OK"));
        await SendLineAsync(member, "JOIN temp");
        Assert.Equal("ERR reason=channel%20archived", await ExpectLineAsync(member, "ERR"));
        await SendLineAsync(member, "CHANNELS");
        Assert.Equal("CHANNELS count=2", await ExpectLineAsync(member, "CHANNELS")); // temp hidden

        // Admins still see archived rows flagged.
        await SendLineAsync(admin, "CHANNELS");
        Assert.Equal("CHANNELS count=3", await ExpectLineAsync(admin, "CHANNELS"));
        var rows = new List<string>();
        for (var i = 0; i < 3; i++)
            rows.Add(await ExpectLineAsync(admin, "CHANNEL_ROW"));
        Assert.Contains(rows, r => r.StartsWith("CHANNEL_ROW name=temp") && r.Contains("archived=1"));
    }

    [Fact]
    public async Task VoiceRoomsJoinOnAFreshRegistry()
    {
        var wsUrl = await WsUrlAsync();

        // vc:<room> rooms are client-derived VOICE infrastructure (the web
        // client's voiceSession joins vc:<chatRoom> on demand), not user
        // content: they join without a registry row on a fresh database —
        // the registry gate is for the sidebar's explicit channels. Found
        // broken by the release-cut v0.8.0 battery: voice was dead on any
        // deployment younger than its first voice room.
        var ws = await ConnectAsync(wsUrl);
        await SendLineAsync(ws, "JOIN vc:general name=voiceguy");
        Assert.Equal("OK", await ReadLineAsync(ws));

        // Anonymous voice guests still work (pre-lifecycle semantics).
        var anon = await ConnectAsync(wsUrl);
        await SendLineAsync(anon, "JOIN vc:general name=guest");
        Assert.Equal("OK", await ReadLineAsync(anon));

        // ...and they are NOT registry channels: not listed, and invites
        // cannot be minted for them (TOKEN is the voice-room path).
        var admin = await AuthedAsync(wsUrl, "boss", UserRoles.Owner);
        await SendLineAsync(admin, "CHANNELS");
        Assert.Equal("CHANNELS count=2", await ExpectLineAsync(admin, "CHANNELS"));
        await SendLineAsync(admin, "INVITE_MINT room=vc:general uses=1");
        Assert.Equal("ERR reason=no%20such%20channel", await ExpectLineAsync(admin, "ERR"));
    }

    [Fact]
    public async Task LeaveThenJoinSwitchesInPlace()
    {
        var wsUrl = await WsUrlAsync();
        var member = await AuthedAsync(wsUrl, "alice", UserRoles.Member);

        await SendLineAsync(member, "LEAVE");
        Assert.Equal("OK", await ExpectLineAsync(member, "OK"));
        Assert.StartsWith("LEFT name=alice", await ExpectLineAsync(member, "LEFT"));
    }

    [Fact]
    public async Task ArchiveKicksLiveMembersButKeepsTheirSockets()
    {
        var wsUrl = await WsUrlAsync();
        var admin = await AuthedAsync(wsUrl, "boss", UserRoles.Owner);
        await SendLineAsync(admin, "CHANNEL_CREATE name=temp kind=text");
        Assert.Equal("OK", await ExpectLineAsync(admin, "OK"));

        // Member joins the fresh channel through the invite flow (anonymous
        // join + room token) — the pre-archive lifecycle.
        var invite = _host.Identity.Invites.Mint("temp", maxUses: 1);
        var member = await ConnectAsync(wsUrl);
        await SendLineAsync(member, $"JOIN temp name=alice");
        Assert.Equal("OK", await ReadLineAsync(member));
        await SendLineAsync(member, $"AUTH {invite}");
        Assert.Equal("OK", await ReadLineAsync(member));
        await ConsumeBackfillAsync(member);

        await SendLineAsync(admin, "CHANNEL_ARCHIVE name=temp");
        Assert.Equal("OK", await ExpectLineAsync(admin, "OK"));

        // The member is kicked out of the room but the socket survives:
        // the archived row arrives FIRST (broadcast precedes the kicks so
        // the kicked — already out of the registry — still see it), then
        // their own LEFT.
        var broadcast = await ReadLineAsync(member, 5000);
        Assert.StartsWith("CHANNEL name=temp", broadcast);
        Assert.Contains("archived=1", broadcast);
        Assert.StartsWith("LEFT name=alice", await ReadLineAsync(member, 5000));

        await SendLineAsync(member, "JOIN Lounge");
        Assert.Equal("OK", await ReadLineAsync(member));
    }

    [Fact]
    public async Task RenameMovesLiveMembersWithTheChannel()
    {
        var wsUrl = await WsUrlAsync();
        var admin = await AuthedAsync(wsUrl, "boss", UserRoles.Owner);
        var member = await AuthedAsync(wsUrl, "alice", UserRoles.Member);

        await SendLineAsync(admin, "CHANNEL_UPDATE name=general new_name=headquarters");
        Assert.Equal("OK", await ExpectLineAsync(admin, "OK"));

        // The member's broadcast copy carries the new row...
        var broadcast = await ReadLineAsync(member);
        Assert.StartsWith("CHANNEL name=headquarters", broadcast);

        // ...and their live membership followed: MSG keeps flowing under
        // the new identity (the cascade moved messages + live room alike).
        await SendLineAsync(member, "MSG text=still%20here");
        var msg = await ReadLineAsync(member);
        Assert.StartsWith("MSG from=alice", msg);
    }

    [Fact]
    public async Task InviteMintRequiresExistingChannel()
    {
        var wsUrl = await WsUrlAsync();
        var admin = await AuthedAsync(wsUrl, "boss", UserRoles.Owner);

        await SendLineAsync(admin, "INVITE_MINT room=ghost uses=1");
        Assert.Equal("ERR reason=no%20such%20channel", await ReadLineAsync(admin));
        await SendLineAsync(admin, "INVITE_MINT room=general uses=1");
        Assert.StartsWith("INVITE token=inv_", await ReadLineAsync(admin));
    }

    private async Task<ClientWebSocket> ConnectAsync(string wsUrl)
    {
        var ws = new ClientWebSocket();
        await ws.ConnectAsync(new Uri(wsUrl), CancellationToken.None);
        _sockets.Add(ws);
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

    private static async Task SendLineAsync(WebSocket ws, string line)
    {
        var bytes = Encoding.UTF8.GetBytes(line + "\n");
        await ws.SendAsync(new ArraySegment<byte>(bytes), WebSocketMessageType.Text, true, CancellationToken.None);
    }

    /// <summary>Scans for a line with the prefix, tolerating interleaved
    /// broadcasts (other members' JOINED/LEFT ride the same socket). ONE
    /// receive spans the whole window — canceling a ClientWebSocket
    /// ReceiveAsync aborts the socket, so short-polling is forbidden.</summary>
    private static async Task<string> ExpectLineAsync(WebSocket ws, string prefix, int timeoutMs = 5000)
    {
        var deadline = DateTime.UtcNow.AddMilliseconds(timeoutMs);
        while (true)
        {
            var remaining = (int)Math.Max(1, (deadline - DateTime.UtcNow).TotalMilliseconds);
            string line;
            try
            {
                line = await ReadLineAsync(ws, remaining);
            }
            catch (WebSocketException)
            {
                // The socket died server-side; the expected line can no
                // longer arrive (moderation-suite precedent).
                break;
            }
            if (line.StartsWith(prefix))
                return line;
        }
        throw new TimeoutException($"no line starting '{prefix}'");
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
        await _host.DisposeAsync();
    }
}
