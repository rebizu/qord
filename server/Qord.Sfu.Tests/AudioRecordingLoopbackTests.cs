using System.Net.WebSockets;
using System.Text;
using Qord.Sfu;
using Qord.Sfu.Protocol;
using Qord.Sfu.Recordings;
using Xunit;

namespace Qord.Sfu.Tests;

// Recordable audio (clip-editor_20260924 phase 1 enabling slice): an audio
// publisher that announces CONFIG (the same verb video senders already use)
// becomes recordable — RECORD_START and session recording capture audio-sid
// files (header + audio chunks, envelope-only), and the files serve. A
// headerless audio sid is still refused. Pins the server's media-agnostic
// recording path the audio sender never exercised before this track.
public class AudioRecordingLoopbackTests : IAsyncDisposable
{
    private readonly string _dbPath = Path.Combine(Path.GetTempPath(), $"qord-audrec-{Guid.NewGuid():N}.db");
    private readonly string _recordingsDir = Path.Combine(Path.GetTempPath(), $"qord-audrec-{Guid.NewGuid():N}");
    private readonly SfuHost _host;
    private readonly List<ClientWebSocket> _sockets = new();

    public AudioRecordingLoopbackTests()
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

    /// <summary>One QOV AUDIO chunk as the voice path writes it:
    /// [u8 type=0x10][u8 flags][u32 BE len][u32 BE ts][payload].</summary>
    private static byte[] AudioChunk(byte flags, uint timestampUs, byte[] payload)
    {
        var chunk = new byte[10 + payload.Length];
        chunk[0] = 0x10; // QOV_CHUNK_AUDIO
        chunk[1] = flags;
        chunk[2] = (byte)(payload.Length >> 24);
        chunk[3] = (byte)(payload.Length >> 16);
        chunk[4] = (byte)(payload.Length >> 8);
        chunk[5] = (byte)payload.Length;
        chunk[6] = (byte)(timestampUs >> 24);
        chunk[7] = (byte)(timestampUs >> 16);
        chunk[8] = (byte)(timestampUs >> 8);
        chunk[9] = (byte)timestampUs;
        payload.CopyTo(chunk, 10);
        return chunk;
    }

    /// <summary>One audio-batch media packet as QovStreamSender.flushAudioBatch
    /// emits it: QOVP header (AudioBatch, one fragment) around a
    /// [u16 BE len][chunk] body, wrapped in the [sid][mediaType=1] envelope.</summary>
    private static byte[] AudioBatchEnvelope(byte sid, uint frameId, params byte[][] chunks)
    {
        var body = new List<byte>();
        foreach (var chunk in chunks)
        {
            body.Add((byte)(chunk.Length >> 8));
            body.Add((byte)(chunk.Length & 0xff));
            body.AddRange(chunk);
        }
        var header = new QovpHeader
        {
            PacketType = (byte)QovPacketType.AudioBatch,
            Version = QovpHeader.Version2,
            Seq = frameId,
            FrameId = frameId,
            FragmentId = 0,
            FragmentCount = 1,
            PayloadSize = (ushort)body.Count,
        };
        var packet = new byte[QovpHeader.Size + body.Count];
        header.Write(packet);
        body.CopyTo(packet, QovpHeader.Size);
        return MediaEnvelope.Write(sid, mediaType: 1, packet);
    }

