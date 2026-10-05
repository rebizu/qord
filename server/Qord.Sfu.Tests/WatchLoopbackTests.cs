using System.Net.WebSockets;
using System.Text;
using Qord.Sfu;
using Qord.Sfu.Recordings;
using Qord.Sfu.Storage;
using Xunit;

namespace Qord.Sfu.Tests;

// Watch-together wire loopback (watch-together_20260924 phase 1): the
// presenter matrix over real sockets. WATCH_START/TS/STOP/TAKE are
// room-scoped control lines; the presenter is locked (handover is
// explicit); the session ends when the presenter disconnects; late
// joiners get the live session in their AUTH backfill.
public class WatchLoopbackTests : IAsyncDisposable
{
    private readonly string _dbPath = Path.Combine(Path.GetTempPath(), $"qord-watch-{Guid.NewGuid():N}.db");
    private readonly string _recordingsDir = Path.Combine(Path.GetTempPath(), $"qord-watch-{Guid.NewGuid():N}");
    private readonly SfuHost _host;
    private readonly List<ClientWebSocket> _sockets = new();

    public WatchLoopbackTests()
    {
        Directory.CreateDirectory(_recordingsDir);
        var recordings = new RecordingManager(_dbPath, _recordingsDir, RecordingCaps.Defaults);
        _host = new SfuHost(dbPath: _dbPath, recordings: recordings);
    }

