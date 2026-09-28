using Dapper;
using Qord.Sfu.Protocol;
using Qord.Sfu.Recordings;
using Qord.Sfu.Storage;
using Xunit;

namespace Qord.Sfu.Tests;

// Recording core (m4-vod-selfhost_20260922 phase 1): the QOVP envelope
// reassembler and the RecordingManager. The reassembler mirrors the client's
// QovStreamReceiver subset — fragment payloads concatenated in FragmentId
// order, audio-batch bodies split by [u16 BE length] entries — over a
// reliable (WebSocket) carrier, so no NACK/FEC/deadline machinery. Chunks are
// written byte-for-byte: the SFU never parses payload content (handoff §2).
public class QovChunkReassemblerTests
{
    private static QovpHeader Fragment(QovPacketType packetType, uint frameId, ushort fragmentId, ushort fragmentCount, int payloadSize) =>
        new()
        {
            PacketType = (byte)packetType,
            Version = QovpHeader.Version2,
            Seq = 0,
            FrameId = frameId,
            FragmentId = fragmentId,
            FragmentCount = fragmentCount,
            PayloadSize = (ushort)payloadSize,
        };

    [Fact]
    public void JoinsFragmentsInFragmentIdOrder()
    {
        var reassembler = new QovChunkReassembler();
        var p0 = new byte[] { 1, 1, 0 };
        var p1 = new byte[] { 0, 0, 1 };

        Assert.Empty(reassembler.Feed(Fragment(QovPacketType.Video, 7, 1, 2, p1.Length), p1));
        var emitted = reassembler.Feed(Fragment(QovPacketType.Video, 7, 0, 2, p0.Length), p0);

        var chunk = Assert.Single(emitted);
        // The first fragment's payload leads regardless of arrival order.
        Assert.Equal(new byte[] { 1, 1, 0, 0, 0, 1 }, chunk);
    }

    [Fact]
    public void KeepsFirstCopyOfADuplicateFragment()
    {
        var reassembler = new QovChunkReassembler();
        var a = new byte[] { 10, 20 };
        var b = new byte[] { 30, 40 };

        Assert.Empty(reassembler.Feed(Fragment(QovPacketType.Video, 1, 0, 2, a.Length), a));
        Assert.Empty(reassembler.Feed(Fragment(QovPacketType.Video, 1, 0, 2, a.Length), a)); // dup, ignored
        var emitted = reassembler.Feed(Fragment(QovPacketType.Video, 1, 1, 2, b.Length), b);

        Assert.Equal(new byte[] { 10, 20, 30, 40 }, Assert.Single(emitted));
    }

    [Fact]
    public void IgnoresKeepAliveFecAndFrameIdZero()
    {
        var reassembler = new QovChunkReassembler();
        var payload = new byte[] { 9 };

        Assert.Empty(reassembler.Feed(Fragment(QovPacketType.KeepAlive, 5, 0, 1, 1), payload));
        Assert.Empty(reassembler.Feed(Fragment(QovPacketType.Fec, 5, 0, 1, 1), payload));
        Assert.Empty(reassembler.Feed(Fragment(QovPacketType.Video, 0, 0, 1, 1), payload));
        Assert.Empty(reassembler.Pending);
    }

    [Fact]
    public void AudioBatchBodySplitsIntoChunksByLengthPrefix()
    {
        // Batch body framing (mirror of the receiver's splitBatch): a sequence
        // of [u16 BE length][chunk bytes] entries.
        var c1 = new byte[] { 0xAA, 0xBB };
        var c2 = new byte[] { 0xCC };
        var body = new byte[] { 0x00, 0x02, 0xAA, 0xBB, 0x00, 0x01, 0xCC };

        var reassembler = new QovChunkReassembler();
        var emitted = reassembler.Feed(Fragment(QovPacketType.AudioBatch, 3, 0, 1, body.Length), body);

        Assert.Equal(2, emitted.Count);
        Assert.Equal(c1, emitted[0]);
        Assert.Equal(c2, emitted[1]);
    }
}

