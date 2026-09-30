using Dapper;
using Microsoft.Data.Sqlite;
using Xunit;
using Qord.Sfu.Storage;

namespace Qord.Sfu.Tests;

// The explicit channel registry (channel-lifecycle_20260929 Phase 1):
// channels + categories as first-class rows, the rename cascade across
// every name-keyed table, migration backfill for rooms that already have
// data, and bootstrap defaults (general + Lounge).
public class ChannelStoreTests : IDisposable
{
    private readonly string _dbPath = Path.Combine(Path.GetTempPath(), $"qord-chan-{Guid.NewGuid():N}.db");

    [Fact]
    public void FreshDatabaseBootstrapsGeneralTextAndLoungeVoice()
    {
        var store = new SqliteChannelStore(_dbPath);

        var general = store.Find("general");
        var lounge = store.Find("Lounge");
        Assert.NotNull(general);
        Assert.NotNull(lounge);
        Assert.Equal("text", general!.Kind);
        Assert.Equal("voice", lounge!.Kind);
        Assert.False(general.IsArchived);
        Assert.Null(general.CategoryId);
        // Uncategorized first, then by position: general before Lounge.
        var list = store.List();
        Assert.Equal("general", list[0].Name);
        Assert.Equal("Lounge", list[1].Name);
    }

    [Fact]
    public void MigrationBackfillsChannelsForRoomsWithData()
    {
        // A pre-channels database with data in name-keyed tables.
        var db = new QordDb(_dbPath);
        new SqliteUserStore(db).Create("rene", UserRoles.Owner);
        new SqliteChatStore(db).AppendAsync("legacy", "rene", null, "old chat", 1).Wait();
        new SqliteUserStore(db).AddMembership(1, "legacy");
        new SqliteRecordingStore(db).Insert("legacy", sid: 1, publisher: 1, filePath: "/tmp/x.qov", startedMs: 1);
        using (var probe = Open())
        {
            probe.Execute("DROP TABLE channels");
            probe.Execute("DROP TABLE channel_categories");
            probe.Execute("PRAGMA user_version = 5");
        }

        var _ = new QordDb(_dbPath); // re-run migration v6: backfill

        var store = new SqliteChannelStore(_dbPath);
        var legacy = store.Find("legacy");
        Assert.NotNull(legacy);
        Assert.Equal("text", legacy!.Kind); // backfill kind is text, advisory
        Assert.Null(legacy.CategoryId);
        Assert.False(legacy.IsArchived);
        // Defaults are NOT inserted when data already backfilled rooms —
        // except general if absent: legacy has data but no general.
        Assert.NotNull(store.Find("general"));
    }

    [Fact]
    public void CreateAndListOrderUncategorizedFirstThenCategories()
    {
        var store = new SqliteChannelStore(_dbPath);
        var cats = store.ListCategories();
        Assert.Empty(cats);

        var gaming = store.CreateCategory("Gaming");
        var music = store.CreateCategory("Music");
        store.UpdateCategory(music, newName: null, position: 0); // Music before Gaming
        store.UpdateCategory(gaming, newName: null, position: 1);

        // general + Lounge exist from bootstrap; appended channels land after.
        store.Create("fps", "voice", categoryId: gaming);
        store.Create("chill", "voice", categoryId: music);
        store.Create("memes", "text", categoryId: gaming);

        var list = store.List();
        Assert.Equal(
            new[] { "general", "Lounge", "chill", "fps", "memes" },
            list.Select(c => c.Name).ToArray());
        // Lounge (uncategorized, position 1) follows general; then Music's
        // chill, then Gaming's fps + memes in position order.
        Assert.Equal("Music", list[2].CategoryName);
        Assert.Equal("Gaming", list[3].CategoryName);
    }

    [Fact]
    public void DuplicateCreateSurfacesConflict()
    {
        var store = new SqliteChannelStore(_dbPath);
        Assert.Throws<StorageConflictException>(() => store.Create("general", "text"));
    }

    [Fact]
    public void UnknownCategoryAndKindRefused()
    {
        var store = new SqliteChannelStore(_dbPath);
        Assert.Throws<InvalidOperationException>(() => store.Create("x", "text", categoryId: 4242));
        Assert.Throws<ArgumentException>(() => store.Create("x", "stage"));
        Assert.Throws<InvalidOperationException>(() => store.Rename("nope", "other"));
    }

