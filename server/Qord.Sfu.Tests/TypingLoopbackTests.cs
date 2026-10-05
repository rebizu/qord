using System.Collections.Concurrent;
using System.Net.WebSockets;
using System.Text;
using Xunit;
using Qord.Sfu;

namespace Qord.Sfu.Tests;

// TYPING (typing-indicators_20261005 phase 1): the ephemeral composition
// signal. Chat-eligibility gate (joined; anonymous-but-authed members may
// announce — they can chat), bots refused. The ≈1/2s token bucket bounds
// the spam surface WITHOUT erroring typers: over-bucket replies OK and
// relays nothing. The relay reaches every joined member INCLUDING the
// sender (clients ignore self). Nothing is stored — nothing rides the
// history backfill.
public class TypingLoopbackTests : IAsyncDisposable
{
    private readonly SfuHost _host = new();
    private readonly List<SocketLines> _sockets = new();

    private sealed class SocketLines : IDisposable
    {
        private readonly WebSocket _ws;
        private readonly ConcurrentQueue<string> _lines = new();
        private readonly SemaphoreSlim _signal = new(0);
        private readonly CancellationTokenSource _pumpCts = new();
        private readonly Task _pump;

        public SocketLines(WebSocket ws)
        {
            _ws = ws;
            _pump = PumpAsync();
        }

        public void Dispose()
        {
            _pumpCts.Cancel();
            try
            {
                _pump.Wait(100);
            }
            catch
            {
            }
            _signal.Dispose();
            _ws.Dispose();
        }

        public WebSocket Ws => _ws;

        private async Task PumpAsync()
        {
            var buffer = new byte[128 * 1024];
            var pending = new StringBuilder();
            try
            {
                while (!_pumpCts.IsCancellationRequested)
                {
                    var result = await _ws.ReceiveAsync(
                        new ArraySegment<byte>(buffer), _pumpCts.Token);
                    if (result.MessageType == WebSocketMessageType.Close)
                        break;
                    pending.Append(Encoding.UTF8.GetString(buffer, 0, result.Count));
                    while (true)
                    {
                        var text = pending.ToString();
                        var nl = text.IndexOf('\n');
                        if (nl < 0)
                            break;
                        var line = text[..nl].TrimEnd('\r');
                        pending.Clear();
                        pending.Append(text[(nl + 1)..]);
                        if (line.Length > 0)
                        {
                            _lines.Enqueue(line);
                            _signal.Release();
                        }
                    }
                }
            }
            catch (OperationCanceledException)
            {
            }
            catch (WebSocketException)
            {
            }
        }

        public async Task SendLineAsync(string line)
        {
            var bytes = Encoding.UTF8.GetBytes(line + "\n");
            await _ws.SendAsync(new ArraySegment<byte>(bytes),
                WebSocketMessageType.Text, true, CancellationToken.None);
        }

        public async Task<string?> ReadOrNullAsync(int timeoutMs = 1500)
        {
            while (true)
            {
                if (_lines.TryDequeue(out var line))
                    return line;
                if (!await _signal.WaitAsync(timeoutMs))
                    return _lines.TryDequeue(out var last) ? last : null;
            }
        }

        public async Task<string> ReadAsync(int timeoutMs = 5000)
        {
            var line = await ReadOrNullAsync(timeoutMs);
            Assert.NotNull(line);
            return line!;
        }

        public async Task<string> ReadPrefixedAsync(string prefix, int timeoutMs = 5000)
        {
            var deadline = DateTime.UtcNow.AddMilliseconds(timeoutMs);
            var stash = new List<string>();
            try
            {
                while (DateTime.UtcNow < deadline)
                {
                    var line = await ReadOrNullAsync(250);
                    if (line is null)
                        continue;
                    if (line.StartsWith(prefix, StringComparison.Ordinal))
                        return line;
                    stash.Add(line);
                }
            }
            finally
            {
                for (var i = stash.Count - 1; i >= 0; i--)
                    _lines.Enqueue(stash[i]);
            }
            Assert.Fail($"no '{prefix}' line within {timeoutMs} ms");
            return "";
        }
    }

