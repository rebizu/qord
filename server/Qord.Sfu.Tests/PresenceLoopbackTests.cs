using System.Net.WebSockets;
using System.Text;
using Xunit;
using Qord.Sfu;

namespace Qord.Sfu.Tests;

// Presence contract for M1: after AUTH OK a joiner receives
//   MEMBERS names=<escaped,list>        (every current member, self included)
//   PRESENCE name=… muted=… deafened=…  (exactly one per MEMBERS entry)
// before the chat history replay. Live PRESENCE / SPEAKING lines relay to the
// whole room (sender included — clients render server state only).
public class PresenceLoopbackTests : IAsyncDisposable
{
    private readonly SfuHost _host = new();
    private readonly List<ClientWebSocket> _sockets = new();

    private async Task<string> StartHostAsync()
    {
        var url = await _host.StartAsync();
        return url.TrimEnd('/').Replace("http://", "ws://") + "/ws";
    }

    private async Task<ClientWebSocket> JoinAuthAsync(string wsUrl, string name)
    {
        var ws = new ClientWebSocket();
        await ws.ConnectAsync(new Uri(wsUrl), CancellationToken.None);
        _sockets.Add(ws);

        await SendLineAsync(ws, $"JOIN general name={Uri.EscapeDataString(name)}");
        Assert.Equal("OK", await ReadLineAsync(ws));
        await SendLineAsync(ws, $"AUTH {_host.MintToken("general")}");
        Assert.Equal("OK", await ReadLineAsync(ws));
        await ConsumeBackfillAsync(ws);
        return ws;
    }

    /// <summary>Reads the MEMBERS line plus one PRESENCE per member.</summary>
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

    [Fact]
    public async Task AuthReceivesMembersBackfill()
    {
        var wsUrl = await StartHostAsync();

        var alice = new ClientWebSocket();
        await alice.ConnectAsync(new Uri(wsUrl), CancellationToken.None);
        _sockets.Add(alice);
        await SendLineAsync(alice, "JOIN general name=alice");
        Assert.Equal("OK", await ReadLineAsync(alice));
        await SendLineAsync(alice, $"AUTH {_host.MintToken("general")}");
        Assert.Equal("OK", await ReadLineAsync(alice));

        // Alice is alone: MEMBERS lists exactly her, one PRESENCE (hers).
        var members = await ReadLineAsync(alice);
        Assert.Equal("MEMBERS names=alice", members);
        Assert.StartsWith("PRESENCE name=alice", await ReadLineAsync(alice));
        Assert.Equal("PUBS", await ReadLineAsync(alice)); // no publications yet: bare verb, no empty k=v
        Assert.StartsWith("HISTORY_DONE room=", await ReadLineAsync(alice)); // burst terminator (history-pagination_20261005)
    }

    [Fact]
    public async Task LateJoinerSeesExistingMembersAndTheirPresence()
    {
        var wsUrl = await StartHostAsync();

        var alice = await JoinAuthAsync(wsUrl, "alice");
        await SendLineAsync(alice, "PRESENCE muted=true deafened=false");
        Assert.StartsWith("PRESENCE name=alice muted=true", await ReadLineAsync(alice)); // echo

        var bob = new ClientWebSocket();
        await bob.ConnectAsync(new Uri(wsUrl), CancellationToken.None);
        _sockets.Add(bob);
        await SendLineAsync(bob, "JOIN general name=bob");
        Assert.Equal("OK", await ReadLineAsync(bob));
        await SendLineAsync(bob, $"AUTH {_host.MintToken("general")}");
        Assert.Equal("OK", await ReadLineAsync(bob));

        var members = await ReadLineAsync(bob);
        Assert.StartsWith("MEMBERS names=", members);
        var names = Uri.UnescapeDataString(members["MEMBERS names=".Length..]).Split(',');
        Assert.Contains("alice", names);
        Assert.Contains("bob", names);
        Assert.Equal(2, names.Length);

        // Exactly one PRESENCE per member, and alice's muted state survived.
        var presenceLines = new[] { await ReadLineAsync(bob), await ReadLineAsync(bob) };
        Assert.Contains(presenceLines, l => l == "PRESENCE name=alice muted=true deafened=false");
        Assert.Contains(presenceLines, l => l.StartsWith("PRESENCE name=bob muted=false deafened=false"));

        var pubs = await ReadLineAsync(bob);
        Assert.StartsWith("PUBS", pubs); // empty room: bare verb, no empty k=v
        Assert.StartsWith("HISTORY_DONE room=", await ReadLineAsync(bob)); // burst terminator
    }

