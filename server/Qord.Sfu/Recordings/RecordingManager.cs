using Qord.Sfu.Protocol;
using Qord.Sfu.Storage;

namespace Qord.Sfu.Recordings;

/// <summary>Self-host caps for the recording path (m4-vod-selfhost_20260922
/// spec §5). Defaults are safe for small disks.</summary>
public sealed record RecordingCaps(int MaxConcurrent, long MaxFileBytes)
{
    public static RecordingCaps Defaults => new(MaxConcurrent: 2, MaxFileBytes: 1L << 30);
}

/// <summary>One recording's metadata row (recordings table) — the wire row
/// and the HTTP serving surface are built from this.</summary>
public sealed record RecordingRow(
    long Id,
    string Room,
    long Sid,
    long Publisher,
    string FilePath,
    long SizeBytes,
    long StartedMs,
    long? EndedMs,
    string State,
    long SessionId = 0);

/// <summary>One room recording session's metadata row (recording_sessions
/// table) — pure grouping metadata; the bytes stay per-publisher files.</summary>
public sealed record RecordingSessionRow(
    long Id,
    string Room,
    long StartedMs,
    long? EndedMs,
    string State);

/// <summary>
/// Orchestrates recording a published sid to a scrubbable .qov file: the
/// CONFIG-supplied file header, then the reassembled chunk stream, then a
/// synthesized END chunk on finalize. All bytes pass through untouched — the
/// manager only tracks sizes and offsets (envelope-only rule, handoff §2).
/// Conference-room scale: one lock guards the active set and file writes.
/// </summary>
public sealed class RecordingManager
{
    /// <summary>QOV file headers are 24 or 32 bytes (QOV-S §2.1, versioned).</summary>
    private static readonly int[] ValidHeaderLengths = [24, 32];

    /// <summary>END chunk: type 0xFF, flags 0, size 0, timestamp 0.</summary>
    private static readonly byte[] EndChunkBytes = [0xFF, 0x00, 0, 0, 0, 0, 0, 0, 0, 0];

    private sealed class ActiveRecording
    {
        public required long Id;
        public required string Room;
        public required byte Sid;
        public required long PublisherUid;
        public required long SessionId;
        public required string FilePath;
        public required FileStream Stream;
        public required QovChunkReassembler Reassembler;
        public long SizeBytes;
    }

    private readonly IRecordingStore _store;
    private readonly string _directory;
    private readonly RecordingCaps _caps;
    private readonly object _gate = new();
    private readonly Dictionary<(string Room, byte Sid), ActiveRecording> _active = new();
    private readonly Dictionary<(string Room, byte Sid), (long PublisherUid, byte[] Header)> _headers = new();

    public RecordingManager(string dbPath, string directory, RecordingCaps caps)
        : this(new SqliteRecordingStore(new QordDb(dbPath)), directory, caps)
    {
    }

    /// <summary>Composes over an explicit store — Program passes the
    /// provider's family store (storage-providers_20260929: a hardcoded
    /// SQLite store here ran SQLite SQL against Postgres in the live boot,
    /// the composition trap's fourth appearance).</summary>
    public RecordingManager(IRecordingStore store, string directory, RecordingCaps caps)
    {
        _store = store;
        // Absolutize ONCE at the source (clip-share precedent): the stored
        // row path is served with Results.File, which cannot resolve
        // CWD-relative paths — a relative QORD_RECORDINGS made every fetch
        // 500 as soon as the serving context's CWD differed from the
        // recorder's (release-cut v0.8.0 battery catch).
        _directory = Path.GetFullPath(directory);
        _caps = caps;
        Directory.CreateDirectory(_directory);
    }

    /// <summary>Remembers the latest CONFIG file header for a sid (publisher
    /// announce). Recordings started later pick it up — CONFIG precedes any
    /// RECORD_START on the wire.</summary>
    public void ObserveConfig(string room, byte sid, long publisherUid, string base64Header)
    {
        byte[] header;
        try
        {
            header = Convert.FromBase64String(base64Header);
        }
        catch (FormatException)
        {
            return; // a malformed CONFIG is the publisher's problem, not ours
        }
        lock (_gate)
        {
            _headers[(room, sid)] = (publisherUid, header);
        }
    }

