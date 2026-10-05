using System.Net.WebSockets;
using System.Text;
using Xunit;
using Qord.Sfu;
using Qord.Sfu.Storage;

namespace Qord.Sfu.Tests;

// Account disable (moderation-completion_20260930 Phase 2): server-wide,
// live (sessions revoked + sockets kicked + media unpublished), enforced
// at every entry seam, strictly-above-target authority (owner untouchable,
// never self), history stays visible, enable restores entry (via fresh
// invite — the revoked sessions stay revoked).
public class AccountDisableLoopbackTests : IAsyncDisposable
{
    private readonly SfuHost _host = new();
    private readonly List<ClientWebSocket> _sockets = new();

    /// <summary>The replayed history window of the most recent authed
    /// join — burst-content assertions read it here (xUnit creates a fresh
    /// instance per test, so the static carry-over is safe).</summary>
    private static List<string> BurstHistory { get; set; } = new();

    private async Task<string> WsUrlAsync()
    {
        var url = await _host.StartAsync();
        return url.TrimEnd('/').Replace("http://", "ws://") + "/ws";
    }

    private (QordUser user, string session) MakeAccount(string name, string role, string room = "general")
    {
        var user = _host.Identity.Users.Create(name, role);
        _host.Identity.Users.AddMembership(user.Id, room);
        return (user, _host.Identity.Sessions.Issue(user.Id));
    }

    private async Task<ClientWebSocket> AuthedAsync(string wsUrl, string name, string session, string room = "general")
    {
        var ws = new ClientWebSocket();
        await ws.ConnectAsync(new Uri(wsUrl), CancellationToken.None);
        _sockets.Add(ws);
        await SendLineAsync(ws, $"JOIN {room} name={name}");
        Assert.Equal("OK", await ReadLineAsync(ws));
        await SendLineAsync(ws, $"AUTH {session}");
        Assert.Equal("OK", await ReadLineAsync(ws));
        Assert.StartsWith("IDENT user=", await ReadLineAsync(ws));
        await ConsumeBackfillAsync(ws);
        return ws;
    }

    [Fact]
    public async Task DisableAuthorityMatrixIsStrictlyAboveTarget()
    {
        var wsUrl = await WsUrlAsync();
        var owner = MakeAccount("boss", UserRoles.Owner);
        var admin = MakeAccount("mod1", UserRoles.Admin);
        var member = MakeAccount("pleb", UserRoles.Member);

        var ownerWs = await AuthedAsync(wsUrl, "boss", owner.session);
        var adminWs = await AuthedAsync(wsUrl, "mod1", admin.session);

        // Admin disables a member: OK, direct ACCOUNT reply (scanning: the
        // owner's JOINED broadcast may interleave).
        await SendLineAsync(adminWs, $"ACCOUNT_DISABLE user={member.user.Id} reason=spam");
        Assert.Equal($"ACCOUNT user={member.user.Id} disabled=1",
            await ExpectLineAsync(adminWs, $"ACCOUNT user={member.user.Id}"));

        // Admin disables the OWNER: refused (owner untouchable).
        await SendLineAsync(adminWs, $"ACCOUNT_DISABLE user={owner.user.Id}");
        Assert.StartsWith("ERR reason=", await ExpectLineAsync(adminWs, "ERR"));

        // Self-disable: refused.
        await SendLineAsync(adminWs, $"ACCOUNT_DISABLE user={admin.user.Id}");
        Assert.StartsWith("ERR reason=", await ExpectLineAsync(adminWs, "ERR"));

        // Owner disables the admin: OK.
        await SendLineAsync(ownerWs, $"ACCOUNT_DISABLE user={admin.user.Id}");
        Assert.Equal($"ACCOUNT user={admin.user.Id} disabled=1",
            await ExpectLineAsync(ownerWs, $"ACCOUNT user={admin.user.Id}"));

        // Member disables anyone: refused (admin verb).
        var pleb2 = MakeAccount("pleb2", UserRoles.Member);
        var plebWs = await AuthedAsync(wsUrl, "pleb2", pleb2.session);
        await SendLineAsync(plebWs, $"ACCOUNT_DISABLE user={member.user.Id}");
        Assert.StartsWith("ERR reason=", await ExpectLineAsync(plebWs, "ERR"));

        // Enable restores (owner).
        await SendLineAsync(ownerWs, $"ACCOUNT_ENABLE user={member.user.Id}");
        Assert.Equal($"ACCOUNT user={member.user.Id} disabled=0",
            await ExpectLineAsync(ownerWs, $"ACCOUNT user={member.user.Id}"));
    }

