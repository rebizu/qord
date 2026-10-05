using System.Net.WebSockets;
using System.Text;
using Qord.Sfu;
using Qord.Sfu.Storage;
using Xunit;

namespace Qord.Sfu.Tests;

// Reactions loopback (reactions_20260929 phase 2). Pins:
//
//   REACT room= msg= emoji= → OK, then REACTED msg= user= name= emoji=
//     count= relayed to the room (actor included); re-react idempotent —
//     OK, NO second broadcast; UNREACT → UNREACTED with the decremented
//     count, unreacting a missing pair OK + silent.
//   Enforcement: anonymous sessions and bots are ERRs (reactions are
//     attributed, bots are voice-only); unauthenticated, foreign room,
//     unknown message and deleted-message reacts are ERRs — never aborts.
//   History replay: REACTIONS msg= emoji= count= names= rows follow the
//     MSG backfill on a fresh AUTH.
public class ReactionsLoopbackTests : IAsyncDisposable
{
    private readonly string _dbPath = Path.Combine(Path.GetTempPath(), $"qord-reactws-{Guid.NewGuid():N}.db");
    private readonly SfuHost _host;
    private readonly List<ClientWebSocket> _sockets = new();

    public ReactionsLoopbackTests()
    {
        _host = new SfuHost(dbPath: _dbPath);
    }

    private async Task<string> WsUrlAsync()
    {
        var url = await _host.StartAsync();
        return url.TrimEnd('/').Replace("http://", "ws://") + "/ws";
    }

    private (QordUser User, string Session) AccountFor(string name, string role, string room = "general")
    {
        var user = _host.Users.Create(name, role);
        _host.Users.AddMembership(user.Id, room);
        return (user, _host.Identity.Sessions.Issue(user.Id));
    }

    private async Task<ClientWebSocket> AuthedSocketAsync(string wsUrl, string session, string room = "general",
        string? name = null)
    {
        var ws = await ConnectAsync(wsUrl);
        await SendLineAsync(ws, name is null ? $"JOIN {room}" : $"JOIN {room} name={name}");
        Assert.Equal("OK", await ReadLineAsync(ws));
        await SendLineAsync(ws, $"AUTH {session}");
        while (!(await ReadLineAsync(ws)).StartsWith("PUBS"))
        {
        }
        await ReadLineAsync(ws); // HISTORY_DONE burst terminator (history-pagination_20261005)
        return ws;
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

    private const string ThumbUp = "%F0%9F%91%8D";

    /// <summary>Reads the next line, tolerating the room-noise classes that
    /// interleave with the lines these tests wait for: the identity-announce
    /// roster dance (LEFT/JOINED on every session AUTH) and chat relays
    /// (every member receives everyone's MSG). REACTED/UNREACTED are never
    /// skipped — they are what the assertions wait for.</summary>
    private static readonly string[] InterleaveNoise = { "JOINED name=", "LEFT name=", "MSG from=" };

    private static async Task<string> ReadEventLineAsync(WebSocket ws, int timeoutMs = 5000)
    {
        while (true)
        {
            var line = await ReadLineAsync(ws, timeoutMs);
            if (!InterleaveNoise.Any(line.StartsWith))
                return line;
        }
    }

    /// <summary>Posts via MSG on `sender` and returns the wire message id
    /// from the sender's own relay (additive id=, moderation-core).</summary>
    private static async Task<long> PostAsync(WebSocket sender, string text)
    {
        await SendLineAsync(sender, $"MSG text={Uri.EscapeDataString(text)}");
        while (true)
        {
            var line = await ReadLineAsync(sender);
            if (line.StartsWith("MSG ") && line.Contains($"text={Uri.EscapeDataString(text)}"))
            {
                var args = line.Split(' ').First(t => t.StartsWith("id="));
                return long.Parse(args[3..]);
            }
        }
    }

    [Fact]
    public async Task ReactRelaysTheAggregateAndReReactIsSilent()
    {
        var wsUrl = await WsUrlAsync();
        var rene = AccountFor("rene", UserRoles.Owner);
        var kim = AccountFor("kim", UserRoles.Member);
        var owner = await AuthedSocketAsync(wsUrl, rene.Session, name: "rene");
        var kimWs = await AuthedSocketAsync(wsUrl, kim.Session, name: "kim");

        var msgId = await PostAsync(kimWs, "react to me");

        await SendLineAsync(kimWs, $"REACT room=general msg={msgId} emoji={ThumbUp}");
        Assert.Equal("OK", await ReadLineAsync(kimWs));
        // The broadcast includes the actor — her own copy lands on her
        // socket right after the OK (RoomRelay excludes nobody).
        var ownCopy = await ReadEventLineAsync(kimWs);
        Assert.Matches($"^REACTED msg={msgId} user={kim.User.Id} name=kim emoji={ThumbUp} count=1$", ownCopy);
        var relay = await ReadEventLineAsync(owner);
        Assert.Matches($"^REACTED msg={msgId} user={kim.User.Id} name=kim emoji={ThumbUp} count=1$", relay);

        // Idempotent re-react: OK, but no second broadcast — the count did
        // not change, so the room is not re-told.
        await SendLineAsync(kimWs, $"REACT room=general msg={msgId} emoji={ThumbUp}");
        Assert.Equal("OK", await ReadLineAsync(kimWs));
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => ReadLineAsync(owner, timeoutMs: 700));
    }