    /// <summary>The stored file header for a sid, or null when its CONFIG has
    /// not been seen (a recording without a header cannot be decoded).</summary>
    public byte[]? ConfigFor(string room, byte sid)
    {
        lock (_gate)
        {
            return _headers.TryGetValue((room, sid), out var entry) ? entry.Header : null;
        }
    }

    /// <summary>Starts recording a sid's stream. Throws
    /// InvalidOperationException (surfaced as ERR by the verb layer) when a
    /// cap or the one-recording-per-sid rule is hit, or the header is invalid.</summary>
    public RecordingRow Start(string room, byte sid, long publisherUid, ReadOnlySpan<byte> header,
        long sessionId = 0)
    {
        if (!ValidHeaderLengths.Contains(header.Length))
            throw new InvalidOperationException("stream header must be 24 or 32 bytes");
        lock (_gate)
        {
            if (_active.ContainsKey((room, sid)))
                throw new InvalidOperationException("sid is already recording");
            if (_active.Count >= _caps.MaxConcurrent)
                throw new InvalidOperationException("recording cap reached (concurrent)");

            var filePath = Path.Combine(_directory,
                $"rec-{DateTimeOffset.UtcNow:yyyyMMdd-HHmmss}-{Guid.NewGuid():N}.qov");
            var stream = new FileStream(filePath, FileMode.CreateNew, FileAccess.Write, FileShare.Read);
            stream.Write(header);
            stream.Flush(); // header visible to live-tail probes immediately
            var row = _store.Insert(room, sid, publisherUid, filePath,
                DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(), sessionId);
            _active[(room, sid)] = new ActiveRecording
            {
                Id = row.Id,
                Room = room,
                Sid = sid,
                PublisherUid = publisherUid,
                SessionId = sessionId,
                FilePath = filePath,
                Stream = stream,
                Reassembler = new QovChunkReassembler(),
                SizeBytes = header.Length,
            };
            return row;
        }
    }

    /// <summary>Wire tap for a media packet on a (possibly) recorded sid —
    /// feed the reassembler and persist whatever chunks it completed.</summary>
    public IReadOnlyList<byte[]> Tap(string room, byte sid, in QovpHeader header, ReadOnlyMemory<byte> payload)
    {
        ActiveRecording? active;
        lock (_gate)
        {
            _active.TryGetValue((room, sid), out active);
        }
        if (active is null)
            return [];
        var chunks = active.Reassembler.Feed(header, payload);
        var written = new List<byte[]>(chunks.Count);
        foreach (var chunk in chunks)
        {
            if (WriteChunk(active, chunk))
                written.Add(chunk);
        }
        return written;
    }

    /// <summary>Persists one already-assembled chunk (file-format bytes).</summary>
    public IReadOnlyList<byte[]> Tap(string room, byte sid, byte[] chunk)
    {
        ActiveRecording? active;
        lock (_gate)
        {
            _active.TryGetValue((room, sid), out active);
        }
        return active is not null && WriteChunk(active, chunk) ? [chunk] : [];
    }

    /// <summary>Writes a chunk; finalizes instead when the chunk would push
    /// the file past MaxFileBytes. Returns false when the recording was (or
    /// just got) finalized.</summary>
    private bool WriteChunk(ActiveRecording active, byte[] chunk)
    {
        lock (_gate)
        {
            if (_active.GetValueOrDefault((active.Room, active.Sid)) != active)
                return false; // finalized under us (size cap)
            if (active.SizeBytes + chunk.Length > _caps.MaxFileBytes)
            {
                FinalizeLocked(active);
                return false;
            }
            active.Stream.Write(chunk);
            // Write-through: live-tail replay polls the file length, so the
            // bytes must leave the FileStream buffer per chunk (Flush is an
            // OS-level push, not an fsync — cheap at conference scale).
            active.Stream.Flush();
            active.SizeBytes += chunk.Length;
            return true;
        }
    }

