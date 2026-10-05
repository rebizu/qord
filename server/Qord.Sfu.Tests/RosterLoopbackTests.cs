using System.Collections.Concurrent;
using System.Net.WebSockets;
using System.Text;
using Xunit;
using Qord.Sfu;

namespace Qord.Sfu.Tests;

// ROSTER (presence-status_20261005): the server-wide account roster.
// Listing: ROSTER (authenticated) → ROSTER count=N + ROSTER_ROW rows.
// Transitions broadcast ROSTER_ROW to every authenticated session
// server-wide: online (first authed socket of the account), away/online
// state change (ROSTER_SET), offline (last socket close). Anonymous
// (name-only) sessions are invisible — presence requires identity.
//
// Reads ride a never-canceled pump (SocketLines): canceling a
// ClientWebSocket ReceiveAsync ABORTS the socket.
public class RosterLoopbackTests : IAsyncDisposable
{
    private readonly SfuHost _host = new();
    private readonly List<SocketLines> _sockets = new();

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

        public async Task<string?> ReadOrNullAsync(int timeoutMs = 1500)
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

    /// <summary>Claims a session; everything (claim included) rides the
    /// pump so no raw read races a socket closing mid-test.</summary>
    private async Task<(SocketLines Ws, string Session)> ClaimAsync(string wsUrl, string name)
    {
        var token = _host.MintToken("general");
        var ws = await ConnectAsync(wsUrl);
        await ws.SendLineAsync($"CLAIM invite={token} name={Uri.EscapeDataString(name)} room=general");
        var session = ParseValue(await ws.ReadAsync(), "session"); // CLAIMED
        return (ws, session);
    }

    private static async Task SendLineAsync(WebSocket ws, string line)
    {
        var bytes = Encoding.UTF8.GetBytes(line + "\n");
        await ws.SendAsync(new ArraySegment<byte>(bytes),
            WebSocketMessageType.Text, true, CancellationToken.None);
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
    public async Task ListingTransitionsAndRemovalFlow()
    {
        var wsUrl = await WsUrlAsync();
        var (ownerClaim, ownerSession) = await ClaimAsync(wsUrl, "opa");
        var owner = ownerClaim;
        _ = ownerClaim;
        await owner.SendLineAsync("JOIN general");
        Assert.Equal("OK", await owner.ReadAsync());
        await owner.SendLineAsync($"AUTH {ownerSession}");
        Assert.Equal("OK", await owner.ReadAsync());
        Assert.StartsWith("IDENT ", await owner.ReadAsync());
        var members = await owner.ReadAsync();
        Assert.StartsWith("MEMBERS names=", members);
        var count = Uri.UnescapeDataString(members["MEMBERS names=".Length..]).Split(',').Length;
        for (var i = 0; i < count; i++)
            Assert.StartsWith("PRESENCE name=", await owner.ReadAsync());
        Assert.StartsWith("PUBS", await owner.ReadAsync());
        Assert.StartsWith("HISTORY_DONE room=", await owner.ReadAsync());

        // The listing: the owner alone (empty roster is impossible — she is
        // online by having authenticated).
        await owner.SendLineAsync("ROSTER");
        var header = await owner.ReadAsync();
        Assert.StartsWith("ROSTER count=", header);
        var rosterCount = int.Parse(ParseValue(header, "count"));
        for (var i = 0; i < rosterCount; i++)
        {
            var row = await owner.ReadAsync();
            Assert.StartsWith("ROSTER_ROW user=", row);
            Assert.Contains("state=online", row);
        }

        // kim comes online: the owner's session sees the transition.
        var (kim, kimSession) = await ClaimAsync(wsUrl, "kim");
        // kim joins in the test body below
        await kim.SendLineAsync("JOIN general");
        Assert.Equal("OK", await kim.ReadAsync());
        await kim.SendLineAsync($"AUTH {kimSession}");
        Assert.Equal("OK", await kim.ReadAsync());
        Assert.StartsWith("IDENT ", await kim.ReadAsync());
        var kimMembers = await kim.ReadAsync();
        Assert.StartsWith("MEMBERS names=", kimMembers);
        for (var i = 0; i < Uri.UnescapeDataString(kimMembers["MEMBERS names=".Length..]).Split(',').Length; i++)
            Assert.StartsWith("PRESENCE name=", await kim.ReadAsync());
        Assert.StartsWith("PUBS", await kim.ReadAsync());
        Assert.StartsWith("HISTORY_DONE room=", await kim.ReadAsync());

        // Room relays (JOINED etc.) legitimately interleave — wait for the
        // roster transition itself.
        var kimOnline = string.Empty;
        while (!kimOnline.StartsWith("ROSTER_ROW user=", StringComparison.Ordinal))
            kimOnline = await owner.ReadAsync();
        Assert.Contains("state=online", kimOnline);

        // Away rides ROSTER_SET and broadcasts.
        await kim.SendLineAsync("ROSTER_SET state=away");
        Assert.Equal("OK", await kim.ReadAsync());
        var kimAway = string.Empty;
        while (!kimAway.StartsWith("ROSTER_ROW user=", StringComparison.Ordinal))
            kimAway = await owner.ReadAsync();
        Assert.Contains("state=away", kimAway);

        // Bad state → ERR, never an abort.
        await kim.SendLineAsync("ROSTER_SET state=dancing");
        Assert.StartsWith("ERR reason=", await kim.ReadAsync());

        // Anonymous joined session: invisible (presence requires identity).
        var anon = await ConnectAsync(wsUrl);
        await anon.SendLineAsync("JOIN general name=ghost");
        Assert.Equal("OK", await anon.ReadAsync());
        // The JOINED name=ghost relay is room traffic, not a transition —
        // drain through it before the negative window (match any JOINED: under
        // load the relay can land inside the quiet window below).
        while ((await owner.ReadOrNullAsync(400)) is { } line)
        {
            if (line.StartsWith("JOINED name="))
                break;
        }
        Assert.Null(await owner.ReadOrNullAsync()); // no transition for anon

        // kim's last socket closes → the offline transition reaches the
        // owner. The socket is PUMP-OWNED (one outstanding ReceiveAsync), so
        // a CloseAsync handshake races the pump for the peer's close frame —
        // whoever loses EOFs with WebSocketException. Abrupt dispose is the
        // honest teardown here: the server broadcasts offline on it alike.
        _sockets.Remove(kim);
        kim.Dispose();
        var kimOffline = string.Empty;
        while (!kimOffline.StartsWith("ROSTER_ROW user=", StringComparison.Ordinal))
            kimOffline = await owner.ReadAsync(3000);
        Assert.Contains("state=offline", kimOffline);
    }

    public async ValueTask DisposeAsync()
    {
        foreach (var s in _sockets)
            s.Dispose();
        await _host.DisposeAsync();
    }
}
