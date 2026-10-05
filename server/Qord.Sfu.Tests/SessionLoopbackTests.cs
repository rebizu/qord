using System.Net.WebSockets;
using System.Text;
using Xunit;
using Qord.Sfu;
using Qord.Sfu.Protocol;

namespace Qord.Sfu.Tests;

// Real-socket loopback (the QovLibrary.Tests StreamingLoopbackTests pattern):
// a SfuHost on a loopback port, ClientWebSocket sessions driving the control
// verbs end to end — JOIN/AUTH gating, membership broadcast, media envelope
// fan-out, and BYE.
public class SessionLoopbackTests : IAsyncDisposable
{
    private readonly SfuHost _host = new();
    private readonly List<ClientWebSocket> _sockets = new();

    private async Task<string> StartHostAsync()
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

    private async Task<string> TokenAsync(string room) => _host.MintToken(room);

    /// <summary>Reads the post-AUTH backfill: MEMBERS + one PRESENCE per member.</summary>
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

    [Fact]
    public async Task JoinThenAuthGatesTheSession()
    {
        var wsUrl = await StartHostAsync();
        var token = await TokenAsync("general");
        var ws = await ConnectAsync(wsUrl);

        // Commands before AUTH are refused.
        await SendLineAsync(ws, "PUBLISH 3 video rung=1");
        Assert.StartsWith("ERR reason=", await ReadLineAsync(ws));

        await SendLineAsync(ws, "JOIN general name=alice");
        Assert.Equal("OK", await ReadLineAsync(ws));

        // A wrong token is refused; a right one passes.
        await SendLineAsync(ws, "AUTH tok_bogus");
        Assert.StartsWith("ERR reason=", await ReadLineAsync(ws));
        await SendLineAsync(ws, $"AUTH {token}");
        Assert.Equal("OK", await ReadLineAsync(ws));
        await ConsumeBackfillAsync(ws);

        // Now publishing is accepted (the PUBLISHED echo precedes the reply).
        await SendLineAsync(ws, "PUBLISH 3 video rung=1");
        Assert.Equal("PUBLISHED name=alice sid=3 media=video rung=1", await ReadLineAsync(ws));
        Assert.Equal("OK", await ReadLineAsync(ws));
    }

    [Fact]
    public async Task JoinNotifiesOtherRoomMembers()
    {
        var wsUrl = await StartHostAsync();

        var alice = await ConnectAsync(wsUrl);
        await SendLineAsync(alice, "JOIN general name=alice");
        Assert.Equal("OK", await ReadLineAsync(alice));

        var bob = await ConnectAsync(wsUrl);
        await SendLineAsync(bob, "JOIN general name=bob");
        Assert.Equal("OK", await ReadLineAsync(bob));

        Assert.Equal("JOINED name=bob", await ReadLineAsync(alice));
    }

    [Fact]
    public async Task MediaEnvelopeFansOutToSubscribersVerbatim()
    {
        var wsUrl = await StartHostAsync();
        var token = await TokenAsync("general");

        var alice = await ConnectAsync(wsUrl);
        await SendLineAsync(alice, "JOIN general name=alice");
        Assert.Equal("OK", await ReadLineAsync(alice));
        await SendLineAsync(alice, $"AUTH {token}");
        Assert.Equal("OK", await ReadLineAsync(alice));
        await ConsumeBackfillAsync(alice);

        var bob = await ConnectAsync(wsUrl);
        await SendLineAsync(bob, "JOIN general name=bob");
        Assert.Equal("OK", await ReadLineAsync(bob));
        await SendLineAsync(bob, $"AUTH {token}");
        Assert.Equal("OK", await ReadLineAsync(bob));
        await ConsumeBackfillAsync(bob);
        await ReadLineAsync(alice); // JOINED name=bob

        await SendLineAsync(alice, "PUBLISH 3 video rung=1");
        Assert.Equal("PUBLISHED name=alice sid=3 media=video rung=1", await ReadLineAsync(alice));
        Assert.Equal("OK", await ReadLineAsync(alice));
        Assert.Equal("PUBLISHED name=alice sid=3 media=video rung=1", await ReadLineAsync(bob));
        await SendLineAsync(bob, "SUBSCRIBE 3 rung=auto");
        Assert.Equal("OK", await ReadLineAsync(bob));

        // One QOVP video packet: [u8 sid=3][u8 video][QOVP v2 hdr with 24B payload].
        var payload = Enumerable.Range(0, 24).Select(i => (byte)(i * 3)).ToArray();
        var envelope = new byte[2 + 20 + payload.Length];
        envelope[0] = 3;                       // sid
        envelope[1] = 0;                       // mediaType video
        envelope[2] = (byte)'Q';               // QOVP packet starts here
        envelope[3] = (byte)'O';
        envelope[4] = (byte)'V';
        envelope[5] = (byte)'P';
        envelope[6] = 0x02;                    // version
        envelope[7] = 0x00;                    // packet_type video
        envelope[2 + 18] = (byte)(payload.Length >> 8);  // payload_size u16 BE
        envelope[2 + 19] = (byte)(payload.Length & 0xff);
        payload.CopyTo(envelope, 22);

        await alice.SendAsync(new ArraySegment<byte>(envelope), WebSocketMessageType.Binary, true, CancellationToken.None);

        var got = new byte[envelope.Length];
        var offset = 0;
        while (offset < got.Length)
        {
            var buffer = new byte[16 * 1024];
            using var cts = new CancellationTokenSource(5000);
            var result = await bob.ReceiveAsync(new ArraySegment<byte>(buffer), cts.Token);
            Assert.Equal(WebSocketMessageType.Binary, result.MessageType);
            Buffer.BlockCopy(buffer, 0, got, offset, result.Count);
            offset += result.Count;
        }

        Assert.Equal(envelope, got);
    }

    [Fact]
    public async Task JoinBroadcastExcludesOnlyTheOriginator()
    {
        // Regression: exclusion is by session identity, not display name —
        // two members sharing a name must still see each other's joins.
        var wsUrl = await StartHostAsync();

        var alice1 = await ConnectAsync(wsUrl);
        await SendLineAsync(alice1, "JOIN general name=alice");
        Assert.Equal("OK", await ReadLineAsync(alice1));

        var alice2 = await ConnectAsync(wsUrl);
        await SendLineAsync(alice2, "JOIN general name=alice");
        Assert.Equal("OK", await ReadLineAsync(alice2));

        // alice1 shares the display name with the joiner yet must be notified.
        Assert.Equal("JOINED name=alice", await ReadLineAsync(alice1));
    }

    [Fact]
    public async Task ByeClosesTheConnection()
    {
        var wsUrl = await StartHostAsync();
        var token = await TokenAsync("general");
        var ws = await ConnectAsync(wsUrl);

        await SendLineAsync(ws, "JOIN general name=alice");
        Assert.Equal("OK", await ReadLineAsync(ws));
        await SendLineAsync(ws, $"AUTH {token}");
        Assert.Equal("OK", await ReadLineAsync(ws));
        await ConsumeBackfillAsync(ws);

        await SendLineAsync(ws, "BYE");
        Assert.Equal("OK", await ReadLineAsync(ws));

        using var cts = new CancellationTokenSource(5000);
        var reply = await ws.ReceiveAsync(new ArraySegment<byte>(new byte[64]), cts.Token);
        Assert.Equal(WebSocketMessageType.Close, reply.MessageType);
    }

    public async ValueTask DisposeAsync()
    {
        foreach (var ws in _sockets)
            ws.Dispose();
        await _host.DisposeAsync();
    }
}
