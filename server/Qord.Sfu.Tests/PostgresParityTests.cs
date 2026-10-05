using Dapper;
using Npgsql;
using Xunit;
using Qord.Sfu.Storage;

namespace Qord.Sfu.Tests;

// Postgres provider parity (storage-providers_20260929 Phase 3). Gated on
// QORD_TEST_PG (an Npgsql connection string; the test creates and drops its
// own uniquely-named database per test):
//   docker run --rm -e POSTGRES_PASSWORD=qord -p 5432:5432 postgres:16
//   QORD_TEST_PG="Host=127.0.0.1;Username=postgres;Password=qord;Database=postgres" \
//     dotnet test --filter FullyQualifiedName~PostgresParityTests
// Without the variable every test returns immediately (CI boxes without
// docker stay green); the SQLite suites always run.
public class PostgresParityTests : IDisposable
{
    private static readonly string? BaseConn = Environment.GetEnvironmentVariable("QORD_TEST_PG");

    private readonly string? _dbName;
    private readonly string? _connString;

    public PostgresParityTests()
    {
        if (BaseConn is null)
            return;
        _dbName = "qord_parity_" + Guid.NewGuid().ToString("N")[..12];
        var admin = new NpgsqlConnectionStringBuilder(BaseConn) { Database = "postgres" }.ConnectionString;
        using var c = new NpgsqlConnection(admin);
        // The name is guid-derived, never user input; CREATE DATABASE
        // cannot take bound parameters.
        c.Execute($"CREATE DATABASE {_dbName}");
        _connString = new NpgsqlConnectionStringBuilder(BaseConn) { Database = _dbName }.ConnectionString;
    }