// RecordingManager: file layout ([CONFIG header][chunks][END]), caps, and
// lifecycle finalization. Tests run against a temp directory + temp SQLite
// database, matching IdentityStoreTests conventions.
public class RecordingManagerTests : IDisposable
{
    private readonly string _dbPath = Path.Combine(Path.GetTempPath(), $"qord-rec-{Guid.NewGuid():N}.db");
    private readonly string _dir;

    public RecordingManagerTests()
    {
        _dir = Path.Combine(Path.GetTempPath(), $"qord-rec-{Guid.NewGuid():N}");
        Directory.CreateDirectory(_dir);
    }

    private RecordingManager NewManager(int maxConcurrent = 2, long maxFileBytes = 1 << 30) =>
        new(_dbPath, _dir, new RecordingCaps(MaxConcurrent: maxConcurrent, MaxFileBytes: maxFileBytes));

    /// <summary>A chunk in file format: [type][flags][size u32 BE][timestamp u32 BE][payload].</summary>
    private static byte[] Chunk(byte type, byte flags, uint timestamp, byte[] payload)
    {
        var chunk = new byte[10 + payload.Length];
        chunk[0] = type;
        chunk[1] = flags;
        chunk[2] = (byte)(payload.Length >> 24);
        chunk[3] = (byte)(payload.Length >> 16);
        chunk[4] = (byte)(payload.Length >> 8);
        chunk[5] = (byte)payload.Length;
        chunk[6] = (byte)(timestamp >> 24);
        chunk[7] = (byte)(timestamp >> 16);
        chunk[8] = (byte)(timestamp >> 8);
        chunk[9] = (byte)timestamp;
        payload.CopyTo(chunk, 10);
        return chunk;
    }

    [Fact]
    public void FileIsHeaderChunksThenEnd()
    {
        var manager = NewManager();
        var header = new byte[24];
        System.Text.Encoding.ASCII.GetBytes("QOV?").CopyTo(header, 0);

        var rec = manager.Start("general", sid: 3, publisherUid: 1, header);
        manager.Tap("general", 3, Chunk(type: 0x01, flags: 0, timestamp: 1000, [1, 2, 3]));
        manager.Tap("general", 3, Chunk(type: 0x02, flags: 0, timestamp: 60000, [4]));
        manager.Stop("general", 3);

        var file = File.ReadAllBytes(rec.FilePath);
        // END chunk: type 0xFF, flags 0, size 0, timestamp 0.
        Assert.Equal(new byte[] { 0xFF, 0x00, 0, 0, 0, 0, 0, 0, 0, 0 }, file[^10..]);
        Assert.Equal(24 + 13 + 11 + 10, file.Length);

        var row = Assert.Single(manager.List("general"));
        Assert.Equal("completed", row.State);
        Assert.Equal(file.Length, row.SizeBytes);
        Assert.Equal(rec.Id, row.Id);
    }

    [Fact]
    public void MixedInterleavedChunksPassThroughByteForByte()
    {
        // mixed-recordings_20260925 recorder proof: a sid carrying BOTH media
        // (video keyframes + QOA audio, interleaved) is recorded verbatim in
        // arrival order — the recorder is media-blind (envelope-only), it
        // never filters, reorders, or rewrites by chunk type.
        var manager = NewManager();
        var header = new byte[32];
        System.Text.Encoding.ASCII.GetBytes("QOV?").CopyTo(header, 0);

        var rec = manager.Start("general", 9, 1, header);
        var video = Chunk(type: 0x01, flags: 0, timestamp: 0, [1, 2, 3, 4]);
        var audio = Chunk(type: 0x10, flags: 0, timestamp: 50_000, [0xAA, 0xBB]);
        var video2 = Chunk(type: 0x02, flags: 0, timestamp: 100_000, [5]);
        manager.Tap("general", 9, video);
        manager.Tap("general", 9, audio);
        manager.Tap("general", 9, video2);
        manager.Stop("general", 9);

        var file = File.ReadAllBytes(rec.FilePath);
        var expected = new List<byte>(header);
        expected.AddRange(video);
        expected.AddRange(audio);
        expected.AddRange(video2);
        expected.AddRange(new byte[] { 0xFF, 0x00, 0, 0, 0, 0, 0, 0, 0, 0 }); // END
        Assert.Equal(expected, file);
    }

