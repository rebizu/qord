using System.Net.WebSockets;
using System.Text;
using Microsoft.Data.Sqlite;
using Xunit;
using Qord.Sfu;
using Qord.Sfu.Storage;

namespace Qord.Sfu.Tests;

// Provider-neutral conflict semantics + the shared-factory composition
// (storage-providers_20260929 Phase 1): stores over ONE QordDb, UNIQUE
// races surfacing as StorageConflictException, and the session-level
// safety net answering ERR while the socket stays alive.
public class StorageConflictTests : IAsyncDisposable
{
    private readonly string _dbPath = Path.Combine(Path.GetTempPath(), $"qord-conflict-{Guid.NewGuid():N}.db");

    // ----- Store seam: neutral conflict type.

    [Fact]
    public void DuplicateIdentityLinkSurfacesNeutralConflict()
    {
        var users = new SqliteUserStore(_dbPath);
        var user = users.Create("rene", UserRoles.Member);
        var identities = new SqliteIdentityStore(_dbPath);
        identities.Link("google", "108452187654", "rene@gmail.com", user.Id);

        var ex = Assert.Throws<StorageConflictException>(() =>
            identities.Link("google", "108452187654", "rene@gmail.com", user.Id));
        Assert.IsType<SqliteException>(ex.InnerException);
    }

    [Fact]
    public void DuplicateClipShareIdSurfacesNeutralConflict()
    {
        var user = new SqliteUserStore(_dbPath).Create("uploader", UserRoles.Member);
        var clips = new SqliteClipStore(_dbPath);
        clips.Insert("general", recordingId: 1, uploader: user.Id, shareId: "ABCD2345",
            filePath: "/tmp/clip-a.qov", sizeBytes: 3, durationMs: 10, createdMs: 1);

        var ex = Assert.Throws<StorageConflictException>(() =>
            clips.Insert("general", recordingId: 1, uploader: user.Id, shareId: "ABCD2345",
                filePath: "/tmp/clip-b.qov", sizeBytes: 3, durationMs: 10, createdMs: 2));
        Assert.IsType<SqliteException>(ex.InnerException);
    }

    // ----- Composition: every store works over ONE shared factory.

    [Fact]
    public async Task SharedFactoryComposesEveryStoreOverOneDatabase()
    {
        var db = new QordDb(_dbPath);
        var chat = new SqliteChatStore(db);
        var tokens = new SqliteTokenStore(db);
        var users = new SqliteUserStore(db);
        var sessions = new SqliteSessionStore(db);
        var invites = new SqliteInviteStore(db);
        var bootstrap = new SqliteBootstrapStore(db);
        var identities = new SqliteIdentityStore(db);
        var bots = new SqliteBotStore(db);
        var mods = new SqliteModStore(db);
        var roomAccess = new SqliteRoomAccessStore(db);
        var edits = new SqliteEditStore(db);
        var recordings = new SqliteRecordingStore(db);
        var clips = new SqliteClipStore(db);
        var reactions = new SqliteReactionStore(db);
        var identity = new IdentityStores(db);

        var user = users.Create("rene", UserRoles.Member);
        users.AddMembership(user.Id, "general");
        Assert.True(users.IsMember(user.Id, "general"));

        var msgId = await chat.AppendAsync("general", "rene", user.Id, "hello", 1);
        Assert.True(msgId > 0);
        Assert.Single(await chat.RecentAsync("general", 10));

        var invite = invites.Mint("general", 1);
        Assert.True(invites.TryConsume(invite, "general", nowMs: 2));
        Assert.False(invites.TryConsume(invite, "general", nowMs: 3)); // exhausted

        tokens.Mint("general"); // token store rides the same factory

        var sessionToken = sessions.Issue(user.Id);
        Assert.Equal(user.Id, sessions.Resolve(sessionToken));

        Assert.NotNull(bootstrap.EnsureBootstrapToken()); // fresh db issues once

        identities.Link("google", "sub-1", null, user.Id);
        Assert.Equal(user.Id, identities.Resolve("google", "sub-1")!.UserId);

        var (bot, botToken) = bots.Mint("jukebox", "general");
        Assert.Equal(UserRoles.Bot, bots.Resolve(botToken)!.Role);

        mods.Add("general", user.Id, ModActionKind.VoiceMute, expiresMs: null, reason: null, createdBy: "owner");
        Assert.NotNull(mods.ActiveLookup("general", user.Id, ModActionKind.VoiceMute, nowMs: 4));

        roomAccess.SetSettings("general", RoomAccess.Member, RoomAccess.Member, slowmodeSeconds: 5);
        Assert.Equal(5, roomAccess.Settings("general").SlowmodeSeconds);

        var edit = edits.Create("general", user.Id, "intro", "{}");
        Assert.Equal("intro", edits.Find(edit.Id)!.Title);

        var rec = recordings.Insert("general", sid: 1, publisher: user.Id, filePath: "/tmp/a.qov", startedMs: 1);
        Assert.Equal("recording", recordings.Find(rec.Id)!.State);
        recordings.InsertSession("general", startedMs: 1);
        Assert.NotNull(recordings.FindActiveSession("general"));

        clips.Insert("general", rec.Id, user.Id, "QWERT123", "/tmp/c.qov", 1, 1, 1);
        Assert.NotNull(clips.FindByShareId("QWERT123"));

        reactions.React(msgId, user.Id, "👍", createdMs: 5);
        Assert.Equal(1, reactions.Summaries(msgId)[0].Count);

        // The composite resolves the same family over the shared factory.
        Assert.Equal(user.Id, identity.Users.Find(user.Id)!.Id);
    }

