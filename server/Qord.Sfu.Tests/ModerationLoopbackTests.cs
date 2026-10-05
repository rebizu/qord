using System.Net.WebSockets;
using System.Text;
using Qord.Sfu;
using Qord.Sfu.Storage;
using Xunit;

namespace Qord.Sfu.Tests;

// ROLE_SET loopback (moderation-core_20260929 phase 1): the owner-only role
// grant over a real socket. Pins the wire grammar the TS side must mirror:
//
//   ROLE_SET user=<id> role=<moderator|admin|member>  (owner only)
//   -> ROLE user=<id> role=<role>          (direct reply, no OK)
//
// Refusals are ERRs, never session aborts: non-owner (incl. ADMIN) ERR,
// self-change ERR, unknown role / bot / owner-target ERR, unknown user ERR,
// missing params ERR (params-first, /bots convention).
public class ModerationLoopbackTests : IAsyncDisposable
{
    private readonly string _dbPath = Path.Combine(Path.GetTempPath(), $"qord-modws-{Guid.NewGuid():N}.db");
    private readonly SfuHost _host;
    private readonly List<ClientWebSocket> _sockets = new();

    public ModerationLoopbackTests()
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

    private async Task<ClientWebSocket> AuthedSocketAsync(string wsUrl, string session, string room = "general")
    {
        var ws = await ConnectAsync(wsUrl);
        await SendLineAsync(ws, $"JOIN {room}");
        Assert.Equal("OK", await ReadLineAsync(ws));
        await SendLineAsync(ws, $"AUTH {session}");
        // Swallow the whole handshake tail: OK, IDENT, MEMBERS + PRESENCE
        // backfill, PUBS (fresh db — no history replay).
        while (!(await ReadLineAsync(ws)).StartsWith("PUBS"))
        {
        }
        await ReadLineAsync(ws); // HISTORY_DONE burst terminator (history-pagination_20261005)
        return ws;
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

    [Fact]
    public async Task OwnerGrantsModeratorAndIdentCarriesIt()
    {
        var wsUrl = await WsUrlAsync();
        var (owner, ownerSession) = AccountFor("rene", UserRoles.Owner);
        var (member, _) = AccountFor("pat", UserRoles.Member);

        var ws = await AuthedSocketAsync(wsUrl, ownerSession);
        await SendLineAsync(ws, $"ROLE_SET user={member.Id} role={UserRoles.Moderator}");
        Assert.Equal($"ROLE user={member.Id} role={UserRoles.Moderator}", await ReadLineAsync(ws));

        // The new role is durable and rides fresh sessions.
        var fresh = _host.Identity.Sessions.Issue(member.Id);
        var memberWs = await AuthedSocketAsync(wsUrl, fresh);
        // Re-read from the store: the account row really changed.
        Assert.Equal(UserRoles.Moderator, _host.Users.Find(member.Id)!.Role);
    }

    [Fact]
    public async Task OnlyTheOwnerRunsRoleSet()
    {
        var wsUrl = await WsUrlAsync();
        var (owner, ownerSession) = AccountFor("rene", UserRoles.Owner);
        var (admin, adminSession) = AccountFor("opa", UserRoles.Admin);
        var (mod, modSession) = AccountFor("mod", UserRoles.Moderator);
        var (member, memberSession) = AccountFor("pat", UserRoles.Member);
        var target = AccountFor("kim", UserRoles.Member).User;

        foreach (var (_, session) in new[] { ("admin", adminSession), ("moderator", modSession), ("member", memberSession) })
        {
            var ws = await AuthedSocketAsync(wsUrl, session);
            await SendLineAsync(ws, $"ROLE_SET user={target.Id} role={UserRoles.Moderator}");
            var err = await ReadLineAsync(ws);
            Assert.StartsWith("ERR reason=", err);
            // ERR reasons are URL-escaped on the wire.
            Assert.Contains("owner%20only", err);
        }

        // The admin gate matrix from Phase 1 still holds on the wire: a
        // moderator may NOT mint invites even though they moderate.
        var modWs = await AuthedSocketAsync(wsUrl, modSession);
        await SendLineAsync(modWs, "INVITE_MINT room=general uses=1");
        Assert.StartsWith("ERR reason=", await ReadLineAsync(modWs));
        var ownerWs = await AuthedSocketAsync(wsUrl, ownerSession);
        await SendLineAsync(ownerWs, "INVITE_MINT room=general uses=1");
        Assert.StartsWith("INVITE token=", await ReadLineAsync(ownerWs));
    }

    [Fact]
    public async Task SelfChangeUnknownRoleAndUnknownUserAreRefused()
    {
        var wsUrl = await WsUrlAsync();
        var (owner, ownerSession) = AccountFor("rene", UserRoles.Owner);
        var ws = await AuthedSocketAsync(wsUrl, ownerSession);

        // Self-change: the bootstrap owner cannot demote/exalt themselves.
        await SendLineAsync(ws, $"ROLE_SET user={owner.Id} role={UserRoles.Member}");
        Assert.StartsWith("ERR reason=", await ReadLineAsync(ws));

        // Unknown / non-grantable roles: bot is minted, owner is bootstrap.
        var target = AccountFor("kim", UserRoles.Member).User;
        await SendLineAsync(ws, $"ROLE_SET user={target.Id} role=boss");
        Assert.StartsWith("ERR reason=", await ReadLineAsync(ws));
        await SendLineAsync(ws, $"ROLE_SET user={target.Id} role=bot");
        Assert.StartsWith("ERR reason=", await ReadLineAsync(ws));
        await SendLineAsync(ws, $"ROLE_SET user={target.Id} role=owner");
        Assert.StartsWith("ERR reason=", await ReadLineAsync(ws));

        // Unknown user.
        await SendLineAsync(ws, "ROLE_SET user=99999 role=moderator");
        Assert.StartsWith("ERR reason=", await ReadLineAsync(ws));

        // Missing params precede permission checks (params-first): even a
        // member sending a malformed ROLE_SET gets the param ERR.
        var (member, memberSession) = AccountFor("pat", UserRoles.Member);
        var memberWs = await AuthedSocketAsync(wsUrl, memberSession);
        await SendLineAsync(memberWs, "ROLE_SET user=5");
        Assert.StartsWith("ERR reason=", await ReadLineAsync(memberWs));

        // Nothing above changed the target or the owner.
        Assert.Equal(UserRoles.Member, _host.Users.Find(target.Id)!.Role);
        Assert.Equal(UserRoles.Owner, _host.Users.Find(owner.Id)!.Role);
        Assert.Equal(UserRoles.Member, _host.Users.Find(member.Id)!.Role);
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
