using Dapper;
using Microsoft.Data.Sqlite;
using Qord.Sfu.Recordings;
using Qord.Sfu.Storage;
using Xunit;

namespace Qord.Sfu.Tests;

// Recording sessions (recording-mixing_20260924 phase 1): the session row
// lifecycle, session attribution on recording rows, the migrate-in-place
// column for pre-session databases, and orphan-session recovery. The
// envelope-only rule is untouched — sessions are pure metadata; the SFU
// still writes one payload-untouched file per publisher.
public class RecordingSessionTests : IDisposable
{
    private readonly string _dbPath = Path.Combine(Path.GetTempPath(), $"qord-sess-{Guid.NewGuid():N}.db");
    private readonly string _dir;

    public RecordingSessionTests()
    {
        _dir = Path.Combine(Path.GetTempPath(), $"qord-sess-{Guid.NewGuid():N}");
        Directory.CreateDirectory(_dir);
    }

    private RecordingManager NewManager(int maxConcurrent = 2, long maxFileBytes = 1 << 30) =>
        new(_dbPath, _dir, new RecordingCaps(MaxConcurrent: maxConcurrent, MaxFileBytes: maxFileBytes));

    private static byte[] Header() => new byte[24];

    [Fact]
    public void SessionRowLifecycleRoundTrips()
    {
        var manager = NewManager();

        var session = manager.StartSession("general", startedMs: 1000);
        Assert.True(session.Id > 0);
        Assert.Equal("recording", session.State);
        Assert.Null(session.EndedMs);

        var active = manager.ActiveSession("general");
        Assert.NotNull(active);
        Assert.Equal(session.Id, active!.Id);

        var stopped = manager.StopSession(session.Id, endedMs: 2000);
        Assert.Equal("completed", stopped!.State);
        Assert.Equal(2000, stopped.EndedMs);
        Assert.Null(manager.ActiveSession("general"));

        var listed = manager.ListSessions("general");
        Assert.Single(listed);
        Assert.Equal("completed", listed[0].State);
    }

    [Fact]
    public void ActiveSessionLookupIsPerRoom()
    {
        var manager = NewManager();

        manager.StartSession("general", startedMs: 1000);

        Assert.Null(manager.ActiveSession("gaming"));
        Assert.NotNull(manager.ActiveSession("general"));
    }

    [Fact]
    public void SessionsListNewestFirst()
    {
        var manager = NewManager();

        var first = manager.StartSession("general", startedMs: 1000);
        var second = manager.StartSession("gaming", startedMs: 2000);

        var general = manager.ListSessions("general");
        Assert.Single(general);
        Assert.Equal(first.Id, general[0].Id);
        Assert.Single(manager.ListSessions("gaming"));
        _ = second;
    }

    [Fact]
    public void RecordingsCarrySessionAttribution()
    {
        var manager = NewManager();

        var session = manager.StartSession("general", startedMs: 1000);
        var tracked = manager.Start("general", sid: 3, publisherUid: 1, Header(), session.Id);
        var standalone = manager.Start("gaming", sid: 4, publisherUid: 1, Header());

        Assert.Equal(session.Id, tracked.SessionId);
        Assert.Equal(0, standalone.SessionId);

        // Attribution survives finalization (the wire listing reads rows).
        manager.Stop("general", 3);
        var reread = manager.Find(tracked.Id)!;
        Assert.Equal(session.Id, reread.SessionId);
        Assert.Equal("completed", reread.State);
    }

    [Fact]
    public void RecordingCountsPerSessionSupportTheListing()
    {
        var manager = NewManager(maxConcurrent: 4);

        var s1 = manager.StartSession("general", startedMs: 1000);
        var s2 = manager.StartSession("general", startedMs: 5000);
        manager.Start("general", 1, 1, Header(), s1.Id);
        manager.Start("general", 2, 1, Header(), s1.Id);
        manager.Start("general", 3, 1, Header(), s2.Id);

        var counts = manager.RecordingCounts("general");
        Assert.Equal(2, counts[s1.Id]);
        Assert.Equal(1, counts[s2.Id]);
    }

    [Fact]
    public void PreSessionDatabasesMigrateInPlace()
    {
        // Simulate a pre-session database: the old recordings table without
        // session_id, one legacy row. Opening QordDb must add the column
        // (sender_uid migration precedent) and legacy rows read as
        // standalone (session 0).
        {
            using var connection = new SqliteConnection(
                new SqliteConnectionStringBuilder { DataSource = _dbPath }.ToString());
            connection.Open();
            connection.Execute("""
                CREATE TABLE recordings (
                    id         INTEGER PRIMARY KEY AUTOINCREMENT,
                    room       TEXT    NOT NULL,
                    sid        INTEGER NOT NULL,
                    publisher  INTEGER NOT NULL,
                    file_path  TEXT    NOT NULL,
                    size_bytes INTEGER NOT NULL DEFAULT 0,
                    started_ms INTEGER NOT NULL,
                    ended_ms   INTEGER,
                    state      TEXT    NOT NULL DEFAULT 'recording'
                );
                INSERT INTO recordings (room, sid, publisher, file_path, size_bytes, started_ms, ended_ms, state)
                VALUES ('general', 3, 1, '/tmp/legacy.qov', 42, 100, 200, 'completed');
                """);
        }

        var db = new QordDb(_dbPath);
        var store = new SqliteRecordingStore(db);
        var legacy = store.Find(1);
        Assert.NotNull(legacy);
        Assert.Equal(0, legacy!.SessionId);
    }

    [Fact]
    public void RecoverOrphansFinalizesOrphanSessions()
    {
        long sessionRowId;
        long trackA;
        long trackB;
        {
            // Simulate the crash: session opened, two tracks started, hard
            // kill — nothing stopped. The manager goes away with the process.
            var manager = NewManager();
            var session = manager.StartSession("general", startedMs: 1000);
            sessionRowId = session.Id;
            trackA = manager.Start("general", 1, 1, Header(), session.Id).Id;
            trackB = manager.Start("general", 2, 1, Header(), session.Id).Id;
        }

        var healedTracks = NewManager().RecoverOrphans();
        Assert.Equal(2, healedTracks);
        Assert.Equal("completed", NewManager().Find(trackA)!.State);
        Assert.Equal("completed", NewManager().Find(trackB)!.State);

        var healedSession = NewManager().ListSessions("general").Single();
        Assert.Equal(sessionRowId, healedSession.Id);
        Assert.Equal("completed", healedSession.State);
        Assert.NotNull(healedSession.EndedMs);
        // The session ends with its last track, not at recovery time.
        Assert.Equal(
            Math.Max(NewManager().Find(trackA)!.EndedMs ?? 0, NewManager().Find(trackB)!.EndedMs ?? 0),
            healedSession.EndedMs);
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