    /// <summary>Stops the recording (END chunk + row completion); null when
    /// the sid was not recording.</summary>
    public RecordingRow? Stop(string room, byte sid)
    {
        lock (_gate)
        {
            if (!_active.Remove((room, sid), out var active))
                return null;
            FinalizeLocked(active);
            return _store.Find(active.Id);
        }
    }

    /// <summary>Publisher unpublished the sid: finalize and report the row so
    /// the caller relays the stopped broadcast (null when not recording).</summary>
    public RecordingRow? HandleUnpublish(string room, byte sid)
    {
        lock (_gate)
        {
            _headers.Remove((room, sid));
            if (!_active.Remove((room, sid), out var active))
                return null;
            FinalizeLocked(active);
            return _store.Find(active.Id);
        }
    }

    /// <summary>A publishing session is gone: finalize everything it was
    /// recording in the room and drop its cached headers. Returns the
    /// finalized rows so the caller can relay the stopped broadcasts — the
    /// room must learn a recording ended even when the publisher's socket
    /// died mid-stream.</summary>
    public IReadOnlyList<RecordingRow> HandleDisconnect(string? room, long? publisherUid)
    {
        if (room is null || publisherUid is null)
            return [];
        var finalized = new List<RecordingRow>();
        lock (_gate)
        {
            foreach (var key in _active.Where(kv => kv.Key.Room == room && kv.Value.PublisherUid == publisherUid)
                         .Select(kv => kv.Key).ToList())
            {
                if (_active.Remove(key, out var active))
                {
                    FinalizeLocked(active);
                    var row = _store.Find(active.Id);
                    if (row is not null)
                        finalized.Add(row);
                }
            }
            foreach (var key in _headers.Where(kv => kv.Key.Room == room && kv.Value.PublisherUid == publisherUid)
                         .Select(kv => kv.Key).ToList())
            {
                _headers.Remove(key);
            }
        }
        return finalized;
    }

    /// <summary>Finalizes every active recording carrying
    /// <paramref name="sessionId"/> in the room (SESSION_STOP) and returns
    /// the finalized rows so the caller relays the stopped broadcasts.</summary>
    public IReadOnlyList<RecordingRow> StopSessionTracks(string room, long sessionId)
    {
        var finalized = new List<RecordingRow>();
        lock (_gate)
        {
            foreach (var key in _active
                         .Where(kv => kv.Key.Room == room && kv.Value.SessionId == sessionId)
                         .Select(kv => kv.Key).ToList())
            {
                if (_active.Remove(key, out var active))
                {
                    FinalizeLocked(active);
                    var row = _store.Find(active.Id);
                    if (row is not null)
                        finalized.Add(row);
                }
            }
        }
        return finalized;
    }

    public IReadOnlyList<RecordingRow> List(string room)
    {
        return _store.List(room);
    }

    // ----- Sessions (recording-mixing_20260924): pure metadata over the
    // ----- per-sid recorders; the manager only attributes rows and heals.

    /// <summary>Opens a room recording session. The caller (verb layer)
    /// enforces the one-active-session-per-room policy via ActiveSession.</summary>
    public RecordingSessionRow StartSession(string room, long startedMs) =>
        _store.InsertSession(room, startedMs);

    public RecordingSessionRow? StopSession(long sessionId, long endedMs) =>
        _store.CompleteSession(sessionId, endedMs);

    /// <summary>The room's session still in state 'recording', if any —
    /// PUBLISH auto-attach and the double-record guard key off this.</summary>
    public RecordingSessionRow? ActiveSession(string room) =>
        _store.FindActiveSession(room);

    public IReadOnlyList<RecordingSessionRow> ListSessions(string room) =>
        _store.ListSessions(room);

    /// <summary>Recordings per session id for the room (missing = 0).</summary>
    public IReadOnlyDictionary<long, int> RecordingCounts(string room) =>
        _store.RecordingCounts(room);

