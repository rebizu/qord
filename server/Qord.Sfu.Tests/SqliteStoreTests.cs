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
        using var store = Open();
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
        using var store = Open();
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
        using var store = Open();
        await store.AppendAsync("general", "alice", "for general", tsMs: 1);
        await store.AppendAsync("gaming", "bob", "for gaming", tsMs: 2);

        Assert.Single(await store.RecentAsync("general", 10));
        Assert.Single(await store.RecentAsync("gaming", 10));
    }

    [Fact]
    public async Task MessagesSurviveReopeningTheDatabase()
    {
        using (var store = Open())
            await store.AppendAsync("general", "alice", "durable", tsMs: 42);

        using var reopened = Open();
        var recent = await reopened.RecentAsync("general", 10);

        Assert.Single(recent);
        Assert.Equal("durable", recent[0].Text);
        Assert.Equal(42, recent[0].TsMs);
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
        using (var store = new SqliteTokenStore(_dbPath))
            token = store.Mint("general");

        using var reopened = new SqliteTokenStore(_dbPath);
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
