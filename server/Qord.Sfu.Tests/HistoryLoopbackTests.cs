using System.Collections.Concurrent;
using System.Net.WebSockets;
using System.Text;
using Xunit;
using Qord.Sfu;

namespace Qord.Sfu.Tests;

// HISTORY (history-pagination_20261005 phases 2): page-before history over
// the wire. OK first, then up to limit MSG lines in the AUTH backfill's
// shape and order (oldest → newest, tombstones as tombstones), then the
// HISTORY_DONE terminator with an honest remaining flag. Gate = chat
// eligibility: joined (anonymous-but-joined members read, exactly like the
// backfill they already receive), limit defaults 50 and clamps to 100, bots
// refused, ERRs never abort the session.
//
// Reads go through a never-canceled pump (SocketLines): canceling a
// ClientWebSocket ReceiveAsync ABORTS the socket — negative-read timeouts
// abandon only the WAIT, never the receive.
public class HistoryLoopbackTests : IAsyncDisposable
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

        public WebSocket Ws => _ws;

        private async Task PumpAsync()
        {
            var buffer = new byte[16 * 1024];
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

    private static string ParseValue(string line, string key)
    {
        var prefix = key + "=";
        foreach (var part in line.Split(' '))
        {
            if (part.StartsWith(prefix, StringComparison.Ordinal))
                return part[prefix.Length..];
        }
        Assert.Fail($"line '{line}' lacks {key}=");
        return "";
    }

    /// <summary>Claims the owner and returns (socket, session).</summary>
    private async Task<(SocketLines Ws, string Session)> OwnerWithSessionAsync(string wsUrl)
    {
        var boot = _host.EnsureBootstrapToken();
        Assert.NotNull(boot);
        var ws = await ConnectAsync(wsUrl);
        await ws.SendLineAsync($"CLAIM invite={boot} name=opa room=general");
        var session = ParseValue(await ws.ReadAsync(), "session");
        await ws.SendLineAsync("JOIN general");
        Assert.Equal("OK", await ws.ReadAsync());
        await ws.SendLineAsync($"AUTH {session}");
        Assert.Equal("OK", await ws.ReadAsync());
        Assert.StartsWith("IDENT ", await ws.ReadAsync());
        // Backfill: MEMBERS + one PRESENCE per member + PUBS.
        var members = await ws.ReadAsync();
        Assert.StartsWith("MEMBERS names=", members);
        var count = Uri.UnescapeDataString(members["MEMBERS names=".Length..]).Split(',').Length;
        for (var i = 0; i < count; i++)
            Assert.StartsWith("PRESENCE name=", await ws.ReadAsync());
        Assert.StartsWith("PUBS", await ws.ReadAsync());
        Assert.StartsWith("HISTORY_DONE room=", await ws.ReadAsync()); // burst terminator (history-pagination_20261005)
        return (ws, session);
    }

    /// <summary>Seeds `count` messages from the owner socket, draining the
    /// echoes; returns the newest stored id.</summary>
    private static async Task<long> SeedAsync(SocketLines owner, int count)
    {
        long lastId = 0;
        for (var i = 0; i < count; i++)
            await owner.SendLineAsync($"MSG text=seed%20{i}");
        for (var i = 0; i < count; i++)
        {
            var echo = await owner.ReadAsync();
            Assert.StartsWith("MSG from=opa", echo);
            lastId = long.Parse(ParseValue(echo, "id"));
        }
        return lastId;
    }

    /// <summary>Reads one paged reply: OK, the MSG burst, the terminator.
    /// Returns (count, remaining, ids in wire order, raw MSG lines).</summary>
    private static async Task<(int Count, bool Remaining, List<long> Ids, List<string> Lines)> ReadPageAsync(SocketLines ws)
    {
        // Skip legitimate room relays (JOINED/PRESENCE from other sockets
        // driven by the test) — the page's own OK is what we wait for.
        string line;
        do
        {
            line = await ws.ReadAsync();
        } while (line != "OK");
        var ids = new List<long>();
        var lines = new List<string>();
        var done = await ws.ReadAsync();
        while (!done.StartsWith("HISTORY_DONE ", StringComparison.Ordinal))
        {
            Assert.StartsWith("MSG from=", done);
            lines.Add(done);
            ids.Add(long.Parse(ParseValue(done, "id")));
            done = await ws.ReadAsync();
        }
        var count = int.Parse(ParseValue(done, "count"));
        var remaining = ParseValue(done, "remaining") == "1";
        Assert.Equal(ids.Count, count);
        return (count, remaining, ids, lines);
    }

    [Fact]
    public async Task PagesThroughLongHistoryInWireOrderWithAnHonestTerminator()
    {
        var wsUrl = await WsUrlAsync();
        var (owner, _) = await OwnerWithSessionAsync(wsUrl);
        var lastId = await SeedAsync(owner, 120);

        await owner.SendLineAsync($"HISTORY room=general before={lastId} limit=100");
        var (count, remaining, ids, _) = await ReadPageAsync(owner);
        Assert.Equal(100, count);
        Assert.True(remaining);
        Assert.Equal(100, ids.Count);
        Assert.True(ids.SequenceEqual(ids.OrderBy(id => id)), "wire order is oldest → newest");

        // The next page walks strictly below the oldest id of the previous
        // page, exhausts the history, and flags remaining=0.
        await owner.SendLineAsync($"HISTORY room=general before={ids[0]} limit=100");
        var (count2, remaining2, ids2, _) = await ReadPageAsync(owner);
        Assert.Equal(19, count2); // 120 seeded − 100 paged − the cursor itself
        Assert.False(remaining2);
        Assert.True(ids2.SequenceEqual(ids2.OrderBy(id => id)));
        ListExtensions.DoesNotIntersectWith(ids, ids2);
    }

    [Fact]
    public async Task LimitDefaultsTo50AndClampsTo100()
    {
        var wsUrl = await WsUrlAsync();
        var (owner, _) = await OwnerWithSessionAsync(wsUrl);
        var lastId = await SeedAsync(owner, 120);

        await owner.SendLineAsync($"HISTORY room=general before={lastId}");
        var (count, remaining, _, _) = await ReadPageAsync(owner);
        Assert.Equal(50, count);
        Assert.True(remaining);

        await owner.SendLineAsync($"HISTORY room=general before={lastId} limit=500");
        var (clamped, clampedRemaining, _, _) = await ReadPageAsync(owner);
        Assert.Equal(100, clamped); // clamped, not an ERR — honest
        Assert.True(clampedRemaining);
    }

    [Fact]
    public async Task TombstonesReplayAsTombstones()
    {
        var wsUrl = await WsUrlAsync();
        var (owner, _) = await OwnerWithSessionAsync(wsUrl);
        var lastId = await SeedAsync(owner, 5);
        var tombstoneId = lastId - 2; // the middle of the five seeded rows

        await owner.SendLineAsync($"MSGDEL msg={tombstoneId}");
        // The room relay is fire-and-forget and can land before the direct
        // OK (the documented announce-note race) — accept either order.
        var tombstoneAck = await owner.ReadAsync();
        var tombstoneRelay = await owner.ReadAsync();
        Assert.True(
            (tombstoneAck == "OK" && tombstoneRelay.StartsWith("MSGDEL msg="))
            || (tombstoneAck.StartsWith("MSGDEL msg=") && tombstoneRelay == "OK"),
            $"unexpected MSGDEL reply pair: {tombstoneAck} / {tombstoneRelay}");

        await owner.SendLineAsync($"HISTORY room=general before={lastId + 1} limit=50");
        var (_, _, _, lines) = await ReadPageAsync(owner);
        var tombstone = lines.Single(l => l.Contains($"id={tombstoneId} "));
        Assert.Contains(" deleted=1", tombstone);
        Assert.Contains("text=", tombstone); // EMPTY k=v value is legal wire
    }

    [Fact]
    public async Task AnonymousJoinedMemberMayPage()
    {
        var wsUrl = await WsUrlAsync();
        var (owner, _) = await OwnerWithSessionAsync(wsUrl);
        var lastId = await SeedAsync(owner, 3);

        var guest = await ConnectAsync(wsUrl);
        await guest.SendLineAsync("JOIN general name=guest");
        Assert.Equal("OK", await guest.ReadAsync());

        await guest.SendLineAsync($"HISTORY room=general before={lastId + 1} limit=50");
        var (count, remaining, _, _) = await ReadPageAsync(guest);
        Assert.Equal(3, count);
        Assert.False(remaining);
    }

    [Fact]
    public async Task ErrMatrixRefusesWithoutAborting()
    {
        var wsUrl = await WsUrlAsync();
        var (owner, ownerSession) = await OwnerWithSessionAsync(wsUrl);
        var lastId = await SeedAsync(owner, 2);

        // Not joined: a fresh socket never joined any room.
        var bare = await ConnectAsync(wsUrl);
        await bare.SendLineAsync($"HISTORY room=general before={lastId}");
        Assert.StartsWith("ERR reason=", await bare.ReadAsync());

        // Foreign room: joined to general, asking for another.
        await owner.SendLineAsync("HISTORY room=gaming before=1");
        Assert.StartsWith("ERR reason=", await owner.ReadAsync());

        // Missing before=: RequireArg — missing args are ERRs, never aborts.
        await owner.SendLineAsync("HISTORY room=general");
        Assert.StartsWith("ERR reason=", await owner.ReadAsync());

        // Bot: voice-only enforcement (RequireNotBot).
        await owner.SendLineAsync("BOT_MINT name=hbot room=general");
        var minted = await owner.ReadAsync();
        var botToken = ParseValue(minted, "token");
        var bot = await ConnectAsync(wsUrl);
        await bot.SendLineAsync("JOIN general");
        Assert.Equal("OK", await bot.ReadAsync());
        await bot.SendLineAsync($"AUTH {botToken}");
        var sawOk = false;
        for (var i = 0; i < 4 && !sawOk; i++)
        {
            if (await bot.ReadAsync() == "OK") sawOk = true;
        }
        Assert.True(sawOk, "bot AUTH never acked");
        // Bot AUTH succeeds like a session: IDENT + MEMBERS/PRESENCE + PUBS
        // + the chat history replay — drain all of it before the refusal
        // probe (the backfill replays the seeded messages).
        Assert.StartsWith("IDENT ", await bot.ReadAsync());
        var botMembers = await bot.ReadAsync();
        Assert.StartsWith("MEMBERS names=", botMembers);
        var botCount = Uri.UnescapeDataString(botMembers["MEMBERS names=".Length..]).Split(',').Length;
        for (var i = 0; i < botCount; i++)
            Assert.StartsWith("PRESENCE name=", await bot.ReadAsync());
        Assert.StartsWith("PUBS", await bot.ReadAsync());
        for (var i = 0; i < 2; i++)
            Assert.StartsWith("MSG from=", await bot.ReadAsync());
        Assert.StartsWith("HISTORY_DONE room=", await bot.ReadAsync()); // burst terminator (history-pagination_20261005)
        await bot.SendLineAsync($"HISTORY room=general before={lastId}");
        Assert.StartsWith("ERR reason=bots%20are%20voice-only", await bot.ReadAsync());

        // Owner's socket still healthy after every refusal.
        await owner.SendLineAsync($"HISTORY room=general before={lastId + 1} limit=50");
        var (count, _, _, _) = await ReadPageAsync(owner);
        Assert.Equal(2, count);
        _ = ownerSession;
    }

    public async ValueTask DisposeAsync()
    {
        foreach (var s in _sockets)
            s.Dispose();
        await _host.DisposeAsync();
    }
}

file static class ListExtensions
{
    public static void DoesNotIntersectWith(this List<long> left, List<long> right) =>
        Assert.Empty(left.Intersect(right));
}
