using System.Net.WebSockets;
using System.Text;
using Qord.Sfu;
using Qord.Sfu.Protocol;
using Xunit;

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
    public async Task ThirdRungPublishesSubscribesAndRoutes()
    {
        // Third rung (wasm-encoder_20261008): the ladder grows additively —
        // rung=3 publishes, relays honestly, and routes media like any other
        // rung (the SFU is envelope-only and rung-keyed maps are
        // count-agnostic; verified here, not assumed).
        var wsUrl = await StartHostAsync();
        var alice = await JoinAuthAsync(wsUrl, "alice");
        var bob = await JoinAuthAsync(wsUrl, "bob");
        Assert.Equal("JOINED name=bob", await alice.ReadLineAsync());

        await alice.SendLineAsync("PUBLISH 4 video rung=3");
        // BroadcastAsync excludes nobody — the publisher receives her own
        // relay copy before the direct OK (reactions precedent).
        Assert.Equal("PUBLISHED name=alice sid=4 media=video rung=3", await alice.ReadLineAsync());
        Assert.Equal("OK", await alice.ReadLineAsync());
        Assert.Equal("PUBLISHED name=alice sid=4 media=video rung=3", await bob.ReadLineAsync());

        await bob.SendLineAsync("SUBSCRIBE 4 rung=3");
        Assert.Equal("OK", await bob.ReadLineAsync());

        // Media on the rung-3 sid reaches the subscriber untouched.
        var header = new QovpHeader
        {
            PacketType = (byte)QovPacketType.Video,
            Version = QovpHeader.Version2,
            Seq = 1,
            FrameId = 1,
            FragmentId = 0,
            FragmentCount = 1,
            PayloadSize = 2,
        };
        var packet = new byte[QovpHeader.Size + 2];
        header.Write(packet);
        packet[QovpHeader.Size] = 0xAA;
        packet[QovpHeader.Size + 1] = 0xBB;
        var envelope = MediaEnvelope.Write(4, mediaType: 0, packet);
        var bytes = new byte[16 * 1024];
        await alice.SendBinaryAsync(new ArraySegment<byte>(envelope));
        var received = await bob.ReadBinaryAsync(bytes);
        Assert.Equal(envelope, received);
    }

    [Fact]
    public async Task FourthRungIsRefused()
    {
        // The ladder is exactly 1|2|3 — rung=4 stays an ERR, never an abort.
        var wsUrl = await StartHostAsync();
        var alice = await JoinAuthAsync(wsUrl, "alice");
        var bob = await JoinAuthAsync(wsUrl, "bob");
        Assert.Equal("JOINED name=bob", await alice.ReadLineAsync());

        await alice.SendLineAsync("PUBLISH 5 video rung=4");
        var reply = await alice.ReadLineAsync();
        Assert.StartsWith("ERR ", reply);
        // The socket stays usable; the rung=1 publish relays to BOTH members
        // (alice's own copy + OK, then bob's copy) before bob subscribes.
        await alice.SendLineAsync("PUBLISH 5 video rung=1");
        Assert.Equal("PUBLISHED name=alice sid=5 media=video rung=1", await alice.ReadLineAsync());
        Assert.Equal("OK", await alice.ReadLineAsync());
        Assert.Equal("PUBLISHED name=alice sid=5 media=video rung=1", await bob.ReadLineAsync());

        await bob.SendLineAsync("SUBSCRIBE 5 rung=4");
        Assert.StartsWith("ERR ", await bob.ReadLineAsync());
        await bob.SendLineAsync("SUBSCRIBE 5 rung=1");
        Assert.Equal("OK", await bob.ReadLineAsync());
    }

    [Fact]
    public async Task ResubscribeUpdatesTheRungInPlace()
    {
        // Honest adaptation (honest-adaptation_20260923): a manual rung
        // override is a re-SUBSCRIBE on the subscribed sid — the recorded
        // rung updates in place instead of ERR "already subscribes".
        var wsUrl = await StartHostAsync();
        var alice = await JoinAuthAsync(wsUrl, "alice");
        var bob = await JoinAuthAsync(wsUrl, "bob");
        Assert.Equal("JOINED name=bob", await alice.ReadLineAsync());

        await alice.SendLineAsync("PUBLISH 3 video rung=1");
        await ConsumePublishedAsync(alice);
        Assert.Equal("PUBLISHED name=alice sid=3 media=video rung=1", await bob.ReadLineAsync());

        await bob.SendLineAsync("SUBSCRIBE 3 rung=auto");
        Assert.Equal("OK", await bob.ReadLineAsync());
        foreach (var rung in new[] { "rung=2", "rung=1", "rung=auto" })
        {
            await bob.SendLineAsync($"SUBSCRIBE 3 {rung}");
            Assert.Equal("OK", await bob.ReadLineAsync());
        }

        // Unsubscribe still ends the subscription; a later subscribe is a
        // fresh one, and re-subscribe semantics apply again.
        await bob.SendLineAsync("UNSUBSCRIBE 3");
        Assert.Equal("OK", await bob.ReadLineAsync());
        await bob.SendLineAsync("SUBSCRIBE 3 rung=1");
        Assert.Equal("OK", await bob.ReadLineAsync());
    }

    [Fact]
    public async Task SubscribeErrSemanticsStillHold()
    {
        var wsUrl = await StartHostAsync();
        var unauth = await JoinAuthAsync(wsUrl, "ghost");
        // ^ joined+authed; use a raw unauthenticated socket for the first case.
        var raw = new ClientWebSocket();
        await raw.ConnectAsync(new Uri(wsUrl), CancellationToken.None);
        var rawReader = new WsReader(raw);
        _readers.Add(rawReader);
        await rawReader.SendLineAsync("SUBSCRIBE 3 rung=auto");
        Assert.StartsWith("ERR reason=", await rawReader.ReadLineAsync());

        var alice = await JoinAuthAsync(wsUrl, "alice");
        // ghost joined first, so ghost sees alice's join relay.
        Assert.Equal("JOINED name=alice", await unauth.ReadLineAsync());
        await alice.SendLineAsync("PUBLISH 3 video rung=1");
        await ConsumePublishedAsync(alice);
        Assert.Equal("PUBLISHED name=alice sid=3 media=video rung=1", await unauth.ReadLineAsync());

        // Unknown sid still ERRs, and the session survives.
        await unauth.SendLineAsync("SUBSCRIBE 9 rung=auto");
        Assert.StartsWith("ERR reason=", await unauth.ReadLineAsync());
        await unauth.SendLineAsync("SUBSCRIBE 3 rung=auto");
        Assert.Equal("OK", await unauth.ReadLineAsync());
    }

    [Fact]
    public async Task ReportRelaysMergedToThePublisher()
    {
        var wsUrl = await StartHostAsync();
        var alice = await JoinAuthAsync(wsUrl, "alice");
        var bob = await JoinAuthAsync(wsUrl, "bob");
        var carol = await JoinAuthAsync(wsUrl, "carol");
        Assert.Equal("JOINED name=bob", await alice.ReadLineAsync());
        Assert.Equal("JOINED name=carol", await alice.ReadLineAsync());
        Assert.Equal("JOINED name=carol", await bob.ReadLineAsync());

        await alice.SendLineAsync("PUBLISH 3 video rung=1");
        await ConsumePublishedAsync(alice);
        foreach (var viewer in new[] { bob, carol })
        {
            Assert.Equal("PUBLISHED name=alice sid=3 media=video rung=1", await viewer.ReadLineAsync());
            await viewer.SendLineAsync("SUBSCRIBE 3 rung=auto");
            Assert.Equal("OK", await viewer.ReadLineAsync());
        }

        // The first report relays immediately (solo).
        await bob.SendLineAsync("REPORT sid=3 loss=1 rtt=100000 buf=200");
        Assert.Equal("REPORT sid=3 loss=1 rtt=100000 buf=200", await alice.ReadLineAsync());

        // After the relay window, carol's report relays MERGED with bob's
        // stored entry: worst loss (5), max rtt (300000), min buf (80).
        await Task.Delay(600);
        await carol.SendLineAsync("REPORT sid=3 loss=5 rtt=300000 buf=80");
        Assert.Equal("REPORT sid=3 loss=5 rtt=300000 buf=80", await alice.ReadLineAsync());
    }

    [Fact]
    public async Task ReportRelayIsRateLimitedPerSid()
    {
        var wsUrl = await StartHostAsync();
        var alice = await JoinAuthAsync(wsUrl, "alice");
        var bob = await JoinAuthAsync(wsUrl, "bob");
        Assert.Equal("JOINED name=bob", await alice.ReadLineAsync());

        await alice.SendLineAsync("PUBLISH 3 video rung=1");
        await ConsumePublishedAsync(alice);
        Assert.Equal("PUBLISHED name=alice sid=3 media=video rung=1", await bob.ReadLineAsync());
        await bob.SendLineAsync("SUBSCRIBE 3 rung=auto");
        Assert.Equal("OK", await bob.ReadLineAsync());

        await bob.SendLineAsync("REPORT sid=3 loss=1 rtt=100000 buf=200");
        Assert.Equal("REPORT sid=3 loss=1 rtt=100000 buf=200", await alice.ReadLineAsync());

        // Within the 500 ms relay window: stored but NOT relayed.
        await bob.SendLineAsync("REPORT sid=3 loss=9 rtt=900000 buf=10");
        await alice.ExpectNoLineAsync(windowMs: 300);

        // After the window the next report relays.
        await Task.Delay(600);
        await bob.SendLineAsync("REPORT sid=3 loss=9 rtt=900000 buf=10");
        Assert.Equal("REPORT sid=3 loss=9 rtt=900000 buf=10", await alice.ReadLineAsync());
    }

    [Fact]
    public async Task KeyframeAnnouncementRelaysToSubscribersOfThatSid()
    {
        var wsUrl = await StartHostAsync();
        var alice = await JoinAuthAsync(wsUrl, "alice");
        var bob = await JoinAuthAsync(wsUrl, "bob");
        var carol = await JoinAuthAsync(wsUrl, "carol");
        Assert.Equal("JOINED name=bob", await alice.ReadLineAsync());
        Assert.Equal("JOINED name=carol", await alice.ReadLineAsync());
        Assert.Equal("JOINED name=carol", await bob.ReadLineAsync());

        await alice.SendLineAsync("PUBLISH 3 video rung=1");
        await ConsumePublishedAsync(alice);
        Assert.Equal("PUBLISHED name=alice sid=3 media=video rung=1", await bob.ReadLineAsync());
        Assert.Equal("PUBLISHED name=alice sid=3 media=video rung=1", await carol.ReadLineAsync());
        await bob.SendLineAsync("SUBSCRIBE 3 rung=auto");
        Assert.Equal("OK", await bob.ReadLineAsync());
        // carol does NOT subscribe — she must not receive the announcement.

        await alice.SendLineAsync("KEYFRAME sid=3 frame_id=42");
        Assert.Equal("KEYFRAME sid=3 frame_id=42", await bob.ReadLineAsync());
        await carol.ExpectNoLineAsync(windowMs: 300);
    }

    [Fact]
    public async Task KeyframeRequestRelayedToPublisherWithTokenBucket()
    {
        var wsUrl = await StartHostAsync();
        var alice = await JoinAuthAsync(wsUrl, "alice");
        var bob = await JoinAuthAsync(wsUrl, "bob");
        Assert.Equal("JOINED name=bob", await alice.ReadLineAsync());

        await alice.SendLineAsync("PUBLISH 3 video rung=1");
        await ConsumePublishedAsync(alice);
        Assert.Equal("PUBLISHED name=alice sid=3 media=video rung=1", await bob.ReadLineAsync());

        await bob.SendLineAsync("KEYFRAMEREQ sid=3");
        Assert.Equal("KEYFRAMEREQ sid=3 name=bob", await alice.ReadLineAsync());

        // Second request within 1 s is silently dropped.
        await bob.SendLineAsync("KEYFRAMEREQ sid=3");
        await alice.ExpectNoLineAsync(windowMs: 400);

        // After the bucket refills, the next request relays.
        await Task.Delay(1100);
        await bob.SendLineAsync("KEYFRAMEREQ sid=3");
        Assert.Equal("KEYFRAMEREQ sid=3 name=bob", await alice.ReadLineAsync());
    }

    [Fact]
    public async Task MalformedKeyframeLineErrorsWithoutKillingTheSession()
    {
        // Regression: a KEYFRAME without sid= used to throw
        // KeyNotFoundException, which aborted the whole session.
        var wsUrl = await StartHostAsync();
        var alice = await JoinAuthAsync(wsUrl, "alice");
        var bob = await JoinAuthAsync(wsUrl, "bob");
        Assert.Equal("JOINED name=bob", await alice.ReadLineAsync());

        await bob.SendLineAsync("KEYFRAME frame_id=42");
        Assert.StartsWith("ERR reason=", await bob.ReadLineAsync());

        // The session (and bob's) must still be alive and chatting.
        await alice.SendLineAsync("MSG text=still%20here");
        Assert.StartsWith("MSG from=alice", await alice.ReadLineAsync());
        Assert.Contains("text=still%20here", await bob.ReadLineAsync());
    }

    [Fact]
    public async Task ConfigRelaysHeaderToSubscribersOfThatSid()
    {
        var wsUrl = await StartHostAsync();
        var alice = await JoinAuthAsync(wsUrl, "alice");
        var bob = await JoinAuthAsync(wsUrl, "bob");
        Assert.Equal("JOINED name=bob", await alice.ReadLineAsync());

        await alice.SendLineAsync("PUBLISH 3 video rung=1");
        await ConsumePublishedAsync(alice);
        Assert.Equal("PUBLISHED name=alice sid=3 media=video rung=1", await bob.ReadLineAsync());
        await bob.SendLineAsync("SUBSCRIBE 3 rung=auto");
        Assert.Equal("OK", await bob.ReadLineAsync());

        // QOV-S §2.1: the file header rides CONFIG (base64) to subscribers.
        await alice.SendLineAsync("CONFIG sid=3 data=cXZvZg==");
        Assert.Equal("CONFIG sid=3 data=cXZvZg==", await bob.ReadLineAsync());
    }

    [Fact]
    public async Task OversizedConfigRejected()
    {
        var wsUrl = await StartHostAsync();
        var alice = await JoinAuthAsync(wsUrl, "alice");
        var bob = await JoinAuthAsync(wsUrl, "bob");
        Assert.Equal("JOINED name=bob", await alice.ReadLineAsync());

        await alice.SendLineAsync("PUBLISH 3 video rung=1");
        await ConsumePublishedAsync(alice);
        Assert.Equal("PUBLISHED name=alice sid=3 media=video rung=1", await bob.ReadLineAsync());
        await bob.SendLineAsync("SUBSCRIBE 3 rung=auto");
        Assert.Equal("OK", await bob.ReadLineAsync());

        // Real headers are 32 bytes; data beyond 8 KiB is refused outright.
        var giant = new string('A', 9000);
        await alice.SendLineAsync($"CONFIG sid=3 data={giant}");
        Assert.StartsWith("ERR reason=", await alice.ReadLineAsync());
        await bob.ExpectNoLineAsync(windowMs: 300);
    }

    [Fact]
    public async Task ReportValuesAreClampedToSaneRanges()
    {
        var wsUrl = await StartHostAsync();
        var alice = await JoinAuthAsync(wsUrl, "alice");
        var bob = await JoinAuthAsync(wsUrl, "bob");
        Assert.Equal("JOINED name=bob", await alice.ReadLineAsync());

        await alice.SendLineAsync("PUBLISH 3 video rung=1");
        await ConsumePublishedAsync(alice);
        Assert.Equal("PUBLISHED name=alice sid=3 media=video rung=1", await bob.ReadLineAsync());

        await bob.SendLineAsync("REPORT sid=3 loss=1e9 rtt=99999999999 buf=5");
        var relayed = await alice.ReadLineAsync();
        Assert.StartsWith("REPORT sid=3 loss=100 rtt=99999999999 buf=5", relayed);
    }

    [Fact]
    public async Task ReportAndKeyframeReqRejectedBeforeAuth()
    {
        var wsUrl = await StartHostAsync();
        var ws = new ClientWebSocket();
        await ws.ConnectAsync(new Uri(wsUrl), CancellationToken.None);
        var reader = new WsReader(ws);
        _readers.Add(reader);

        await reader.SendLineAsync("REPORT sid=3 loss=1 rtt=1 buf=1");
        Assert.StartsWith("ERR reason=", await reader.ReadLineAsync());
        await reader.SendLineAsync("KEYFRAMEREQ sid=3");
        Assert.StartsWith("ERR reason=", await reader.ReadLineAsync());
    }

    [Fact]
    public async Task MalformedNumericArgErrorsWithoutKillingTheSession()
    {
        // Regression: int.Parse/byte.Parse on a bad value throws
        // FormatException, which used to escape the route-loop filter and
        // abort the whole session (same class as the missing-arg crash).
        var wsUrl = await StartHostAsync();
        var alice = await JoinAuthAsync(wsUrl, "alice");
        var bob = await JoinAuthAsync(wsUrl, "bob");
        Assert.Equal("JOINED name=bob", await alice.ReadLineAsync());

        await bob.SendLineAsync("PUBLISH 5 video rung=abc");
        Assert.StartsWith("ERR reason=", await bob.ReadLineAsync());
        await bob.SendLineAsync("REPORT sid=3 loss=abc rtt=1 buf=1");
        Assert.StartsWith("ERR reason=", await bob.ReadLineAsync());
        await bob.SendLineAsync("KEYFRAME sid=99999999999 frame_id=1");
        Assert.StartsWith("ERR reason=", await bob.ReadLineAsync());

        // Both sessions must still be alive and chatting.
        await alice.SendLineAsync("MSG text=still%20here");
        Assert.StartsWith("MSG from=alice", await alice.ReadLineAsync());
        Assert.Contains("text=still%20here", await bob.ReadLineAsync());
    }

    [Fact]
    public async Task ReportMergeIsScopedToASingleSid()
    {
        // A dual-rung publisher gets one merge per rung: rung-2's report
        // must never pollute rung-1's merged REPORT (and vice versa).
        var wsUrl = await StartHostAsync();
        var alice = await JoinAuthAsync(wsUrl, "alice");
        var bob = await JoinAuthAsync(wsUrl, "bob");
        Assert.Equal("JOINED name=bob", await alice.ReadLineAsync());

        await alice.SendLineAsync("PUBLISH 3 video rung=1");
        await ConsumePublishedAsync(alice);
        await alice.SendLineAsync("PUBLISH 4 video rung=2");
        await ConsumePublishedAsync(alice);
        Assert.Equal("PUBLISHED name=alice sid=3 media=video rung=1", await bob.ReadLineAsync());
        Assert.Equal("PUBLISHED name=alice sid=4 media=video rung=2", await bob.ReadLineAsync());
        await bob.SendLineAsync("SUBSCRIBE 3 rung=auto");
        Assert.Equal("OK", await bob.ReadLineAsync());
        await bob.SendLineAsync("SUBSCRIBE 4 rung=auto");
        Assert.Equal("OK", await bob.ReadLineAsync());

        // Rung 2 is dying; rung 1 is pristine. Each sid's first report
        // relays immediately (per-sid relay windows).
        await bob.SendLineAsync("REPORT sid=4 loss=50 rtt=800000 buf=900");
        Assert.Equal("REPORT sid=4 loss=50 rtt=800000 buf=900", await alice.ReadLineAsync());
        await bob.SendLineAsync("REPORT sid=3 loss=0 rtt=10000 buf=10");
        Assert.Equal("REPORT sid=3 loss=0 rtt=10000 buf=10", await alice.ReadLineAsync());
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

        public async Task SendBinaryAsync(ArraySegment<byte> envelope)
        {
            await _sendGate.WaitAsync();
            try
            {
                await ws.SendAsync(envelope, WebSocketMessageType.Binary, true, CancellationToken.None);
            }
            finally
            {
                _sendGate.Release();
            }
        }

        /// <summary>Reads messages until a BINARY one arrives (skipping any
        /// stray text lines) — the media fan-out assertion helper.</summary>
        public async Task<byte[]> ReadBinaryAsync(byte[] buffer, int timeoutMs = 5000)
        {
            using var cts = new CancellationTokenSource(timeoutMs);
            while (true)
            {
                var result = await ws.ReceiveAsync(new ArraySegment<byte>(buffer), cts.Token);
                Assert.NotEqual(WebSocketMessageType.Close, result.MessageType);
                if (result.MessageType == WebSocketMessageType.Binary)
                    return buffer[..result.Count];
            }
        }

        public async Task ExpectNoLineAsync(int windowMs)
        {
            while (_lines.Count > 0)
                Assert.Fail($"expected no line, got '{_lines.Dequeue()}'");

            _pending ??= ReceiveOnceAsync();
            var completed = await Task.WhenAny(_pending, Task.Delay(windowMs));
            if (completed == _pending)
            {
                var gotLines = await _pending;
                _pending = null;
                if (_lines.Count > 0)
                    Assert.Fail($"expected no line, got '{_lines.Dequeue()}'");
                if (!gotLines)
                    return; // connection closed — certainly nothing more arrived
            }
        }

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