    [Fact]
    public async Task PresenceUpdateRelaysToOtherMembers()
    {
        var wsUrl = await StartHostAsync();
        var alice = await JoinAuthAsync(wsUrl, "alice");
        var bob = await JoinAuthAsync(wsUrl, "bob");
        Assert.Equal("JOINED name=bob", await ReadLineAsync(alice)); // alice owes bob's join broadcast

        await SendLineAsync(alice, "PRESENCE muted=true deafened=false");
        var aliceEcho = await ReadLineAsync(alice);
        Assert.Equal("PRESENCE name=alice muted=true deafened=false", aliceEcho);

        // bob may still owe a JOINED notification for alice? No — alice joined
        // first; bob owes nothing. His next line is the live PRESENCE relay.
        Assert.Equal("PRESENCE name=alice muted=true deafened=false", await ReadLineAsync(bob));
    }

    [Fact]
    public async Task SpeakingStateRelaysToOtherMembers()
    {
        var wsUrl = await StartHostAsync();
        var alice = await JoinAuthAsync(wsUrl, "alice");
        var bob = await JoinAuthAsync(wsUrl, "bob");
        Assert.Equal("JOINED name=bob", await ReadLineAsync(alice)); // alice owes bob's join broadcast

        await SendLineAsync(alice, "SPEAKING state=on");
        Assert.Equal("SPEAKING name=alice state=on", await ReadLineAsync(alice));
        Assert.Equal("SPEAKING name=alice state=on", await ReadLineAsync(bob));

        await SendLineAsync(alice, "SPEAKING state=off");
        Assert.Equal("SPEAKING name=alice state=off", await ReadLineAsync(bob));
    }

    [Fact]
    public async Task TokenVerbMintsScopedTokenForAnotherRoom()
    {
        var wsUrl = await StartHostAsync();
        var alice = await JoinAuthAsync(wsUrl, "alice");

        await SendLineAsync(alice, "TOKEN room=vc:general");
        var reply = await ReadLineAsync(alice);
        Assert.StartsWith("TOKEN token=", reply);
        var token = reply["TOKEN token=".Length..];

        // The minted token authorizes exactly the requested voice room.
        var voice = new ClientWebSocket();
        await voice.ConnectAsync(new Uri(wsUrl), CancellationToken.None);
        _sockets.Add(voice);
        _host.Channels.Create("vc:general", "voice"); // auth flow needs the channel to exist
        await SendLineAsync(voice, "JOIN vc:general name=alice");
        Assert.Equal("OK", await ReadLineAsync(voice));
        await SendLineAsync(voice, $"AUTH {token}");
        Assert.Equal("OK", await ReadLineAsync(voice));
    }

    [Fact]
    public async Task PublishBroadcastsSidMappingToRoom()
    {
        var wsUrl = await StartHostAsync();
        var alice = await JoinAuthAsync(wsUrl, "alice");
        var bob = await JoinAuthAsync(wsUrl, "bob");
        Assert.Equal("JOINED name=bob", await ReadLineAsync(alice));

        await SendLineAsync(alice, "PUBLISH 3 audio");
        // The relay includes the publisher, and events precede the OK reply.
        Assert.Equal("PUBLISHED name=alice sid=3 media=audio", await ReadLineAsync(alice));
        Assert.Equal("OK", await ReadLineAsync(alice));
        Assert.Equal("PUBLISHED name=alice sid=3 media=audio", await ReadLineAsync(bob));

        await SendLineAsync(alice, "UNPUBLISH 3");
        Assert.Equal("UNPUBLISHED name=alice sid=3 media=audio", await ReadLineAsync(alice));
        Assert.Equal("OK", await ReadLineAsync(alice));
        Assert.Equal("UNPUBLISHED name=alice sid=3 media=audio", await ReadLineAsync(bob));
    }

    [Fact]
    public async Task TokenVerbRejectedBeforeAuth()
    {
        var wsUrl = await StartHostAsync();
        var ws = new ClientWebSocket();
        await ws.ConnectAsync(new Uri(wsUrl), CancellationToken.None);
        _sockets.Add(ws);

        await SendLineAsync(ws, "TOKEN room=vc:general");
        Assert.StartsWith("ERR reason=", await ReadLineAsync(ws));
    }

    [Fact]
    public async Task PresenceAndSpeakingRejectedBeforeAuth()
    {
        var wsUrl = await StartHostAsync();
        var ws = new ClientWebSocket();
        await ws.ConnectAsync(new Uri(wsUrl), CancellationToken.None);
        _sockets.Add(ws);

        await SendLineAsync(ws, "PRESENCE muted=true deafened=false");
        Assert.StartsWith("ERR reason=", await ReadLineAsync(ws));
        await SendLineAsync(ws, "SPEAKING state=on");
        Assert.StartsWith("ERR reason=", await ReadLineAsync(ws));
    }

    public async ValueTask DisposeAsync()
    {
        foreach (var ws in _sockets)
            ws.Dispose();
        await _host.DisposeAsync();
    }
}
