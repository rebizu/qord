using System.Net.WebSockets;
using System.Text;
using Qord.Sfu;
using Qord.Sfu.Protocol;
using Qord.Sfu.Recordings;
using Xunit;

namespace Qord.Sfu.Tests;

// Recording wire loopback (m4-vod-selfhost_20260922 phase 1): RECORD_START /
// RECORD_STOP / RECORDINGS over real sockets. Mirrors the PUBLISH pattern —
// the RECORDING line relays to the whole room (sender included) and the
// acting admin also gets OK. Members get ERRs, never session aborts.
public class RecordingLoopbackTests : IAsyncDisposable
{
    private readonly string _dbPath = Path.Combine(Path.GetTempPath(), $"qord-recws-{Guid.NewGuid():N}.db");
    private readonly string _recordingsDir = Path.Combine(Path.GetTempPath(), $"qord-recws-{Guid.NewGuid():N}");
    private readonly SfuHost _host;
    private readonly List<ClientWebSocket> _sockets = new();

    public RecordingLoopbackTests()
    {
        Directory.CreateDirectory(_recordingsDir);
        var recordings = new RecordingManager(_dbPath, _recordingsDir, RecordingCaps.Defaults);
        _host = new SfuHost(dbPath: _dbPath, recordings: recordings);
    }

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

    private static async Task SendBinaryAsync(WebSocket ws, byte[] envelope)
    {
        await ws.SendAsync(new ArraySegment<byte>(envelope), WebSocketMessageType.Binary, true, CancellationToken.None);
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

    private static async Task ConsumeBackfillAsync(WebSocket ws)
    {
        var members = await ReadLineAsync(ws);
        Assert.StartsWith("MEMBERS names=", members);
        var count = Uri.UnescapeDataString(members["MEMBERS names=".Length..]).Split(',').Length;
        for (var i = 0; i < count; i++)
            Assert.StartsWith("PRESENCE name=", await ReadLineAsync(ws));
        Assert.StartsWith("PUBS", await ReadLineAsync(ws));
        Assert.StartsWith("HISTORY_DONE room=", await ReadLineAsync(ws)); // burst terminator (history-pagination_20261005)
    }

    /// <summary>Bootstrap-claimed owner, joined into general.</summary>
    private async Task<ClientWebSocket> OwnerAsync(string wsUrl)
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
        Assert.StartsWith("IDENT", await ReadLineAsync(ws));
        await ConsumeBackfillAsync(ws);
        return ws;
    }

    /// <summary>Invite-claimed member, joined into general.</summary>
    private async Task<ClientWebSocket> MemberAsync(string wsUrl, string name)
    {
        var invite = _host.Invites.Mint("general", maxUses: 5);
        var ws = await ConnectAsync(wsUrl);
        await SendLineAsync(ws, $"CLAIM invite={invite} name={name} room=general");
        var session = ParseValue(await ReadLineAsync(ws), "session");
        await SendLineAsync(ws, "JOIN general");
        Assert.Equal("OK", await ReadLineAsync(ws));
        await SendLineAsync(ws, $"AUTH {session}");
        Assert.Equal("OK", await ReadLineAsync(ws));
        Assert.StartsWith("IDENT", await ReadLineAsync(ws));
        await ConsumeBackfillAsync(ws);
        return ws;
    }

    /// <summary>One media frame as the publisher sends it: envelope = sid +
    /// mediaType + QOVP packet; the frame's payload split over two fragments.</summary>
    private static byte[] Envelope(byte sid, uint frameId, ushort fragmentId, byte[] payload)
    {
        var header = new QovpHeader
        {
            PacketType = (byte)QovPacketType.Video,
            Version = QovpHeader.Version2,
            Seq = frameId,
            FrameId = frameId,
            FragmentId = fragmentId,
            FragmentCount = 2,
            PayloadSize = (ushort)payload.Length,
        };
        var packet = new byte[QovpHeader.Size + payload.Length];
        header.Write(packet);
        payload.CopyTo(packet, QovpHeader.Size);
        return MediaEnvelope.Write(sid, mediaType: 0, packet);
    }

    [Fact]
    public async Task MemberRecordVerbsErrWithoutDying()
    {
        var wsUrl = await WsUrlAsync();
        var ws = await MemberAsync(wsUrl, "ren");

        await SendLineAsync(ws, "RECORD_START sid=3");
        Assert.StartsWith("ERR reason=", await ReadLineAsync(ws));
        await SendLineAsync(ws, "RECORD_STOP sid=3");
        Assert.StartsWith("ERR reason=", await ReadLineAsync(ws));
        await SendLineAsync(ws, "RECORDINGS room=general");
        Assert.Equal("RECORDINGS count=0", await ReadLineAsync(ws));
    }

