using Dapper;
using Microsoft.Data.Sqlite;
using Xunit;
using Qord.Sfu.Storage;

namespace Qord.Sfu.Tests;

// Moderation completion (moderation-completion_20260930 Phase 1): the
// audit trail (every admin verb outcome, filterable, newest-first) and
// the bulk purge (hard delete, last-N per user optional, FTS + reactions
// cleaned by the existing triggers).
public class ModerationCompletionStoreTests : IDisposable
{
    private readonly string _dbPath = Path.Combine(Path.GetTempPath(), $"qord-modc-{Guid.NewGuid():N}.db");

    [Fact]
    public void AuditAppendsAndListsFilteredNewestFirst()
    {
        var store = new SqliteAuditStore(_dbPath);
        store.Append(actorUser: 1, actorName: "boss", action: "KICK", room: "general", target: "7", detail: "spam", ok: true);
        store.Append(actorUser: 1, actorName: "boss", action: "PURGE", room: "gaming", target: null, detail: null, ok: true);
        store.Append(actorUser: 2, actorName: "kim", action: "KICK", room: "general", target: "7", detail: null, ok: false);

        var all = store.List(actor: null, room: null, action: null, limit: 200);
        Assert.Equal(3, all.Count);
        Assert.Equal("KICK", all[0].Action); // newest first
        Assert.False(all[0].IsOk);

        var byRoom = store.List(actor: null, room: "gaming", action: null, limit: 200);
        Assert.Single(byRoom);
        Assert.Equal("PURGE", byRoom[0].Action);

        var byActor = store.List(actor: 2, room: null, action: null, limit: 200);
        Assert.Single(byActor);
        Assert.False(byActor[0].IsOk);

        var byAction = store.List(actor: null, room: null, action: "PURGE", limit: 200);
        Assert.Single(byAction);

        var capped = store.List(actor: null, room: null, action: null, limit: 2);
        Assert.Equal(2, capped.Count);
    }

    [Fact]
    public void PurgeHardDeletesLastNAndCleansFtsAndReactions()
    {
        var db = new QordDb(_dbPath);
        var users = new SqliteUserStore(db);
        var user = users.Create("rene", UserRoles.Member);
        var chat = new SqliteChatStore(db);
        var reactions = new SqliteReactionStore(db);

        // Five messages; reactions on the two newest; searchable text.
        var ids = new List<long>();
        for (var i = 1; i <= 5; i++)
        {
            var id = chat.AppendAsync("general", "rene", user.Id, $"purge target number {i}", i).Result;
            ids.Add(id);
        }
        reactions.React(ids[3], user.Id, "👍", createdMs: 90);
        reactions.React(ids[4], user.Id, "🔥", createdMs: 91);
        Assert.Single(reactions.Summaries(ids[4])); // 🔥 only

        var purged = chat.PurgeAsync("general", user: null, last: 2).Result;
        Assert.Equal(2, purged);

        // Hard delete: the two newest rows are GONE (no tombstones), the
        // older three survive in order.
        using (var probe = Open())
        {
            Assert.Equal(3, probe.ExecuteScalar<long>("SELECT COUNT(*) FROM messages"));
            Assert.Equal(0, probe.ExecuteScalar<long>(
                "SELECT COUNT(*) FROM messages WHERE id IN (" + string.Join(",", ids[3], ids[4]) + ")"));
            Assert.Equal(1, probe.ExecuteScalar<long>(
                "SELECT COUNT(*) FROM messages WHERE id = " + ids[2]));
            // FTS cleaned by the delete trigger: the PURGED rows are out of
            // the index (the survivors legitimately still match 'purge').
            Assert.Equal(0, probe.ExecuteScalar<long>(
                "SELECT COUNT(*) FROM messages_fts WHERE messages_fts MATCH 'purge'"
                + " AND rowid IN (" + string.Join(",", ids[3], ids[4]) + ")"));
            // Reactions cascaded away with their messages.
            Assert.Equal(0, probe.ExecuteScalar<long>("SELECT COUNT(*) FROM reactions"));
        }

        var recent = chat.RecentAsync("general", 10).Result;
        Assert.Equal(3, recent.Count);
        Assert.Equal("purge target number 3", recent[^1].Text);
    }

    [Fact]
    public void PurgePerUserOnlyTouchesThatUsersMessages()
    {
        var db = new QordDb(_dbPath);
        var users = new SqliteUserStore(db);
        var alice = users.Create("alice", UserRoles.Member);
        var bob = users.Create("bob", UserRoles.Member);
        var chat = new SqliteChatStore(db);
        for (var i = 1; i <= 4; i++) chat.AppendAsync("general", "alice", alice.Id, $"a{i}", i).Wait();
        for (var i = 1; i <= 2; i++) chat.AppendAsync("general", "bob", bob.Id, $"b{i}", i).Wait();

        var purged = chat.PurgeAsync("general", user: alice.Id, last: 10).Result;
        Assert.Equal(4, purged);

        var recent = chat.RecentAsync("general", 10).Result;
        Assert.Equal(2, recent.Count);
        Assert.All(recent, m => Assert.Equal("bob", m.Sender));
    }

    [Fact]
    public void PurgeClampsToAvailableRowsAndOtherRoomsUnaffected()
    {
        var db = new QordDb(_dbPath);
        var chat = new SqliteChatStore(db);
        chat.AppendAsync("general", "a", null, "one", 1).Wait();
        chat.AppendAsync("gaming", "a", null, "two", 2).Wait();

        var purged = chat.PurgeAsync("general", user: null, last: 500).Result; // clamp: only 1 exists
        Assert.Equal(1, purged);
        Assert.Single(chat.RecentAsync("gaming", 10).Result);
        Assert.Empty(chat.RecentAsync("general", 10).Result);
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