    [Fact]
    public void RenameCascadesAcrossNameKeyedTables()
    {
        var db = new QordDb(_dbPath);
        var users = new SqliteUserStore(db);
        var user = users.Create("rene", UserRoles.Owner);
        users.AddMembership(user.Id, "old");
        new SqliteChatStore(db).AppendAsync("old", "rene", user.Id, "hello", 1).Wait();
        var roomAccess = new SqliteRoomAccessStore(db);
        roomAccess.SetSettings("old", RoomAccess.Member, RoomAccess.Member);
        roomAccess.SetRoomRole("old", user.Id, RoomAccess.Admin);
        var rec = new SqliteRecordingStore(db).Insert("old", sid: 1, publisher: user.Id,
            filePath: "/tmp/old.qov", startedMs: 1);
        var edits = new SqliteEditStore(db);
        edits.Create("old", user.Id, "cut", "{}");

        var store = new SqliteChannelStore(db);
        store.Create("old", "text"); // the registry row (data rows alone don't backfill post-migration)
        store.Rename("old", "renamed");

        // Every name-keyed table moved in one step.
        Assert.Null(store.Find("old"));
        Assert.NotNull(store.Find("renamed"));
        using var probe = Open();
        Assert.Equal(0, probe.ExecuteScalar<long>("SELECT COUNT(*) FROM messages WHERE room = 'old'"));
        Assert.Equal(1, probe.ExecuteScalar<long>("SELECT COUNT(*) FROM messages WHERE room = 'renamed'"));
        Assert.Equal(1, probe.ExecuteScalar<long>("SELECT COUNT(*) FROM room_members WHERE room = 'renamed'"));
        Assert.Equal("member", probe.ExecuteScalar<string>("SELECT post_min FROM room_settings WHERE room = 'renamed'"));
        Assert.Equal(0, probe.ExecuteScalar<long>("SELECT COUNT(*) FROM room_roles WHERE room = 'old'"));
        Assert.Equal(1, probe.ExecuteScalar<long>("SELECT COUNT(*) FROM recordings WHERE room = 'renamed'"));
        Assert.Equal(1, probe.ExecuteScalar<long>("SELECT COUNT(*) FROM edits WHERE room = 'renamed'"));
        // The chat store answers under the new name.
        Assert.Single(new SqliteChatStore(db).RecentAsync("renamed", 10).Result);
        _ = rec;
    }

    [Fact]
    public void RenameToExistingNameSurfacesConflict()
    {
        var store = new SqliteChannelStore(_dbPath);
        Assert.Throws<StorageConflictException>(() => store.Rename("general", "Lounge"));
    }

    [Fact]
    public void ArchiveToggleRoundTrips()
    {
        var store = new SqliteChannelStore(_dbPath);
        store.SetArchived("general", true);
        Assert.True(store.Find("general")!.IsArchived);
        store.SetArchived("general", false);
        Assert.False(store.Find("general")!.IsArchived);
    }

    [Fact]
    public void CategoryCrudAndDeleteUncategorizes()
    {
        var store = new SqliteChannelStore(_dbPath);
        var cat = store.CreateCategory("Gaming");
        store.Create("fps", "voice", categoryId: cat);

        store.UpdateCategory(cat, newName: "Games", position: 3);
        Assert.Equal("Games", store.ListCategories()[0].Name);
        Assert.Equal(3, store.ListCategories()[0].Position);

        store.DeleteCategory(cat);
        Assert.Empty(store.ListCategories());
        var fps = store.Find("fps")!;
        Assert.Null(fps.CategoryId); // channels survive, uncategorized
        Assert.Null(fps.CategoryName);
    }

    private SqliteConnection Open()
    {
        var connection = new SqliteConnection(new SqliteConnectionStringBuilder { DataSource = _dbPath }.ToString());
        connection.Open();
        return connection;
    }

    public void Dispose()
    {
        try
        {
            SqliteConnection.ClearAllPools();
            File.Delete(_dbPath);
        }
        catch (IOException)
        {
        }
    }
}
