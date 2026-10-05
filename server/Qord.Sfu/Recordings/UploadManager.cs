using Qord.Sfu.Storage;

namespace Qord.Sfu.Recordings;

/// <summary>Upload blobs (chat-uploads_20261005): opaque client-declared
/// files under QORD_UPLOADS — bytes verbatim, filename sanitized to a safe
/// basename and stored as declared (the server never sniffs content).
/// Share ids mint through ShareIds with a 3-attempt remint on collision,
/// orphan files deleted (clip-share precedent).</summary>
public sealed class UploadManager
{
    private readonly IUploadStore _store;
    private readonly string _root;

    public long MaxBytes { get; }

    public UploadManager(IUploadStore store, string root, long maxBytes)
    {
        _store = store;
        _root = Path.GetFullPath(root);
        Directory.CreateDirectory(_root); // fresh dev/gate environments have no dir yet
        MaxBytes = maxBytes;
    }

    public UploadRow? FindByShareId(string shareId) => _store.FindByShareId(shareId);

    /// <summary>Writes the bytes (already cap-checked by the endpoint) and
    /// persists the row; the stored path is ABSOLUTE at insert (Results.File
    /// cannot resolve CWD-relative paths — clip-share precedent, twice).</summary>
    public UploadRow Save(string room, long uploader, byte[] bytes, string filename, string contentType)
    {
        var name = SanitizeName(filename);
        var createdMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
        for (var attempt = 0; ; attempt++)
        {
            var shareId = ShareIds.NewId();
            var path = Path.Combine(_root, shareId);
            File.WriteAllBytes(path, bytes);
            try
            {
                return _store.Insert(room, uploader, shareId, name,
                    contentType.Length > 0 ? contentType : "application/octet-stream",
                    path, bytes.LongLength, createdMs);
            }
            catch (StorageConflictException) when (attempt < 2)
            {
                File.Delete(path); // orphan file out before the remint
            }
        }
    }

    /// <summary>Removes the bytes and the row; the message that carried the
    /// link keeps a dead link (honest, like the web).</summary>
    public bool Delete(string shareId)
    {
        var row = _store.FindByShareId(shareId);
        if (row is null)
            return false;
        try
        {
            File.Delete(row.FilePath);
        }
        catch (IOException)
        {
        }
        _store.Delete(row.Id);
        return true;
    }

    /// <summary>Retention sweep (Upload:RetentionDays): rows and bytes past
    /// the cutoff go together. Returns the count removed.</summary>
    public int SweepExpired(int retentionDays, DateTimeOffset now)
    {
        var cutoff = now.ToUnixTimeMilliseconds() - retentionDays * 86_400_000L;
        var removed = 0;
        foreach (var row in _store.ListExpired(cutoff))
        {
            try
            {
                File.Delete(row.FilePath);
            }
            catch (IOException)
            {
            }
            _store.Delete(row.Id);
            removed++;
        }
        return removed;
    }

    /// <summary>Basename only, control chars stripped, 120-char cap — the
    /// client declares it, the server never trusts a path out of it.</summary>
    public static string SanitizeName(string filename)
    {
        var name = filename.Replace('\\', '/');
        var slash = name.LastIndexOf('/');
        if (slash >= 0)
            name = name[(slash + 1)..];
        name = new string(name.Where(c => !char.IsControl(c)).ToArray()).Trim();
        if (name.Length > 120)
            name = name[..120];
        return name.Length > 0 ? name : "file";
    }
}
