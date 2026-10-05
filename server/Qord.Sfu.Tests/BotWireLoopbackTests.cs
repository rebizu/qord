using System.Net.WebSockets;
using System.Text;
using Qord.Sfu;
using Xunit;

namespace Qord.Sfu.Tests;

// Bot wire surface (bot-api_20260924 phase 2): admin BOT_MINT/LIST/REVOKE
// verbs and the voice-only enforcement matrix. Pins the wire grammar the TS
// side mirrors in the golden transcript fixture:
//
//   BOT_MINT name=<n> room=<r>  -> BOT id= name= discrim= room= token= (once)
//   BOT_LIST                    -> BOTS count=N + BOT_ROW id= name= room=
//                                  created_ms= revoked=false|true
//   BOT_REVOKE id=<id>          -> OK (unknown/already-dead -> ERR)
//   All three are admin-gated: members get ERR, bots get ERR.
//
//   Voice-only enforcement (bots are ERRs, never session aborts): video
//   PUBLISH, a SECOND audio PUBLISH, MSG, SEARCH, RECORD_START refuse;
//   one live audio sid + receiving room life (chat, joins) works as normal.
public class BotWireLoopbackTests : IAsyncDisposable
{
    private readonly string _dbPath = Path.Combine(Path.GetTempPath(), $"qord-botwire-{Guid.NewGuid():N}.db");
    private readonly SfuHost _host;
    private readonly List<ClientWebSocket> _sockets = new();

    public BotWireLoopbackTests()
    {
        _host = new SfuHost(dbPath: _dbPath);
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
        for (int i = 0; i < count; i++)
            Assert.StartsWith("PRESENCE name=", await ReadLineAsync(ws));
        Assert.StartsWith("PUBS", await ReadLineAsync(ws));
        Assert.StartsWith("HISTORY_DONE room=", await ReadLineAsync(ws)); // burst terminator (history-pagination_20261005)
    }