    private async Task<string> WsUrlAsync()
    {
        var url = await _host.StartAsync();
        return url.TrimEnd('/').Replace("http://", "ws://") + "/ws";
    }

    private async Task<SocketLines> ConnectAsync(string wsUrl)
    {
        var ws = new ClientWebSocket();
        await ws.ConnectAsync(new Uri(wsUrl), CancellationToken.None);
        var lines = new SocketLines(ws);
        _sockets.Add(lines);
        return lines;
    }

    private async Task<(SocketLines Ws, string Session, long UserId)> ClaimJoinAsync(
        string wsUrl, string name, string room = "general", bool bootstrap = false)
    {
        var token = bootstrap ? _host.EnsureBootstrapToken()! : _host.MintToken(room);
        var ws = await ConnectAsync(wsUrl);
        await ws.SendLineAsync($"CLAIM invite={token} name={Uri.EscapeDataString(name)} room={Uri.EscapeDataString(room)}");
        var claimed = await ws.ReadAsync();
        Assert.StartsWith("CLAIMED ", claimed);
        var session = claimed.Split(' ').First(p => p.StartsWith("session=", StringComparison.Ordinal))["session=".Length..];
        await ws.SendLineAsync($"JOIN {Uri.EscapeDataString(room)}");
        while (await ws.ReadAsync() != "OK")
        {
            // the joiner's own JOINED relay may precede the ack
        }
        await ws.SendLineAsync($"AUTH {session}");
        Assert.Equal("OK", await ws.ReadAsync());
        var ident = await ws.ReadAsync();
        Assert.StartsWith("IDENT user=", ident);
        var userId = long.Parse(ident["IDENT user=".Length..].Split(' ')[0]);
        while (!(await ws.ReadAsync()).StartsWith("HISTORY_DONE", StringComparison.Ordinal))
        {
        }
        return (ws, session, userId);
    }

    [Fact]
    public async Task RelayReachesEveryoneIncludingSender()
    {
        var wsUrl = await WsUrlAsync();
        var (owner, _, _) = await ClaimJoinAsync(wsUrl, "opa");
        var (kim, _, kimId) = await ClaimJoinAsync(wsUrl, "kim");

        await kim.SendLineAsync("TYPING room=general");
        Assert.Equal("OK", await kim.ReadAsync());

        var kimCopy = await kim.ReadPrefixedAsync("TYPING room=");
        Assert.Contains("name=kim", kimCopy);
        Assert.Contains($"user={kimId}", kimCopy);
        var ownerCopy = await owner.ReadPrefixedAsync("TYPING room=");
        Assert.Equal(kimCopy, ownerCopy);
    }

    [Fact]
    public async Task OverBucketIsOkAndSilent()
    {
        var wsUrl = await WsUrlAsync();
        var (owner, _, _) = await ClaimJoinAsync(wsUrl, "opa");
        var (kim, _, _) = await ClaimJoinAsync(wsUrl, "kim");

        // A burst well past the ≈1/2s bucket: six announces, every one
        // acked OK, but exactly ONE relay leaves the room (the owner sees
        // one; kim's own copies likewise). Ack ordering vs the relay copy
        // is racy by design (OK first, fire-and-forget relay after).
        for (var i = 0; i < 6; i++)
        {
            await kim.SendLineAsync("TYPING room=general");
            await kim.ReadPrefixedAsync("OK");
        }

        var first = await owner.ReadPrefixedAsync("TYPING room=");
        Assert.Contains("name=kim", first);

        // The remaining five were swallowed: nothing else arrives.
        var straggler = await owner.ReadOrNullAsync(1200);
        Assert.True(straggler is null || !straggler.StartsWith("TYPING", StringComparison.Ordinal),
            $"over-bucket relays leaked: '{straggler}'");
    }

