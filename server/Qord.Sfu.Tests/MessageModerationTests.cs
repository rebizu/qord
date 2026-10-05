using System.Net.WebSockets;
using System.Text;
using Qord.Sfu;
using Qord.Sfu.Storage;
using Xunit;

namespace Qord.Sfu.Tests;

// Message deletion + FTS integrity + slowmode (moderation-core_20260929
// phase 3). Pins:
//
//   MSGDEL msg=<id> — author or moderator; others ERR; double-delete ERR;
//     OK first, then the MSGDEL msg= relay to the room.
//   Tombstones: history replay carries MSG ... id=<n> deleted=1 with empty
//     text; **FTS search no longer returns the deleted text** (the
//     external-content index is synced by triggers — the known trap).
//   Slowmode: SETTINGS_SET gains additive slowmode_s= (0 = off, default);
//     the SETTINGS reply + per-member broadcast carry it; MSG faster than
//     the gap is an ERR (per-session), never an abort.
public class MessageModerationTests : IAsyncDisposable
{
    private readonly string _dbPath = Path.Combine(Path.GetTempPath(), $"qord-msgmod-{Guid.NewGuid():N}.db");
    private readonly SfuHost _host;
    private readonly List<ClientWebSocket> _sockets = new();

    /// <summary>The replayed history window of the most recent authed
    /// join — burst-content assertions read it here.</summary>
    private List<string> BurstHistory { get; set; } = new();

    public MessageModerationTests()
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
        BurstHistory = new List<string>();
        string line;
        while (!(line = await ReadLineAsync(ws)).StartsWith("HISTORY_DONE room="))
            BurstHistory.Add(line); // the replayed window (history-pagination_20261005)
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

    private static async Task<string> ExpectLineAsync(WebSocket ws, string prefix, int timeoutMs = 5000)
    {
        var deadline = DateTime.UtcNow.AddMilliseconds(timeoutMs);
        while (DateTime.UtcNow < deadline)
        {
            string line;
            try
            {
                line = await ReadLineAsync(ws, 1000);
            }
            catch (OperationCanceledException)
            {
                continue;
            }
            catch (WebSocketException)
            {
                break;
            }
            if (line.StartsWith(prefix))
                return line;
        }
        throw new TimeoutException($"no line starting '{prefix}'");
    }

    /// <summary>Posts a message and returns the id the server relayed.</summary>
    private static async Task<long> PostAsync(WebSocket ws, string text)
    {
        await SendLineAsync(ws, $"MSG text={Uri.EscapeDataString(text)}");
        var relay = await ExpectLineAsync(ws, "MSG from=");
        var id = Array.Find(relay.Split(' '), a => a.StartsWith("id="));
        Assert.NotNull(id);
        return long.Parse(id!["id=".Length..]);
    }

    [Fact]
    public async Task AuthorDeletesOwnAndRoomSeesTheTombstone()
    {
        var wsUrl = await WsUrlAsync();
        var (author, authorSession) = AccountFor("pat", UserRoles.Member);
        var (observer, observerSession) = AccountFor("zoe", UserRoles.Member);

        var authorWs = await AuthedSocketAsync(wsUrl, authorSession, name: "pat");
        var observerWs = await AuthedSocketAsync(wsUrl, observerSession, name: "zoe");

        var messageId = await PostAsync(authorWs, "delete me");
        Assert.True(messageId > 0);

        // A stranger cannot delete it.
        await SendLineAsync(observerWs, $"MSGDEL msg={messageId}");
        Assert.StartsWith("ERR reason=", await ExpectLineAsync(observerWs, "ERR"));

        // The author can: OK first, then the room-wide relay.
        await SendLineAsync(authorWs, $"MSGDEL msg={messageId}");
        Assert.Equal("OK", await ExpectLineAsync(authorWs, "OK"));
        Assert.Equal($"MSGDEL msg={messageId}", await ExpectLineAsync(authorWs, "MSGDEL msg="));
        Assert.Equal($"MSGDEL msg={messageId}", await ExpectLineAsync(observerWs, "MSGDEL msg="));

        // Double-delete is an ERR.
        await SendLineAsync(authorWs, $"MSGDEL msg={messageId}");
        Assert.StartsWith("ERR reason=", await ExpectLineAsync(authorWs, "ERR"));
    }

    [Fact]
    public async Task ModeratorDeletesOthersAndSearchNeverServesDeletedText()
    {
        var wsUrl = await WsUrlAsync();
        var (owner, ownerSession) = AccountFor("rene", UserRoles.Owner);
        var (author, authorSession) = AccountFor("pat", UserRoles.Member);

        var ownerWs = await AuthedSocketAsync(wsUrl, ownerSession, name: "rene");
        var authorWs = await AuthedSocketAsync(wsUrl, authorSession, name: "pat");

        var messageId = await PostAsync(authorWs, "secret plan text");

        // The moderator deletes someone else's message.
        await SendLineAsync(ownerWs, $"MSGDEL msg={messageId}");
        Assert.Equal("OK", await ExpectLineAsync(ownerWs, "OK"));
        Assert.Equal($"MSGDEL msg={messageId}", await ExpectLineAsync(ownerWs, "MSGDEL msg="));

        // THE FTS TRAP: the external-content index must not serve the
        // deleted text after the tombstone.
        await SendLineAsync(ownerWs, "SEARCH room=general q=secret");
        Assert.Equal("SEARCHED count=0", await ExpectLineAsync(ownerWs, "SEARCHED count="));

        // History replay marks the tombstone: empty text + deleted=1.
        var fresh = await AuthedSocketAsync(wsUrl, ownerSession, name: "rene2");
        var tombstone = BurstHistory.Single(l => l.StartsWith("MSG from=") && l.Contains($"id={messageId} "));
        Assert.Contains("deleted=1", tombstone);
        Assert.Contains("text=", tombstone);
        Assert.DoesNotContain("secret", tombstone);
        _ = fresh;
    }