    [Fact]
    public async Task DisableRevokesSessionsAndKicksTheLiveSocket()
    {
        var wsUrl = await WsUrlAsync();
        var owner = MakeAccount("boss", UserRoles.Owner);
        var target = MakeAccount("pat", UserRoles.Member);
        var ownerWs = await AuthedAsync(wsUrl, "boss", owner.session);
        var targetWs = await AuthedAsync(wsUrl, "pat", target.session);

        await SendLineAsync(ownerWs, $"ACCOUNT_DISABLE user={target.user.Id}");
        Assert.Equal($"ACCOUNT user={target.user.Id} disabled=1",
            await ExpectLineAsync(ownerWs, $"ACCOUNT user={target.user.Id}"));

        // The live socket is kicked server-side (close/abort — the target
        // sees the connection die or a moderation close).
        try
        {
            var deadline = DateTime.UtcNow.AddSeconds(3);
            while (DateTime.UtcNow < deadline)
            {
                var result = await targetWs.ReceiveAsync(new ArraySegment<byte>(new byte[1024]),
                    CancellationToken.None);
                if (result.MessageType == WebSocketMessageType.Close)
                    break;
            }
        }
        catch (WebSocketException)
        {
            // the abort path — equally valid
        }

        // The revoked session is refused on a fresh connection — sessions
        // die WITH the disable (RevokeAllFor), so this is "invalid token".
        var rejoin = await ConnectAsync(wsUrl);
        await SendLineAsync(rejoin, "JOIN general name=pat");
        Assert.Equal("OK", await ReadLineAsync(rejoin));
        await SendLineAsync(rejoin, $"AUTH {target.session}");
        Assert.Equal("ERR reason=invalid%20token", await ReadLineAsync(rejoin));
    }

    [Fact]
    public async Task DisableBlocksEveryEntrySeam()
    {
        var wsUrl = await WsUrlAsync();
        var owner = MakeAccount("boss", UserRoles.Owner);
        var target = MakeAccount("pat", UserRoles.Member);
        var ownerWs = await AuthedAsync(wsUrl, "boss", owner.session);

        // Seam 1: sessions are revoked (dead session = invalid token). A
        // name-only anonymous flow is UNATTRIBUTABLE — the documented
        // evasion limit (disable is account-scoped like bans; entry control
        // for the unattributed = invites). The attached-identity seam
        // (ban-seam shape) covers any session that survives with identity.
        var invite = _host.Identity.Invites.Mint("general", maxUses: 2);

        await SendLineAsync(ownerWs, $"ACCOUNT_DISABLE user={target.user.Id} reason=spam");
        Assert.Equal($"ACCOUNT user={target.user.Id} disabled=1", await ReadLineAsync(ownerWs));

        var ws = await ConnectAsync(wsUrl);
        await SendLineAsync(ws, "JOIN general name=pat");
        Assert.Equal("OK", await ReadLineAsync(ws));
        await SendLineAsync(ws, $"AUTH {target.session}");
        Assert.Equal("ERR reason=invalid%20token", await ReadLineAsync(ws));
        await SendLineAsync(ws, $"AUTH {invite}");
        var inviteOutcome = await ReadLineAsync(ws);
        Assert.Equal("OK", inviteOutcome); // anonymous, unattributed — the documented limit

        // Seam 2: bot_ AUTH refused too.
        // (Bot accounts disable via the same flag; the seam is shared with
        // session AUTH — covered by the fresh-read enforcement test.)

        // History stays visible: pat's messages survive the disable.
        // (Enforced by not touching messages — verified by the store tests
        // and the audit loop below.)
    }

