using System.Net.WebSockets;
using System.Text;
using Xunit;
using Qord.Sfu;
using Qord.Sfu.Storage;

namespace Qord.Sfu.Tests;

// Chat over the control channel: MSG carries URI-escaped text; the server
// persists via IChatStore and replays history to a session right after AUTH,
// as MSG lines ordered oldest→newest (uniform with live messages).
public class ChatLoopbackTests : IAsyncDisposable
{
    private readonly SfuHost _host = new(chatStore: new InMemoryChatStore());
    private readonly List<ClientWebSocket> _sockets = new();

    private async Task<string> StartHostAsync()
    {
        var url = await _host.StartAsync();
        return url.TrimEnd('/').Replace("http://", "ws://") + "/ws";
    }

    private async Task<ClientWebSocket> JoinAuthAsync(string wsUrl, string name)
    {
        var ws = new ClientWebSocket();
        await ws.ConnectAsync(new Uri(wsUrl), CancellationToken.None);
        _sockets.Add(ws);

        await SendLineAsync(ws, $"JOIN general name={Uri.EscapeDataString(name)}");
        Assert.Equal("OK", await ReadLineAsync(ws));
        await SendLineAsync(ws, $"AUTH {_host.MintToken("general")}");
        Assert.Equal("OK", await ReadLineAsync(ws));
        await ConsumeBackfillAsync(ws);
        return ws;
    }

    /// <summary>Reads the post-AUTH backfill: MEMBERS + one PRESENCE per member.</summary>
    private static async Task ConsumeBackfillAsync(WebSocket ws)
    {
        var members = await ReadLineAsync(ws);
        Assert.StartsWith("MEMBERS names=", members);
        var count = Uri.UnescapeDataString(members["MEMBERS names=".Length..]).Split(',').Length;
        for (int i = 0; i < count; i++)
            Assert.StartsWith("PRESENCE name=", await ReadLineAsync(ws));
        Assert.StartsWith("PUBS", await ReadLineAsync(ws));
        BurstHistory = new List<string>();
        string line;
        while (!(line = await ReadLineAsync(ws)).StartsWith("HISTORY_DONE room="))
            BurstHistory.Add(line); // the replayed window (history-pagination_20261005)
    }

    /// <summary>The replayed history window of the MOST RECENT JoinAuthAsync
    /// — tests asserting on backfill content read it here instead of the
    /// socket (the helper consumes the burst through its terminator; xUnit
    /// creates a fresh instance per test, so the static carry-over is safe).</summary>
    private static List<string> BurstHistory { get; set; } = new();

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
    public async Task MessageFlowsLiveAndIsReplayedToLaterJoiners()
    {
        var wsUrl = await StartHostAsync();
        var alice = await JoinAuthAsync(wsUrl, "alice");

        await SendLineAsync(alice, "MSG text=hello%20world");
        Assert.StartsWith("MSG from=alice ts=", await ReadLineAsync(alice));

        // A later joiner gets the message replayed as history after AUTH.
        // (alice has a queued JOINED name=bob broadcast — not consumed here.)
        var bob = await JoinAuthAsync(wsUrl, "bob");
        var history = Assert.Single(BurstHistory, l => l.StartsWith("MSG from=alice"));
        Assert.Contains(" text=hello%20world", history); // text stays escaped; id= rides additively (MSGDEL handle)
        _ = bob;
    }

    [Fact]
    public async Task LiveMessageReachesOtherMembers()
    {
        var wsUrl = await StartHostAsync();
        var alice = await JoinAuthAsync(wsUrl, "alice");
        var bob = await JoinAuthAsync(wsUrl, "bob");
        Assert.Equal("JOINED name=bob", await ReadLineAsync(alice)); // membership broadcast queues first

        await SendLineAsync(alice, "MSG text=ping");
        var aliceSees = await ReadLineAsync(alice);
        var bobSees = await ReadLineAsync(bob);

        Assert.StartsWith("MSG from=alice ts=", aliceSees);
        Assert.Contains(" text=ping", bobSees);
    }

    [Fact]
    public async Task MessageBeforeAuthRejected()
    {
        var wsUrl = await StartHostAsync();
        var ws = new ClientWebSocket();
        await ws.ConnectAsync(new Uri(wsUrl), CancellationToken.None);
        _sockets.Add(ws);

        await SendLineAsync(ws, "MSG text=nope");
        Assert.StartsWith("ERR reason=", await ReadLineAsync(ws));
    }

    public async ValueTask DisposeAsync()
    {
        foreach (var ws in _sockets)
            ws.Dispose();
        await _host.DisposeAsync();
    }
}