    /// <summary>A bootstrap-claimed owner, joined into general.</summary>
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
        Assert.StartsWith("IDENT ", await ReadLineAsync(ws));
        await ConsumeBackfillAsync(ws);
        return ws;
    }

    /// <summary>A claimed, joined, session-authenticated plain member.</summary>
    private async Task<ClientWebSocket> MemberAsync(string wsUrl, string name = "member")
    {
        var invite = _host.MintToken("general");
        var ws = await ConnectAsync(wsUrl);
        await SendLineAsync(ws, $"CLAIM invite={invite} name={name} room=general");
        var session = ParseValue(await ReadLineAsync(ws), "session");
        await SendLineAsync(ws, "JOIN general");
        Assert.Equal("OK", await ReadLineAsync(ws));
        await SendLineAsync(ws, $"AUTH {session}");
        Assert.Equal("OK", await ReadLineAsync(ws));
        Assert.StartsWith("IDENT ", await ReadLineAsync(ws));
        await ConsumeBackfillAsync(ws);
        return ws;
    }

    /// <summary>Mints a bot over the wire (as the owner) and drives it
    /// through JOIN + AUTH, consuming OK, IDENT role=bot and the backfill.
    /// Returns (socket, bot id).</returns>
    private async Task<(ClientWebSocket Ws, long BotId)> BotAsync(string wsUrl, string name = "musicbot")
    {
        var owner = await OwnerAsync(wsUrl);
        await SendLineAsync(owner, $"BOT_MINT name={name} room=general");
        var minted = await ReadLineAsync(owner);
        Assert.StartsWith("BOT id=", minted);
        var botId = long.Parse(ParseValue(minted, "id"));
        owner.Dispose();
        _sockets.Remove(owner);

        var ws = await ConnectAsync(wsUrl);
        await SendLineAsync(ws, "JOIN general");
        Assert.Equal("OK", await ReadLineAsync(ws));
        await SendLineAsync(ws, $"AUTH {ParseValue(minted, "token")}");
        // The owner socket was disposed right before this join; its LEFT
        // relay may interleave ahead of the AUTH reply on this socket.
        var authOk = "";
        for (var i = 0; i < 5 && authOk.Length == 0; i++)
        {
            var line = await ReadLineAsync(ws);
            if (line == "OK")
                authOk = line;
        }
        Assert.Equal("OK", authOk);
        Assert.Matches($"^IDENT user={botId} name={name} discrim=[0-9]{{4}} role=bot$", await ReadLineAsync(ws));
        await ConsumeBackfillAsync(ws);
        return (ws, botId);
    }

    [Fact]
    public async Task OwnerMintsListsAndRevokesBotsOverTheWire()
    {
        var wsUrl = await WsUrlAsync();
        var owner = await OwnerAsync(wsUrl);

        await SendLineAsync(owner, "BOT_MINT name=musicbot room=general");
        var minted = await ReadLineAsync(owner);
        Assert.Matches("^BOT id=[0-9]+ name=musicbot discrim=[0-9]{4} room=general token=bot_.+$", minted);
        var token = ParseValue(minted, "token");
        var botId = ParseValue(minted, "id");

        await SendLineAsync(owner, "BOT_MINT name=secondbot room=general");
        var minted2 = await ReadLineAsync(owner);
        Assert.NotEqual(token, ParseValue(minted2, "token"));

        await SendLineAsync(owner, "BOT_LIST");
        Assert.Equal("BOTS count=2", await ReadLineAsync(owner));
        var listedRow1 = await ReadLineAsync(owner);
        Assert.StartsWith($"BOT_ROW id={botId} name=musicbot room=general created_ms=1", listedRow1);
        var listedRow2 = await ReadLineAsync(owner);
        Assert.StartsWith("BOT_ROW id=", listedRow2);
        Assert.Contains("name=secondbot room=general created_ms=", listedRow2);
        Assert.EndsWith(" revoked=false", listedRow2);

        await SendLineAsync(owner, $"BOT_REVOKE id={botId}");
        Assert.Equal("OK", await ReadLineAsync(owner));
        // Unknown / already-dead bots refuse.
        await SendLineAsync(owner, $"BOT_REVOKE id={botId}");
        Assert.StartsWith("ERR reason=", await ReadLineAsync(owner));
        await SendLineAsync(owner, "BOT_REVOKE id=99999");
        Assert.StartsWith("ERR reason=", await ReadLineAsync(owner));

        // Revocation is visible in the listing (flagged, not deleted).
        await SendLineAsync(owner, "BOT_LIST");
        Assert.Equal("BOTS count=2", await ReadLineAsync(owner));
        var deadRow = await ReadLineAsync(owner);
        Assert.Contains($"id={botId} name=musicbot", deadRow);
        Assert.EndsWith(" revoked=true", deadRow);
        var liveRow = await ReadLineAsync(owner);
        Assert.EndsWith(" revoked=false", liveRow);
        owner.Dispose();

        // The revoked bot's token no longer authenticates (fresh socket; the
        // owner's leave broadcast may interleave before the AUTH ERR).
        var dead = await ConnectAsync(wsUrl);
        await SendLineAsync(dead, "JOIN general");
        Assert.Equal("OK", await ReadLineAsync(dead));
        await SendLineAsync(dead, $"AUTH {token}");
        var deadErr = "";
        for (var i = 0; i < 4 && deadErr.Length == 0; i++)
        {
            var line = await ReadLineAsync(dead);
            if (line.StartsWith("ERR reason=", StringComparison.Ordinal))
                deadErr = line;
        }
        Assert.StartsWith("ERR reason=invalid%20token", deadErr);
    }

    [Fact]
    public async Task MembersAndBotsAreRefusedBotVerbs()
    {
        var wsUrl = await WsUrlAsync();

        var member = await MemberAsync(wsUrl);
        await SendLineAsync(member, "BOT_MINT name=x room=general");
        Assert.StartsWith("ERR reason=", await ReadLineAsync(member));
        await SendLineAsync(member, "BOT_LIST");
        Assert.StartsWith("ERR reason=", await ReadLineAsync(member));
        await SendLineAsync(member, "BOT_REVOKE id=1");
        Assert.StartsWith("ERR reason=", await ReadLineAsync(member));
        member.Dispose();

        // Bots are never admins: the same verbs refuse on a bot session.
        var (bot, _) = await BotAsync(wsUrl);
        await SendLineAsync(bot, "BOT_MINT name=y room=general");
        Assert.StartsWith("ERR reason=admin%20required", await ReadLineAsync(bot));
        await SendLineAsync(bot, "BOT_LIST");
        Assert.StartsWith("ERR reason=admin%20required", await ReadLineAsync(bot));
    }

    [Fact]
    public async Task BotPublishesOneAudioSidAndVoiceOnlyRefusalsAreErrs()
    {
        var wsUrl = await WsUrlAsync();
        var (bot, _) = await BotAsync(wsUrl);

        // One live audio sid: allowed (the room relay includes the sender,
        // PUBLISH pattern — PUBLISHED precedes OK).
        await SendLineAsync(bot, "PUBLISH 3 audio");
        Assert.Equal("PUBLISHED name=musicbot sid=3 media=audio", await ReadLineAsync(bot));
        Assert.Equal("OK", await ReadLineAsync(bot));

        // Second audio sid: refused while the first is live...
        await SendLineAsync(bot, "PUBLISH 4 audio");
        Assert.StartsWith("ERR reason=bots%20are%20voice-only", await ReadLineAsync(bot));
        // ...and video is refused outright.
        await SendLineAsync(bot, "PUBLISH 5 video rung=1");
        Assert.StartsWith("ERR reason=bots%20are%20voice-only", await ReadLineAsync(bot));

        // Chat, search, recording: refused, never session aborts.
        await SendLineAsync(bot, "MSG text=hi");
        Assert.StartsWith("ERR reason=bots%20are%20voice-only", await ReadLineAsync(bot));
        await SendLineAsync(bot, "SEARCH room=general q=hi");
        Assert.StartsWith("ERR reason=bots%20are%20voice-only", await ReadLineAsync(bot));
        await SendLineAsync(bot, "RECORD_START sid=3");
        Assert.StartsWith("ERR reason=bots%20are%20voice-only", await ReadLineAsync(bot));

        // The session survived every ERR: unpublish, then the audio slot
        // frees up and a new sid publishes.
        await SendLineAsync(bot, "UNPUBLISH 3");
        Assert.Equal("UNPUBLISHED name=musicbot sid=3 media=audio", await ReadLineAsync(bot));
        Assert.Equal("OK", await ReadLineAsync(bot));
        await SendLineAsync(bot, "PUBLISH 4 audio");
        Assert.Equal("PUBLISHED name=musicbot sid=4 media=audio", await ReadLineAsync(bot));
        Assert.Equal("OK", await ReadLineAsync(bot));
    }

    [Fact]
    public async Task BotReceivesRoomLifeNormallyAndAnnouncesBotFlag()
    {
        var wsUrl = await WsUrlAsync();
        var member = await MemberAsync(wsUrl, "alice");

        var (bot, _) = await BotAsync(wsUrl);

        // The bot's join announces bot=1 additively (identity rides JOINED).
        // Interleaved fire-and-forget relays on this socket: the owner's
        // JOINED/LEFT hand-off plus the bot's own placeholder dance (JOINED
        // anon → LEFT anon → JOINED musicbot bot=1).
        var botJoined = "";
        for (var i = 0; i < 6 && botJoined.Length == 0; i++)
        {
            var line = await ReadLineAsync(member);
            if (line.StartsWith("JOINED name=musicbot", StringComparison.Ordinal))
                botJoined = line;
        }
        Assert.Matches("^JOINED name=musicbot user=[0-9]+ discrim=[0-9]{4} bot=1$", botJoined);

        // Chat receive flows to the bot like any participant — bots are
        // voice-only senders, not exiles.
        await SendLineAsync(member, "MSG text=hello%20bot");
        var msg = await ReadLineAsync(bot);
        Assert.StartsWith("MSG from=alice ts=", msg);
        Assert.Contains(" text=hello%20bot", msg);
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
        }
        catch (IOException)
        {
        }
    }
}