    [Fact]
    public async Task RecordStartStopLifecycleRelaysAndLists()
    {
        var wsUrl = await WsUrlAsync();
        var owner = await OwnerAsync(wsUrl);
        var observer = await MemberAsync(wsUrl, "watcher");
        // The owner's socket queues the observer's join broadcast.
        Assert.Matches("^JOINED name=watcher user=[0-9]+ discrim=", await ReadLineAsync(owner));

        await SendLineAsync(owner, "PUBLISH 3 video rung=1");
        Assert.StartsWith("PUBLISHED name=opa sid=3", await ReadLineAsync(owner));
        Assert.Equal("OK", await ReadLineAsync(owner));
        Assert.StartsWith("PUBLISHED name=opa sid=3", await ReadLineAsync(observer));

        // The publisher announces its QOV file header (CONFIG) at stream
        // start; the recorder captures it as the recording's file header.
        await SendLineAsync(owner, $"CONFIG sid=3 data={Convert.ToBase64String(new byte[24])}");

        await SendLineAsync(owner, "RECORD_START sid=3");
        var started = await ReadLineAsync(owner);
        Assert.Matches("^RECORDING rec=[0-9]+ sid=3 state=started$", started);
        Assert.Equal("OK", await ReadLineAsync(owner));
        Assert.Matches("^RECORDING rec=[0-9]+ sid=3 state=started$", await ReadLineAsync(observer));

        // Media taps: two fragments of one frame, out of order, like the wire.
        await SendBinaryAsync(owner, Envelope(3, frameId: 1, fragmentId: 1, [5, 6]));
        await SendBinaryAsync(owner, Envelope(3, frameId: 1, fragmentId: 0, [7, 8, 9]));
        await SendLineAsync(owner, "RECORD_STOP sid=3");
        var stopped = await ReadLineAsync(owner);
        Assert.Matches("^RECORDING rec=[0-9]+ sid=3 state=stopped$", stopped);
        Assert.Equal("OK", await ReadLineAsync(owner));
        Assert.Matches("^RECORDING rec=[0-9]+ sid=3 state=stopped$", await ReadLineAsync(observer));

        // Listing is member-visible for your own room and admin-usable.
        foreach (var ws in new[] { owner, observer })
        {
            await SendLineAsync(ws, "RECORDINGS room=general");
            Assert.Equal("RECORDINGS count=1", await ReadLineAsync(ws));
            var row = await ReadLineAsync(ws);
            Assert.StartsWith("RECORDING_ROW rec=", row);
            Assert.Contains(" publisher=opa%23", row);
            Assert.Contains(" state=completed", row);
            Assert.Matches(" size=[0-9]+ ", row);
        }
    }

    [Fact]
    public async Task PublisherDisconnectFinalizesAndRelaysStopped()
    {
        var wsUrl = await WsUrlAsync();
        var owner = await OwnerAsync(wsUrl);
        var publisher = await MemberAsync(wsUrl, "pubber");
        Assert.Matches("^JOINED name=pubber user=[0-9]+ discrim=", await ReadLineAsync(owner));

        await SendLineAsync(publisher, "PUBLISH 3 video rung=1");
        Assert.StartsWith("PUBLISHED name=pubber sid=3", await ReadLineAsync(publisher));
        Assert.Equal("OK", await ReadLineAsync(publisher));
        Assert.StartsWith("PUBLISHED name=pubber sid=3", await ReadLineAsync(owner));
        await SendLineAsync(publisher, $"CONFIG sid=3 data={Convert.ToBase64String(new byte[24])}");
        // CONFIG is a silent verb (no ack) and the header store is
        // cross-socket: poll RECORD_START until the header is observed
        // instead of sleeping.
        string started;
        var deadline = DateTime.UtcNow.AddSeconds(5);
        while (true)
        {
            await SendLineAsync(owner, "RECORD_START sid=3");
            started = await ReadLineAsync(owner);
            if (!started.StartsWith("ERR reason=no%20stream"))
                break;
            if (DateTime.UtcNow > deadline)
                throw new TimeoutException($"header never observed: {started}");
        }
        Assert.Matches("^RECORDING rec=[0-9]+ sid=3 state=started$", started);
        Assert.Equal("OK", await ReadLineAsync(owner));
        // NOTE: the started relay to the publisher's socket is fire-and-
        // forget (RoomRelay tolerates dropped sends under concurrency) and
        // races its CONFIG ack — not asserted here. The OWNER's stopped
        // relay below is the deterministic contract under test.

        // Hard kill: abort TCP without a Close frame. The room must still
        // learn the recording stopped — the finalize relay may not die with
        // the publisher's socket (vod-completion_20260923: panels hold a
        // watch-live overlay on this event).
        var stoppedLine = await ReadAfterAbortAsync(owner, publisher);

        Assert.Matches("^RECORDING rec=[0-9]+ sid=3 state=stopped$", stoppedLine);
        // The publisher's leave relay trails the finalize relay.
        Assert.StartsWith("LEFT name=pubber", await ReadLineAsync(owner));
        await SendLineAsync(owner, "RECORDINGS room=general");
        Assert.Equal("RECORDINGS count=1", await ReadLineAsync(owner));
        Assert.Contains(" state=completed", await ReadLineAsync(owner));
    }

