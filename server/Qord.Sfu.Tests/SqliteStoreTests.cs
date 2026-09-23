using Dapper;
using Xunit;
using Qord.Sfu.Storage;

namespace Qord.Sfu.Tests;

// Chat persistence is SQLite + Dapper (owner decision 2026-09-21). These
// tests run against a real database file so reopen-proves-persistence.
public class SqliteChatStoreTests : IDisposable
{
    private readonly string _dbPath = Path.Combine(Path.GetTempPath(), $"qord-chat-{Guid.NewGuid():N}.db");

    private SqliteChatStore Open() => new(_dbPath);

    [Fact]
    public async Task AppendThenRecentReturnsMessagesInOrder()
    {
        var store = Open();
        await store.AppendAsync("general", "alice", "hello world", tsMs: 1000);
        await store.AppendAsync("general", "bob", "hi alice", tsMs: 2000);

        var recent = await store.RecentAsync("general", limit: 10);

        Assert.Equal(2, recent.Count);
        Assert.Equal("hello world", recent[0].Text);
        Assert.Equal("hi alice", recent[1].Text);
        Assert.Equal(1000, recent[0].TsMs);
    }

    [Fact]
    public async Task LimitReturnsNewestNInOldestFirstOrder()
    {
        var store = Open();
        for (int i = 1; i <= 5; i++)
            await store.AppendAsync("general", "alice", $"msg {i}", tsMs: i * 100);

        var recent = await store.RecentAsync("general", limit: 2);

        Assert.Equal(2, recent.Count);
        Assert.Equal("msg 4", recent[0].Text);
        Assert.Equal("msg 5", recent[1].Text);
    }

    [Fact]
    public async Task RoomsAreIsolated()
    {
        var store = Open();
        await store.AppendAsync("general", "alice", "for general", tsMs: 1);
        await store.AppendAsync("gaming", "bob", "for gaming", tsMs: 2);

        Assert.Single(await store.RecentAsync("general", 10));
        Assert.Single(await store.RecentAsync("gaming", 10));
    }

    [Fact]
    public async Task MessagesSurviveReopeningTheDatabase()
    {
        var store = Open();
        await store.AppendAsync("general", "alice", "durable", tsMs: 42);

        var reopened = Open();
        var recent = await reopened.RecentAsync("general", 10);

        Assert.Single(recent);
        Assert.Equal("durable", recent[0].Text);
        Assert.Equal(42, recent[0].TsMs);
    }

    // --- Search (message-search_20260923): external-content FTS5 over
    // messages, trigger-synced, rebuilt from history at schema init.

    [Fact]
    public async Task SearchFindsMatchesBestFirst()
    {
        var store = Open();
        await store.AppendAsync("general", "alice", "hello world", tsMs: 1000);
        await store.AppendAsync("general", "bob", "hello hello hello", tsMs: 2000);

        var rows = await store.SearchAsync("general", "hello");

        Assert.Equal(2, rows.Count);
        // bm25 favors the more frequent term: the triple-hello message ranks first.
        Assert.Equal("hello hello hello", rows[0].Text);
        Assert.Equal("hello world", rows[1].Text);
        Assert.Equal("bob", rows[0].From);
        Assert.Equal(2000, rows[0].TsMs);
        Assert.Equal("general", rows[0].Room);
        Assert.True(rows[0].Id > 0);
    }

    [Fact]
    public async Task SearchIsIsolatedPerRoom()
    {
        var store = Open();
        await store.AppendAsync("general", "alice", "rocket launch", tsMs: 1);
        await store.AppendAsync("gaming", "bob", "rocket land", tsMs: 2);

        var rows = await store.SearchAsync("general", "rocket");

        Assert.Single(rows);
        Assert.Equal("rocket launch", rows[0].Text);
    }

    [Fact]
    public async Task SearchClampsLimitToFiftyAndDefaultsToTwenty()
    {
        var store = Open();
        for (var i = 1; i <= 60; i++)
            await store.AppendAsync("general", "alice", "match needle", tsMs: i);

        Assert.Equal(50, (await store.SearchAsync("general", "needle", limit: 100)).Count);
        Assert.Equal(20, (await store.SearchAsync("general", "needle")).Count);
    }

    [Fact]
    public async Task RebuiltIndexFindsHistoryThatPredatesTheFtsTable()
    {
        var store = Open();
        await store.AppendAsync("general", "alice", "durable history", tsMs: 7);

        // Simulate a pre-FTS database: the rows exist, the index is empty.
        using (var connection = new Microsoft.Data.Sqlite.SqliteConnection(
                   new Microsoft.Data.Sqlite.SqliteConnectionStringBuilder { DataSource = _dbPath }.ToString()))
        {
            connection.Execute("DELETE FROM messages_fts");
        }

        // Reopening the database re-runs the schema (and its rebuild).
        var reopened = Open();
        var rows = await reopened.SearchAsync("general", "durable");

        Assert.Single(rows);
        Assert.Equal("durable history", rows[0].Text);
    }

    [Fact]
    public async Task SearchFallsBackToPhraseForSyntaxBreakingInput()
    {
        var store = Open();
        await store.AppendAsync("general", "alice", "weird paren ( stuff", tsMs: 5);

        // Raw "( paren" is invalid FTS5 MATCH syntax; the store must degrade
        // to a phrase match instead of throwing.
        var rows = await store.SearchAsync("general", "( paren");

        Assert.Single(rows);
        Assert.Equal("weird paren ( stuff", rows[0].Text);
    }

    [Fact]
    public async Task SearchFallsBackToPhraseForHyphenatedQueries()
    {
        // Hyphenated barewords parse as FTS5 column filters ("no such
        // column"), not syntax errors — the fallback must cover them too.
        var store = Open();
        await store.AppendAsync("general", "alice", "release v2 shipped", tsMs: 5);

        var rows = await store.SearchAsync("general", "release-v2");

        Assert.Single(rows);
        Assert.Equal("release v2 shipped", rows[0].Text);
    }

    [Fact]
    public async Task ConcurrentAppendsDoNotCollideOnTheConnection()
    {
        // Regression: stores now open one connection per operation; parallel
        // writers must never hit "second command while another is active".
        var store = Open();
        var writes = Enumerable.Range(0, 32).Select(i =>
            store.AppendAsync("general", $"user{i % 4}", $"msg {i}", tsMs: i));
        await Task.WhenAll(writes);

        Assert.Equal(32, (await store.RecentAsync("general", 100)).Count);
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

public class SqliteTokenStoreTests : IDisposable
{
    private readonly string _dbPath = Path.Combine(Path.GetTempPath(), $"qord-tok-{Guid.NewGuid():N}.db");

    [Fact]
    public async Task MintedTokenSurvivesReopeningAndStaysRoomScoped()
    {
        string token;
        var store = new SqliteTokenStore(_dbPath);
        token = store.Mint("general");

        var reopened = new SqliteTokenStore(_dbPath);
        Assert.True(reopened.Validate(token, "general"));
        Assert.False(reopened.Validate(token, "gaming"));
        await Task.CompletedTask;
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