    [Fact]
    public async Task FullStoreBatteryOverSharedPgFactory()
    {
        if (_connString is null)
            return;
        var family = StorageFamilies.Compose(new PgDb(_connString));
        var db = family.Db;
        var chat = family.Chat;
        var tokens = family.Tokens;
        var users = family.Identity.Users;
        var sessions = family.Identity.Sessions;
        var invites = family.Identity.Invites;
        var bootstrap = family.Identity.Bootstrap;
        var identities = family.Identity.Identities;
        var bots = family.Identity.Bots;
        var mods = family.Identity.Mods;
        var roomAccess = family.RoomAccess;
        var edits = family.Edits;
        var recordings = new PgRecordingStore(db);
        var clips = new PgClipStore(db);
        var uploads = family.Uploads;
        var reactions = family.Reactions;

        var user = users.Create("rene", UserRoles.Member);
        users.AddMembership(user.Id, "general");
        Assert.True(users.IsMember(user.Id, "general"));

        var msgId = await chat.AppendAsync("general", "rene", user.Id, "hello", 1);
        Assert.True(msgId > 0);
        var recent = await chat.RecentAsync("general", 10);
        Assert.Single(recent);
        Assert.Equal("hello", recent[0].Text);

        // Page-before parity (history-pagination_20261005): strictness,
        // wire order and the honest remaining flag match the SQLite store.
        var pageId = await chat.AppendAsync("general", "rene", user.Id, "page two", 2);
        var page = await chat.PageBeforeAsync("general", pageId, limit: 10);
        Assert.Single(page.Messages);
        Assert.Equal("hello", page.Messages[0].Text);
        Assert.False(page.Remaining);
        var bigPage = await chat.PageBeforeAsync("general", long.MaxValue, limit: 10);
        Assert.Equal(2, bigPage.Messages.Count);
        Assert.True(bigPage.Messages[0].Id < bigPage.Messages[1].Id);

        // Uploads parity (chat-uploads_20261005): verbatim metadata, share
        // conflict surfaces as StorageConflictException, delete is real.
        uploads.Insert("general", user.Id, "ABCD2345", "parity.png", "image/png", "/x/p", 3, 7);
        Assert.Equal("parity.png", uploads.FindByShareId("ABCD2345")!.Name);
        Assert.Throws<StorageConflictException>(
            () => uploads.Insert("general", user.Id, "ABCD2345", "other.png", "image/png", "/x/o", 1, 8));
        var upRow = uploads.FindByShareId("ABCD2345")!;
        uploads.Delete(upRow.Id);
        Assert.Null(uploads.FindByShareId("ABCD2345"));

        var invite = invites.Mint("general", 1);
        Assert.True(invites.TryConsume(invite, "general", nowMs: 2));
        Assert.False(invites.TryConsume(invite, "general", nowMs: 3));

        tokens.Mint("general");
        var sessionToken = sessions.Issue(user.Id);
        Assert.Equal(user.Id, sessions.Resolve(sessionToken));

        var boot = bootstrap.EnsureBootstrapToken();
        Assert.NotNull(boot);
        Assert.True(bootstrap.IsClaimable());
        Assert.True(bootstrap.TryRedeem(boot!));
        Assert.False(bootstrap.IsClaimable());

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
        // Edit shares (editor-share-mix_20261001) — provider parity with
        // the SQLite store: set, read back, look up by share, conflict.
        Assert.Null(edits.Find(edit.Id)!.Share);
        Assert.True(edits.SetShare(edit.Id, "02345678"));
        Assert.Equal("02345678", edits.Find(edit.Id)!.Share);
        Assert.Equal(edit.Id, edits.FindByShare("02345678")!.Id);
        var other = edits.Create("general", user.Id, "second", "{}");
        Assert.Throws<StorageConflictException>(() => edits.SetShare(other.Id, "02345678"));

        var rec = recordings.Insert("general", sid: 1, publisher: user.Id, filePath: "/tmp/a.qov", startedMs: 1);
        Assert.Equal("recording", recordings.Find(rec.Id)!.State);
        Assert.Equal(1, (int)recordings.Find(rec.Id)!.Sid); // byte round-trip through integer column
        recordings.InsertSession("general", startedMs: 1);
        Assert.NotNull(recordings.FindActiveSession("general"));

        clips.Insert("general", rec.Id, user.Id, "QWERT123", "/tmp/c.qov", 1, 1, 1);
        Assert.NotNull(clips.FindByShareId("QWERT123"));

        var reacted = reactions.React(msgId, user.Id, "👍", createdMs: 5);
        Assert.True(reacted.Added);
        Assert.Equal(1, reactions.Summaries(msgId)[0].Count);
        // Idempotent duplicate react — the race is the no-op path.
        Assert.False(reactions.React(msgId, user.Id, "👍", createdMs: 6).Added);

        Assert.Equal(user.Id, family.Identity.Users.Find(user.Id)!.Id);
    }

    [Fact]
    public void DuplicateLinkAndShareIdSurfaceNeutralConflict()
    {
        if (_connString is null)
            return;
        var users = new PgUserStore(new PgDb(_connString));
        var user = users.Create("rene", UserRoles.Member);
        var identities = new PgIdentityStore(new PgDb(_connString));
        identities.Link("google", "sub-dup", null, user.Id);

        var linkEx = Assert.Throws<StorageConflictException>(() =>
            identities.Link("google", "sub-dup", null, user.Id));
        Assert.IsType<PostgresException>(linkEx.InnerException);

        var clips = new PgClipStore(new PgDb(_connString));
        clips.Insert("general", 1, user.Id, "ABCD2345", "/tmp/a.qov", 1, 1, 1);
        var shareEx = Assert.Throws<StorageConflictException>(() =>
            clips.Insert("general", 1, user.Id, "ABCD2345", "/tmp/b.qov", 1, 1, 2));
        Assert.IsType<PostgresException>(shareEx.InnerException);
    }

