using System.Net.WebSockets;
using System.Text;
using Xunit;
using Qord.Sfu;

namespace Qord.Sfu.Tests;

// Video control plane (M2): receivers send REPORT sid=… loss=… rtt=… buf=…;
// the SFU keeps the latest report per (session, sid), merges across
// subscribers (worst loss, max rtt, min buf) and relays to the publisher at
// most once per 500 ms per sid. Publishers announce KEYFRAME sid=… frame_id=…
// (relayed to that sid's subscribers); receivers may KEYFRAMEREQ sid=… at most
// 1/s (bucket; extra requests are silently dropped).
public class VideoControlLoopbackTests : IAsyncDisposable
{
    private readonly SfuHost _host = new();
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

    private static async Task ConsumeBackfillAsync(WebSocket ws)
    {
        var members = await ReadLineAsync(ws);
        Assert.StartsWith("MEMBERS names=", members);
        var count = Uri.UnescapeDataString(members["MEMBERS names=".Length..]).Split(',').Length;
        for (int i = 0; i < count; i++)
            Assert.StartsWith("PRESENCE name=", await ReadLineAsync(ws));
        Assert.StartsWith("PUBS", await ReadLineAsync(ws));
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

    /// <summary>Asserts no line arrives within the window (rate-limit checks).</summary>
    private static async Task ExpectNoLineAsync(WebSocket ws, int windowMs)
    {
        var buffer = new byte[1024];
        using var cts = new CancellationTokenSource(windowMs);
        await Assert.ThrowsAnyAsync<OperationCanceledException>(
            () => ws.ReceiveAsync(new ArraySegment<byte>(buffer), cts.Token));
    }

    [Fact]
    public async Task ReportRelaysMergedToThePublisher()
    {
        var wsUrl = await StartHostAsync();
        var alice = await JoinAuthAsync(wsUrl, "alice");
        var bob = await JoinAuthAsync(wsUrl, "bob");
        var carol = await JoinAuthAsync(wsUrl, "carol");

        await SendLineAsync(alice, "PUBLISH 3 video");
        await ConsumePublishedAsync(alice);
        foreach (var viewer in new[] { bob, carol })
        {
            Assert.Equal("PUBLISHED name=alice sid=3 media=video", await ReadLineAsync(viewer));
            await SendLineAsync(viewer, "SUBSCRIBE 3 rung=auto");
            Assert.Equal("OK", await ReadLineAsync(viewer));
        }

        await SendLineAsync(bob, "REPORT sid=3 loss=1 rtt=100000 buf=200");
        await SendLineAsync(carol, "REPORT sid=3 loss=5 rtt=300000 buf=80");

        // Merged = worst loss (5), max rtt (300000), min buf (80).
        Assert.Equal(
            "REPORT sid=3 loss=5 rtt=300000 buf=80",
            await ReadLineAsync(alice));
    }

    [Fact]
    public async Task ReportRelayIsRateLimitedPerSid()
    {
        var wsUrl = await StartHostAsync();
        var alice = await JoinAuthAsync(wsUrl, "alice");
        var bob = await JoinAuthAsync(wsUrl, "bob");

        await SendLineAsync(alice, "PUBLISH 3 video");
        await ConsumePublishedAsync(alice);
        Assert.Equal("PUBLISHED name=alice sid=3 media=video", await ReadLineAsync(bob));
        await SendLineAsync(bob, "SUBSCRIBE 3 rung=auto");
        Assert.Equal("OK", await ReadLineAsync(bob));

        await SendLineAsync(bob, "REPORT sid=3 loss=1 rtt=100000 buf=200");
        Assert.Equal("REPORT sid=3 loss=1 rtt=100000 buf=200", await ReadLineAsync(alice));

        // Within the 500 ms relay window: stored but NOT relayed.
        await SendLineAsync(bob, "REPORT sid=3 loss=9 rtt=900000 buf=10");
        await ExpectNoLineAsync(alice, windowMs: 300);

        // After the window the next report relays.
        await Task.Delay(300);
        await SendLineAsync(bob, "REPORT sid=3 loss=9 rtt=900000 buf=10");
        Assert.Equal("REPORT sid=3 loss=9 rtt=900000 buf=10", await ReadLineAsync(alice));
    }

    [Fact]
    public async Task KeyframeAnnouncementRelaysToSubscribersOfThatSid()
    {
        var wsUrl = await StartHostAsync();
        var alice = await JoinAuthAsync(wsUrl, "alice");
        var bob = await JoinAuthAsync(wsUrl, "bob");
        var carol = await JoinAuthAsync(wsUrl, "carol");

        await SendLineAsync(alice, "PUBLISH 3 video");
        await ConsumePublishedAsync(alice);
        Assert.Equal("PUBLISHED name=alice sid=3 media=video", await ReadLineAsync(bob));
        Assert.Equal("PUBLISHED name=alice sid=3 media=video", await ReadLineAsync(carol));
        await SendLineAsync(bob, "SUBSCRIBE 3 rung=auto");
        Assert.Equal("OK", await ReadLineAsync(bob));
        // carol does NOT subscribe — she must not receive the announcement.

        await SendLineAsync(alice, "KEYFRAME sid=3 frame_id=42");
        Assert.Equal("KEYFRAME sid=3 frame_id=42", await ReadLineAsync(bob));
        await ExpectNoLineAsync(carol, windowMs: 300);
    }

    [Fact]
    public async Task KeyframeRequestRelayedToPublisherWithTokenBucket()
    {
        var wsUrl = await StartHostAsync();
        var alice = await JoinAuthAsync(wsUrl, "alice");
        var bob = await JoinAuthAsync(wsUrl, "bob");

        await SendLineAsync(alice, "PUBLISH 3 video");
        await ConsumePublishedAsync(alice);
        Assert.Equal("PUBLISHED name=alice sid=3 media=video", await ReadLineAsync(bob));

        await SendLineAsync(bob, "KEYFRAMEREQ sid=3");
        Assert.Equal("KEYFRAMEREQ sid=3 name=bob", await ReadLineAsync(alice));

        // Second request within 1 s is silently dropped.
        await SendLineAsync(bob, "KEYFRAMEREQ sid=3");
        await ExpectNoLineAsync(alice, windowMs: 400);

        // After the bucket refills, the next request relays.
        await Task.Delay(800);
        await SendLineAsync(bob, "KEYFRAMEREQ sid=3");
        Assert.Equal("KEYFRAMEREQ sid=3 name=bob", await ReadLineAsync(alice));
    }

    [Fact]
    public async Task ReportAndKeyframeReqRejectedBeforeAuth()
    {
        var wsUrl = await StartHostAsync();
        var ws = new ClientWebSocket();
        await ws.ConnectAsync(new Uri(wsUrl), CancellationToken.None);
        _sockets.Add(ws);

        await SendLineAsync(ws, "REPORT sid=3 loss=1 rtt=1 buf=1");
        Assert.StartsWith("ERR reason=", await ReadLineAsync(ws));
        await SendLineAsync(ws, "KEYFRAMEREQ sid=3");
        Assert.StartsWith("ERR reason=", await ReadLineAsync(ws));
    }

    private static async Task ConsumePublishedAsync(WebSocket ws)
    {
        Assert.StartsWith("PUBLISHED name=", await ReadLineAsync(ws));
        Assert.Equal("OK", await ReadLineAsync(ws));
    }

    public async ValueTask DisposeAsync()
    {
        foreach (var ws in _sockets)
            ws.Dispose();
        await _host.DisposeAsync();
    }
}
