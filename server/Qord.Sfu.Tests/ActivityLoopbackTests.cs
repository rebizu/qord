using System.Collections.Concurrent;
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
//
// Reads go through a never-canceled pump (SocketLines): canceling a
// ClientWebSocket ReceiveAsync ABORTS the socket — the negative-read
// timeouts here must abandon only the WAIT, never the receive.
public class ActivityLoopbackTests : IAsyncDisposable
{
    private readonly SfuHost _host = new();
    private readonly List<SocketLines> _sockets = new();

    /// <summary>One background pump per socket; reads queue up, negative
    /// reads time out on the WAIT (the pump keeps running).</summary>
    private sealed class SocketLines : IDisposable
    {
        private readonly WebSocket _ws;
        private readonly ConcurrentQueue<string> _lines = new();
        private readonly SemaphoreSlim _signal = new(0);
        private readonly CancellationTokenSource _pumpCts = new();
        private readonly Task _pump;

        public SocketLines(WebSocket ws)
        {
            _ws = ws;
            _pump = PumpAsync();
        }

        public WebSocket Ws => _ws;

        private async Task PumpAsync()
        {
            var buffer = new byte[16 * 1024];
            var pending = new StringBuilder();
            try
            {
                while (!_pumpCts.IsCancellationRequested)
                {
                    var result = await _ws.ReceiveAsync(
                        new ArraySegment<byte>(buffer), _pumpCts.Token);
                    if (result.MessageType == WebSocketMessageType.Close)
                        break;
                    pending.Append(Encoding.UTF8.GetString(buffer, 0, result.Count));
                    while (true)
                    {
                        var text = pending.ToString();
                        var nl = text.IndexOf('\n');
                        if (nl < 0)
                            break;
                        var line = text[..nl].TrimEnd('\r');
                        pending.Clear();
                        pending.Append(text[(nl + 1)..]);
                        if (line.Length > 0)
                        {
                            _lines.Enqueue(line);
                            _signal.Release();
                        }
                    }
                }
            }
            catch (OperationCanceledException)
            {
            }
            catch (WebSocketException)
            {
            }
        }

        public async Task SendLineAsync(string line)
        {
            var bytes = Encoding.UTF8.GetBytes(line + "\n");
            await _ws.SendAsync(new ArraySegment<byte>(bytes),
                WebSocketMessageType.Text, true, CancellationToken.None);
        }

        /// <summary>Next line or null after the window — the wait times out,
        /// the pump never gets canceled.</summary>
        public async Task<string?> ReadOrNullAsync(int timeoutMs = 700)
        {
            while (true)
            {
                if (_lines.TryDequeue(out var line))
                    return line;
                if (!await _signal.WaitAsync(timeoutMs))
                    return _lines.TryDequeue(out var last) ? last : null;
            }
        }

        public async Task<string> ReadAsync(int timeoutMs = 5000)
        {
            var line = await ReadOrNullAsync(timeoutMs);
            Assert.NotNull(line);
            return line!;
        }

        public void Dispose()
        {
            _pumpCts.Cancel();
            try
            {
                _pump.Wait(100);
            }
            catch
            {
            }
            _signal.Dispose();
            _ws.Dispose();
        }
    }

    private async Task<string> WsUrlAsync()
    {
        var url = await _host.StartAsync();
        return url.TrimEnd('/').Replace("http://", "ws://") + "/ws";
    }

    private async Task<SocketLines> ConnectAsync(string wsUrl)
    {
        var ws = new ClientWebSocket();
        await ws.ConnectAsync(new Uri(wsUrl), CancellationToken.None);
        var lines = new SocketLines(ws);
        _sockets.Add(lines);
        return lines;
    }

