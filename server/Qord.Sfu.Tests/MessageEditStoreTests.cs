using Xunit;
using Qord.Sfu.Storage;

namespace Qord.Sfu.Tests;

// Message editing (message-editing_20261005 phase 1): the store seam behind
// MSGEDIT. The store enforces the mechanical invariants — the row belongs
// to the expected author and is not a tombstone — while the session layer
// does the wire-level gating (joined, bot refusal, room match). FTS
// honesty rides the existing AFTER UPDATE OF text trigger; the search test
// pins it for edits explicitly (the moderation-core lesson: the UPDATE
// trigger is what keeps the index honest).
public class MessageEditStoreTests : IDisposable
{
    private readonly string _dbPath = Path.Combine(Path.GetTempPath(), $"msgedit-{Guid.NewGuid():N}.db");
    private readonly QordDb _db;
    private readonly SqliteChatStore _chat;

    public MessageEditStoreTests()
    {
        _db = new QordDb(_dbPath);
        _chat = new SqliteChatStore(_db);
    }

    public void Dispose()
    {
        try { File.Delete(_dbPath); } catch (IOException) { }
    }

    [Fact]
    public async Task AuthorEditUpdatesTextStampsEditedMsAndReplays()
    {
        var id = await _chat.AppendAsync("general", "kim", 7, "original words", 1000);

        Assert.True(await _chat.EditAsync(id, 7, "edited words", 5555));

        var found = _chat.FindMessage(id);
        Assert.NotNull(found);
        Assert.Equal("edited words", found!.Message.Text);
        Assert.False(found.Message.Deleted);

        var recent = await _chat.RecentAsync("general", 10);
        var edited = recent.Single(m => m.Id == id);
        Assert.Equal("edited words", edited.Text);
        Assert.Equal(5555, edited.EditedMs);
    }

    [Fact]
    public async Task NonAuthorEditIsRefusedByTheSeam()
    {
        var id = await _chat.AppendAsync("general", "kim", 7, "original words", 1000);

        // Moderators may delete others' messages but may NOT edit them —
        // the seam refuses ANY uid mismatch (the session never special-cases).
        Assert.False(await _chat.EditAsync(id, 9, "hijacked", 1));
        Assert.False(await _chat.EditAsync(id, 2, "hijacked", 1));

        var found = _chat.FindMessage(id)!;
        Assert.Equal("original words", found.Message.Text);
        Assert.Equal(0, found.Message.EditedMs);
    }

    [Fact]
    public async Task AnonymousRowsNeverMatchAnEditor()
    {
        var id = await _chat.AppendAsync("general", "ghost", "unattributed words", 1000);

        Assert.False(await _chat.EditAsync(id, 0, "edited", 1));
        Assert.Equal("unattributed words", _chat.FindMessage(id)!.Message.Text);
    }

    [Fact]
    public async Task TombstonedRowsRefuseEdits()
    {
        var id = await _chat.AppendAsync("general", "kim", 7, "to be deleted", 1000);
        await _chat.TombstoneAsync(id);

        // Delete, don't blank, an edit: the tombstone guard is mechanical
        // (WHERE deleted = 0), so even the author cannot revive the row.
        Assert.False(await _chat.EditAsync(id, 7, "revived", 1));
        var found = _chat.FindMessage(id)!;
        Assert.True(found.Message.Deleted);
        Assert.Equal("", found.Message.Text);
    }

    [Fact]
    public async Task UnknownRowsRefuseEdits()
    {
        Assert.False(await _chat.EditAsync(424242, 7, "ghost edit", 1));
    }

    [Fact]
    public async Task SearchReturnsNewTextAfterEditNotTheOld()
    {
        var id = await _chat.AppendAsync("general", "kim", 7, "grumpy cat demands snacks", 1000);
        Assert.Single(await _chat.SearchAsync("general", "snacks"));

        Assert.True(await _chat.EditAsync(id, 7, "grumpy dog demands walks", 2000));

        // The AFTER UPDATE OF text trigger reindexes the external-content
        // FTS5 table: the NEW text is searchable, the OLD text is gone.
        Assert.Single(await _chat.SearchAsync("general", "walks"));
        Assert.Empty(await _chat.SearchAsync("general", "snacks"));
        Assert.Single(await _chat.SearchAsync("general", "grumpy")); // surviving term still hits once
    }

    [Fact]
    public async Task EditSurvivesReopenIdempotentSchema()
    {
        var id = await _chat.AppendAsync("general", "kim", 7, "before reopen", 1000);
        Assert.True(await _chat.EditAsync(id, 7, "after reopen", 7777));

        // A second open re-runs the schema blob + the migration runner
        // (drop-recovery behavior) — the edited row must survive byte-honest.
        var chat = new SqliteChatStore(new QordDb(_dbPath));
        var row = (await chat.RecentAsync("general", 10)).Single(m => m.Id == id);
        Assert.Equal("after reopen", row.Text);
        Assert.Equal(7777, row.EditedMs);
    }

    [Fact]
    public async Task InMemoryStoreMirrorsTheEditSeam()
    {
        var mem = new InMemoryChatStore();
        var id = await mem.AppendAsync("general", "kim", 7, "mine", 1000);
        var other = await mem.AppendAsync("general", "rene", 9, "theirs", 1001);

        Assert.True(await mem.EditAsync(id, 7, "mine edited", 42));
        Assert.False(await mem.EditAsync(other, 7, "hijack", 42));
        Assert.False(await mem.EditAsync(id, 8, "wrong uid", 42));

        var row = (await mem.RecentAsync("general", 10)).Single(m => m.Id == id);
        Assert.Equal("mine edited", row.Text);
        Assert.Equal(42, row.EditedMs);
    }
}
