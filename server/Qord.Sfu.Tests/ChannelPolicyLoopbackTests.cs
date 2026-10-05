using System.Net.WebSockets;
using System.Text;
using Xunit;
using Qord.Sfu;
using Qord.Sfu.Storage;

namespace Qord.Sfu.Tests;

// Channel entry policy + discovery (moderation-completion_20260930
// Phase 3): allow_anonymous (default ON = today's behavior) locks a
// channel against name-only JOINs; discoverable channels are listed to
// UNAUTHENTICATED connections (browse before sign-in).
public class ChannelPolicyLoopbackTests : IAsyncDisposable
{
    private readonly SfuHost _host = new();
    private readonly List<ClientWebSocket> _sockets = new();

    private async Task<string> WsUrlAsync()
    {
        var url = await _host.StartAsync();
        return url.TrimEnd('/').Replace("http://", "ws://") + "/ws";
    }

    [Fact]
    public async Task LockedChannelRefusesAnonymousJoinButAllowsClaimedMembers()
    {
        var wsUrl = await WsUrlAsync();
        var (adminUser, adminSession) = MakeAccount("boss", UserRoles.Owner);
        var admin = await AuthedAsync(wsUrl, "boss", adminSession);
        await SendLineAsync(admin, "CHANNEL_CREATE name=private-club kind=text");
        await ExpectLineAsync(admin, "OK");
        await SendLineAsync(admin, "CHANNEL_UPDATE name=private-club anonymous=0");
        await ExpectLineAsync(admin, "OK");

        // Name-only connection: refused (signed out).
        var anon = await ConnectAsync(wsUrl);
        await SendLineAsync(anon, "JOIN private-club name=sneak");
        Assert.Equal("ERR reason=sign%20in%20to%20join%20this%20channel", await ReadLineAsync(anon));

        // A claimed member presents their session token inline: the lock
        // checks standing membership at JOIN (nothing is authenticated at
        // JOIN time — AUTH rides post-JOIN).
        var clubber = MakeAccount("clubber", UserRoles.Member, room: "private-club");
        var ws = await ConnectAsync(wsUrl);
        await SendLineAsync(ws, $"JOIN private-club name=clubber token={clubber.session}");
        Assert.Equal("OK", await ReadLineAsync(ws));
        await SendLineAsync(ws, $"AUTH {clubber.session}");
        Assert.Equal("OK", await ReadLineAsync(ws));

        // The lock survives as a row flag: admins see it on the listing.
        await SendLineAsync(admin, "CHANNELS");
        var row = await ExpectLineAsync(admin, "CHANNEL_ROW name=private-club");
        Assert.Contains("anon=0", row);
    }

    [Fact]
    public async Task UnauthenticatedConnectionsBrowseDiscoverableChannels()
    {
        var wsUrl = await WsUrlAsync();
        var (adminUser, adminSession) = MakeAccount("boss", UserRoles.Owner);
        var admin = await AuthedAsync(wsUrl, "boss", adminSession);
        await SendLineAsync(admin, "CHANNEL_CREATE name=open-house kind=text topic=come%20on%20in");
        await ExpectLineAsync(admin, "OK");
        await SendLineAsync(admin, "CHANNEL_UPDATE name=open-house discoverable=1");
        await ExpectLineAsync(admin, "OK");

        // Unauthenticated visitor: discoverable channels ONLY — not general,
        // not Lounge, not non-discoverable rows.
        var visitor = await ConnectAsync(wsUrl);
        await SendLineAsync(visitor, "CHANNELS");
        Assert.Equal("CHANNELS count=1", await ReadLineAsync(visitor));
        var row = await ReadLineAsync(visitor);
        Assert.StartsWith("CHANNEL_ROW name=open-house", row);
        Assert.Contains("disc=1", row);

        // And they can join it anonymously (allow_anonymous defaults on).
        await SendLineAsync(visitor, "JOIN open-house name=curious");
        Assert.Equal("OK", await ReadLineAsync(visitor));
    }

    [Fact]
    public async Task AuthenticatedListingUnchangedByDiscoveryFlags()
    {
        var wsUrl = await WsUrlAsync();
        var (adminUser, adminSession) = MakeAccount("boss", UserRoles.Owner);
        var admin = await AuthedAsync(wsUrl, "boss", adminSession);
        await SendLineAsync(admin, "CHANNEL_CREATE name=secret kind=text");
        await ExpectLineAsync(admin, "OK");

        // Authenticated member sees non-discoverable channels as before.
        var alice = MakeAccount("alice", UserRoles.Member);
        var memberWs = await AuthedAsync(wsUrl, "alice", alice.session);
        await SendLineAsync(memberWs, "CHANNELS");
        var header = await ExpectLineAsync(memberWs, "CHANNELS count=");
        Assert.Equal("CHANNELS count=3", header); // general + Lounge + secret
    }

    private (QordUser user, string session) MakeAccount(string name, string role, string room = "general")
    {
        var user = _host.Identity.Users.Create(name, role);
        _host.Identity.Users.AddMembership(user.Id, room);
        return (user, _host.Identity.Sessions.Issue(user.Id));
    }

    private async Task<ClientWebSocket> AuthedAsync(string wsUrl, string name, string session, string room = "general")
    {
        var ws = new ClientWebSocket();
        await ws.ConnectAsync(new Uri(wsUrl), CancellationToken.None);
        _sockets.Add(ws);
        await SendLineAsync(ws, $"JOIN {room} name={name}");
        Assert.Equal("OK", await ReadLineAsync(ws));
        await SendLineAsync(ws, $"AUTH {session}");
        Assert.Equal("OK", await ReadLineAsync(ws));
        Assert.StartsWith("IDENT user=", await ReadLineAsync(ws));
        await ConsumeBackfillAsync(ws);
        return ws;
    }

    private async Task<ClientWebSocket> ConnectAsync(string wsUrl)
    {
        var ws = new ClientWebSocket();
        await ws.ConnectAsync(new Uri(wsUrl), CancellationToken.None);
        _sockets.Add(ws);
        return ws;
    }

    private static async Task<string> ExpectLineAsync(WebSocket ws, string prefix, int timeoutMs = 5000)
    {
        var deadline = DateTime.UtcNow.AddMilliseconds(timeoutMs);
        while (true)
        {
            var remaining = (int)Math.Max(1, (deadline - DateTime.UtcNow).TotalMilliseconds);
            string line;
            try
            {
                line = await ReadLineAsync(ws, remaining);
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

    public async ValueTask DisposeAsync()
    {
        foreach (var ws in _sockets)
            ws.Dispose();
        await _host.DisposeAsync();
    }
}