    private static async Task ConsumeBackfillAsync(SocketLines ws)
    {
        var members = await ws.ReadAsync();
        Assert.StartsWith("MEMBERS names=", members);
        var count = Uri.UnescapeDataString(members["MEMBERS names=".Length..]).Split(',').Length;
        for (int i = 0; i < count; i++)
            Assert.StartsWith("PRESENCE name=", await ws.ReadAsync());
        Assert.StartsWith("PUBS", await ws.ReadAsync());
        Assert.StartsWith("HISTORY_DONE room=", await ws.ReadAsync()); // burst terminator (history-pagination_20261005)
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
    private async Task<(SocketLines Ws, string Session)> OwnerAsync(string wsUrl)
    {
        var boot = _host.EnsureBootstrapToken();
        Assert.NotNull(boot);
        var ws = await ConnectAsync(wsUrl);
        await ws.SendLineAsync($"CLAIM invite={boot} name=opa room=general");
        var session = ParseValue(await ws.ReadAsync(), "session");
        await ws.SendLineAsync("JOIN general");
        Assert.Equal("OK", await ws.ReadAsync());
        await ws.SendLineAsync($"AUTH {session}");
        Assert.Equal("OK", await ws.ReadAsync());
        Assert.StartsWith("IDENT ", await ws.ReadAsync());
        await ConsumeBackfillAsync(ws);
        return (ws, session);
    }

    /// <summary>Drains the identity-attach announce after an invite AUTH on
    /// a session-carrying socket: IDENT / self JOINED lines, and — the
    /// identity-corrected invite AUTH counts as a success path — the same
    /// MEMBERS + PRESENCE + PUBS backfill a session AUTH produces.</summary>
    private static async Task DrainAnnounceAsync(SocketLines ws)
    {
        for (var i = 0; i < 4; i++)
        {
            var extra = await ws.ReadOrNullAsync(300);
            if (extra is null)
                break;
            if (extra.StartsWith("MEMBERS names=", StringComparison.Ordinal))
            {
                var count = Uri.UnescapeDataString(extra["MEMBERS names=".Length..]).Split(',').Length;
                for (var p = 0; p < count; p++)
                    Assert.StartsWith("PRESENCE name=", await ws.ReadAsync());
                Assert.StartsWith("PUBS", await ws.ReadAsync());
                Assert.StartsWith("HISTORY_DONE room=", await ws.ReadAsync()); // burst terminator (history-pagination_20261005)
                continue;
            }
            Assert.True(
                extra.StartsWith("IDENT ", StringComparison.Ordinal)
                || extra.StartsWith("JOINED ", StringComparison.Ordinal),
                $"unexpected line after invite AUTH: {extra}");
        }
    }

    /// <summary>A claimed member joined to `dev` with standing membership in
    /// BOTH rooms: claim via a general token (standing membership), session
    /// AUTH refused on dev (identity kept), then the dev invite attaches the
    /// grant — the documented recovery flow.</summary>
    private async Task<SocketLines> CrossRoomMemberAsync(string wsUrl, string name)
    {
        var generalToken = _host.MintToken("general");
        var ws = await ConnectAsync(wsUrl);
        await ws.SendLineAsync($"CLAIM invite={generalToken} name={Uri.EscapeDataString(name)} room=general");
        var session = ParseValue(await ws.ReadAsync(), "session");

        await ws.SendLineAsync("JOIN dev");
        Assert.Equal("OK", await ws.ReadAsync());
        await ws.SendLineAsync($"AUTH {session}");
        Assert.StartsWith("ERR reason=", await ws.ReadAsync()); // no dev membership yet

        var devToken = _host.MintToken("dev");
        await ws.SendLineAsync($"AUTH {devToken}");
        var sawOk = false;
        for (var i = 0; i < 4 && !sawOk; i++)
        {
            if (await ws.ReadAsync() == "OK")
                sawOk = true;
        }
        Assert.True(sawOk, "invite AUTH never acked");
        await DrainAnnounceAsync(ws);
        return ws;
    }

    /// <summary>Next ACTIVITY line, skipping unrelated room relays (joins
    /// and presence for the room the member sits in legitimately queue up
    /// while the test drives other sockets).</summary>
    private static async Task<string> NextActivityAsync(SocketLines ws)
    {
        while (true)
        {
            var line = await ws.ReadAsync();
            if (line.StartsWith("ACTIVITY ", StringComparison.Ordinal))
                return line;
        }
    }

    /// <summary>Negative assertion with one full quiet window: anything the
    /// socket receives in it must not be an ACTIVITY line — room traffic
    /// (JOINED/PRESENCE relays) is legitimate and ignored.</summary>
    private static async Task AssertNoActivityAsync(SocketLines ws)
    {
        for (;;)
        {
            var line = await ws.ReadOrNullAsync(600);
            if (line is null)
                return;
            Assert.False(line.StartsWith("ACTIVITY ", StringComparison.Ordinal),
                $"unexpected ACTIVITY: {line}");
        }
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
        await owner.SendLineAsync("MSG text=lunch%3F");
        Assert.StartsWith("MSG from=opa", await owner.ReadAsync()); // own echo
        Assert.Matches("^ACTIVITY room=general name=opa user=\\d+ mentioned=0$",
            await NextActivityAsync(kim));

        // A mention of HER name flags per recipient.
        await owner.SendLineAsync("MSG text=hi%20%40kim");
        Assert.StartsWith("MSG from=opa", await owner.ReadAsync());
        Assert.Matches("^ACTIVITY room=general name=opa user=\\d+ mentioned=1$",
            await NextActivityAsync(kim));

        // Case-insensitive; boundary-honest (kim@host is an email-ish form,
        // never a mention).
        await owner.SendLineAsync("MSG text=ping%20%40KIM");
        Assert.StartsWith("MSG from=opa", await owner.ReadAsync());
        Assert.Matches("mentioned=1$", await NextActivityAsync(kim));

        await owner.SendLineAsync("MSG text=reach%20kim%40host");
        Assert.StartsWith("MSG from=opa", await owner.ReadAsync());
        Assert.Matches("mentioned=0$", await NextActivityAsync(kim));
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
        await carol.SendLineAsync($"CLAIM invite={devToken} name=carol room=dev");
        var carolSession = ParseValue(await carol.ReadAsync(), "session");
        await carol.SendLineAsync("JOIN dev");
        Assert.Equal("OK", await carol.ReadAsync());
        await carol.SendLineAsync($"AUTH {carolSession}");
        Assert.Equal("OK", await carol.ReadAsync());
        Assert.StartsWith("IDENT ", await carol.ReadAsync());
        await ConsumeBackfillAsync(carol);

        // The sender's own second session, joined to dev: session AUTH
        // refused (no dev membership), then the invite attaches it.
        var ownerDevToken = _host.MintToken("dev");
        var ownerDev = await ConnectAsync(wsUrl);
        await ownerDev.SendLineAsync("JOIN dev");
        Assert.Equal("OK", await ownerDev.ReadAsync());
        await ownerDev.SendLineAsync($"AUTH {ownerSession}");
        Assert.StartsWith("ERR reason=", await ownerDev.ReadAsync());
        await ownerDev.SendLineAsync($"AUTH {ownerDevToken}");
        var sawOk = false;
        for (var i = 0; i < 4 && !sawOk; i++)
        {
            if (await ownerDev.ReadAsync() == "OK")
                sawOk = true;
        }
        Assert.True(sawOk, "owner dev invite AUTH never acked");
        await DrainAnnounceAsync(ownerDev);

        // Anonymous dev joiner: joined, never authenticated.
        var anon = await ConnectAsync(wsUrl);
        await anon.SendLineAsync("JOIN dev name=guest");
        Assert.Equal("OK", await anon.ReadAsync());

        // Owner posts in general: kim gets ACTIVITY; carol (non-member),
        // the sender's own other-room session and the anonymous session
        // get nothing.
        await owner.SendLineAsync("MSG text=hello%20there");
        Assert.StartsWith("MSG from=opa", await owner.ReadAsync());
        Assert.Matches("^ACTIVITY room=general name=opa user=\\d+ mentioned=0$",
            await NextActivityAsync(kim));
        await AssertNoActivityAsync(carol);
        await AssertNoActivityAsync(ownerDev);
        await AssertNoActivityAsync(anon);
    }

    public async ValueTask DisposeAsync()
    {
        foreach (var s in _sockets)
            s.Dispose();
        await _host.DisposeAsync();
    }
}
