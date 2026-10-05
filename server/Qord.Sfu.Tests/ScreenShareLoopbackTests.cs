using System.Net.WebSockets;
using System.Text;
using Xunit;
using Qord.Sfu;

namespace Qord.Sfu.Tests;

// Screen share control plane (M3): a video publication may carry kind=screen
// (PUBLISH sid video rung=N kind=screen); PUBLISHED/PUBS carry the kind back so
// clients render a distinct screen tile (camera stays kind-less). The SFU
// relays VIEWERS sid= count= to a publication's publisher whenever its
// subscriber set changes (subscribe, unsubscribe, disconnect).
public class ScreenShareLoopbackTests : IAsyncDisposable
{
    private readonly SfuHost _host = new();
    private readonly List<WsReader> _readers = new();

    private async Task<string> StartHostAsync()
    {
        var url = await _host.StartAsync();
        return url.TrimEnd('/').Replace("http://", "ws://") + "/ws";
    }

    private async Task<WsReader> JoinAuthAsync(string wsUrl, string name)
    {
        var ws = new ClientWebSocket();
        await ws.ConnectAsync(new Uri(wsUrl), CancellationToken.None);
        var reader = new WsReader(ws);
        _readers.Add(reader);
        await reader.SendLineAsync($"JOIN general name={Uri.EscapeDataString(name)}");
        Assert.Equal("OK", await reader.ReadLineAsync());
        await reader.SendLineAsync($"AUTH {_host.MintToken("general")}");
        Assert.Equal("OK", await reader.ReadLineAsync());
        await reader.ConsumeBackfillAsync();
        return reader;
    }

    private static async Task ConsumePublishedAsync(WsReader reader)
    {
        Assert.StartsWith("PUBLISHED name=", await reader.ReadLineAsync());
        Assert.Equal("OK", await reader.ReadLineAsync());
    }

    [Fact]
    public async Task ScreenPublishCarriesKindOnPublishedAndPubs()
    {
        var wsUrl = await StartHostAsync();
        var alice = await JoinAuthAsync(wsUrl, "alice");
        var bob = await JoinAuthAsync(wsUrl, "bob");
        Assert.Equal("JOINED name=bob", await alice.ReadLineAsync());

        await alice.SendLineAsync("PUBLISH 3 video rung=1 kind=screen");
        Assert.Equal("PUBLISHED name=alice sid=3 media=video rung=1 kind=screen", await alice.ReadLineAsync());
        Assert.Equal("OK", await alice.ReadLineAsync());
        Assert.Equal("PUBLISHED name=alice sid=3 media=video rung=1 kind=screen", await bob.ReadLineAsync());

        // A late joiner backfills PUBS with the kind on the screen entry.
        var carolWs = new ClientWebSocket();
        await carolWs.ConnectAsync(new Uri(wsUrl), CancellationToken.None);
        var carol = new WsReader(carolWs);
        _readers.Add(carol);
        await carol.SendLineAsync("JOIN general name=carol");
        Assert.Equal("OK", await carol.ReadLineAsync());
        await carol.SendLineAsync($"AUTH {_host.MintToken("general")}");
        Assert.Equal("OK", await carol.ReadLineAsync());
        var members = await carol.ReadLineAsync();
        Assert.StartsWith("MEMBERS names=", members);
        var count = Uri.UnescapeDataString(members["MEMBERS names=".Length..]).Split(',').Length;
        for (int i = 0; i < count; i++)
            Assert.StartsWith("PRESENCE name=", await carol.ReadLineAsync());
        Assert.Equal("PUBS entries=alice:3:video:1:screen", await carol.ReadLineAsync());
    }

