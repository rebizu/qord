using System.Collections.Concurrent;
using System.Net.WebSockets;
using System.Text;
using Xunit;
using Qord.Sfu;

namespace Qord.Sfu.Tests;

// MSGEDIT (message-editing_20261005 phase 2): author-only edits over the
// live socket. Deliberate asymmetry with MSGDEL — moderators may delete
// others' messages but may NOT edit them (authorship integrity); the
// author check is absolute, owner included. The happy path replies OK
// first, then the room-wide MSGEDITED broadcast (the author's own copy
// included — BroadcastAsync excludes nobody). History replay carries
// additive edited_ms. Slowmode is NOT consulted (an edit is not a post);
// every refusal is an ERR, never a session abort.
public class MessageEditLoopbackTests : IAsyncDisposable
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

        /// <summary>Waits for the first line matching the prefix, stashing
        /// the drained lines back in order (relays legitimately interleave;
        /// the stash keeps unrelated traffic for later asserts).</summary>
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

        /// <summary>True when a matching line arrives inside the window
        /// WITHOUT consuming anything on timeout (negative windows).</summary>
        public async Task<bool> HasPrefixedAsync(string prefix, int timeoutMs = 1000)
        {
            var deadline = DateTime.UtcNow.AddMilliseconds(timeoutMs);
            var stash = new List<string>();
            try
            {
                while (DateTime.UtcNow < deadline)
                {
                    var line = await ReadOrNullAsync(200);
                    if (line is null)
                        continue;
                    if (line.StartsWith(prefix, StringComparison.Ordinal))
                    {
                        _lines.Enqueue(line);
                        return true;
                    }
                    stash.Add(line);
                }
            }
            finally
            {
                for (var i = stash.Count - 1; i >= 0; i--)
                    _lines.Enqueue(stash[i]);
            }
            return false;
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

    /// <summary>Claims, joins, auths — returns the socket, session token and
    /// account id (from the IDENT line).</summary>
    private async Task<(SocketLines Ws, string Session, long UserId)> ClaimJoinAsync(
        string wsUrl, string name, string room = "general")
    {
        var token = _host.MintToken(room);
        var ws = await ConnectAsync(wsUrl);
        await ws.SendLineAsync($"CLAIM invite={token} name={Uri.EscapeDataString(name)} room={Uri.EscapeDataString(room)}");
        var claimed = await ws.ReadAsync();
        Assert.StartsWith("CLAIMED session=", claimed);
        var session = claimed["CLAIMED session=".Length..].Split(' ')[0];
        await ws.SendLineAsync($"JOIN {Uri.EscapeDataString(room)}");
        Assert.Equal("OK", await ws.ReadAsync());
        await ws.SendLineAsync($"AUTH {session}");
        Assert.Equal("OK", await ws.ReadAsync());
        var ident = await ws.ReadAsync();
        Assert.StartsWith("IDENT user=", ident);
        var userId = long.Parse(ident["IDENT user=".Length..].Split(' ')[0]);
        return (ws, session, userId);
    }

    /// <summary>Posts a message and returns the stored row id from the
    /// sender's own relay copy.</summary>
    private async Task<long> PostAsync(SocketLines ws, string text)
    {
        var before = DateTime.UtcNow;
        await ws.SendLineAsync($"MSG text={Uri.EscapeDataString(text)}");
        var relay = await ws.ReadPrefixedAsync("MSG from=");
        Assert.True(DateTime.UtcNow - before < TimeSpan.FromSeconds(5), "MSG relay arrived late");
        return long.Parse(Value(relay, "id"));
    }

    private static string Value(string line, string key)
    {
        var prefix = key + "=";
        foreach (var part in line.Split(' '))
            if (part.StartsWith(prefix, StringComparison.Ordinal))
                return part[prefix.Length..];
        Assert.Fail($"line '{line}' lacks {key}=");
        return "";
    }

    [Fact]
    public async Task AuthorEditRepliesOkThenBroadcastsToTheWholeRoom()
    {
        var wsUrl = await WsUrlAsync();
        var (owner, _, _) = await ClaimJoinAsync(wsUrl, "opa");
        var (kim, _, kimId) = await ClaimJoinAsync(wsUrl, "kim");

        var msgId = await PostAsync(kim, "original words");

        // The OK must land before any broadcast (direct reply first, relay
        // after) — the author's own relay copy follows the OK.
        await kim.SendLineAsync($"MSGEDIT room=general msg={msgId} text={Uri.EscapeDataString("edited words")}");
        Assert.Equal("OK", await kim.ReadAsync());

        var authorCopy = await kim.ReadPrefixedAsync("MSGEDITED msg=");
        Assert.Equal(msgId, long.Parse(Value(authorCopy, "msg")));
        Assert.Equal(kimId, long.Parse(Value(authorCopy, "user")));
        Assert.Equal("kim", Uri.UnescapeDataString(Value(authorCopy, "name")));
        Assert.Equal("edited words", Uri.UnescapeDataString(Value(authorCopy, "text")));
        var stamp = long.Parse(Value(authorCopy, "edited_ms"));
        Assert.True(Math.Abs(DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() - stamp) < 60_000,
            $"edited_ms {stamp} is not server-stamped");

        // One broadcast reaches everyone — the owner's copy is byte-identical
        // (BroadcastAsync excludes nobody, REACTED precedent).
        var ownerCopy = await owner.ReadPrefixedAsync("MSGEDITED msg=");
        Assert.Equal(authorCopy, ownerCopy);
    }

    [Fact]
    public async Task ReloadReplaysTheEditedTextAndStamp()
    {
        var wsUrl = await WsUrlAsync();
        var (kim, kimSession, _) = await ClaimJoinAsync(wsUrl, "kim");
        var msgId = await PostAsync(kim, "before reload");

        await kim.SendLineAsync($"MSGEDIT room=general msg={msgId} text={Uri.EscapeDataString("after reload")}");
        Assert.Equal("OK", await kim.ReadAsync());

        // A brand-new session of a DIFFERENT account joins and reads the
        // backfill: the MSG row carries additive edited_ms (absent = never).
        var freshToken = _host.MintToken("general");
        var fresh = await ConnectAsync(wsUrl);
        await fresh.SendLineAsync($"CLAIM invite={freshToken} name=looker room=general");
        var freshSession = (await fresh.ReadAsync())["CLAIMED session=".Length..].Split(' ')[0];
        await fresh.SendLineAsync("JOIN general");
        Assert.Equal("OK", await fresh.ReadAsync());
        await fresh.SendLineAsync($"AUTH {freshSession}");
        Assert.Equal("OK", await fresh.ReadAsync());

        var replayed = await fresh.ReadPrefixedAsync($"MSG from=kim", 5000);
        while (Value(replayed, "id") != msgId.ToString())
            replayed = await fresh.ReadPrefixedAsync("MSG from=kim", 5000);
        Assert.Equal("after reload", Uri.UnescapeDataString(Value(replayed, "text")));
        Assert.True(long.Parse(Value(replayed, "edited_ms")) > 0, "edited_ms rides the replay");
    }

    [Fact]
    public async Task RefusalsAreErrsNeverSessionAborts()
    {
        var wsUrl = await WsUrlAsync();
        var (owner, ownerSession, ownerId) = await ClaimJoinAsync(wsUrl, "opa");
        var (kim, kimSession, kimId) = await ClaimJoinAsync(wsUrl, "kim");
        var ownerMsg = await PostAsync(owner, "owner words");
        var kimMsg = await PostAsync(kim, "kim words");

        // Non-author: even the OWNER cannot edit someone else's message —
        // authorship integrity is absolute (deliberate MSGDEL asymmetry).
        await kim.SendLineAsync($"MSGEDIT room=general msg={ownerMsg} text={Uri.EscapeDataString("hijack")}");
        Assert.StartsWith("ERR reason=", await kim.ReadAsync());
        await owner.SendLineAsync($"MSGEDIT room=general msg={kimMsg} text={Uri.EscapeDataString("hijack")}");
        Assert.StartsWith("ERR reason=", await owner.ReadAsync());

        // A moderator: ROLE_SET grants kim moderation — she may DELETE
        // others' messages but must still be refused here.
        await owner.SendLineAsync($"ROLE_SET user={kimId} role=moderator");
        Assert.Equal($"ROLE user={kimId} role=moderator", await owner.ReadAsync());
        await kim.SendLineAsync($"MSGEDIT room=general msg={ownerMsg} text={Uri.EscapeDataString("mod hijack")}");
        Assert.StartsWith("ERR reason=", await kim.ReadAsync());

        // Anonymous sessions are unattributable — refused outright.
        var anon = await ConnectAsync(wsUrl);
        await anon.SendLineAsync("JOIN general name=ghost");
        Assert.Equal("OK", await anon.ReadAsync());
        await anon.SendLineAsync($"MSGEDIT room=general msg={kimMsg} text=x");
        Assert.StartsWith("ERR reason=", await anon.ReadAsync());

        // Bots are voice-only (RequireNotBot, same as MSG/SEARCH).
        await owner.SendLineAsync("BOT_MINT name=botto room=general");
        var botReply = await owner.ReadPrefixedAsync("BOT id=");
        var botToken = Value(botReply, "token");
        var bot = await ConnectAsync(wsUrl);
        await bot.SendLineAsync("JOIN general name=botto");
        Assert.Equal("OK", await bot.ReadAsync());
        await bot.SendLineAsync($"AUTH {botToken}");
        Assert.Equal("OK", await bot.ReadAsync());
        await bot.SendLineAsync($"MSGEDIT room=general msg={kimMsg} text=x");
        Assert.StartsWith("ERR reason=", await bot.ReadAsync());

        // Tombstones refuse: delete, don't blank, an edit.
        await kim.SendLineAsync($"MSGDEL msg={kimMsg}");
        Assert.StartsWith("OK", await kim.ReadAsync());
        await kim.SendLineAsync($"MSGEDIT room=general msg={kimMsg} text={Uri.EscapeDataString("revive")}");
        Assert.StartsWith("ERR reason=", await kim.ReadAsync());

        // Foreign room= on the verb line, and a foreign message id: both ERR.
        await kim.SendLineAsync($"MSGEDIT room=gaming msg={kimMsg} text=x");
        Assert.StartsWith("ERR reason=", await kim.ReadAsync());
        // A message in another room: kim holds standing membership in media
        // via the resume flow, posts there, then edits that id FROM general.
        await owner.SendLineAsync("CHANNEL_CREATE name=media kind=text");
        Assert.Equal("OK", await owner.ReadAsync());
        await owner.SendLineAsync("INVITE_MINT room=media uses=9");
        var mediaInvite = Value(await owner.ReadPrefixedAsync("INVITE "), "token");
        var mediaWs = await ConnectAsync(wsUrl);
        await mediaWs.SendLineAsync("JOIN media name=kim");
        Assert.Equal("OK", await mediaWs.ReadAsync());
        await mediaWs.SendLineAsync($"AUTH {kimSession}"); // refused, identity kept
        Assert.StartsWith("ERR reason=", await mediaWs.ReadAsync());
        await mediaWs.SendLineAsync($"AUTH {mediaInvite}"); // attributed grant
        Assert.Equal("OK", await mediaWs.ReadAsync());
        var mediaMsg = await PostAsync(mediaWs, "in another room");
        await kim.SendLineAsync($"MSGEDIT room=general msg={mediaMsg} text={Uri.EscapeDataString("cross")}");
        Assert.StartsWith("ERR reason=", await kim.ReadAsync());

        // Missing/empty args are ERRs (RequireArg / empty-edit rule).
        await kim.SendLineAsync($"MSGEDIT room=general msg={kimMsg}");
        Assert.StartsWith("ERR reason=", await kim.ReadAsync());
        await kim.SendLineAsync("MSGEDIT room=general text=no%20msg");
        Assert.StartsWith("ERR reason=", await kim.ReadAsync());
        await kim.SendLineAsync($"MSGEDIT room=general msg={kimMsg} text=");
        Assert.StartsWith("ERR reason=", await kim.ReadAsync());

        // The OOM bound: an edit cannot grow a row past 4000 plain chars.
        var tooLong = new string('x', 4001);
        await kim.SendLineAsync($"MSGEDIT room=general msg={kimMsg} text={Uri.EscapeDataString(tooLong)}");
        Assert.StartsWith("ERR reason=", await kim.ReadAsync());

        // Every refusal above answered on the SAME sockets — none aborted.
        await kim.SendLineAsync($"MSGEDIT room=general msg={kimMsg} text={Uri.EscapeDataString("still alive")}");
        Assert.Equal("OK", await kim.ReadAsync());
    }

    [Fact]
    public async Task SlowmodeIsNotConsultedForEdits()
    {
        var wsUrl = await WsUrlAsync();
        var (owner, _, _) = await ClaimJoinAsync(wsUrl, "opa");
        var (kim, _, _) = await ClaimJoinAsync(wsUrl, "kim");
        var msgId = await PostAsync(kim, "quick fingers");

        // 60s slowmode: MSG would refuse right now — an edit is not a post.
        await owner.SendLineAsync("SETTINGS_SET room=general post=member voice=member slowmode_s=60");
        _ = await owner.ReadAsync(); // OK
        await kim.SendLineAsync($"MSGEDIT room=general msg={msgId} text={Uri.EscapeDataString("edited under slowmode")}");
        Assert.Equal("OK", await kim.ReadAsync());
        Assert.NotNull(await kim.ReadPrefixedAsync("MSGEDITED msg="));
    }

    public async ValueTask DisposeAsync()
    {
        foreach (var s in _sockets)
            s.Dispose();
        await _host.DisposeAsync();
    }
}
