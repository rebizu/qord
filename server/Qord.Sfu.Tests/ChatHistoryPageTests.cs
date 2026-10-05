using Xunit;
using Qord.Sfu.Storage;

namespace Qord.Sfu.Tests;

// Page-before chat history (history-pagination_20261005 phase 1): the store
// seam behind the HISTORY verb. Strictly-older messages, wire order
// (oldest → newest, mirroring RecentAsync), with an honest `remaining`
// flag — the client's "load older" control hides only when the history is
// exhausted.
public class ChatHistoryPageTests : IDisposable
{
    private readonly string _dbPath = Path.Combine(Path.GetTempPath(), $"chatpage-{Guid.NewGuid():N}.db");
    private readonly QordDb _db;
    private readonly SqliteChatStore _chat;

    public ChatHistoryPageTests()
    {
        _db = new QordDb(_dbPath);
        _chat = new SqliteChatStore(_db);
    }

    public void Dispose()
    {
        try { File.Delete(_dbPath); } catch (IOException) { }
    }

    private async Task<long[]> SeedAsync(string room, int count)
    {
        var ids = new long[count];
        for (var i = 0; i < count; i++)
            ids[i] = await _chat.AppendAsync(room, "sender", $"msg {i + 1}", 1000 + i);
        return ids;
    }

    [Fact]
    public async Task PageBeforeReturnsStrictlyOlderMessagesInWireOrder()
    {
        var ids = await SeedAsync("general", 250);

        // Newest page: before the newest id (ids[249]) there are 249 older
        // messages; the page is the newest 100 of them → ids[149..248].
        var page = await _chat.PageBeforeAsync("general", ids[249], limit: 100);
        Assert.Equal(100, page.Messages.Count);
        Assert.True(page.Remaining);
        Assert.Equal(ids[149], page.Messages[0].Id); // oldest of the page
        Assert.Equal(ids[248], page.Messages[^1].Id);
        // Strictly older, ascending: every id below the cursor, in wire order.
        Assert.True(page.Messages[0].Id < page.Messages[^1].Id);
    }

    [Fact]
    public async Task PagesWalkToExhaustionWithAnHonestRemainingFlag()
    {
        var ids = await SeedAsync("general", 250);
        var cursor = ids[249];

        long paged = 0;
        while (true)
        {
            var page = await _chat.PageBeforeAsync("general", cursor, limit: 100);
            paged += page.Messages.Count;
            if (!page.Remaining)
            {
                Assert.All(page.Messages, m => Assert.True(m.Id < cursor));
                break;
            }
            Assert.Equal(100, page.Messages.Count);
            cursor = page.Messages[0].Id;
        }
        // 250 messages total; paging strictly below the newest id walks the
        // 249 older ones — the last page carries the remaining 49 with
        // remaining=false. Nothing dropped, no phantom page.
        Assert.Equal(249, paged);
    }

    [Fact]
    public async Task ShortRoomReturnsEverythingWithRemainingFalse()
    {
        await SeedAsync("general", 3);
        var page = await _chat.PageBeforeAsync("general", long.MaxValue, limit: 50);
        Assert.Equal(3, page.Messages.Count);
        Assert.False(page.Remaining);
    }

    [Fact]
    public async Task EmptyRoomAndForeignRoomsPageEmpty()
    {
        await SeedAsync("general", 5);
        var empty = await _chat.PageBeforeAsync("empty", long.MaxValue, limit: 50);
        Assert.Empty(empty.Messages);
        Assert.False(empty.Remaining);
        var other = await _chat.PageBeforeAsync("gaming", long.MaxValue, limit: 50);
        Assert.Empty(other.Messages);
    }

    [Fact]
    public async Task TombstonesReplayAsTombstones()
    {
        var ids = await SeedAsync("general", 5);
        await _chat.TombstoneAsync(ids[1]);
        var page = await _chat.PageBeforeAsync("general", long.MaxValue, limit: 50);
        var tombstoned = page.Messages.Single(m => m.Id == ids[1]);
        Assert.True(tombstoned.Deleted);
        Assert.Equal("", tombstoned.Text);
    }

    [Fact]
    public async Task InMemoryStoreMirrorsTheSeam()
    {
        var mem = new InMemoryChatStore();
        var ids = new List<long>();
        for (var i = 0; i < 7; i++)
            ids.Add(await mem.AppendAsync("general", "sender", $"m{i}", i));
        var page = await mem.PageBeforeAsync("general", ids[6], limit: 3);
        Assert.Equal(new[] { ids[3], ids[4], ids[5] }, page.Messages.Select(m => m.Id));
        Assert.True(page.Remaining);
        var last = await mem.PageBeforeAsync("general", page.Messages[0].Id, limit: 3);
        Assert.Equal(new[] { ids[0], ids[1], ids[2] }, last.Messages.Select(m => m.Id));
        Assert.False(last.Remaining);
    }
}
