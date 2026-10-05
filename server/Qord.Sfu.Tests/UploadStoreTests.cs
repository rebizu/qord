using Xunit;
using Qord.Sfu.Storage;

namespace Qord.Sfu.Tests;

// Upload metadata persistence (chat-uploads_20261005 phase 1): opaque byte
// blobs with a UNIQUE unguessable share id — the id IS the key for serving
// (no session at GET). The manager owns the bytes under QORD_UPLOADS with
// ABSOLUTE paths; the store persists the metadata verbatim.
public class UploadStoreTests : IDisposable
{
    private readonly string _dbPath = Path.Combine(Path.GetTempPath(), $"uploads-{Guid.NewGuid():N}.db");
    private readonly QordDb _db;
    private readonly SqliteUploadStore _store;

    public UploadStoreTests()
    {
        _db = new QordDb(_dbPath);
        _store = new SqliteUploadStore(_db);
    }

    public void Dispose()
    {
        try { File.Delete(_dbPath); } catch (IOException) { }
    }

    [Fact]
    public void InsertAndFindByShareRoundTripVerbatim()
    {
        var row = _store.Insert("general", uploader: 7, "ABCD2345", "shot one.PNG",
            "image/png", "/data/uploads/ABCD2345", 1234, createdMs: 500);

        Assert.True(row.Id > 0);
        var found = _store.FindByShareId("ABCD2345");
        Assert.NotNull(found);
        Assert.Equal("general", found!.Room);
        Assert.Equal(7, found.Uploader);
        Assert.Equal("ABCD2345", found.ShareId);
        Assert.Equal("shot one.PNG", found.Name); // verbatim, spaces included
        Assert.Equal("image/png", found.ContentType); // verbatim, never sniffed
        Assert.Equal("/data/uploads/ABCD2345", found.FilePath); // absolute, as given
        Assert.Equal(1234, found.SizeBytes);
        Assert.Equal(500, found.CreatedMs);
    }

    [Fact]
    public void DuplicateShareIdSurfacesAsStorageConflict()
    {
        _store.Insert("general", 7, "ABCD2345", "a.png", "image/png", "/x/a", 1, 1);
        // The manager remints on this conflict — the store only rejects.
        Assert.Throws<StorageConflictException>(
            () => _store.Insert("general", 7, "ABCD2345", "b.png", "image/png", "/x/b", 1, 2));
        // The loser leaves no row behind.
        Assert.Equal("a.png", _store.FindByShareId("ABCD2345")!.Name);
    }

    [Fact]
    public void DeleteRemovesTheRow()
    {
        var row = _store.Insert("general", 7, "ZZZ9ZZ9Z", "f.bin", "application/octet-stream", "/x/f", 9, 1);
        _store.Delete(row.Id);
        Assert.Null(_store.FindByShareId("ZZZ9ZZ9Z"));
        // Double-delete is a harmless no-op (idempotent sweep/endpoints).
        _store.Delete(row.Id);
    }

    [Fact]
    public void ListExpiredReturnsOnlyRowsBeforeTheCutoff()
    {
        _store.Insert("general", 7, "AAAA1111", "old.png", "image/png", "/x/o", 1, createdMs: 100);
        _store.Insert("general", 7, "BBBB2222", "new.png", "image/png", "/x/n", 1, createdMs: 9_000);
        var expired = _store.ListExpired(cutoffMs: 5_000);
        var row = Assert.Single(expired);
        Assert.Equal("old.png", row.Name);
    }

    [Fact]
    public async Task SchemaMigratesIdempotentlyOnReopen()
    {
        _store.Insert("general", 7, "CCCC3333", "keep.png", "image/png", "/x/k", 2, 3);
        var reopened = new SqliteUploadStore(new QordDb(_dbPath));
        Assert.NotNull(reopened.FindByShareId("CCCC3333"));
    }
}
