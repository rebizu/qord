using System.Net.WebSockets;
using System.Text;
using Xunit;
using Qord.Sfu;

namespace Qord.Sfu.Tests;

// SEARCH over the control channel (message-search_20260923 phase 2):
// member-gated round-trip against the real SQLite stack — SEARCHED count
// line then ranked SEARCH_ROWs; broken input ERRs without killing the
// session. Ranking itself is pinned at store level; the wire just relays
// the store's order.
public class ChatSearchLoopbackTests : IAsyncDisposable
{
    private readonly string _dbPath = Path.Combine(Path.GetTempPath(), $"qord-srch-{Guid.NewGuid():N}.db");
    private readonly SfuHost _host;
    private readonly List<ClientWebSocket> _sockets = new();

    public ChatSearchLoopbackTests()
    {
        _host = new SfuHost(dbPath: _dbPath);
    }

    private async Task<string> StartHostAsync()
    {
        var url = await _host.StartAsync();
        return url.TrimEnd('/').Replace("http://", "ws://") + "/ws";
    }

    private async Task<ClientWebSocket> JoinAuthAsync(string wsUrl, string name, string room = "general")
    {
        var ws = new ClientWebSocket();
        await ws.ConnectAsync(new Uri(wsUrl), CancellationToken.None);
        _sockets.Add(ws);

        await SendLineAsync(ws, $"JOIN {room} name={Uri.EscapeDataString(name)}");
        Assert.Equal("OK", await ReadLineAsync(ws));
        await SendLineAsync(ws, $"AUTH {_host.MintToken(room)}");
        Assert.Equal("OK", await ReadLineAsync(ws));
        await ConsumeBackfillAsync(ws);
        return ws;
    }

    private static async Task ConsumeBackfillAsync(WebSocket ws)
    {
        var members = await ReadLineAsync(ws);
        Assert.StartsWith("MEMBERS names=", members);
        var count = Uri.UnescapeDataString(members["MEMBERS names=".Length..]).Split(',').Length;
        for (int i = 0; i < count; i++)
            Assert.StartsWith("PRESENCE name=", await ReadLineAsync(ws));
        Assert.StartsWith("PUBS", await ReadLineAsync(ws));
        Assert.StartsWith("HISTORY_DONE room=", await ReadLineAsync(ws)); // burst terminator (history-pagination_20261005)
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
    public async Task SearchRoundTripsRankedRows()
    {
        var wsUrl = await StartHostAsync();
        var alice = await JoinAuthAsync(wsUrl, "alice");

        await SendLineAsync(alice, "MSG text=hello%20world");
        Assert.StartsWith("MSG from=alice", await ReadLineAsync(alice));
        await SendLineAsync(alice, "MSG text=hello%20hello%20hello");
        Assert.StartsWith("MSG from=alice", await ReadLineAsync(alice));

        await SendLineAsync(alice, "SEARCH room=general q=hello");

        Assert.Equal("SEARCHED count=2", await ReadLineAsync(alice));
        var first = await ReadLineAsync(alice);
        var second = await ReadLineAsync(alice);
        Assert.StartsWith("SEARCH_ROW msg=", first);
        Assert.Contains(" room=general", first);
        Assert.Contains(" from=alice", first);
        Assert.Contains(" ts=", first);
        // Best-first: the triple match outranks the single one.
        Assert.Contains(" text=hello%20hello%20hello", first);
        Assert.Contains(" text=hello%20world", second);
    }

    [Fact]
    public async Task SearchErrsNeverKillTheSession()
    {
        var wsUrl = await StartHostAsync();
        var ws = await JoinAuthAsync(wsUrl, "alice");

        // Not your (joined) room.
        await SendLineAsync(ws, "SEARCH room=gaming q=x");
        Assert.StartsWith("ERR reason=", await ReadLineAsync(ws));
        // Empty query.
        await SendLineAsync(ws, "SEARCH room=general q=");
        Assert.StartsWith("ERR reason=", await ReadLineAsync(ws));
        // Missing room.
        await SendLineAsync(ws, "SEARCH q=x");
        Assert.StartsWith("ERR reason=", await ReadLineAsync(ws));
        // Malformed limit.
        await SendLineAsync(ws, "SEARCH room=general q=x limit=abc");
        Assert.StartsWith("ERR reason=", await ReadLineAsync(ws));

        // The session survives all of it and still searches.
        await SendLineAsync(ws, "SEARCH room=general q=nothing-matches-this");
        Assert.Equal("SEARCHED count=0", await ReadLineAsync(ws));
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