    [Fact]
    public async Task CameraPublishStaysKindLess()
    {
        var wsUrl = await StartHostAsync();
        var alice = await JoinAuthAsync(wsUrl, "alice");
        var bob = await JoinAuthAsync(wsUrl, "bob");
        Assert.Equal("JOINED name=bob", await alice.ReadLineAsync());

        await alice.SendLineAsync("PUBLISH 3 video rung=1");
        Assert.Equal("PUBLISHED name=alice sid=3 media=video rung=1", await alice.ReadLineAsync());
        Assert.Equal("OK", await alice.ReadLineAsync());
        Assert.Equal("PUBLISHED name=alice sid=3 media=video rung=1", await bob.ReadLineAsync());

        // The PUBS backfill entry stays rung-only for camera publications.
        var carolWs = new ClientWebSocket();
        await carolWs.ConnectAsync(new Uri(wsUrl), CancellationToken.None);
        var carol = new WsReader(carolWs);
        _readers.Add(carol);
        await carol.SendLineAsync("JOIN general name=carol");
        Assert.Equal("OK", await carol.ReadLineAsync());
        await carol.SendLineAsync($"AUTH {_host.MintToken("general")}");
        Assert.Equal("OK", await carol.ReadLineAsync());
        var members = await carol.ReadLineAsync();
        Assert.StartsWith("MEMBERS names=", members);
        var count = Uri.UnescapeDataString(members["MEMBERS names=".Length..]).Split(',').Length;
        for (int i = 0; i < count; i++)
            Assert.StartsWith("PRESENCE name=", await carol.ReadLineAsync());
        Assert.Equal("PUBS entries=alice:3:video:1", await carol.ReadLineAsync());
    }

    [Fact]
    public async Task UnknownKindIsRejectedWithoutKillingTheSession()
    {
        // v1 knows exactly one kind: screen. Anything else is an ERR like any
        // other bad argument.
        var wsUrl = await StartHostAsync();
        var alice = await JoinAuthAsync(wsUrl, "alice");
        var bob = await JoinAuthAsync(wsUrl, "bob");
        Assert.Equal("JOINED name=bob", await alice.ReadLineAsync());

        await alice.SendLineAsync("PUBLISH 3 video rung=1 kind=hologram");
        Assert.StartsWith("ERR reason=", await alice.ReadLineAsync());
        await alice.SendLineAsync("PUBLISH 3 audio kind=screen");
        Assert.StartsWith("ERR reason=", await alice.ReadLineAsync());

        // The session must still be alive and publishing.
        await alice.SendLineAsync("PUBLISH 3 video rung=1");
        await ConsumePublishedAsync(alice);
        Assert.Equal("PUBLISHED name=alice sid=3 media=video rung=1", await bob.ReadLineAsync());
    }

    [Fact]
    public async Task ViewersCountRelayedToThePublisherOnSubscribeAndUnsubscribe()
    {
        var wsUrl = await StartHostAsync();
        var alice = await JoinAuthAsync(wsUrl, "alice");
        var bob = await JoinAuthAsync(wsUrl, "bob");
        var carol = await JoinAuthAsync(wsUrl, "carol");
        Assert.Equal("JOINED name=bob", await alice.ReadLineAsync());
        Assert.Equal("JOINED name=carol", await alice.ReadLineAsync());
        Assert.Equal("JOINED name=carol", await bob.ReadLineAsync());

        await alice.SendLineAsync("PUBLISH 3 video rung=1 kind=screen");
        await ConsumePublishedAsync(alice);
        Assert.Equal("PUBLISHED name=alice sid=3 media=video rung=1 kind=screen", await bob.ReadLineAsync());
        Assert.Equal("PUBLISHED name=alice sid=3 media=video rung=1 kind=screen", await carol.ReadLineAsync());

        await bob.SendLineAsync("SUBSCRIBE 3 rung=auto");
        Assert.Equal("OK", await bob.ReadLineAsync());
        Assert.Equal("VIEWERS sid=3 count=1", await alice.ReadLineAsync());

        await carol.SendLineAsync("SUBSCRIBE 3 rung=auto");
        Assert.Equal("OK", await carol.ReadLineAsync());
        Assert.Equal("VIEWERS sid=3 count=2", await alice.ReadLineAsync());

        await bob.SendLineAsync("UNSUBSCRIBE 3");
        Assert.Equal("OK", await bob.ReadLineAsync());
        Assert.Equal("VIEWERS sid=3 count=1", await alice.ReadLineAsync());
    }

