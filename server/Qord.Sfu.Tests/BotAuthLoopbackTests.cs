using System.Net.WebSockets;
using System.Text;
using Qord.Sfu;
using Xunit;

namespace Qord.Sfu.Tests;

// Bot AUTH loopback (bot-api_20260924 phase 1): a `bot_` token authenticates
// the bot account into its minted room — IDENT carries role=bot — and a
// revoked token refuses like any dead credential. Pins the grammar the TS
// side mirrors: AUTH <bot_…> -> OK + IDENT user= name= discrim= role=bot.
public class BotAuthLoopbackTests : IAsyncDisposable
{
    private readonly string _dbPath = Path.Combine(Path.GetTempPath(), $"qord-botws-{Guid.NewGuid():N}.db");
    private readonly SfuHost _host;
    private readonly List<ClientWebSocket> _sockets = new();

    public BotAuthLoopbackTests()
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

    [Fact]
    public async Task BotTokenAuthAttachesTheBotIdentity()
    {
        var wsUrl = await WsUrlAsync();
        var (user, token) = _host.Bots.Mint("musicbot", "general");

        var ws = await ConnectAsync(wsUrl);
        await SendLineAsync(ws, "JOIN general");
        Assert.Equal("OK", await ReadLineAsync(ws));
        await SendLineAsync(ws, $"AUTH {token}");
        Assert.Equal("OK", await ReadLineAsync(ws));
        Assert.Matches(
            $"^IDENT user={user.Id} name=musicbot discrim={user.Discriminator} role=bot$",
            await ReadLineAsync(ws));
        await ConsumeBackfillAsync(ws);
    }

    [Fact]
    public async Task RevokedBotTokenRefusesAuth()
    {
        var wsUrl = await WsUrlAsync();
        var (user, token) = _host.Bots.Mint("musicbot", "general");
        Assert.True(_host.Bots.Revoke(user.Id));

        var ws = await ConnectAsync(wsUrl);
        await SendLineAsync(ws, "JOIN general");
        Assert.Equal("OK", await ReadLineAsync(ws));
        await SendLineAsync(ws, $"AUTH {token}");
        Assert.StartsWith("ERR reason=invalid%20token", await ReadLineAsync(ws));
    }

    [Fact]
    public async Task BotTokenIsScopedToItsMintRoom()
    {
        var wsUrl = await WsUrlAsync();
        var (_, token) = _host.Bots.Mint("musicbot", "general");

        var ws = await ConnectAsync(wsUrl);
        _host.Channels.Create("gaming", "text"); // auth flow needs the channel to exist
        await SendLineAsync(ws, "JOIN gaming");
        Assert.Equal("OK", await ReadLineAsync(ws));
        await SendLineAsync(ws, $"AUTH {token}");
        Assert.StartsWith("ERR reason=", await ReadLineAsync(ws));

        // The same token works in its own room on a fresh socket.
        var home = await ConnectAsync(wsUrl);
        await SendLineAsync(home, "JOIN general");
        Assert.Equal("OK", await ReadLineAsync(home));
        await SendLineAsync(home, $"AUTH {token}");
        Assert.Equal("OK", await ReadLineAsync(home));
        Assert.StartsWith("IDENT ", await ReadLineAsync(home));
        await ConsumeBackfillAsync(home);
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