    [Fact]
    public async Task AnonymousTypersRelayWithTheirNameOnly()
    {
        var wsUrl = await WsUrlAsync();
        var (owner, _, _) = await ClaimJoinAsync(wsUrl, "opa");

        var anon = await ConnectAsync(wsUrl);
        await anon.SendLineAsync("JOIN general name=ghost");
        while (await anon.ReadAsync() != "OK")
        {
        }

        await anon.SendLineAsync("TYPING room=general");
        Assert.Equal("OK", await anon.ReadAsync());

        var relay = await owner.ReadPrefixedAsync("TYPING room=");
        Assert.Contains("name=ghost", relay);
        Assert.DoesNotContain("user=", relay);
    }

    [Fact]
    public async Task BotsAndUnjoinedAreErrsNeverAborts()
    {
        var wsUrl = await WsUrlAsync();
        var (owner, _, _) = await ClaimJoinAsync(wsUrl, "opa", bootstrap: true);
        var (kim, _, _) = await ClaimJoinAsync(wsUrl, "kim");

        // Bots are voice-only — no composition signals.
        await owner.SendLineAsync("BOT_MINT name=botto room=general");
        var botReply = await owner.ReadPrefixedAsync("BOT id=");
        var botToken = botReply.Split(' ').First(p => p.StartsWith("token=", StringComparison.Ordinal))["token=".Length..];
        var bot = await ConnectAsync(wsUrl);
        await bot.SendLineAsync("JOIN general name=botto");
        while (await bot.ReadAsync() != "OK")
        {
        }
        await bot.SendLineAsync($"AUTH {botToken}");
        while (await bot.ReadAsync() != "OK")
        {
            // the placeholder→account correction relay may precede the ack
        }
        await bot.SendLineAsync("TYPING room=general");
        var botErr = await bot.ReadPrefixedAsync("ERR reason=");
        Assert.Contains("bot", Uri.UnescapeDataString(botErr.Split(' ').First(p => p.StartsWith("reason=", StringComparison.Ordinal))["reason=".Length..]));

        // Not joined (fresh socket, no JOIN): ERR, socket stays usable.
        var stranger = await ConnectAsync(wsUrl);
        await stranger.SendLineAsync("TYPING room=general");
        await stranger.ReadPrefixedAsync("ERR reason=");
        // Foreign room= on the verb line: same.
        await kim.SendLineAsync("TYPING room=gaming");
        await kim.ReadPrefixedAsync("ERR reason=");

        // All sockets still serve: kim types for real one more time.
        await kim.SendLineAsync("TYPING room=general");
        Assert.Equal("OK", await kim.ReadPrefixedAsync("OK")); // relays may precede
        Assert.Contains("name=kim", await owner.ReadPrefixedAsync("TYPING room="));
    }

    [Fact]
    public async Task HistoryBackfillCarriesNoTypingLines()
    {
        var wsUrl = await WsUrlAsync();
        var (kim, _, _) = await ClaimJoinAsync(wsUrl, "kim");
        await kim.SendLineAsync("TYPING room=general");
        Assert.Equal("OK", await kim.ReadAsync());
        _ = await kim.ReadPrefixedAsync("TYPING room=");

        // A fresh member's full backfill: MSG/PRESENCE/PUBS/HISTORY_DONE —
        // the ephemeral signal is nowhere in it.
        var (fresh, _, _) = await ClaimJoinAsync(wsUrl, "looker");
        var drainTo = DateTime.UtcNow.AddSeconds(2);
        while (DateTime.UtcNow < drainTo)
        {
            var line = await fresh.ReadOrNullAsync(300);
            if (line is null)
                break;
            Assert.False(line.StartsWith("TYPING", StringComparison.Ordinal),
                $"ephemeral signal rode the backfill: '{line}'");
        }
    }

    public async ValueTask DisposeAsync()
    {
        foreach (var s in _sockets)
            s.Dispose();
        await _host.DisposeAsync();
    }
}
