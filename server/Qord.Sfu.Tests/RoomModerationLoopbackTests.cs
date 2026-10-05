using System.Net.WebSockets;
using System.Text;
using Qord.Sfu;
using Qord.Sfu.Storage;
using Xunit;

namespace Qord.Sfu.Tests;

// Room moderation loopbacks (moderation-core_20260929 phase 2): real-socket
// KICK/BAN/UNBAN/MUTE/UNMUTE/BANLIST. Pins:
//
//   KICK room=<r> user=<id|name>       -> OK, then KICKED room= user= by=
//   BAN room=<r> user=<id> [expires_ms=] [reason=]  -> OK + KICKED relay;
//       blocks AUTH (ses/bot), invite AUTH with an attached identity (the
//       mint-then-claim catch) and CLAIM post-mint
//   UNBAN/UNMUTE/MUTE -> OK; BANLIST room= -> BANS count= + BAN_ROW entries
//
// Kick removes the account's room membership and closes the target's room
// session. Timed bans expire lazily. Refusals are ERRs, never aborts.
public class RoomModerationLoopbackTests : IAsyncDisposable
{
    private readonly string _dbPath = Path.Combine(Path.GetTempPath(), $"qord-roommod-{Guid.NewGuid():N}.db");
    private readonly SfuHost _host;
    private readonly List<ClientWebSocket> _sockets = new();

    public RoomModerationLoopbackTests()
    {
        _host = new SfuHost(dbPath: _dbPath);
    }

    private async Task<string> WsUrlAsync()
    {
        var url = await _host.StartAsync();
        return url.TrimEnd('/').Replace("http://", "ws://") + "/ws";
    }

    private (QordUser User, string Session) AccountFor(string name, string role, string room = "general")
    {
        var user = _host.Users.Create(name, role);
        _host.Users.AddMembership(user.Id, room);
        return (user, _host.Identity.Sessions.Issue(user.Id));
    }

    private async Task<ClientWebSocket> ConnectAsync(string wsUrl)
    {
        var ws = new ClientWebSocket();
        await ws.ConnectAsync(new Uri(wsUrl), CancellationToken.None);
        _sockets.Add(ws);
        return ws;
    }

    private static async Task SendLineAsync(WebSocket ws, string line)
    {
        var bytes = Encoding.UTF8.GetBytes(line + "\n");
        await ws.SendAsync(new ArraySegment<byte>(bytes), WebSocketMessageType.Text, true, CancellationToken.None);
    }

