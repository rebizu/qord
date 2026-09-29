using Dapper;
using Qord.Sfu.Storage;
using Xunit;

namespace Qord.Sfu.Tests;

// Reactions store (reactions_20260929 phase 1): attributed emoji toggles per
// (message, user, emoji) — one reaction per emoji per user, many emojis
// allowed. Aggregates carry bounded reactor names for the wire; tombstones
// and hard deletes cascade the rows away via triggers (foreign keys are NOT
// enforced on qord connections — the FTS triggers are the house precedent).
public class ReactionsStoreTests : IDisposable
{
    private readonly string _dbPath = Path.Combine(Path.GetTempPath(), $"qord-react-{Guid.NewGuid():N}.db");
    private readonly QordDb _db;
    private readonly SqliteReactionStore _store;
    private readonly SqliteChatStore _chat;
    private readonly SqliteUserStore _users;

    public ReactionsStoreTests()
    {
        _db = new QordDb(_dbPath);
        _store = new SqliteReactionStore(_db);
        _chat = new SqliteChatStore(_db);
        _users = new SqliteUserStore(_dbPath);
    }

    /// <summary>Real account rows (name join material); ids 1..N in order.</summary>
    private void SeedUsers(int count)
    {
        for (var i = 0; i < count; i++)
            _users.Create($"user{i}", UserRoles.Member);
    }

    private async Task<long> SeedMessageAsync(string text = "hello")
        => await _chat.AppendAsync("general", "alice", text, 1_000);

    [Fact]
    public async Task ReactIsIdempotentPerUserAndCountsDistinctReactions()
    {
        SeedUsers(4);
        var msg = await SeedMessageAsync();

        var first = _store.React(msg, 1, "👍", 1_100);
        Assert.True(first.Added);
        Assert.Equal(1, first.Count);

        // Same user, same emoji: idempotent — no duplicate row, count holds.
        var again = _store.React(msg, 1, "👍", 1_200);
        Assert.False(again.Added);
        Assert.Equal(1, again.Count);

        // A second user lifts the count; a second emoji is its own group.
        Assert.Equal(2, _store.React(msg, 2, "👍", 1_300).Count);
        Assert.Equal(1, _store.React(msg, 1, "❤️", 1_400).Count);
    }

    [Fact]
    public async Task UnreactRemovesAndReportsTheRemainingCount()
    {
        SeedUsers(4);
        var msg = await SeedMessageAsync();
        _store.React(msg, 1, "👍", 1_100);
        _store.React(msg, 2, "👍", 1_200);

        var removed = _store.Unreact(msg, 1, "👍");
        Assert.True(removed.Removed);
        Assert.Equal(1, removed.Count);

        // Unreacting a pair that isn't there is idempotent.
        var missing = _store.Unreact(msg, 1, "👍");
        Assert.False(missing.Removed);
        Assert.Equal(1, missing.Count);
    }

    [Fact]
    public async Task SummariesGroupByEmojiWithBoundedNames()
    {
        SeedUsers(12);
        var msg = await SeedMessageAsync();
        for (var u = 1; u <= 12; u++)
            _store.React(msg, u, "👍", 1_000 + u);
        _store.React(msg, 1, "🎉", 2_000);

        var summaries = _store.Summaries(msg);
        Assert.Equal(2, summaries.Count);
        var up = summaries.Single(s => s.Emoji == "👍");
        Assert.Equal(12, up.Count);
        // Names are the first ten reactors in reaction order.
        Assert.Equal(10, up.Names.Count);
        Assert.Equal("user0", up.Names[0]);
        Assert.Equal("user9", up.Names[9]);
    }

    [Fact]
    public async Task TombstoneCascadeRemovesTheReactions()
    {
        SeedUsers(4);
        var msg = await SeedMessageAsync();
        _store.React(msg, 1, "👍", 1_100);

        await _chat.TombstoneAsync(msg);

        Assert.Empty(_store.Summaries(msg));
        Assert.Empty(_store.ForMessages([msg]));
    }

    [Fact]
    public async Task HardDeleteCascadeRemovesTheReactions()
    {
        SeedUsers(4);
        var msg = await SeedMessageAsync();
        _store.React(msg, 1, "🎉", 1_100);

        using (var connection = _db.OpenConnection())
            connection.Execute("DELETE FROM messages WHERE id = @id", new { id = msg });

        Assert.Empty(_store.Summaries(msg));
    }

    [Fact]
    public async Task ForMessagesReturnsOnlyReactedMessages()
    {
        SeedUsers(4);
        var reacted = await SeedMessageAsync("reacted");
        var bare = await SeedMessageAsync("bare");
        _store.React(reacted, 1, "😂", 1_100);

        var rows = _store.ForMessages([reacted, bare]);
        var row = Assert.Single(rows);
        Assert.Equal(reacted, row.MessageId);
        Assert.Equal("😂", row.Summary.Emoji);
    }

    [Fact]
    public async Task AnonymousUserZeroIsRefusedAtTheStoreSeam()
    {
        var msg = await SeedMessageAsync();
        Assert.Throws<ArgumentException>(() => _store.React(msg, 0, "👍", 1_100));
        Assert.Throws<ArgumentException>(() => _store.Unreact(msg, 0, "👍"));
    }

    [Fact]
    public async Task TableIsRecreatedOnReopenAfterDrop()
    {
        SeedUsers(2);
        using (var connection = _db.OpenConnection())
            connection.Execute("DROP TABLE reactions");

        // The next QordDb open re-runs the schema (IF NOT EXISTS) — a
        // pre-reactions database heals itself, no migration row needed.
        var reopened = new SqliteReactionStore(new QordDb(_dbPath));
        _users.Create("late", UserRoles.Member);
        var msg = await _chat.AppendAsync("general", "alice", "after drop", 2_000);
        Assert.True(reopened.React(msg, 1, "👍", 2_100).Added);
    }

    public void Dispose()
    {
        try
        {
            File.Delete(_dbPath);
        }
        catch (IOException)
        {
        }
    }
}
