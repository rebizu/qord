using Dapper;
using Microsoft.Data.Sqlite;
using Xunit;
using Qord.Sfu.Storage;

namespace Qord.Sfu.Tests;

// The versioned migration runner (storage-providers_20260929 Phase 2):
// ordered migrations tracked by PRAGMA user_version replace the
// exception-swallowing TryMigrate ALTER dance. Legacy databases —
// including ones fully migrated by the pre-runner era (user_version 0
// with every column present) — upgrade cleanly.
public class MigrationTests
{
    private readonly string _dbPath = Path.Combine(Path.GetTempPath(), $"qord-mig-{Guid.NewGuid():N}.db");

    [Fact]
    public void FreshDatabaseRunsAllMigrationsAndAdvancesUserVersion()
    {
        var _ = new QordDb(_dbPath);

        using var probe = Open();
        Assert.Equal(11, probe.ExecuteScalar<long>("PRAGMA user_version"));
        // The additive columns exist on a fresh database.
        Assert.Equal(1, ColumnCount(probe, "messages", "deleted"));
        Assert.Equal(1, ColumnCount(probe, "messages", "sender_uid"));
        Assert.Equal(1, ColumnCount(probe, "recordings", "session_id"));
        Assert.Equal(1, ColumnCount(probe, "room_settings", "slowmode_s"));
        Assert.Equal(1, ColumnCount(probe, "edits", "share"));
        Assert.Equal(1, IndexCount(probe, "edits", "idx_edits_share"));
    }

    private static long IndexCount(SqliteConnection connection, string table, string index)
        => connection.ExecuteScalar<long>(
            "SELECT COUNT(*) FROM pragma_index_list(@table) WHERE name = @index",
            new { table, index });

    [Fact]
    public async Task ReopeningTheDatabaseIsIdempotent()
    {
        var first = new QordDb(_dbPath);
        await new SqliteChatStore(first).AppendAsync("general", "rene", null, "hello", 1);
        long versionBefore;
        using (var probe = Open())
            versionBefore = probe.ExecuteScalar<long>("PRAGMA user_version");

        var _ = new QordDb(_dbPath); // reopen: schema pass must be a no-op

        using var verified = Open();
        Assert.Equal(versionBefore, verified.ExecuteScalar<long>("PRAGMA user_version"));
        Assert.Equal("hello", verified.ExecuteScalar<string>("SELECT text FROM messages LIMIT 1"));
    }

    [Fact]
    public void PreMigrationDatabaseUpgradesCleanly()
    {
        // A v0.1-era database: none of the additive columns exist and
        // user_version was never set (the pre-runner world).
        using (var seed = Open())
        {
            seed.Execute("""
                CREATE TABLE messages (
                    id      INTEGER PRIMARY KEY AUTOINCREMENT,
                    room    TEXT NOT NULL,
                    sender  TEXT NOT NULL,
                    text    TEXT NOT NULL,
                    ts_ms   INTEGER NOT NULL
                );
                CREATE TABLE recordings (
                    id      INTEGER PRIMARY KEY AUTOINCREMENT,
                    room    TEXT NOT NULL,
                    sid     INTEGER NOT NULL,
                    publisher INTEGER NOT NULL,
                    file_path TEXT NOT NULL,
                    size_bytes INTEGER NOT NULL DEFAULT 0,
                    started_ms INTEGER NOT NULL,
                    ended_ms   INTEGER,
                    state      TEXT NOT NULL DEFAULT 'recording'
                );
                CREATE TABLE room_settings (
                    room       TEXT PRIMARY KEY,
                    post_min   TEXT NOT NULL DEFAULT 'member',
                    voice_min  TEXT NOT NULL DEFAULT 'member'
                );
                INSERT INTO messages (room, sender, text, ts_ms) VALUES ('general', 'old', 'legacy', 1);
                """);
        }

        var _ = new QordDb(_dbPath);

        using var probe = Open();
        Assert.Equal(11, probe.ExecuteScalar<long>("PRAGMA user_version"));
        // The pre-migration row survived.
        Assert.Equal("legacy", probe.ExecuteScalar<string>("SELECT text FROM messages WHERE id = 1"));
    }

    [Fact]
    public void LegacyFullyMigratedDatabaseSkipsColumnMigrations()
    {
        // A database migrated by the pre-runner era: every column present
        // but user_version still 0 (TryMigrate kept no marker). The runner
        // must recognize applied column migrations WITHOUT re-running them
        // (a duplicate ALTER would throw) and advance the marker.
        var first = new QordDb(_dbPath); // current shape...
        using (var probe = Open())
            probe.Execute("PRAGMA user_version = 0"); // ...then reset the marker

        Assert.NotNull(first);
        var _ = new QordDb(_dbPath); // legacy-shaped: version 0, columns present

        using var verified = Open();
        Assert.Equal(11, verified.ExecuteScalar<long>("PRAGMA user_version"));
    }

    private static long ColumnCount(SqliteConnection connection, string table, string column)
        => connection.ExecuteScalar<long>(
            "SELECT COUNT(*) FROM pragma_table_info(@table) WHERE name = @column",
            new { table, column });

    private SqliteConnection Open()
    {
        var connection = new SqliteConnection(new SqliteConnectionStringBuilder { DataSource = _dbPath }.ToString());
        connection.Open();
        return connection;
    }
}