    /// <summary>Aborts the publisher and reads the owner's next line,
    /// skipping any interleaved membership relays (LEFT) so the assertion
    /// targets the RECORDING stopped event itself.</summary>
    private static async Task<string> ReadAfterAbortAsync(WebSocket owner, ClientWebSocket publisher)
    {
        publisher.Abort();
        using var timeoutCts = new CancellationTokenSource(TimeSpan.FromSeconds(10));
        var buffer = new byte[16 * 1024];
        while (true)
        {
            var result = await owner.ReceiveAsync(new ArraySegment<byte>(buffer), timeoutCts.Token);
            Assert.NotEqual(WebSocketMessageType.Close, result.MessageType);
            var text = Encoding.UTF8.GetString(buffer, 0, result.Count).TrimEnd('\n');
            if (text.StartsWith("RECORDING rec="))
                return text;
        }
    }

    [Fact]
    public async Task RecordUnknownSidErrs()
    {
        var wsUrl = await WsUrlAsync();
        var owner = await OwnerAsync(wsUrl);

        await SendLineAsync(owner, "RECORD_START sid=9");
        Assert.StartsWith("ERR reason=", await ReadLineAsync(owner));
    }

    [Fact]
    public async Task UnpublishAutoFinalizesTheRecording()
    {
        var wsUrl = await WsUrlAsync();
        var owner = await OwnerAsync(wsUrl);

        await SendLineAsync(owner, "PUBLISH 4 video rung=2");
        Assert.StartsWith("PUBLISHED", await ReadLineAsync(owner));
        Assert.Equal("OK", await ReadLineAsync(owner));
        await SendLineAsync(owner, $"CONFIG sid=4 data={Convert.ToBase64String(new byte[24])}");

        await SendLineAsync(owner, "RECORD_START sid=4");
        Assert.Matches("^RECORDING rec=[0-9]+ sid=4 state=started$", await ReadLineAsync(owner));
        Assert.Equal("OK", await ReadLineAsync(owner));

        await SendLineAsync(owner, "UNPUBLISH 4");
        // Auto-finalize relays the stopped line before the UNPUBLISHED relay.
        Assert.Matches("^RECORDING rec=[0-9]+ sid=4 state=stopped$", await ReadLineAsync(owner));
        Assert.StartsWith("UNPUBLISHED name=opa sid=4", await ReadLineAsync(owner));
        Assert.Equal("OK", await ReadLineAsync(owner));

        await SendLineAsync(owner, "RECORDINGS room=general");
        Assert.Equal("RECORDINGS count=1", await ReadLineAsync(owner));
        Assert.Contains(" state=completed", await ReadLineAsync(owner));
    }

    [Fact]
    public async Task RecordingsListIsMembershipGated()
    {
        var wsUrl = await WsUrlAsync();
        var member = await MemberAsync(wsUrl, "ren");

        await SendLineAsync(member, "RECORDINGS room=gaming");
        Assert.StartsWith("ERR reason=", await ReadLineAsync(member));
    }

    private static string ParseValue(string line, string key)
    {
        var match = System.Text.RegularExpressions.Regex.Match(line, $@"(?:^| ){System.Text.RegularExpressions.Regex.Escape(key)}=([^ ]+)");
        return match.Success ? match.Groups[1].Value : throw new Xunit.Sdk.XunitException($"no {key}= in '{line}'");
    }

    public async ValueTask DisposeAsync()
    {
        foreach (var ws in _sockets)
            ws.Dispose();
        await _host.DisposeAsync();
        try
        {
            File.Delete(_dbPath);
            Directory.Delete(_recordingsDir, recursive: true);
        }
        catch (IOException)
        {
        }
    }
}