    [Fact]
    public void ConcurrentCapRejectsTheThirdStart()
    {
        var manager = NewManager(maxConcurrent: 2);
        var header = new byte[24];

        manager.Start("general", 1, 1, header);
        manager.Start("general", 2, 1, header);
        Assert.Throws<InvalidOperationException>(() => manager.Start("general", 3, 1, header));
    }

    [Fact]
    public void SizeCapFinalizesMidStream()
    {
        // A chunk that would push the file past MaxFileBytes finalizes the
        // recording instead of growing it unbounded; later taps are no-ops.
        var manager = NewManager(maxFileBytes: 24 + 10);
        manager.Start("general", 5, 1, new byte[24]);

        manager.Tap("general", 5, Chunk(0x01, 0, 0, new byte[32]));

        var row = Assert.Single(manager.List("general"));
        Assert.Equal("completed", row.State);
        Assert.Equal(24 + 10, File.ReadAllBytes(row.FilePath).Length); // header + END, chunk dropped
        Assert.Empty(manager.Tap("general", 5, Chunk(0x01, 0, 1, [1])));
    }

    [Fact]
    public void UnpublishAutoFinalizes()
    {
        var manager = NewManager();
        var rec = manager.Start("general", 2, 1, new byte[24]);

        manager.HandleUnpublish("general", 2);

        Assert.Equal("completed", Assert.Single(manager.List("general")).State);
        Assert.Equal(34, new FileInfo(rec.FilePath).Length); // header + END
        Assert.Null(manager.Stop("general", 2)); // second stop is a no-op
    }

    [Fact]
    public void SweepExpiredRemovesOnlyExpiredCompletedRecordings()
    {
        var manager = NewManager();
        var old = manager.Start("general", 1, 1, new byte[24]);
        manager.Stop("general", 1);
        var fresh = manager.Start("general", 2, 1, new byte[24]);
        manager.Stop("general", 2);
        var live = manager.Start("general", 3, 1, new byte[24]);

        // Backdate the first recording's end by three days (raw SQL, store
        // -test convention): with one-day retention only it has expired.
        BackdateEndedMs(old.Id, days: 3);

        var now = DateTimeOffset.UtcNow;
        var removed = manager.SweepExpired(retentionDays: 1, now);

        Assert.Equal(1, removed);
        Assert.Null(manager.Find(old.Id));
        Assert.False(File.Exists(old.FilePath));
        Assert.NotNull(manager.Find(fresh.Id));
        Assert.True(File.Exists(fresh.FilePath));
        Assert.Equal("recording", manager.Find(live.Id)!.State);
        Assert.True(File.Exists(live.FilePath));
    }

    private void BackdateEndedMs(long id, int days)
    {
        using var connection = new Microsoft.Data.Sqlite.SqliteConnection(
            new Microsoft.Data.Sqlite.SqliteConnectionStringBuilder { DataSource = _dbPath }.ToString());
        connection.Execute(
            "UPDATE recordings SET ended_ms = @ended WHERE id = @id",
            new { id, ended = DateTimeOffset.UtcNow.AddDays(-days).ToUnixTimeMilliseconds() });
    }

