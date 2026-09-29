using System.Security.Cryptography;
using Qord.Sfu.Storage;

namespace Qord.Sfu.Recordings;

/// <summary>Self-host caps for the clip path (vod-completion_20260923
/// spec §6). 64 MiB is generous for a keyframe-aligned cut of a low-bitrate
/// QOV stream while still bounding a public-link disk.</summary>
public sealed record ClipCaps(long MaxBytes)
{
    public static ClipCaps Defaults => new(MaxBytes: 64L << 20);
}

/// <summary>One clip's metadata row — the listing JSON, the share page and
/// the HTTP serving surface are built from this.</summary>
public sealed record ClipRow(
    long Id,
    string Room,
    long RecordingId,
    long Uploader,
    string? UploaderName,
    string? UploaderDiscrim,
    string ShareId,
    string FilePath,
    long SizeBytes,
    long DurationMs,
    long CreatedMs);

/// <summary>Stores client-cut clip bytes as opaque blobs (envelope-only:
/// the server never opens them) and mints the short public share id that
/// doubles as the sessionless serving key.</summary>
public sealed class ClipManager
{
    /// <summary>Crockford base32 — no I/L/O/U, so a link stays readable when
    /// typed or dictated. 8 chars = 40 bits of crypto-random id.</summary>
    private const string ShareAlphabet = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

    private readonly IClipStore _store;
    private readonly string _directory;
    private readonly ClipCaps _caps;

    public ClipManager(string dbPath, string directory, ClipCaps caps)
        : this(new SqliteClipStore(new QordDb(dbPath)), directory, caps)
    {
    }

    /// <summary>Composes over an explicit store — the provider's family
    /// store (see RecordingManager's note on the composition trap).</summary>
    public ClipManager(IClipStore store, string directory, ClipCaps caps)
    {
        _store = store;
        _directory = directory;
        _caps = caps;
        Directory.CreateDirectory(directory);
    }

    public ClipCaps Caps => _caps;

    /// <summary>Stores the clip bytes and mints a unique share id; throws
    /// InvalidOperationException when the size cap is hit (surfaced as 413
    /// by the endpoint). Share-id collisions regenerate and retry (track-1
    /// storage-conflict rule).</summary>
    public ClipRow Mint(string room, long recordingId, long uploader, long durationMs, ReadOnlyMemory<byte> bytes)
    {
        if (bytes.Length > _caps.MaxBytes)
            throw new InvalidOperationException("clip cap reached (size)");
        for (var attempt = 0; attempt < 3; attempt++)
        {
            var shareId = NewShareId();
            // Absolute: the serving endpoint's file provider must be able to
            // resolve the stored path regardless of process CWD/WebRoot —
            // relative dev-default paths served 500s (inline-clips live pass).
            var filePath = Path.GetFullPath(Path.Combine(_directory,
                $"clip-{DateTimeOffset.UtcNow:yyyyMMdd-HHmmss}-{shareId}.qov"));
            try
            {
                File.WriteAllBytes(filePath, bytes.ToArray());
                return _store.Insert(room, recordingId, uploader, shareId, filePath,
                    bytes.Length, durationMs, DateTimeOffset.UtcNow.ToUnixTimeMilliseconds());
            }
            catch (StorageConflictException)
            {
                // UNIQUE(share_id) — the store surfaces the neutral conflict.
                // Anything else (busy, I/O) must propagate — masking it as a
                // collision would retry 3 full writes and end in a bogus error.
                try
                {
                    File.Delete(filePath);
                }
                catch (IOException)
                {
                }
            }
        }
        throw new InvalidOperationException("could not mint a unique share id");
    }

    public ClipRow? Find(long id) => _store.Find(id);

    public ClipRow? FindByShareId(string shareId) => _store.FindByShareId(shareId);

    public IReadOnlyList<ClipRow> ListByRecording(long recordingId) => _store.ListByRecording(recordingId);

    /// <summary>Deletes the row and its file; individual file failures do
    /// not block the row removal (a dead link must stay dead).</summary>
    public void Delete(long id)
    {
        var row = _store.Find(id);
        if (row is null)
            return;
        _store.Delete(id);
        try
        {
            File.Delete(row.FilePath);
        }
        catch (IOException)
        {
        }
    }

    /// <summary>Retention sweep: deletes clips created before the cutoff
    /// (file and row). retentionDays 0 means keep forever. Returns the
    /// count removed.</summary>
    public int SweepExpired(int retentionDays, DateTimeOffset now)
    {
        if (retentionDays <= 0)
            return 0;
        var cutoff = now.AddDays(-retentionDays).ToUnixTimeMilliseconds();
        var expired = _store.ListExpired(cutoff);
        foreach (var row in expired)
            Delete(row.Id);
        return expired.Count;
    }

    private static string NewShareId()
    {
        var bytes = RandomNumberGenerator.GetBytes(8); // 40 bits ≥ 8 × 5 bits
        return new string(bytes.Select(b => ShareAlphabet[b & 0x1F]).ToArray());
    }
}