    /// <summary>One recording's row, or null (HTTP serving surface).</summary>
    public RecordingRow? Find(long id)
    {
        return _store.Find(id);
    }

    /// <summary>Retention sweep: deletes expired completed recordings (file
    /// and row). retentionDays 0 means keep forever. Returns the count
    /// removed; individual failures (missing file) do not abort the sweep.</summary>
    public int SweepExpired(int retentionDays, DateTimeOffset now)
    {
        if (retentionDays <= 0)
            return 0;
        var cutoff = now.AddDays(-retentionDays).ToUnixTimeMilliseconds();
        var expired = _store.ListExpiredCompleted(cutoff);
        var removed = 0;
        foreach (var row in expired)
        {
            try
            {
                File.Delete(row.FilePath);
            }
            catch (IOException)
            {
                // File already gone or locked: the row still goes below, a
                // half-swept recording must not wedge future sweeps.
            }
            _store.Delete(row.Id);
            removed++;
        }
        return removed;
    }

    /// <summary>Caller holds <see cref="_gate"/>: END chunk, close, row.
    /// Removes the entry from the active set (no-op when the caller already
    /// removed it), so a post-cap Tap can never touch a closed stream.</summary>
    private void FinalizeLocked(ActiveRecording active)
    {
        _active.Remove((active.Room, active.Sid));
        active.Stream.Write(EndChunkBytes);
        active.SizeBytes += EndChunkBytes.Length;
        active.Stream.Dispose();
        _store.Complete(active.Id, active.SizeBytes, DateTimeOffset.UtcNow.ToUnixTimeMilliseconds());
    }

    /// <summary>Startup self-heal for a hard kill: rows still in state
    /// 'recording' have no active recording after a restart, so they are
    /// finalized in place — END chunk appended when the file survived, real
    /// file size recorded, missing files tolerated. Recordings in the live
    /// set are never touched, so the call is safe at any point. Returns the
    /// count healed.</summary>
    public int RecoverOrphans()
    {
        var healed = 0;
        foreach (var row in _store.ListUnfinished())
        {
            lock (_gate)
            {
                if (_active.ContainsKey((row.Room, (byte)row.Sid)))
                    continue; // genuinely live — only possible when called mid-flight
            }
            var size = row.SizeBytes;
            try
            {
                if (File.Exists(row.FilePath))
                {
                    using var stream = new FileStream(row.FilePath, FileMode.Open,
                        FileAccess.ReadWrite, FileShare.None);
                    if (!EndsWithEndChunk(stream))
                    {
                        stream.Seek(0, SeekOrigin.End);
                        stream.Write(EndChunkBytes);
                    }
                    size = stream.Length;
                }
            }
            catch (IOException)
            {
                // Unreadable/locked file: finalize the row anyway — a phantom
                // 'recording' in the panel is worse than a slightly-off size.
            }
            _store.Complete(row.Id, size, DateTimeOffset.UtcNow.ToUnixTimeMilliseconds());
            healed++;
        }
        // Orphan sessions finalize too, but the count stays "tracks healed"
        // — callers log it against recordings, not sessions.
        RecoverOrphanSessions();
        return healed;
    }

    /// <summary>Sessions stuck in 'recording' after a crash: their tracks
    /// were (or will be) finalized above, so the session completes at its
    /// last track's end — a phantom open session in the panel is worse than
    /// an approximate end time.</summary>
    private int RecoverOrphanSessions()
    {
        var healed = 0;
        foreach (var session in _store.ListUnfinishedSessions())
        {
            var ended = _store.MaxEndedForSession(session.Id) ?? session.StartedMs;
            _store.CompleteSession(session.Id, ended);
            healed++;
        }
        return healed;
    }

    private static bool EndsWithEndChunk(FileStream stream)
    {
        if (stream.Length < EndChunkBytes.Length)
            return false;
        stream.Seek(-EndChunkBytes.Length, SeekOrigin.End);
        var tail = new byte[EndChunkBytes.Length];
        stream.ReadExactly(tail);
        return tail.AsSpan().SequenceEqual(EndChunkBytes);
    }
}