    [Fact]
    public async Task ViewerDisconnectDecrementsTheCount()
    {
        var wsUrl = await StartHostAsync();
        var alice = await JoinAuthAsync(wsUrl, "alice");
        var bob = await JoinAuthAsync(wsUrl, "bob");
        Assert.Equal("JOINED name=bob", await alice.ReadLineAsync());

        await alice.SendLineAsync("PUBLISH 3 video rung=1 kind=screen");
        await ConsumePublishedAsync(alice);
        Assert.Equal("PUBLISHED name=alice sid=3 media=video rung=1 kind=screen", await bob.ReadLineAsync());

        await bob.SendLineAsync("SUBSCRIBE 3 rung=auto");
        Assert.Equal("OK", await bob.ReadLineAsync());
        Assert.Equal("VIEWERS sid=3 count=1", await alice.ReadLineAsync());

        // A dropping viewer unsubscribes implicitly: the sharer's count must
        // fall back to 0 (LEFT may interleave; assert order-agnostically).
        bob.DisposeSocket();
        var seen = new List<string>
        {
            await alice.ReadLineAsync(),
            await alice.ReadLineAsync(),
        };
        Assert.Contains("LEFT name=bob", seen);
        Assert.Contains("VIEWERS sid=3 count=0", seen);
    }

    /// <summary>
    /// Socket reader with a line queue and non-canceling "expect silence"
    /// checks. ManagedWebSocket aborts a socket when a pending ReceiveAsync
    /// is canceled, so timeouts race a stored receive task instead; the task
    /// stays pending for the next read (lookahead), never canceled.
    /// </summary>
    private sealed class WsReader(WebSocket ws) : IDisposable
    {
        private readonly Queue<string> _lines = new();
        private Task<bool>? _pending;
        private readonly SemaphoreSlim _sendGate = new(1, 1);
        private readonly object _disposeGate = new();
        private bool _disposed;

        public async Task SendLineAsync(string line)
        {
            var bytes = Encoding.UTF8.GetBytes(line + "\n");
            await _sendGate.WaitAsync();
            try
            {
                await ws.SendAsync(new ArraySegment<byte>(bytes), WebSocketMessageType.Text, true, CancellationToken.None);
            }
            finally
            {
                _sendGate.Release();
            }
        }

        /// <summary>Receives once and enqueues every complete line; returns
        /// true when lines were queued, false on close/timeout-free exit.</summary>
        private async Task<bool> ReceiveOnceAsync()
        {
            var buffer = new byte[16 * 1024];
            var result = await ws.ReceiveAsync(new ArraySegment<byte>(buffer), CancellationToken.None);
            if (result.MessageType == WebSocketMessageType.Close)
                return false;
            var text = Encoding.UTF8.GetString(buffer, 0, result.Count);
            foreach (var line in text.Split('\n'))
            {
                if (line.Length > 0)
                    _lines.Enqueue(line.TrimEnd('\r'));
            }
            return _lines.Count > 0;
        }

        private async Task<string> NextLineAsync(int timeoutMs)
        {
            while (_lines.Count == 0)
            {
                _pending ??= ReceiveOnceAsync();
                var completed = await Task.WhenAny(_pending, Task.Delay(timeoutMs));
                if (completed != _pending)
                    throw new TimeoutException("no line within timeout");
                var gotLines = await _pending;
                _pending = null;
                if (!gotLines && _lines.Count == 0)
                    throw new TimeoutException("connection closed without a line");
            }
            return _lines.Dequeue();
        }

        public Task<string> ReadLineAsync(int timeoutMs = 5000) => NextLineAsync(timeoutMs);

        public async Task ConsumeBackfillAsync()
        {
            var members = await ReadLineAsync();
            Assert.StartsWith("MEMBERS names=", members);
            var count = Uri.UnescapeDataString(members["MEMBERS names=".Length..]).Split(',').Length;
            for (int i = 0; i < count; i++)
                Assert.StartsWith("PRESENCE name=", await ReadLineAsync());
            Assert.StartsWith("PUBS", await ReadLineAsync());
            Assert.StartsWith("HISTORY_DONE room=", await ReadLineAsync()); // burst terminator (history-pagination_20261005)
        }

        public void DisposeSocket()
        {
            lock (_disposeGate)
            {
                if (_disposed)
                    return;
                _disposed = true;
            }
            ((IDisposable)_sendGate).Dispose();
            ws.Dispose();
        }

        public void Dispose() => DisposeSocket();
    }

    public async ValueTask DisposeAsync()
    {
        foreach (var reader in _readers)
            reader.DisposeSocket();
        await _host.DisposeAsync();
    }
}