    [Fact]
    public void RetentionZeroMeansKeepForever()
    {
        var manager = NewManager();
        var rec = manager.Start("general", 1, 1, new byte[24]);
        manager.Stop("general", 1);

        var removed = manager.SweepExpired(retentionDays: 0, DateTimeOffset.UtcNow.AddDays(365));

        Assert.Equal(0, removed);
        Assert.NotNull(manager.Find(rec.Id));
    }

    [Fact]
    public void TappedBytesAreVisibleOnDiskWhileRecording()
    {
        // Live-tail replay (vod-completion_20260923) polls the file length:
        // tapped chunks must reach the OS while the recording is still open,
        // not sit in the FileStream buffer until finalize.
        var manager = NewManager();
        var rec = manager.Start("general", 4, 1, new byte[24]);

        manager.Tap("general", 4, Chunk(0x01, 0, 1000, [1, 2, 3]));

        Assert.True(new FileInfo(rec.FilePath).Length >= 24 + 13,
            "header + chunk must be visible on disk before finalize");
        manager.Stop("general", 4);
    }

    [Fact]
    public void RecoverOrphansFinalizesCrashDebris()
    {
        // Debris from a hard kill: chunks on disk but no END chunk, and the
        // row stuck in state 'recording' with size 0 (Insert's defaults).
        var filePath = Path.Combine(_dir, "rec-orphan.qov");
        var bytes = new List<byte>(new byte[24]);
        bytes.AddRange(Chunk(0x01, 0, 1000, [1, 2, 3]));
        File.WriteAllBytes(filePath, [.. bytes]);
        var store = new SqliteRecordingStore(_dbPath);
        var orphan = store.Insert("general", 7, 1, filePath,
            DateTimeOffset.UtcNow.ToUnixTimeMilliseconds());
        var healthy = store.Insert("general", 8, 1,
            Path.Combine(_dir, "rec-healthy.qov"), DateTimeOffset.UtcNow.ToUnixTimeMilliseconds());
        store.Complete(healthy.Id, 34, DateTimeOffset.UtcNow.ToUnixTimeMilliseconds());

        var manager = NewManager();
        var healed = manager.RecoverOrphans();

        Assert.Equal(1, healed);
        var row = manager.Find(orphan.Id)!;
        Assert.Equal("completed", row.State);
        Assert.NotNull(row.EndedMs);
        var file = File.ReadAllBytes(filePath);
        Assert.Equal(new byte[] { 0xFF, 0x00, 0, 0, 0, 0, 0, 0, 0, 0 }, file[^10..]);
        Assert.Equal(file.Length, row.SizeBytes); // real size, not the stale 0
        Assert.Equal("completed", manager.Find(healthy.Id)!.State); // untouched
        Assert.Equal(0, manager.RecoverOrphans()); // idempotent
    }

    [Fact]
    public void RecoverOrphansLeavesLiveRecordingsAlone()
    {
        var manager = NewManager();
        var live = manager.Start("general", 3, 1, new byte[24]);
        manager.Tap("general", 3, Chunk(0x01, 0, 0, [1]));

        Assert.Equal(0, manager.RecoverOrphans());
        Assert.Equal("recording", manager.Find(live.Id)!.State);
        // Untouched by recovery: write-through has header + chunk on disk
        // and no END chunk may be appended while the recording is live.
        Assert.Equal(24 + 11, new FileInfo(live.FilePath).Length);
    }

    [Fact]
    public void RecoverOrphansFinalizesEvenWhenTheFileIsGone()
    {
        var orphan = new SqliteRecordingStore(_dbPath).Insert("general", 9, 1,
            Path.Combine(_dir, "rec-vanished.qov"), 123);

        var healed = NewManager().RecoverOrphans();

        Assert.Equal(1, healed);
        var row = NewManager().Find(orphan.Id)!;
        Assert.Equal("completed", row.State);
        Assert.NotNull(row.EndedMs);
    }

    public void Dispose()
    {
        try
        {
            Directory.Delete(_dir, recursive: true);
            File.Delete(_dbPath);
        }
        catch (IOException)
        {
        }
    }
}