    [Fact]
    public async Task SecondReactorLiftsTheCountAndUnreactLowersIt()
    {
        var wsUrl = await WsUrlAsync();
        var rene = AccountFor("rene", UserRoles.Owner);
        var kim = AccountFor("kim", UserRoles.Member);
        var owner = await AuthedSocketAsync(wsUrl, rene.Session, name: "rene");
        var kimWs = await AuthedSocketAsync(wsUrl, kim.Session, name: "kim");

        var msgId = await PostAsync(kimWs, "count me");
        await SendLineAsync(kimWs, $"REACT room=general msg={msgId} emoji={ThumbUp}");
        Assert.Equal("OK", await ReadLineAsync(kimWs));
        Assert.StartsWith("REACTED", await ReadEventLineAsync(kimWs)); // kim's own copy
        Assert.StartsWith("REACTED", await ReadEventLineAsync(owner)); // kim's relay

        await SendLineAsync(owner, $"REACT room=general msg={msgId} emoji={ThumbUp}");
        Assert.Equal("OK", await ReadEventLineAsync(owner));
        Assert.StartsWith("REACTED", await ReadEventLineAsync(owner)); // owner's own copy
        var lifted = await ReadEventLineAsync(kimWs);
        Assert.Matches($"^REACTED msg={msgId} user={rene.User.Id} name=rene emoji={ThumbUp} count=2$", lifted);

        await SendLineAsync(owner, $"UNREACT room=general msg={msgId} emoji={ThumbUp}");
        Assert.Equal("OK", await ReadEventLineAsync(owner));
        Assert.StartsWith("UNREACTED", await ReadEventLineAsync(owner)); // owner's own copy
        var lowered = await ReadEventLineAsync(kimWs);
        Assert.Matches($"^UNREACTED msg={msgId} user={rene.User.Id} name=rene emoji={ThumbUp} count=1$", lowered);

        // Unreacting a pair that isn't there: OK, silent.
        await SendLineAsync(owner, $"UNREACT room=general msg={msgId} emoji={ThumbUp}");
        Assert.Equal("OK", await ReadLineAsync(owner));
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => ReadLineAsync(kimWs, timeoutMs: 700));
    }

    [Fact]
    public async Task HistoryReplayCarriesTheAggregates()
    {
        var wsUrl = await WsUrlAsync();
        var rene = AccountFor("rene", UserRoles.Owner);
        var owner = await AuthedSocketAsync(wsUrl, rene.Session, name: "rene");
        var msgId = await PostAsync(owner, "reacted before reload");
        await SendLineAsync(owner, $"REACT room=general msg={msgId} emoji={ThumbUp}");
        Assert.Equal("OK", await ReadLineAsync(owner));

        // A fresh session for the same account replays history: MSG rows,
        // then the REACTIONS aggregate rows (bounded names, escaped csv).
        var again = await AuthedSocketAsync(wsUrl, rene.Session, name: "rene");
        var sawReactions = false;
        while (!sawReactions)
        {
            var line = await ReadLineAsync(again);
            if (line.StartsWith("REACTIONS "))
            {
                sawReactions = true;
                Assert.Matches($"^REACTIONS msg={msgId} emoji={ThumbUp} count=1 names=rene$", line);
            }
        }
    }

    [Fact]
    public async Task EnforcementMatrixRefusesWithoutAborting()
    {
        var wsUrl = await WsUrlAsync();
        var rene = AccountFor("rene", UserRoles.Owner);
        var kim = AccountFor("kim", UserRoles.Member);
        var legacy = _host.MintToken("general");
        var owner = await AuthedSocketAsync(wsUrl, rene.Session, name: "rene");
        var kimWs = await AuthedSocketAsync(wsUrl, kim.Session, name: "kim");
        var msgId = await PostAsync(kimWs, "guarded");

        // Anonymous session (JOIN + legacy tok_): refused, attributed only.
        var anon = await ConnectAsync(wsUrl);
        await SendLineAsync(anon, "JOIN general name=anon1");
        Assert.Equal("OK", await ReadLineAsync(anon));
        await SendLineAsync(anon, $"AUTH {legacy}");
        Assert.Equal("OK", await ReadLineAsync(anon)); // legacy bare OK, no IDENT
        while (!(await ReadLineAsync(anon)).StartsWith("PUBS"))
        {
        }
        while (!(await ReadLineAsync(anon)).StartsWith("HISTORY_DONE room="))
        {
        } // burst terminator (history-pagination_20261005) — history lines ride between
        await SendLineAsync(anon, $"REACT room=general msg={msgId} emoji={ThumbUp}");
        Assert.StartsWith("ERR reason=", await ReadEventLineAsync(anon));

        // Bot: voice-only enforcement (RequireNotBot), never an abort.
        var (_, botToken) = _host.Bots.Mint("reactbot", "general");
        var bot = await ConnectAsync(wsUrl);
        await SendLineAsync(bot, "JOIN general");
        Assert.Equal("OK", await ReadLineAsync(bot));
        await SendLineAsync(bot, $"AUTH {botToken}");
        while (!(await ReadLineAsync(bot)).StartsWith("PUBS"))
        {
        }
        while (!(await ReadLineAsync(bot)).StartsWith("HISTORY_DONE room="))
        {
        } // burst terminator (history-pagination_20261005) — history lines ride between
        await SendLineAsync(bot, $"REACT room=general msg={msgId} emoji={ThumbUp}");
        var botErr = await ReadEventLineAsync(bot);
        Assert.StartsWith("ERR reason=", botErr);
        Assert.Contains("voice", botErr);

        // Unauthenticated socket: refused.
        var bare = await ConnectAsync(wsUrl);
        await SendLineAsync(bare, "JOIN general");
        Assert.Equal("OK", await ReadLineAsync(bare));
        await SendLineAsync(bare, $"REACT room=general msg={msgId} emoji={ThumbUp}");
        Assert.StartsWith("ERR reason=", await ReadLineAsync(bare));

        // Foreign room: the message exists but lives elsewhere. Room noise
        // (joins broadcast to everyone) interleaves — tolerant reads.
        await SendLineAsync(kimWs, $"REACT room=gaming msg={msgId} emoji={ThumbUp}");
        Assert.StartsWith("ERR reason=", await ReadEventLineAsync(kimWs));

        // Unknown message.
        await SendLineAsync(kimWs, $"REACT room=general msg=99999 emoji={ThumbUp}");
        Assert.StartsWith("ERR reason=", await ReadEventLineAsync(kimWs));

        // Deleted message: the author's MSGDEL clears the row (cascade) and
        // further reacts are refused.
        await SendLineAsync(kimWs, $"MSGDEL msg={msgId}");
        Assert.Equal("OK", await ReadLineAsync(kimWs));
        while (!(await ReadLineAsync(kimWs)).StartsWith("MSGDEL "))
        {
        }
        await SendLineAsync(kimWs, $"REACT room=general msg={msgId} emoji={ThumbUp}");
        Assert.StartsWith("ERR reason=", await ReadEventLineAsync(kimWs));

        // Every refusal above answered ERR — all sockets still speak.
        await SendLineAsync(kimWs, "SETTINGS room=general");
        var settings = await ReadLineAsync(kimWs);
        Assert.StartsWith("SETTINGS room=general", settings);
    }

    public async ValueTask DisposeAsync()
    {
        foreach (var ws in _sockets)
        {
            try
            {
                await ws.CloseAsync(System.Net.WebSockets.WebSocketCloseStatus.NormalClosure, "test", CancellationToken.None);
            }
            catch (WebSocketException)
            {
            }
        }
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