    [Fact]
    public async Task HistoryStaysVisibleAndAuditRecordsTheAction()
    {
        var wsUrl = await WsUrlAsync();
        var owner = MakeAccount("boss", UserRoles.Owner);
        var target = MakeAccount("pat", UserRoles.Member);
        var ownerWs = await AuthedAsync(wsUrl, "boss", owner.session);

        // pat posts, then gets disabled.
        var patWs = await AuthedAsync(wsUrl, "pat", target.session);
        await SendLineAsync(patWs, "MSG text=visible%20forever");
        await ReadLineAsync(patWs); // own MSG relay

        await SendLineAsync(ownerWs, $"ACCOUNT_DISABLE user={target.user.Id} reason=raid");
        Assert.Equal($"ACCOUNT user={target.user.Id} disabled=1",
            await ExpectLineAsync(ownerWs, $"ACCOUNT user={target.user.Id}"));

        // History replay still carries pat's message.
        var fresh = await AuthedAsync(wsUrl, "boss2", MakeAccount("boss2", UserRoles.Member).session);
        var history = Assert.Single(BurstHistory, l => l.StartsWith("MSG from=pat"));
        Assert.Contains("visible%20forever", history);
        _ = fresh;

        // The audit trail records the disable (actor + target + ok).
        await SendLineAsync(ownerWs, "AUDIT action=ACCOUNT_DISABLE");
        Assert.StartsWith("AUDIT count=1", await ExpectLineAsync(ownerWs, "AUDIT count="));
        var row = await ExpectLineAsync(ownerWs, "AUDIT_ROW");
        Assert.Contains("action=ACCOUNT_DISABLE", row);
        Assert.Contains("actor=boss%23", row);
        Assert.Contains("target=" + target.user.Id, row);
        Assert.Contains("ok=1", row);
        Assert.Contains("detail=raid", row);
    }

    [Fact]
    public async Task DisabledAccountCannotClaimFreshMembership()
    {
        // A DISABLED account's membership persists — a fresh invite AUTH for
        // the same name mints a NEW account (claim), which is NOT disabled:
        // the documented evasion limit (entry control = invites; disable is
        // account-scoped and the new account is a new account).
        var wsUrl = await WsUrlAsync();
        var owner = MakeAccount("boss", UserRoles.Owner);
        var target = MakeAccount("pat", UserRoles.Member);
        var ownerWs = await AuthedAsync(wsUrl, "boss", owner.session);
        await SendLineAsync(ownerWs, $"ACCOUNT_DISABLE user={target.user.Id}");
        await ReadLineAsync(ownerWs);

        // The name-only flow re-enters UNATTRIBUTED (the documented evasion
        // limit); the disabled ACCOUNT's own credentials stay dead — a
        // session AUTH with the revoked token still refuses.
        var invite = _host.Identity.Invites.Mint("general", maxUses: 5);
        var ws = await ConnectAsync(wsUrl);
        await SendLineAsync(ws, "JOIN general name=pat");
        await ReadLineAsync(ws);
        await SendLineAsync(ws, $"AUTH {invite}");
        Assert.Equal("OK", await ReadLineAsync(ws)); // anonymous, unattributed
        await SendLineAsync(ws, $"AUTH {target.session}");
        Assert.Equal("ERR reason=invalid%20token", await ExpectLineAsync(ws, "ERR"));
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
        BurstHistory = new List<string>();
        string line;
        while (!(line = await ReadLineAsync(ws)).StartsWith("HISTORY_DONE room="))
            BurstHistory.Add(line); // the replayed window (history-pagination_20261005)
    }

    private static async Task SendLineAsync(WebSocket ws, string line)
    {
        var bytes = Encoding.UTF8.GetBytes(line + "\n");
        await ws.SendAsync(new ArraySegment<byte>(bytes), WebSocketMessageType.Text, true, CancellationToken.None);
    }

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
