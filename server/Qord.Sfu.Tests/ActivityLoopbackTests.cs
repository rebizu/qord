using System.Net.WebSockets;
using System.Text;
using Xunit;
using Qord.Sfu;

namespace Qord.Sfu.Tests;

// ACTIVITY fanout (chat-notifications_20261005): a MSG posted in one room
// relays a content-free ACTIVITY line to every session joined to a DIFFERENT
// channel whose account holds standing membership in the message's room.
// The mention flag is computed per RECIPIENT server-side (token-boundary
// @name match of the recipient's display name). Anonymous sessions,
// non-members, and the sender's own other-room sessions get nothing.
public class ActivityLoopbackTests : IAsyncDisposable
{
    private readonly SfuHost _host = new();
    private readonly List<ClientWebSocket> _sockets = new();

    private async Task<string> WsUrlAsync()
    {
        var url = await _host.StartAsync();
        return url.TrimEnd('/').Replace("http://", "ws://") + "/ws";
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

    /// <summary>Negative read: no line within the window means the fanout
    /// (correctly) skipped this session. Loopback latency is microseconds —
    /// the window only needs to cover scheduling.</summary>
    private static async Task<string?> ReadLineOrNullAsync(WebSocket ws, int timeoutMs = 700)
    {
        try
        {
            return await ReadLineAsync(ws, timeoutMs);
        }
        catch (OperationCanceledException)
        {
            return null;
        }
    }

    private static async Task ConsumeBackfillAsync(WebSocket ws)
    {
        var members = await ReadLineAsync(ws);
        Assert.StartsWith("MEMBERS names=", members);
        var count = Uri.UnescapeDataString(members["MEMBERS names=".Length..]).Split(',').Length;
        for (int i = 0; i < count; i++)
            Assert.StartsWith("PRESENCE name=", await ReadLineAsync(ws));
        Assert.StartsWith("PUBS", await ReadLineAsync(ws));
    }

    private static string ParseValue(string line, string key)
    {
        var prefix = key + "=";
        foreach (var part in line.Split(' '))
        {
            if (part.StartsWith(prefix, StringComparison.Ordinal))
                return part[prefix.Length..];
        }
        Assert.Fail($"line '{line}' lacks {key}=");
        return "";
    }

    /// <summary>Bootstrap-claimed owner joined into general; returns the
    /// socket and the session token (second-socket flows need it).</summary>
    private async Task<(ClientWebSocket Ws, string Session)> OwnerAsync(string wsUrl)
    {
        var boot = _host.EnsureBootstrapToken();
        Assert.NotNull(boot);
        var ws = await ConnectAsync(wsUrl);
        await SendLineAsync(ws, $"CLAIM invite={boot} name=opa room=general");
        var session = ParseValue(await ReadLineAsync(ws), "session");
        await SendLineAsync(ws, "JOIN general");
        Assert.Equal("OK", await ReadLineAsync(ws));
        await SendLineAsync(ws, $"AUTH {session}");
        Assert.Equal("OK", await ReadLineAsync(ws));
        Assert.StartsWith("IDENT ", await ReadLineAsync(ws));
        await ConsumeBackfillAsync(ws);
        return (ws, session);
    }

    /// <summary>Drains the identity-attach announce after an invite AUTH on
    /// a session-carrying socket (IDENT / self JOINED in any order).</summary>
    private static async Task DrainAnnounceAsync(WebSocket ws)
    {
        for (var i = 0; i < 3; i++)
        {
            var extra = await ReadLineOrNullAsync(ws, 300);
            if (extra is null) break;
            Assert.True(
                extra.StartsWith("IDENT ") || extra.StartsWith("JOINED "),
                $"unexpected line after invite AUTH: {extra}");
        }
    }

    /// <summary>A claimed member joined to `dev` with standing membership in
    /// BOTH rooms: claim via a general token (standing membership), session
    /// AUTH refused on dev (identity kept), then the dev invite attaches the
    /// grant — the documented recovery flow.</summary>
    private async Task<ClientWebSocket> CrossRoomMemberAsync(string wsUrl, string name)
    {
        var generalToken = _host.MintToken("general");
        var ws = await ConnectAsync(wsUrl);
        await SendLineAsync(ws, $"CLAIM invite={generalToken} name={Uri.EscapeDataString(name)} room=general");
        var session = ParseValue(await ReadLineAsync(ws), "session");

        await SendLineAsync(ws, "JOIN dev");
        Assert.Equal("OK", await ReadLineAsync(ws));
        await SendLineAsync(ws, $"AUTH {session}");
        Assert.StartsWith("ERR reason=", await ReadLineAsync(ws)); // no dev membership yet

        var devToken = _host.MintToken("dev");
        await SendLineAsync(ws, $"AUTH {devToken}");
        var sawOk = false;
        for (var i = 0; i < 4 && !sawOk; i++)
        {
            if (await ReadLineAsync(ws) == "OK") sawOk = true;
        }
        Assert.True(sawOk, "invite AUTH never acked");
        await DrainAnnounceAsync(ws);
        return ws;
    }

    [Fact]
    public async Task CrossRoomStandingMemberGetsActivityWithHerOwnMentionFlag()
    {
        _host.Channels.Create("dev", "text");
        var wsUrl = await WsUrlAsync();
        var (owner, _) = await OwnerAsync(wsUrl);
        var kim = await CrossRoomMemberAsync(wsUrl, "kim");

        // Plain message: ACTIVITY arrives with mentioned=0 (the content-free
        // line carries room + sender identity only).
        await SendLineAsync(owner, "MSG text=lunch%3F");
        Assert.StartsWith("MSG from=opa", await ReadLineAsync(owner)); // own echo
        Assert.Matches("^ACTIVITY room=general name=opa mentioned=0$",
            await ReadLineAsync(kim));

        // A mention of HER name flags per recipient.
        await SendLineAsync(owner, "MSG text=hi%20%40kim");
        Assert.StartsWith("MSG from=opa", await ReadLineAsync(owner));
        Assert.Matches("^ACTIVITY room=general name=opa mentioned=1$",
            await ReadLineAsync(kim));

        // Case-insensitive; boundary-honest (kim@host is an email-ish form,
        // never a mention).
        await SendLineAsync(owner, "MSG text=ping%20%40KIM");
        Assert.StartsWith("MSG from=opa", await ReadLineAsync(owner));
        Assert.Matches("mentioned=1$", await ReadLineAsync(kim));

        await SendLineAsync(owner, "MSG text=reach%20kim%40host");
        Assert.StartsWith("MSG from=opa", await ReadLineAsync(owner));
        Assert.Matches("mentioned=0$", await ReadLineAsync(kim));
    }

    [Fact]
    public async Task NonMembersAnonymousAndSenderElsewhereGetNothing()
    {
        _host.Channels.Create("dev", "text");
        var wsUrl = await WsUrlAsync();
        var (owner, ownerSession) = await OwnerAsync(wsUrl);
        var kim = await CrossRoomMemberAsync(wsUrl, "kim");

        // Carol: claimed, joined to dev, NO standing membership in general.
        var devToken = _host.MintToken("dev");
        var carol = await ConnectAsync(wsUrl);
        await SendLineAsync(carol, $"CLAIM invite={devToken} name=carol room=dev");
        var carolSession = ParseValue(await ReadLineAsync(carol), "session");
        await SendLineAsync(carol, "JOIN dev");
        Assert.Equal("OK", await ReadLineAsync(carol));
        await SendLineAsync(carol, $"AUTH {carolSession}");
        Assert.Equal("OK", await ReadLineAsync(carol));
        Assert.StartsWith("IDENT ", await ReadLineAsync(carol));
        await ConsumeBackfillAsync(carol);

        // The sender's own second session, joined to dev: session AUTH
        // refused (no dev membership), then the invite attaches it.
        var ownerDevToken = _host.MintToken("dev");
        var ownerDev = await ConnectAsync(wsUrl);
        await SendLineAsync(ownerDev, "JOIN dev");
        Assert.Equal("OK", await ReadLineAsync(ownerDev));
        await SendLineAsync(ownerDev, $"AUTH {ownerSession}");
        Assert.StartsWith("ERR reason=", await ReadLineAsync(ownerDev));
        await SendLineAsync(ownerDev, $"AUTH {ownerDevToken}");
        var sawOk = false;
        for (var i = 0; i < 4 && !sawOk; i++)
        {
            if (await ReadLineAsync(ownerDev) == "OK") sawOk = true;
        }
        Assert.True(sawOk, "owner dev invite AUTH never acked");
        await DrainAnnounceAsync(ownerDev);

        // Anonymous dev joiner: joined, never authenticated.
        var anon = await ConnectAsync(wsUrl);
        await SendLineAsync(anon, "JOIN dev name=guest");
        Assert.Equal("OK", await ReadLineAsync(anon));

        // Owner posts in general: kim gets ACTIVITY; carol (non-member),
        // the sender's own other-room session and the anonymous session
        // get nothing.
        await SendLineAsync(owner, "MSG text=hello%20there");
        Assert.StartsWith("MSG from=opa", await ReadLineAsync(owner));
        Assert.Matches("^ACTIVITY room=general name=opa mentioned=0$",
            await ReadLineAsync(kim));
        Assert.Null(await ReadLineOrNullAsync(carol));
        Assert.Null(await ReadLineOrNullAsync(ownerDev));
        Assert.Null(await ReadLineOrNullAsync(anon));
    }

    public async ValueTask DisposeAsync()
    {
        foreach (var ws in _sockets)
            ws.Dispose();
        await _host.DisposeAsync();
    }
}