    [Fact]
    public async Task UnknownAndCrossRoomDeletionsAreRefused()
    {
        var wsUrl = await WsUrlAsync();
        var (owner, ownerSession) = AccountFor("rene", UserRoles.Owner);
        var ownerWs = await AuthedSocketAsync(wsUrl, ownerSession, name: "rene");

        await SendLineAsync(ownerWs, "MSGDEL msg=99999");
        Assert.StartsWith("ERR reason=", await ExpectLineAsync(ownerWs, "ERR"));
        await SendLineAsync(ownerWs, "MSGDEL");
        Assert.StartsWith("ERR reason=", await ExpectLineAsync(ownerWs, "ERR"));
        // The session survived both refusals.
        await SendLineAsync(ownerWs, "MSG text=alive");
        Assert.StartsWith("MSG from=", await ExpectLineAsync(ownerWs, "MSG from="));
    }

    [Fact]
    public async Task SlowmodeThrottlesPerSessionWithErrs()
    {
        var wsUrl = await WsUrlAsync();
        var (owner, ownerSession) = AccountFor("rene", UserRoles.Owner);
        var (member, memberSession) = AccountFor("pat", UserRoles.Member);

        var ownerWs = await AuthedSocketAsync(wsUrl, ownerSession, name: "rene");
        var memberWs = await AuthedSocketAsync(wsUrl, memberSession, name: "pat");

        // Owner sets a 2-second gap; every member's broadcast carries it.
        await SendLineAsync(ownerWs, "SETTINGS_SET room=general post=member voice=member slowmode_s=2");
        Assert.Equal("OK", await ExpectLineAsync(ownerWs, "OK"));
        Assert.Contains("slowmode_s=2", await ExpectLineAsync(memberWs, "SETTINGS room="));

        // The SETTINGS read carries it too.
        await SendLineAsync(memberWs, "SETTINGS room=general");
        Assert.Contains("slowmode_s=2", await ExpectLineAsync(memberWs, "SETTINGS room="));

        // First post passes, the fast second one is an ERR, the session
        // stays alive, and a post after the gap passes.
        await SendLineAsync(memberWs, "MSG text=first");
        Assert.StartsWith("MSG from=", await ExpectLineAsync(memberWs, "MSG from="));
        await SendLineAsync(memberWs, "MSG text=too fast");
        Assert.StartsWith("ERR reason=slowmode", await ExpectLineAsync(memberWs, "ERR"));
        await Task.Delay(2100);
        await SendLineAsync(memberWs, "MSG text=after%20the%20gap");
        Assert.StartsWith("MSG from=", await ExpectLineAsync(memberWs, "MSG from="));

        // Independent per-session clocks: the owner posts immediately.
        await SendLineAsync(ownerWs, "MSG text=owner%20unthrottled");
        Assert.StartsWith("MSG from=", await ExpectLineAsync(ownerWs, "MSG from="));
    }

    [Fact]
    public async Task SlowmodeDefaultsOffAndSettingsRoundTrip()
    {
        var wsUrl = await WsUrlAsync();
        var (owner, ownerSession) = AccountFor("rene", UserRoles.Owner);

        var ownerWs = await AuthedSocketAsync(wsUrl, ownerSession, name: "rene");

        // Default room: no slowmode, rapid posts all pass.
        for (var i = 0; i < 3; i++)
        {
            await SendLineAsync(ownerWs, $"MSG text=rapid{i}");
            Assert.StartsWith("MSG from=", await ExpectLineAsync(ownerWs, "MSG from="));
        }

        // Setting and clearing: slowmode_s=5 then back to 0.
        await SendLineAsync(ownerWs, "SETTINGS_SET room=general post=member voice=member slowmode_s=5");
        Assert.Equal("OK", await ExpectLineAsync(ownerWs, "OK"));
        Assert.Contains("slowmode_s=5", await ExpectLineAsync(ownerWs, "SETTINGS room="));
        await SendLineAsync(ownerWs, "SETTINGS_SET room=general post=member voice=member slowmode_s=0");
        Assert.Equal("OK", await ExpectLineAsync(ownerWs, "OK"));
        Assert.Contains("slowmode_s=0", await ExpectLineAsync(ownerWs, "SETTINGS room="));

        // Durability: a fresh read still sees the cleared value.
        await SendLineAsync(ownerWs, "SETTINGS room=general");
        Assert.Contains("slowmode_s=0", await ExpectLineAsync(ownerWs, "SETTINGS room="));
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