    /// <summary>Reads until a line with the prefix arrives, skipping the
    /// background room relays (JOINED/LEFT corrections fly around on every
    /// auth); the last matching line wins.</summary>
    private static async Task<string> ExpectLineAsync(WebSocket ws, string prefix, int timeoutMs = 5000)
    {
        var deadline = DateTime.UtcNow.AddMilliseconds(timeoutMs);
        while (DateTime.UtcNow < deadline)
        {
            string line;
            try
            {
                line = await ReadLineAsync(ws, 1000);
            }
            catch (OperationCanceledException)
            {
                continue; // quiet window — keep polling to the deadline
            }
            catch (WebSocketException)
            {
                // The socket was closed/aborted server-side (kicked): the
                // expected line can no longer arrive.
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

    /// <summary>JOIN + AUTH (swallowing the handshake tail through PUBS).</summary>
    private async Task<ClientWebSocket> AuthedSocketAsync(string wsUrl, string session, string room = "general",
        string? name = null)
    {
        var ws = await ConnectAsync(wsUrl);
        await SendLineAsync(ws, name is null ? $"JOIN {room}" : $"JOIN {room} name={name}");
        Assert.Equal("OK", await ReadLineAsync(ws));
        await SendLineAsync(ws, $"AUTH {session}");
        while (!(await ReadLineAsync(ws)).StartsWith("PUBS"))
        {
        }
        await ReadLineAsync(ws); // HISTORY_DONE burst terminator (history-pagination_20261005)
        return ws;
    }

    /// <summary>The M0 anonymous flow: JOIN + a legacy tok_ invite.</summary>
    private async Task<ClientWebSocket> AnonymousSocketAsync(string wsUrl, string name, string tok)
    {
        var ws = await ConnectAsync(wsUrl);
        await SendLineAsync(ws, $"JOIN general name={name}");
        Assert.Equal("OK", await ReadLineAsync(ws));
        await SendLineAsync(ws, $"AUTH {tok}");
        Assert.Equal("OK", await ReadLineAsync(ws));
        return ws;
    }

    /// <summary>Waits for the socket to be torn down by the server (kick):
    /// a Close frame, or the abrupt reset an abort produces — both count.</summary>
    private async Task AssertClosedAsync(WebSocket ws)
    {
        var buffer = new byte[1024];
        using var cts = new CancellationTokenSource(5000);
        try
        {
            while (true)
            {
                var result = await ws.ReceiveAsync(new ArraySegment<byte>(buffer), cts.Token);
                if (result.MessageType == WebSocketMessageType.Close)
                    return;
            }
        }
        catch (WebSocketException)
        {
            // The abort tears the transport down without a close handshake.
        }
    }

    [Fact]
    public async Task KickRemovesMembershipRelaysAndClosesTheTarget()
    {
        var wsUrl = await WsUrlAsync();
        var (owner, ownerSession) = AccountFor("rene", UserRoles.Owner);
        var (target, targetSession) = AccountFor("pat", UserRoles.Member);
        var observer = AccountFor("zoe", UserRoles.Member);

        var ownerWs = await AuthedSocketAsync(wsUrl, ownerSession, name: "rene");
        var targetWs = await AuthedSocketAsync(wsUrl, targetSession, name: "pat");
        var observerWs = await AuthedSocketAsync(wsUrl, observer.Session, name: "zoe");

        await SendLineAsync(ownerWs, $"KICK room=general user={target.Id}");
        Assert.Equal("OK", await ExpectLineAsync(ownerWs, "OK"));
        Assert.Equal($"KICKED room=general user={target.Id} by=rene#{owner.Discriminator}",
            await ExpectLineAsync(observerWs, $"KICKED room=general user={target.Id}"));
        Assert.Equal($"KICKED room=general user={target.Id} by=rene#{owner.Discriminator}",
            await ExpectLineAsync(targetWs, $"KICKED room=general user={target.Id}"));

        // The target's session is closed by the server.
        await AssertClosedAsync(targetWs);

        // Membership is gone: re-entry on a fresh socket is refused until a
        // new invite grants it again.
        var rejoin = await ConnectAsync(wsUrl);
        await SendLineAsync(rejoin, "JOIN general");
        Assert.Equal("OK", await ReadLineAsync(rejoin));
        await SendLineAsync(rejoin, $"AUTH {targetSession}");
        Assert.Equal("ERR reason=not%20a%20member%20of%20this%20room", await ExpectLineAsync(rejoin, "ERR"));
        var invite = _host.Invites.Mint("general", maxUses: 1);
        await SendLineAsync(rejoin, $"AUTH {invite}");
        Assert.Equal("OK", await ExpectLineAsync(rejoin, "OK"));

        // The observer's session survived; the owner can still talk.
        await SendLineAsync(observerWs, "MSG text=still%20here");
        Assert.StartsWith("MSG from=", await ExpectLineAsync(observerWs, "MSG from="));
    }

    [Fact]
    public async Task AnonymousMembersAreKickableByRoomName()
    {
        var wsUrl = await WsUrlAsync();
        var (owner, ownerSession) = AccountFor("rene", UserRoles.Owner);
        var tok = _host.MintToken("general");

        var ownerWs = await AuthedSocketAsync(wsUrl, ownerSession);
        var anonWs = await AnonymousSocketAsync(wsUrl, "anon1", tok);

        await SendLineAsync(ownerWs, "KICK room=general user=anon1");
        Assert.Equal("OK", await ExpectLineAsync(ownerWs, "OK"));
        Assert.Equal($"KICKED room=general user=anon1 by=rene#{owner.Discriminator}",
            await ExpectLineAsync(anonWs, $"KICKED room=general user=anon1"));
        await AssertClosedAsync(anonWs);
    }

    [Fact]
    public async Task BanBlocksEveryEntrySeamAndKicksLive()
    {
        var wsUrl = await WsUrlAsync();
        var (owner, ownerSession) = AccountFor("rene", UserRoles.Owner);
        var (target, targetSession) = AccountFor("pat", UserRoles.Member);

        var ownerWs = await AuthedSocketAsync(wsUrl, ownerSession, name: "rene");
        var targetWs = await AuthedSocketAsync(wsUrl, targetSession, name: "pat");

        await SendLineAsync(ownerWs, $"BAN room=general user={target.Id} reason=spam");
        Assert.Equal("OK", await ExpectLineAsync(ownerWs, "OK"));
        Assert.Equal($"KICKED room=general user={target.Id} by=rene#{owner.Discriminator}",
            await ExpectLineAsync(targetWs, $"KICKED room=general user={target.Id}"));
        await AssertClosedAsync(targetWs);

        // Seam 1: AUTH ses.
        var a = await ConnectAsync(wsUrl);
        await SendLineAsync(a, "JOIN general");
        Assert.Equal("OK", await ReadLineAsync(a));
        await SendLineAsync(a, $"AUTH {targetSession}");
        Assert.Equal("ERR reason=banned%20from%20this%20room", await ExpectLineAsync(a, "ERR"));

        // Seam 2 (the mint-then-claim catch): the same connection keeps the
        // attached identity, so a fresh invite must NOT re-admit it.
        var invite = _host.Invites.Mint("general", maxUses: 1);
        await SendLineAsync(a, $"AUTH {invite}");
        Assert.Equal("ERR reason=banned%20from%20this%20room", await ExpectLineAsync(a, "ERR"));

        // Seam 3: CLAIM post-mint — a banned account (by the reserved name
        // pair) cannot claim its way back with a fresh invite either.
        _host.Users.AddMembership(target.Id, "general");
        var b = await ConnectAsync(wsUrl);
        await SendLineAsync(b, "JOIN general");
        Assert.Equal("OK", await ReadLineAsync(b));
        var invite2 = _host.Invites.Mint("general", maxUses: 1);
        await SendLineAsync(b, $"CLAIM invite={invite2} name={target.Name} room=general discrim={target.Discriminator}");
        Assert.StartsWith("ERR reason=", await ExpectLineAsync(b, "ERR"));

        // The moderation row explains the AUTH refusal durably.
        Assert.NotNull(_host.Identity.Mods.ActiveLookup("general", target.Id, ModActionKind.Ban,
            DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()));
    }

    [Fact]
    public async Task TimedBanExpiresLazily()
    {
        var wsUrl = await WsUrlAsync();
        var (owner, ownerSession) = AccountFor("rene", UserRoles.Owner);
        var (target, targetSession) = AccountFor("pat", UserRoles.Member);

        var ownerWs = await AuthedSocketAsync(wsUrl, ownerSession, name: "rene");
        await SendLineAsync(ownerWs, $"BAN room=general user={target.Id} expires_ms={DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() + 1200}");
        Assert.Equal("OK", await ExpectLineAsync(ownerWs, "OK"));

        var a = await ConnectAsync(wsUrl);
        await SendLineAsync(a, "JOIN general");
        Assert.Equal("OK", await ReadLineAsync(a));
        await SendLineAsync(a, $"AUTH {targetSession}");
        Assert.Equal("ERR reason=banned%20from%20this%20room", await ExpectLineAsync(a, "ERR"));

        // Lazy expiry: past the deadline the same session re-enters (the
        // ban no longer answers; membership itself was removed at ban time,
        // so the standing-membership gate takes over → re-invite).
        await Task.Delay(1400);
        await SendLineAsync(a, $"AUTH {targetSession}");
        Assert.Equal("ERR reason=not%20a%20member%20of%20this%20room", await ExpectLineAsync(a, "ERR"));
        var invite = _host.Invites.Mint("general", maxUses: 1);
        await SendLineAsync(a, $"AUTH {invite}");
        Assert.Equal("OK", await ExpectLineAsync(a, "OK"));
    }

    [Fact]
    public async Task MuteBlocksPublishTearsDownLiveAudioAndUnmuteRestores()
    {
        var wsUrl = await WsUrlAsync();
        var (owner, ownerSession) = AccountFor("rene", UserRoles.Owner);
        var (target, targetSession) = AccountFor("pat", UserRoles.Member);

        var ownerWs = await AuthedSocketAsync(wsUrl, ownerSession, name: "rene");
        var targetWs = await AuthedSocketAsync(wsUrl, targetSession, name: "pat");

        await SendLineAsync(targetWs, "PUBLISH 7 audio");
        Assert.Equal("OK", await ExpectLineAsync(targetWs, "OK"));
        Assert.StartsWith("PUBLISHED name=pat sid=7 media=audio", await ExpectLineAsync(ownerWs, "PUBLISHED name=pat sid=7"));

        await SendLineAsync(ownerWs, $"MUTE room=general user={target.Id}");
        Assert.Equal("OK", await ExpectLineAsync(ownerWs, "OK"));

        // The live publish is torn down server-side: the target (and the
        // room) see the UNPUBLISHED relay.
        Assert.StartsWith("UNPUBLISHED name=pat sid=7 media=audio", await ExpectLineAsync(targetWs, "UNPUBLISHED name=pat sid=7"));
        Assert.StartsWith("UNPUBLISHED name=pat sid=7 media=audio", await ExpectLineAsync(ownerWs, "UNPUBLISHED name=pat sid=7"));

        // A new audio publish is refused while muted — an ERR, session live.
        await SendLineAsync(targetWs, "PUBLISH 8 audio");
        Assert.Equal("ERR reason=you%20are%20muted%20in%20this%20room", await ExpectLineAsync(targetWs, "ERR"));
        await SendLineAsync(targetWs, "MSG text=chat%20still%20works");
        Assert.StartsWith("MSG from=", await ExpectLineAsync(targetWs, "MSG from="));

        // Listening to someone else's audio sid is gated too: the owner
        // publishes; the muted target cannot subscribe to audio.
        await SendLineAsync(ownerWs, "PUBLISH 9 audio");
        Assert.Equal("OK", await ExpectLineAsync(ownerWs, "OK"));
        await SendLineAsync(targetWs, "SUBSCRIBE 9 rung=auto");
        Assert.Equal("ERR reason=you%20are%20muted%20in%20this%20room", await ExpectLineAsync(targetWs, "ERR"));

        // Review fix: a muted account publishes NO media — video included
        // (the combined camera sid carries mic audio on a video sid).
        await SendLineAsync(targetWs, "PUBLISH 11 video rung=1");
        Assert.StartsWith("ERR reason=you%20are%20muted", await ExpectLineAsync(targetWs, "ERR"));

        await SendLineAsync(ownerWs, $"UNMUTE room=general user={target.Id}");
        Assert.Equal("OK", await ExpectLineAsync(ownerWs, "OK"));
        await SendLineAsync(targetWs, "PUBLISH 10 audio");
        Assert.Equal("OK", await ExpectLineAsync(targetWs, "OK"));
    }

    [Fact]
    public async Task BanlistListsActiveBansAndUnbanLifts()
    {
        var wsUrl = await WsUrlAsync();
        var (owner, ownerSession) = AccountFor("rene", UserRoles.Owner);
        var t1 = AccountFor("a1", UserRoles.Member).User;
        var t2 = AccountFor("a2", UserRoles.Member).User;

        var ownerWs = await AuthedSocketAsync(wsUrl, ownerSession, name: "rene");
        await SendLineAsync(ownerWs, $"BAN room=general user={t1.Id} reason=spam");
        Assert.Equal("OK", await ExpectLineAsync(ownerWs, "OK"));
        await SendLineAsync(ownerWs, $"BAN room=general user={t2.Id} expires_ms={DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() + 60_000}");
        Assert.Equal("OK", await ExpectLineAsync(ownerWs, "OK"));

        await SendLineAsync(ownerWs, "BANLIST room=general");
        Assert.Equal("BANS count=2", await ExpectLineAsync(ownerWs, "BANS count="));
        var first = await ReadLineAsync(ownerWs);
        var second = await ReadLineAsync(ownerWs);
        // Newest first; both rows carry their optional fields when set.
        Assert.Contains($"BAN_ROW user={t2.Id} ", first);
        Assert.Contains("expires_ms=", first);
        Assert.Contains($"BAN_ROW user={t1.Id} reason=spam", second);

        await SendLineAsync(ownerWs, $"UNBAN room=general user={t1.Id}");
        Assert.Equal("OK", await ExpectLineAsync(ownerWs, "OK"));
        await SendLineAsync(ownerWs, "BANLIST room=general");
        Assert.Equal("BANS count=1", await ExpectLineAsync(ownerWs, "BANS count="));
        await ReadLineAsync(ownerWs);

        // Unban restores entry: t1 re-joins with a fresh invite.
        var ws = await ConnectAsync(wsUrl);
        await SendLineAsync(ws, "JOIN general");
        Assert.Equal("OK", await ReadLineAsync(ws));
        var invite = _host.Invites.Mint("general", maxUses: 1);
        await SendLineAsync(ws, $"CLAIM invite={invite} name={t1.Name}x room=general");
        Assert.StartsWith("CLAIMED user=", await ExpectLineAsync(ws, "CLAIMED"));
    }

    [Fact]
    public async Task ModeratorGatingAndRefusalsStayErrs()
    {
        var wsUrl = await WsUrlAsync();
        var (owner, ownerSession) = AccountFor("rene", UserRoles.Owner);
        var (mod, modSession) = AccountFor("mod", UserRoles.Moderator);
        var (member, memberSession) = AccountFor("pat", UserRoles.Member);
        var (target, targetSession) = AccountFor("kim", UserRoles.Member);

        var ownerWs = await AuthedSocketAsync(wsUrl, ownerSession, name: "rene");
        await SendLineAsync(ownerWs, $"ROLE_SET user={mod.Id} role={UserRoles.Moderator}");
        Assert.Equal($"ROLE user={mod.Id} role={UserRoles.Moderator}", await ExpectLineAsync(ownerWs, "ROLE user="));

        // The moderator may kick, ban, mute, unmute and list.
        var modWs = await AuthedSocketAsync(wsUrl, modSession, name: "mod");
        var targetWs = await AuthedSocketAsync(wsUrl, targetSession, name: "kim");
        await SendLineAsync(modWs, $"KICK room=general user={target.Id}");
        Assert.Equal("OK", await ExpectLineAsync(modWs, "OK"));
        await AssertClosedAsync(targetWs);
        var reInvite = _host.Invites.Mint("general", maxUses: 1);
        targetWs = await ConnectAsync(wsUrl);
        await SendLineAsync(targetWs, "JOIN general");
        Assert.Equal("OK", await ReadLineAsync(targetWs));
        await SendLineAsync(targetWs, $"AUTH {reInvite}");
        Assert.Equal("OK", await ExpectLineAsync(targetWs, "OK"));
        await SendLineAsync(modWs, $"BAN room=general user={target.Id}");
        Assert.Equal("OK", await ExpectLineAsync(modWs, "OK"));
        await SendLineAsync(modWs, "BANLIST room=general");
        Assert.StartsWith("BANS count=1", await ExpectLineAsync(modWs, "BANS count="));
        await ReadLineAsync(modWs);
        await SendLineAsync(modWs, $"UNBAN room=general user={target.Id}");
        Assert.Equal("OK", await ExpectLineAsync(modWs, "OK"));
        await SendLineAsync(modWs, $"MUTE room=general user={target.Id}");
        Assert.Equal("OK", await ExpectLineAsync(modWs, "OK"));
        // The unban retired the row (and mutes don't list as bans).
        await SendLineAsync(modWs, "BANLIST room=general");
        Assert.StartsWith("BANS count=0", await ExpectLineAsync(modWs, "BANS count="));

        // The member gets ERR for every moderation verb — sessions stay up.
        var memberWs = await AuthedSocketAsync(wsUrl, memberSession, name: "pat");
        foreach (var line in new[]
                 {
                     $"KICK room=general user={target.Id}", $"BAN room=general user={target.Id}",
                     "UNBAN room=general user=999", $"MUTE room=general user={target.Id}",
                     $"UNMUTE room=general user={target.Id}", "BANLIST room=general",
                 })
        {
            await SendLineAsync(memberWs, line);
            Assert.StartsWith("ERR reason=", await ExpectLineAsync(memberWs, "ERR"));
        }
        await SendLineAsync(memberWs, "MSG text=still%20alive");
        Assert.StartsWith("MSG from=", await ExpectLineAsync(memberWs, "MSG from="));

        // Malformed and unknown targets are ERRs on the moderator's socket.
        await SendLineAsync(modWs, "KICK room=general");
        Assert.StartsWith("ERR reason=", await ExpectLineAsync(modWs, "ERR"));
        await SendLineAsync(modWs, $"KICK room=general user={999999}");
        Assert.StartsWith("ERR reason=", await ExpectLineAsync(modWs, "ERR"));
        await SendLineAsync(modWs, "KICK room=general user=nobody");
        Assert.StartsWith("ERR reason=", await ExpectLineAsync(modWs, "ERR"));
        // Bans are account-scoped: anonymous-name bans are refused.
        await SendLineAsync(modWs, "BAN room=general user=someone");
        Assert.StartsWith("ERR reason=", await ExpectLineAsync(modWs, "ERR"));
        // The hierarchy (review fix): moderators cannot mute or ban the owner.
        await SendLineAsync(modWs, $"MUTE room=general user={owner.Id}");
        Assert.StartsWith("ERR reason=cannot%20mute", await ExpectLineAsync(modWs, "ERR"));
        await SendLineAsync(modWs, $"BAN room=general user={owner.Id}");
        Assert.StartsWith("ERR reason=cannot%20ban", await ExpectLineAsync(modWs, "ERR"));
        await SendLineAsync(modWs, "MSG text=mod%20socket%20alive");
        Assert.StartsWith("MSG from=", await ExpectLineAsync(modWs, "MSG from="));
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