    private long SeedRecording(string room)
    {
        var store = new SqliteRecordingStore(_dbPath);
        return store.Insert(room, sid: 3, publisher: 1, filePath: "/tmp/unused.qov", startedMs: 1000).Id;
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
            Assert.NotEqual(WebSocketMessageType.Close, result.MessageType);
            var text = Encoding.UTF8.GetString(buffer, 0, result.Count);
            if (text.EndsWith('\n')) text = text[..^1];
            if (text.Length > 0) return text;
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

    private async Task<ClientWebSocket> OwnerAsync(string wsUrl, string name = "opa")
    {
        var boot = _host.EnsureBootstrapToken();
        Assert.NotNull(boot);
        var ws = await ConnectAsync(wsUrl);
        await SendLineAsync(ws, $"CLAIM invite={boot} name={name} room=general");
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

    [Fact]
    public async Task WatchStartValidationAndLifecycle()
    {
        var wsUrl = await WsUrlAsync();
        var recId = SeedRecording("general");
        var owner = await OwnerAsync(wsUrl);
        var watcher = await MemberAsync(wsUrl, "watcher");
        Assert.Matches("^JOINED name=watcher user=[0-9]+ discrim=", await ReadLineAsync(owner));

        // A foreign room's recording cannot be watched from here.
        await SendLineAsync(owner, "WATCH_START rec=999");
        Assert.StartsWith("ERR reason=", await ReadLineAsync(owner));

        await SendLineAsync(owner, $"WATCH_START rec={recId}");
        var line = await ReadLineAsync(owner);
        // Direct reply? No — the WATCH broadcast is the reply (RECORDING
        // pattern), then OK.
        Assert.Matches($"^WATCH rec={recId} pos=0 state=paused by=opa%23[0-9]+ at=[0-9]+$", line);
        Assert.Equal("OK", await ReadLineAsync(owner));
        Assert.StartsWith("WATCH rec=", await ReadLineAsync(watcher));

        // Double start errs while a session is live.
        await SendLineAsync(owner, $"WATCH_START rec={recId}");
        Assert.StartsWith("ERR reason=", await ReadLineAsync(owner));

        // Presenter TS relays with a server at= stamp.
        await SendLineAsync(owner, "WATCH_TS pos=5000 state=playing");
        Assert.Matches($"^WATCH rec={recId} pos=5000 state=playing by=opa%23[0-9]+ at=[0-9]+$", await ReadLineAsync(owner));
        Assert.StartsWith("WATCH rec=", await ReadLineAsync(watcher));

        // Non-presenter TS/STOP/TAKE err without killing the session.
        await SendLineAsync(watcher, "WATCH_TS pos=9000 state=paused");
        Assert.StartsWith("ERR reason=", await ReadLineAsync(watcher));
        await SendLineAsync(watcher, "WATCH_STOP");
        Assert.StartsWith("ERR reason=", await ReadLineAsync(watcher));
        await SendLineAsync(watcher, $"WATCH_TAKE to=watcher");
        Assert.StartsWith("ERR reason=", await ReadLineAsync(watcher));

        // Handover: presenter gives control to the watcher by room name.
        await SendLineAsync(owner, "WATCH_TAKE to=watcher");
        Assert.StartsWith("WATCH_TAKEN by=watcher%23", await ReadLineAsync(owner));
        Assert.Equal("OK", await ReadLineAsync(owner));
        Assert.StartsWith("WATCH_TAKEN by=watcher%23", await ReadLineAsync(watcher));

        // The old presenter lost control; the new presenter relays.
        await SendLineAsync(owner, "WATCH_TS pos=7000 state=playing");
        Assert.StartsWith("ERR reason=", await ReadLineAsync(owner));
        await SendLineAsync(watcher, "WATCH_TS pos=7000 state=paused");
        Assert.StartsWith("WATCH rec=", await ReadLineAsync(watcher));
        Assert.StartsWith("WATCH rec=", await ReadLineAsync(owner));

        // Stop ends the session; a new one can open.
        await SendLineAsync(watcher, "WATCH_STOP");
        Assert.Matches($"^WATCH_STOP rec={recId}$", await ReadLineAsync(watcher));
        Assert.Equal("OK", await ReadLineAsync(watcher));
        Assert.StartsWith("WATCH_STOP rec=", await ReadLineAsync(owner));

        await SendLineAsync(watcher, $"WATCH_START rec={recId}");
        Assert.StartsWith("WATCH rec=", await ReadLineAsync(watcher));
        Assert.Equal("OK", await ReadLineAsync(watcher));
    }

    [Fact]
    public async Task BackfillCarriesLiveWatchSession()
    {
        var wsUrl = await WsUrlAsync();
        var recId = SeedRecording("general");
        var owner = await OwnerAsync(wsUrl);

        await SendLineAsync(owner, $"WATCH_START rec={recId}");
        Assert.StartsWith("WATCH rec=", await ReadLineAsync(owner));
        Assert.Equal("OK", await ReadLineAsync(owner));

        // A member joining AFTER the session started gets it in backfill:
        // MEMBERS, PRESENCE×N, PUBS, then the WATCH line.
        var invite = _host.Invites.Mint("general", maxUses: 5);
        var ws = await ConnectAsync(wsUrl);
        await SendLineAsync(ws, $"CLAIM invite={invite} name=latecomer room=general");
        var session = ParseValue(await ReadLineAsync(ws), "session");
        await SendLineAsync(ws, "JOIN general");
        Assert.Equal("OK", await ReadLineAsync(ws));
        await SendLineAsync(ws, $"AUTH {session}");
        Assert.Equal("OK", await ReadLineAsync(ws));
        Assert.StartsWith("IDENT", await ReadLineAsync(ws));
        var members = await ReadLineAsync(ws);
        Assert.StartsWith("MEMBERS names=", members);
        var count = Uri.UnescapeDataString(members["MEMBERS names=".Length..]).Split(',').Length;
        for (var i = 0; i < count; i++)
            Assert.StartsWith("PRESENCE name=", await ReadLineAsync(ws));
        Assert.StartsWith("PUBS", await ReadLineAsync(ws));
        Assert.Matches($"^WATCH rec={recId} pos=0 state=paused by=opa%23[0-9]+ at=[0-9]+$", await ReadLineAsync(ws));
        Assert.StartsWith("HISTORY_DONE room=", await ReadLineAsync(ws)); // burst terminator (history-pagination_20261005)
    }

    [Fact]
    public async Task PresenterDisconnectEndsTheSession()
    {
        var wsUrl = await WsUrlAsync();
        var recId = SeedRecording("general");
        var owner = await OwnerAsync(wsUrl);
        var watcher = await MemberAsync(wsUrl, "watcher");
        Assert.Matches("^JOINED name=watcher", await ReadLineAsync(owner));

        await SendLineAsync(owner, $"WATCH_START rec={recId}");
        Assert.StartsWith("WATCH rec=", await ReadLineAsync(owner));
        Assert.Equal("OK", await ReadLineAsync(owner));
        Assert.StartsWith("WATCH rec=", await ReadLineAsync(watcher));

        // Presenter vanishes (abrupt close): the room learns the watch ended.
        owner.Abort();
        var buffer = new byte[16 * 1024];
        using var cts = new CancellationTokenSource(TimeSpan.FromSeconds(10));
        while (true)
        {
            var result = await watcher.ReceiveAsync(new ArraySegment<byte>(buffer), cts.Token);
            Assert.NotEqual(WebSocketMessageType.Close, result.MessageType);
            var text = Encoding.UTF8.GetString(buffer, 0, result.Count).TrimEnd('\n');
            if (text.StartsWith("WATCH_STOP")) { Assert.Matches($"^WATCH_STOP rec={recId}$", text); break; }
            if (text.StartsWith("LEFT name=opa")) continue; // leave relay trails
        }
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