    [Fact]
    public async Task AudioSidWithHeaderRecordsEndToEnd()
    {
        var wsUrl = await WsUrlAsync();
        // Single socket for publish + record: same-socket ordering makes the
        // batch-before-STOP sequencing deterministic (cross-socket media vs
        // RECORD_STOP races the finalize, m4 loopback precedent).
        var owner = await OwnerAsync(wsUrl);

        await SendLineAsync(owner, "PUBLISH 5 audio");
        Assert.StartsWith("PUBLISHED name=opa sid=5", await ReadLineAsync(owner));
        Assert.Equal("OK", await ReadLineAsync(owner));
        // The audio publisher announces its file header exactly like video.
        await SendLineAsync(owner, $"CONFIG sid=5 data={Convert.ToBase64String(new byte[24])}");

        await SendLineAsync(owner, "RECORD_START sid=5");
        Assert.Matches("^RECORDING rec=[0-9]+ sid=5 state=started$", await ReadLineAsync(owner));
        Assert.Equal("OK", await ReadLineAsync(owner));

        // Two audio chunks in one batch (an Opus-flagged and a QOA-flagged
        // chunk — the recorder copies bytes, codec-agnostic).
        var c1 = AudioChunk(flags: 1, timestampUs: 0, [1, 2, 3, 4]);
        var c2 = AudioChunk(flags: 0, timestampUs: 20_000, [5, 6]);
        await SendBinaryAsync(owner, AudioBatchEnvelope(5, frameId: 1, c1, c2));

        await SendLineAsync(owner, "RECORD_STOP sid=5");
        Assert.Matches("^RECORDING rec=[0-9]+ sid=5 state=stopped$", await ReadLineAsync(owner));
        Assert.Equal("OK", await ReadLineAsync(owner));

        await SendLineAsync(owner, "RECORDINGS room=general");
        Assert.Equal("RECORDINGS count=1", await ReadLineAsync(owner));
        var row = await ReadLineAsync(owner);
        Assert.Contains(" publisher=opa%23", row);
        Assert.Contains(" state=completed", row);

        // The file is [header][chunks][END] and the chunks landed
        // byte-for-byte (END = FF 00…, m4 file layout).
        var recId = long.Parse(ParseValue(row, "rec"));
        var recorded = _host.Recordings!.Find(recId);
        Assert.NotNull(recorded);
        var bytes = await File.ReadAllBytesAsync(recorded!.FilePath);
        Assert.Equal(24 + c1.Length + c2.Length + 10, bytes.Length);
        Assert.Equal(c1, bytes.Skip(24).Take(c1.Length).ToArray());
        Assert.Equal(c2, bytes.Skip(24 + c1.Length).Take(c2.Length).ToArray());
        Assert.Equal(0xFF, bytes[^10]);
    }

    [Fact]
    public async Task SessionRecordingCapturesTheAudioTrack()
    {
        var wsUrl = await WsUrlAsync();
        var owner = await OwnerAsync(wsUrl);

        await SendLineAsync(owner, "PUBLISH 7 audio");
        Assert.StartsWith("PUBLISHED name=opa sid=7", await ReadLineAsync(owner));
        Assert.Equal("OK", await ReadLineAsync(owner));
        await SendLineAsync(owner, $"CONFIG sid=7 data={Convert.ToBase64String(new byte[24])}");

        // The session snapshot attaches the audio sid exactly like a video one.
        await SendLineAsync(owner, "SESSION_START room=general");
        var started = await ReadLineAsync(owner);
        Assert.Matches("^SESSION_STARTED sess=[0-9]+ room=general recorded=1$", started);
        Assert.Equal("OK", await ReadLineAsync(owner));
        Assert.Matches("^RECORDING rec=[0-9]+ sid=7 state=started$", await ReadLineAsync(owner));
        Assert.Matches("^SESSION sess=[0-9]+ room=general state=started$", await ReadLineAsync(owner));

        await SendLineAsync(owner, "UNPUBLISH 7");
        Assert.Matches("^RECORDING rec=[0-9]+ sid=7 state=stopped$", await ReadLineAsync(owner));
        Assert.StartsWith("UNPUBLISHED name=opa sid=7", await ReadLineAsync(owner));
        Assert.Equal("OK", await ReadLineAsync(owner));

        await SendLineAsync(owner, "RECORDINGS room=general");
        Assert.Equal("RECORDINGS count=1", await ReadLineAsync(owner));
        Assert.Contains(" state=completed", await ReadLineAsync(owner));
    }

    [Fact]
    public async Task HeaderlessAudioSidIsStillRefused()
    {
        var wsUrl = await WsUrlAsync();
        var owner = await OwnerAsync(wsUrl);

        await SendLineAsync(owner, "PUBLISH 6 audio");
        Assert.StartsWith("PUBLISHED name=opa sid=6", await ReadLineAsync(owner));
        Assert.Equal("OK", await ReadLineAsync(owner));

        await SendLineAsync(owner, "RECORD_START sid=6");
        Assert.StartsWith("ERR reason=no%20stream", await ReadLineAsync(owner));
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