    [Fact]
    public async Task SearchRanksTombstonesHonestAndNeverErrorsOnHostileQueries()
    {
        if (_connString is null)
            return;
        var db = new PgDb(_connString);
        var chat = new PgChatStore(db);
        var reactions = new PgReactionStore(db);

        var bravo = await chat.AppendAsync("general", "a", null, "alpha bravo", 1);
        await chat.AppendAsync("general", "b", null, "alpha charlie", 2);

        var hits = await chat.SearchAsync("general", "alpha");
        Assert.Equal(2, hits.Count);

        Assert.Single(await chat.SearchAsync("general", "bravo"));

        // Hyphenated barewords broke FTS5 (column-filter parse error); the
        // PG query grammar must simply answer, whatever it decides.
        _ = await chat.SearchAsync("general", "release-v2 OR **(");

        // Tombstone honesty: text cleared ⇒ tsvector empties ⇒ gone, and
        // the tombstone cascade trigger removed the reaction.
        reactions.React(bravo, userId: 1, "👍", createdMs: 3);
        await chat.TombstoneAsync(bravo);
        Assert.Single(await chat.SearchAsync("general", "alpha"));
        Assert.Empty(reactions.Summaries(bravo));
    }

    [Fact]
    public async Task EditReindexesSearchAndStampsEditedMs()
    {
        if (_connString is null)
            return;
        var db = new PgDb(_connString);
        var chat = new PgChatStore(db);

        var id = await chat.AppendAsync("general", "kim", 7, "grumpy cat demands snacks", 1);
        Assert.Single(await chat.SearchAsync("general", "snacks"));

        // Author-only seam (message-editing_20261005): a mismatching uid or
        // a tombstoned row refuses; the author's edit lands and the
        // generated tsvector reindexes the new text automatically.
        Assert.False(await chat.EditAsync(id, 9, "hijack", 1));
        Assert.True(await chat.EditAsync(id, 7, "grumpy dog demands walks", 2000));
        Assert.Single(await chat.SearchAsync("general", "walks"));
        Assert.Empty(await chat.SearchAsync("general", "snacks"));

        var row = (await chat.RecentAsync("general", 10)).Single(m => m.Id == id);
        Assert.Equal("grumpy dog demands walks", row.Text);
        Assert.Equal(2000, row.EditedMs);
    }

    [Fact]
    public void ReopenHealsDroppedTableAndKeepsMigrationMarker()
    {
        if (_connString is null)
            return;
        var first = new PgDb(_connString);
        using (var probe = new NpgsqlConnection(_connString))
            probe.Execute("DROP TABLE reactions");

        var _ = new PgDb(_connString); // every-open schema reconciliation
        using (var probe = new NpgsqlConnection(_connString))
        {
            probe.Execute("INSERT INTO reactions (message_id, user_id, emoji, created_ms) VALUES (1, 1, '👍', 1)");
            // Exactly one migration marker: reopen must not duplicate it.
            Assert.Equal(1, probe.ExecuteScalar<long>("SELECT COUNT(*) FROM schema_migrations WHERE version = 1"));
        }
    }

    [Fact]
    public void ExplicitIdImportsRequireSequenceRealignment()
    {
        if (_connString is null)
            return;
        var db = new PgDb(_connString);
        var users = new PgUserStore(db);
        using (var probe = new NpgsqlConnection(_connString))
        {
            // The Phase 5 importer inserts rows with their SQLite ids.
            probe.Execute("""
                INSERT INTO users (id, name, discrim, role, created_ms)
                VALUES (500, 'imported', '1234', 'member', 1)
                """);
            // Without realignment the sequence would collide with imported
            // ids — the importer setvals every table after import.
            probe.Execute("SELECT setval(pg_get_serial_sequence('users', 'id'), (SELECT MAX(id) FROM users))");
        }

        var created = users.Create("post-import", UserRoles.Member);
        Assert.True(created.Id > 500);
    }

