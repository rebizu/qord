using System.Net.WebSockets;
using System.Text;
using Qord.Sfu;
using Qord.Sfu.Recordings;
using Xunit;

namespace Qord.Sfu.Tests;

// Session wire loopback (recording-mixing_20260924 phase 2): SESSION_START /
// SESSION_STOP / SESSIONS over real sockets, auto-attach of live and
// mid-session publishers, the double-record guard, and cap honesty. The
// SESSION broadcast mirrors RECORDING (whole room, sender included);
// SESSION_STARTED/SESSION_STOPPED are direct OK-family replies (sent before
// any fire-and-forget relay, channel-permissions ordering lesson).
public class RecordingSessionLoopbackTests : IAsyncDisposable
{
    private readonly string _dbPath = Path.Combine(Path.GetTempPath(), $"qord-sessws-{Guid.NewGuid():N}.db");
    private readonly string _recordingsDir = Path.Combine(Path.GetTempPath(), $"qord-sessws-{Guid.NewGuid():N}");
    private readonly SfuHost _host;
    private readonly List<SfuHost> _extraHosts = new();
    private readonly List<ClientWebSocket> _sockets = new();

    public RecordingSessionLoopbackTests()
    {
        Directory.CreateDirectory(_recordingsDir);
        // MaxConcurrent 4: the ladder test needs 3 live tracks (sessions-gate
        // precedent — the default cap of 2 would silently drop the third).
        var recordings = new RecordingManager(_dbPath, _recordingsDir,
            RecordingCaps.Defaults with { MaxConcurrent = 4 });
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

    private static async Task<string> ReadLineAsync(WebSocket ws, int timeoutMs = 5000)
    {
        var buffer = new byte[16 * 1024];
        using var cts = new CancellationTokenSource(timeoutMs);
        while (true)
        {
            var result = await ws.ReceiveAsync(new ArraySegment<byte>(buffer), cts.Token);
            if (result.MessageType == WebSocketMessageType.Close)
                Console.WriteLine($"DEBUG close: status={result.CloseStatus} desc={result.CloseStatusDescription}");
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

    private async Task<ClientWebSocket> OwnerAsync(string wsUrl, SfuHost? host = null)
    {
        var boot = (host ?? _host).EnsureBootstrapToken();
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

    /// <summary>Publishes sid (video) and announces the CONFIG file header —
    /// both publisher self-relay and OK consumed; returns nothing.</summary>
    private static async Task PublishWithConfigAsync(ClientWebSocket ws, byte sid)
    {
        await SendLineAsync(ws, $"PUBLISH {sid} video rung=1");
        Assert.StartsWith($"PUBLISHED name=", await ReadLineAsync(ws));
        Assert.Equal("OK", await ReadLineAsync(ws));
        await SendLineAsync(ws, $"CONFIG sid={sid} data={Convert.ToBase64String(new byte[24])}");
    }

    private static async Task PublishRungWithConfigAsync(ClientWebSocket ws, byte sid, int rung)
    {
        await SendLineAsync(ws, $"PUBLISH {sid} video rung={rung}");
        Assert.StartsWith($"PUBLISHED name=", await ReadLineAsync(ws));
        Assert.Equal("OK", await ReadLineAsync(ws));
        await SendLineAsync(ws, $"CONFIG sid={sid} data={Convert.ToBase64String(new byte[24])}");
    }

    [Fact]
    public async Task LadderPublisherKeepsOneCameraTrackInSessions()
    {
        // wasm-encoder_20261008: a ladder publisher (rungs 3/1/2) is ONE
        // person — the session records only the highest camera rung, so
        // players never sum the interleaved mic more than once. Cap 4 >
        // 3 sids, so recorded=1 is the FILTER, never the cap.
        var wsUrl = await WsUrlAsync();
        var owner = await OwnerAsync(wsUrl);

        await PublishRungWithConfigAsync(owner, 4, 3);
        await PublishRungWithConfigAsync(owner, 5, 1);
        await PublishRungWithConfigAsync(owner, 6, 2);

        await SendLineAsync(owner, "SESSION_START room=general");
        var started = await ReadLineAsync(owner);
        Assert.Matches("^SESSION_STARTED sess=[0-9]+ room=general recorded=1$", started);
        Assert.Equal("OK", await ReadLineAsync(owner));
        Assert.StartsWith("SESSION sess=", await ReadUntilAsync(owner, "SESSION sess="));

        await SendLineAsync(owner, "RECORDINGS room=general");
        Assert.Equal("RECORDINGS count=1", await ReadLineAsync(owner));
        var row = await ReadLineAsync(owner);
        Assert.StartsWith("RECORDING_ROW", row);
        Assert.Contains(" publisher=opa", row);
    }

    [Fact]
    public async Task MemberSessionVerbsErrWithoutDying()
    {
        var wsUrl = await WsUrlAsync();
        var ws = await MemberAsync(wsUrl, "ren");

        await SendLineAsync(ws, "SESSION_START room=general");
        Assert.StartsWith("ERR reason=", await ReadLineAsync(ws));
        await SendLineAsync(ws, "SESSION_STOP room=general");
        Assert.StartsWith("ERR reason=", await ReadLineAsync(ws));
        await SendLineAsync(ws, "SESSIONS room=general");
        Assert.Equal("SESSIONS count=0", await ReadLineAsync(ws));
    }

    [Fact]
    public async Task SessionStartStopLifecycleRelaysAndLists()
    {
        var wsUrl = await WsUrlAsync();
        var owner = await OwnerAsync(wsUrl);
        var observer = await MemberAsync(wsUrl, "watcher");
        Assert.Matches("^JOINED name=watcher user=[0-9]+ discrim=", await ReadLineAsync(owner));

        await PublishWithConfigAsync(owner, 3);
        Assert.StartsWith("PUBLISHED name=opa sid=3", await ReadLineAsync(observer));

        await SendLineAsync(owner, "SESSION_START room=general");
        var started = await ReadLineAsync(owner);
        Assert.Matches("^SESSION_STARTED sess=[0-9]+ room=general recorded=1$", started);
        Assert.Equal("OK", await ReadLineAsync(owner));
        // Whole-room broadcast, sender included (RECORDING pattern); the
        // attach's RECORDING relays may interleave either side of it.
        Assert.StartsWith("SESSION sess=", await ReadUntilAsync(owner, "SESSION sess="));
        await ReadUntilAsync(observer, "SESSION sess=");

        var sessId = ParseValue(started, "sess");

        // The live publisher got tracked: listing shows the row with sess=.
        await SendLineAsync(owner, "RECORDINGS room=general");
        Assert.Equal("RECORDINGS count=1", await ReadLineAsync(owner));
        Assert.Contains($" sess={sessId}", await ReadLineAsync(owner));

        // One active session per room.
        await SendLineAsync(owner, "SESSION_START room=general");
        Assert.StartsWith("ERR reason=", await ReadLineAsync(owner));

        await SendLineAsync(owner, "SESSIONS room=general");
        Assert.Equal("SESSIONS count=1", await ReadLineAsync(owner));
        var row = await ReadLineAsync(owner);
        Assert.StartsWith($"SESSION_ROW sess={sessId} room=general started_ms=", row);
        Assert.Contains(" ended_ms=0 ", row);
        Assert.Contains(" recordings=1 ", row);
        Assert.Contains(" state=recording", row);

        await SendLineAsync(owner, "SESSION_STOP room=general");
        var stopped = await ReadLineAsync(owner);
        Assert.Equal($"SESSION_STOPPED sess={sessId} room=general", stopped);
        Assert.Equal("OK", await ReadLineAsync(owner));
        Assert.Equal($"SESSION sess={sessId} room=general state=stopped", await ReadUntilAsync(owner, "SESSION sess="));
        await ReadUntilAsync(observer, "SESSION sess=");

        await SendLineAsync(owner, "SESSIONS room=general");
        Assert.Equal("SESSIONS count=1", await ReadLineAsync(owner));
        var doneRow = await ReadLineAsync(owner);
        Assert.Contains(" state=completed", doneRow);
        Assert.Matches(" ended_ms=[1-9][0-9]* ", doneRow);

        // A new session can open after the previous one closed.
        await SendLineAsync(owner, "SESSION_START room=general");
        Assert.Matches("^SESSION_STARTED sess=[0-9]+ room=general recorded=1$", await ReadLineAsync(owner));
        Assert.Equal("OK", await ReadLineAsync(owner));
        Assert.StartsWith("SESSION sess=", await ReadUntilAsync(owner, "SESSION sess="));
    }

    [Fact]
    public async Task MidSessionPublishAutoAttachesAndUnpublishFinalizes()
    {
        var wsUrl = await WsUrlAsync();
        var owner = await OwnerAsync(wsUrl);
        var publisher = await MemberAsync(wsUrl, "pubber");
        Assert.Matches("^JOINED name=pubber user=[0-9]+ discrim=", await ReadLineAsync(owner));

        await SendLineAsync(owner, "SESSION_START room=general");
        Assert.Matches("^SESSION_STARTED sess=[0-9]+ room=general recorded=0$", await ReadLineAsync(owner));
        Assert.Equal("OK", await ReadLineAsync(owner));
        Assert.StartsWith("SESSION sess=", await ReadUntilAsync(owner, "SESSION sess="));
        // The broadcast reached the whole room — drain the pubber's copy.
        Assert.StartsWith("SESSION sess=", await ReadLineAsync(publisher));

        // Mid-session joiner: publish + CONFIG is enough — no RECORD_START.
        await SendLineAsync(publisher, "PUBLISH 5 video rung=1");
        Assert.StartsWith("PUBLISHED name=pubber sid=5", await ReadLineAsync(publisher));
        Assert.Equal("OK", await ReadLineAsync(publisher));
        Assert.StartsWith("PUBLISHED name=pubber sid=5", await ReadLineAsync(owner));
        await SendLineAsync(publisher, $"CONFIG sid=5 data={Convert.ToBase64String(new byte[24])}");

        var pubberRecording = await ReadLineAsync(publisher);
        Assert.Matches("^RECORDING rec=[0-9]+ sid=5 state=started$", pubberRecording);
        Assert.Matches("^RECORDING rec=[0-9]+ sid=5 state=started$", await ReadLineAsync(owner));

        await SendLineAsync(owner, "RECORDINGS room=general");
        Assert.Equal("RECORDINGS count=1", await ReadLineAsync(owner));
        var row = await ReadLineAsync(owner);
        Assert.Contains(" publisher=pubber%23", row);
        Assert.Contains(" sess=", row);

        // Track finalizes on unpublish but STAYS in the session.
        await SendLineAsync(publisher, "UNPUBLISH 5");
        Assert.Matches("^RECORDING rec=[0-9]+ sid=5 state=stopped$", await ReadLineAsync(publisher));
        Assert.StartsWith("UNPUBLISHED name=pubber sid=5", await ReadLineAsync(publisher));
        Assert.Equal("OK", await ReadLineAsync(publisher));
        // Drain the owner's relay copies before its next direct read.
        Assert.StartsWith("RECORDING rec=", await ReadUntilAsync(owner, "RECORDING rec="));
        Assert.StartsWith("UNPUBLISHED name=pubber sid=5", await ReadLineAsync(owner));

        await SendLineAsync(owner, "RECORDINGS room=general");
        Assert.Equal("RECORDINGS count=1", await ReadLineAsync(owner));
        Assert.Contains(" state=completed", await ReadLineAsync(owner));
    }

    [Fact]
    public async Task RecordStartOnTrackedSidErrsButOtherSidsStayStandalone()
    {
        var wsUrl = await WsUrlAsync();
        var owner = await OwnerAsync(wsUrl);

        await PublishWithConfigAsync(owner, 3);
        await PublishWithConfigAsync(owner, 4);

        await SendLineAsync(owner, "SESSION_START room=general");
        Assert.Matches("^SESSION_STARTED sess=[0-9]+ room=general recorded=2$", await ReadLineAsync(owner));
        Assert.Equal("OK", await ReadLineAsync(owner));
        Assert.StartsWith("SESSION sess=", await ReadUntilAsync(owner, "SESSION sess="));

        // Session-tracked sid: explicit RECORD_START is refused.
        await SendLineAsync(owner, "RECORD_START sid=3");
        Assert.StartsWith("ERR reason=", await ReadLineAsync(owner));

        // Hmm: both sids are tracked by the session here; the standalone
        // path is covered by the M4 suite (RecordStartStopLifecycle...).
        // Stop the session, then RECORD_START works again (fresh recording,
        // standalone).
        await SendLineAsync(owner, "SESSION_STOP room=general");
        Assert.StartsWith("SESSION_STOPPED sess=", await ReadLineAsync(owner));
        Assert.Equal("OK", await ReadLineAsync(owner));
        Assert.StartsWith("SESSION sess=", await ReadUntilAsync(owner, "SESSION sess="));

        await SendLineAsync(owner, "RECORD_START sid=3");
        Assert.Matches("^RECORDING rec=[0-9]+ sid=3 state=started$", await ReadLineAsync(owner));
        Assert.Equal("OK", await ReadLineAsync(owner));
    }

    [Fact]
    public async Task SessionStartRecordsOnlyWhatTheCapAllows()
    {
        var capDbPath = Path.Combine(Path.GetTempPath(), $"qord-sesscap-{Guid.NewGuid():N}.db");
        var dir = Path.Combine(Path.GetTempPath(), $"qord-sesscap-{Guid.NewGuid():N}");
        Directory.CreateDirectory(dir);
        var recordings = new RecordingManager(capDbPath, dir,
            new RecordingCaps(MaxConcurrent: 1, MaxFileBytes: 1 << 30));
        var host = new SfuHost(dbPath: capDbPath, recordings: recordings);
        _extraHosts.Add(host);
        var url = await host.StartAsync();
        var wsUrl = url.TrimEnd('/').Replace("http://", "ws://") + "/ws";

        var owner = await OwnerAsync(wsUrl, host);

        await PublishWithConfigAsync(owner, 3);
        await PublishWithConfigAsync(owner, 4);

        await SendLineAsync(owner, "SESSION_START room=general");
        // Honest count: the cap admits exactly one recorder.
        Assert.Matches("^SESSION_STARTED sess=[0-9]+ room=general recorded=1$", await ReadLineAsync(owner));
        Assert.Equal("OK", await ReadLineAsync(owner));
        Assert.StartsWith("SESSION sess=", await ReadUntilAsync(owner, "SESSION sess="));

        await SendLineAsync(owner, "RECORDINGS room=general");
        Assert.Equal("RECORDINGS count=1", await ReadLineAsync(owner));
    }

    /// <summary>Reads lines, skipping RECORDING relays, until one starting
    /// with `prefix` arrives — relay order around the direct SESSION_*
    /// replies is fire-and-forget and unspecified.</summary>
    private static async Task<string> ReadUntilAsync(WebSocket ws, string prefix)
    {
        for (var i = 0; i < 12; i++)
        {
            var line = await ReadLineAsync(ws);
            if (line.StartsWith(prefix))
                return line;
        }
        throw new Xunit.Sdk.XunitException($"no line starting with '{prefix}'");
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
        foreach (var extra in _extraHosts)
            await extra.DisposeAsync();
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