    // ----- Session-level safety net: storage faults are ERRs, socket survives.

    [Theory]
    [InlineData("neutral")]
    [InlineData("raw")]
    public async Task StorageFaultFromChatStoreErrsAndSocketSurvives(string mode)
    {
        Exception thrown = mode == "neutral"
            ? new StorageConflictException("simulated", new SqliteException("simulated conflict", 19))
            : new SqliteException("simulated storage fault", 1); // untranslated provider fault
        await using var host = new SfuHost(chatStore: new ThrowingChatStore(thrown));
        var wsUrl = (await host.StartAsync()).TrimEnd('/').Replace("http://", "ws://") + "/ws";

        var ws = new ClientWebSocket();
        await ws.ConnectAsync(new Uri(wsUrl), CancellationToken.None);
        await SendLineAsync(ws, "JOIN general name=alice");
        Assert.Equal("OK", await ReadLineAsync(ws));
        await SendLineAsync(ws, $"AUTH {host.MintToken("general")}");
        Assert.Equal("OK", await ReadLineAsync(ws));
        await ConsumeBackfillAsync(ws);

        // The persistence fault surfaces as ERR — never a dropped socket.
        await SendLineAsync(ws, "MSG text=boom");
        var first = await ReadLineAsync(ws);
        Assert.StartsWith("ERR", first);
        Assert.Contains("conflict", first);

        // The session is still alive and processing lines afterwards.
        await SendLineAsync(ws, "MSG text=again");
        var second = await ReadLineAsync(ws);
        Assert.StartsWith("ERR", second);
        Assert.Contains("conflict", second);

        ws.Dispose();
    }

    private sealed class ThrowingChatStore(Exception thrown) : IChatStore
    {
        public Task<long> AppendAsync(string room, string sender, string text, long tsMs) => throw thrown;

        public Task<long> AppendAsync(string room, string sender, long? senderUid, string text, long tsMs) => throw thrown;

        public StoredMessage? FindMessage(long id) => null;

        public Task TombstoneAsync(long id) => Task.CompletedTask;

        public Task<bool> EditAsync(long id, long senderUid, string text, long editedMs) => Task.FromResult(false);

        public Task<IReadOnlyList<ChatMessage>> RecentAsync(string room, int limit)
            => Task.FromResult<IReadOnlyList<ChatMessage>>([]);

        public Task<ChatPage> PageBeforeAsync(string room, long beforeId, int limit)
            => Task.FromResult(new ChatPage([], false));

        public Task<IReadOnlyList<ChatSearchRow>> SearchAsync(string room, string query, int limit = 20)
            => Task.FromResult<IReadOnlyList<ChatSearchRow>>([]);

        public Task<long> PurgeAsync(string room, long? user, int last) => Task.FromResult(0L);
    }

    // ----- Loopback plumbing (ChatLoopbackTests pattern).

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

    public ValueTask DisposeAsync()
    {
        try
        {
            Microsoft.Data.Sqlite.SqliteConnection.ClearAllPools();
            File.Delete(_dbPath);
        }
        catch (IOException)
        {
        }
        return ValueTask.CompletedTask;
    }
}