    [Fact]
    public async Task ImportFromSqlitePopulatesProvider()
    {
        if (_connString is null)
            return;
        // Populate a real SQLite source through the stores.
        var sourcePath = Path.Combine(Path.GetTempPath(), $"qord-imp-{Guid.NewGuid():N}.db");
        try
        {
            var src = new QordDb(sourcePath);
            var user = new SqliteUserStore(src).Create("rene", UserRoles.Owner);
            var token = new SqliteSessionStore(src).Issue(user.Id);
            var msgId = await new SqliteChatStore(src).AppendAsync("general", "rene", user.Id, "imported hello", 42);
            new SqliteReactionStore(src).React(msgId, user.Id, "👍", createdMs: 43);

            var imported = SqliteImporter.Import(new PgDb(_connString), sourcePath);
            Assert.True(imported >= 4);

            // AUTH with a pre-import session token works on Postgres.
            var family = StorageFamilies.Compose(new PgDb(_connString));
            Assert.Equal(user.Id, family.Identity.Sessions.Resolve(token));
            var history = await family.Chat.RecentAsync("general", 10);
            Assert.Single(history);
            Assert.Equal("imported hello", history[0].Text);
            Assert.Equal(1, family.Reactions.Summaries(msgId)[0].Count);
            var fresh = family.Identity.Users.Create("post-import", UserRoles.Member);
            Assert.True(fresh.Id > user.Id); // sequence realigned
        }
        finally
        {
            try
            {
                Microsoft.Data.Sqlite.SqliteConnection.ClearAllPools();
                File.Delete(sourcePath);
            }
            catch (IOException)
            {
            }
        }
    }


    [Fact]
    public void ChannelRegistryBatteryOverProviderFactory()
    {
        if (_connString is null)
            return;
        var family = StorageFamilies.Compose(new PgDb(_connString!));
        var store = family.Channels;

        // Bootstrap defaults exist on a fresh database.
        Assert.NotNull(store.Find("general"));
        Assert.Equal("text", store.Find("general")!.Kind);
        Assert.NotNull(store.Find("Lounge"));
        Assert.Equal("voice", store.Find("Lounge")!.Kind);

        var gaming = store.CreateCategory("Gaming");
        var music = store.CreateCategory("Music");
        store.UpdateCategory(music, newName: null, position: 0);
        store.UpdateCategory(gaming, newName: null, position: 1);
        store.Create("fps", "voice", categoryId: gaming);
        store.Create("chill", "voice", categoryId: music);
        store.Create("memes", "text", topic: "shitposting", categoryId: gaming);

        var list = store.List();
        Assert.Equal(
            new[] { "general", "Lounge", "chill", "fps", "memes" },
            list.Select(c => c.Name).ToArray());
        Assert.Equal("Music", list[2].CategoryName);
        Assert.Equal("shitposting", list[4].Topic);

        Assert.Throws<StorageConflictException>(() => store.Create("fps", "text"));
        Assert.Throws<InvalidOperationException>(() => store.Create("x", "text", categoryId: 4242));

        // Rename cascade: data rows move with the channel.
        var db = family.Db;
        store.Create("old", "text");
        family.Chat.AppendAsync("old", "rene", null, "cascade", 1).Wait();
        store.Rename("old", "renamed");
        Assert.Null(store.Find("old"));
        Assert.NotNull(store.Find("renamed"));
        var history = family.Chat.RecentAsync("renamed", 10).Result;
        Assert.Single(history);

        // Archive round trip.
        store.SetArchived("renamed", true);
        Assert.True(store.Find("renamed")!.IsArchived);
        store.SetArchived("renamed", false);
        Assert.False(store.Find("renamed")!.IsArchived);

        // Category delete uncategorizes.
        store.DeleteCategory(music);
        Assert.Empty(store.ListCategories().Where(c => c.Id == music));
        Assert.Null(store.Find("chill")!.CategoryId);
    }

    public void Dispose()
    {
        if (_dbName is null)
            return;
        try
        {
            NpgsqlConnection.ClearAllPools();
            var admin = new NpgsqlConnectionStringBuilder(BaseConn!) { Database = "postgres" }.ConnectionString;
            using var c = new NpgsqlConnection(admin);
            c.Execute($"DROP DATABASE IF EXISTS {_dbName} WITH (FORCE)");
        }
        catch (PostgresException)
        {
            // Best-effort cleanup; a leaked parity database is harmless.
        }
    }
}
