using System.Data.Common;
using Dapper;
using Microsoft.Data.Sqlite;
using Qord.Sfu.Auth;

namespace Qord.Sfu.Storage;

/// <summary>
/// Shared SQLite plumbing: schema bootstrap plus the SQLite implementation
/// of <see cref="IDbConnectionFactory"/>. A connection is opened per
/// operation (pooled by Microsoft.Data.Sqlite) so concurrent sessions never
/// share one connection — Microsoft.Data.Sqlite does not allow overlapping
/// commands on a single connection. All server data access goes through
/// Dapper (owner decision 2026-09-21). One instance is composed in
/// Program.cs and shared by every store (storage-providers_20260929).
/// </summary>
public sealed class QordDb : IDbConnectionFactory
{
    public const string Schema = """
        CREATE TABLE IF NOT EXISTS messages (
            id         INTEGER PRIMARY KEY AUTOINCREMENT,
            room       TEXT    NOT NULL,
            sender     TEXT    NOT NULL,
            sender_uid INTEGER,
            text       TEXT    NOT NULL,
            ts_ms      INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_messages_room ON messages(room, id);

        -- Full-text search over chat history (message-search_20260923):
        -- external-content FTS5 — text lives once, in messages. The trigger
        -- keeps the index in sync so no writer can forget it; the rebuild
        -- backfills rows that predate the index (idempotent, cheap at
        -- self-host history scale).
        CREATE VIRTUAL TABLE IF NOT EXISTS messages_fts USING fts5(
            text,
            content='messages',
            content_rowid='id'
        );
        CREATE TRIGGER IF NOT EXISTS messages_fts_insert AFTER INSERT ON messages BEGIN
            INSERT INTO messages_fts(rowid, text) VALUES (new.id, new.text);
        END;
        -- FTS integrity (moderation-core_20260929): tombstones clear the
        -- text via UPDATE, whole-row removals may happen too — the
        -- external-content index must never serve text that is gone.
        CREATE TRIGGER IF NOT EXISTS messages_fts_delete AFTER DELETE ON messages BEGIN
            INSERT INTO messages_fts(messages_fts, rowid, text) VALUES('delete', old.id, old.text);
        END;
        CREATE TRIGGER IF NOT EXISTS messages_fts_update AFTER UPDATE OF text ON messages BEGIN
            INSERT INTO messages_fts(messages_fts, rowid, text) VALUES('delete', old.id, old.text);
            INSERT INTO messages_fts(rowid, text) VALUES (new.id, new.text);
        END;
        INSERT INTO messages_fts(messages_fts) VALUES('rebuild');

        CREATE TABLE IF NOT EXISTS tokens (
            token      TEXT    PRIMARY KEY,
            room       TEXT    NOT NULL,
            created_ms INTEGER NOT NULL
        );

        -- Identity core (users-invites_20260922): accounts are the unique
        -- (name, discrim) pair rendered as name#1234.
        CREATE TABLE IF NOT EXISTS users (
            id         INTEGER PRIMARY KEY AUTOINCREMENT,
            name       TEXT    NOT NULL,
            discrim    TEXT    NOT NULL,
            role       TEXT    NOT NULL,
            email      TEXT,
            created_ms INTEGER NOT NULL,
            UNIQUE (name, discrim)
        );

        -- Only the SHA-256 of session tokens is stored (spec NFR).
        CREATE TABLE IF NOT EXISTS sessions (
            id         INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id    INTEGER NOT NULL REFERENCES users(id),
            token_hash TEXT    NOT NULL UNIQUE,
            created_ms INTEGER NOT NULL,
            revoked    INTEGER NOT NULL DEFAULT 0
        );

        CREATE TABLE IF NOT EXISTS invites (
            token      TEXT    PRIMARY KEY,
            room       TEXT    NOT NULL,
            max_uses   INTEGER NOT NULL,
            uses       INTEGER NOT NULL DEFAULT 0,
            expires_ms INTEGER,
            created_by TEXT,
            revoked    INTEGER NOT NULL DEFAULT 0,
            created_ms INTEGER NOT NULL
        );

        -- Pre-identity tok_ room tokens become unlimited-use invites
        -- (max_uses < 0); OR IGNORE keeps the fold idempotent on every open.
        INSERT OR IGNORE INTO invites (token, room, max_uses, uses, created_ms)
        SELECT token, room, -1, 0, created_ms FROM tokens;

        -- One-shot owner bootstrap token (singleton row; NULL hash = redeemed).
        CREATE TABLE IF NOT EXISTS bootstrap (
            id         INTEGER PRIMARY KEY CHECK (id = 1),
            token_hash TEXT,
            created_ms INTEGER NOT NULL
        );

        -- Room access is membership, granted once by consuming an invite
        -- (users-invites_20260922): sessions authenticate, membership grants.
        CREATE TABLE IF NOT EXISTS room_members (
            user_id    INTEGER NOT NULL REFERENCES users(id),
            room       TEXT    NOT NULL,
            created_ms INTEGER NOT NULL,
            PRIMARY KEY (user_id, room)
        );

        -- External provider identities (oidc-signup_20260922): OIDC sign-in
        -- links a (provider, provider_uid) pair to an account; email is the
        -- verified address at link time.
        CREATE TABLE IF NOT EXISTS identities (
            id           INTEGER PRIMARY KEY AUTOINCREMENT,
            provider     TEXT    NOT NULL,
            provider_uid TEXT    NOT NULL,
            email        TEXT,
            user_id      INTEGER NOT NULL REFERENCES users(id),
            created_ms   INTEGER NOT NULL,
            UNIQUE (provider, provider_uid)
        );

        -- Recording metadata (m4-vod-selfhost_20260922): bytes live in flat
        -- .qov files under QORD_RECORDINGS; 'recording' rows finalize to
        -- 'completed' when the END chunk is written.
        CREATE TABLE IF NOT EXISTS recordings (
            id         INTEGER PRIMARY KEY AUTOINCREMENT,
            room       TEXT    NOT NULL,
            sid        INTEGER NOT NULL,
            publisher  INTEGER NOT NULL,
            file_path  TEXT    NOT NULL,
            size_bytes INTEGER NOT NULL DEFAULT 0,
            started_ms INTEGER NOT NULL,
            ended_ms   INTEGER,
            state      TEXT    NOT NULL DEFAULT 'recording',
            session_id INTEGER NOT NULL DEFAULT 0
        );
        CREATE INDEX IF NOT EXISTS idx_recordings_room ON recordings(room, id);

        -- Recording sessions (recording-mixing_20260924): a room-wide
        -- session groups per-sid recordings; bytes stay envelope-only per
        -- publisher, sessions are pure metadata.
        CREATE TABLE IF NOT EXISTS recording_sessions (
            id         INTEGER PRIMARY KEY AUTOINCREMENT,
            room       TEXT    NOT NULL,
            started_ms INTEGER NOT NULL,
            ended_ms   INTEGER,
            state      TEXT    NOT NULL DEFAULT 'recording'
        );
        CREATE INDEX IF NOT EXISTS idx_recording_sessions_room ON recording_sessions(room, id);

        -- Clip metadata (vod-completion_20260923): opaque byte blobs cut
        -- client-side and uploaded; the share id is the only sessionless
        -- serving key, so it is UNIQUE.
        CREATE TABLE IF NOT EXISTS clips (
            id           INTEGER PRIMARY KEY AUTOINCREMENT,
            room         TEXT    NOT NULL,
            recording_id INTEGER NOT NULL,
            uploader     INTEGER NOT NULL,
            share_id     TEXT    NOT NULL UNIQUE,
            file_path    TEXT    NOT NULL,
            size_bytes   INTEGER NOT NULL,
            duration_ms  INTEGER NOT NULL,
            created_ms   INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_clips_recording ON clips(recording_id, id);

        -- Chat uploads (chat-uploads_20261005): opaque byte blobs under
        -- QORD_UPLOADS; the share id IS the serving key (no session at GET).
        CREATE TABLE IF NOT EXISTS uploads (
            id           INTEGER PRIMARY KEY AUTOINCREMENT,
            room         TEXT    NOT NULL,
            uploader     INTEGER NOT NULL,
            share_id     TEXT    NOT NULL UNIQUE,
            name         TEXT    NOT NULL,
            content_type TEXT    NOT NULL,
            file_path    TEXT    NOT NULL,
            size_bytes   INTEGER NOT NULL,
            created_ms   INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_uploads_created ON uploads(created_ms, id);

        -- Bot accounts (bot-api_20260924): admin-minted voice-only citizens.
        -- The bot_ token is hashed at rest like sessions; the room is fixed
        -- at mint (one room per bot token); revocation never deletes the
        -- account row.
        CREATE TABLE IF NOT EXISTS bots (
            id         INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id    INTEGER NOT NULL REFERENCES users(id),
            room       TEXT    NOT NULL,
            token_hash TEXT    NOT NULL UNIQUE,
            created_ms INTEGER NOT NULL,
            revoked    INTEGER NOT NULL DEFAULT 0
        );
        CREATE INDEX IF NOT EXISTS idx_bots_user ON bots(user_id);

        -- Edit-decision lists (clip-editor_20260924): the clip editor's
        -- saved timelines are pure JSON metadata referencing recording/clip
        -- ids — the server stores them verbatim, never parsing media
        -- semantics inside the EDL (envelope-only). The share column and
        -- its UNIQUE index land ONLY via migration 10 (editor-share-mix
        -- _20261001): a blob reference would fire before the ALTER on
        -- pre-share databases (no such column).
        CREATE TABLE IF NOT EXISTS edits (
            id         INTEGER PRIMARY KEY AUTOINCREMENT,
            room       TEXT    NOT NULL,
            user_id    INTEGER NOT NULL REFERENCES users(id),
            title      TEXT    NOT NULL,
            edl        TEXT    NOT NULL,
            created_ms INTEGER NOT NULL,
            updated_ms INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_edits_room ON edits(room, id);

        -- Per-channel permissions (channel-permissions_20260923): minimum
        -- effective role per action, and per-room role overrides. Defaults
        -- are open — rooms behave exactly as before until an admin gates
        -- them. Account owner/admin always map to room admin.
        CREATE TABLE IF NOT EXISTS room_settings (
            room       TEXT PRIMARY KEY,
            post_min   TEXT NOT NULL DEFAULT 'member',
            voice_min  TEXT NOT NULL DEFAULT 'member',
            slowmode_s INTEGER NOT NULL DEFAULT 0
        );
        CREATE TABLE IF NOT EXISTS room_roles (
            room      TEXT NOT NULL,
            user_id   INTEGER NOT NULL REFERENCES users(id),
            role      TEXT NOT NULL,
            PRIMARY KEY (room, user_id)
        );

        -- Moderation actions (moderation-core_20260929): room-scoped bans
        -- and voice mutes on ACCOUNTS (anonymous members can't be actioned
        -- — documented limit; entry control for them stays invites).
        -- expires_ms NULL = permanent. Enforcement reads are lazy (expiry
        -- checked at lookup); the hourly sweep is tidy-up only.
        CREATE TABLE IF NOT EXISTS mod_actions (
            id         INTEGER PRIMARY KEY AUTOINCREMENT,
            room       TEXT    NOT NULL,
            user_id    INTEGER NOT NULL REFERENCES users(id),
            kind       TEXT    NOT NULL,
            expires_ms INTEGER,
            reason     TEXT,
            created_by TEXT,
            created_ms INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_mod_actions_target
            ON mod_actions(room, user_id, kind);

        -- Message reactions (reactions_20260929): attributed emoji toggles
        -- per (message, user) — one per emoji per user, many emojis allowed.
        -- Anonymous senders (user 0) never hold rows: reactions are
        -- account-scoped like bans. The cascade lives in TRIGGERS — qord
        -- connections do not enable foreign keys (the FTS triggers are the
        -- house precedent), so ON DELETE CASCADE alone would be dead letter.
        CREATE TABLE IF NOT EXISTS reactions (
            id         INTEGER PRIMARY KEY AUTOINCREMENT,
            message_id INTEGER NOT NULL REFERENCES messages(id),
            user_id    INTEGER NOT NULL REFERENCES users(id),
            emoji      TEXT    NOT NULL,
            created_ms INTEGER NOT NULL,
            UNIQUE (message_id, user_id, emoji)
        );
        CREATE INDEX IF NOT EXISTS idx_reactions_message ON reactions(message_id, emoji);
        CREATE TRIGGER IF NOT EXISTS reactions_message_tombstone
        AFTER UPDATE OF deleted ON messages WHEN new.deleted = 1 BEGIN
            DELETE FROM reactions WHERE message_id = new.id;
        END;
        CREATE TRIGGER IF NOT EXISTS reactions_message_delete
        AFTER DELETE ON messages BEGIN
            DELETE FROM reactions WHERE message_id = old.id;
        END;

        -- Explicit channels (channel-lifecycle_20260929): the registry is
        -- keyed by NAME — the wire identity everywhere (messages, members,
        -- recordings, settings are name-keyed and a rename cascades).
        -- kind is advisory (text|voice, no enforcement); archived hides a
        -- channel without touching its data (no hard delete exists).
        CREATE TABLE IF NOT EXISTS channels (
            name            TEXT PRIMARY KEY,
            kind            TEXT NOT NULL DEFAULT 'text',
            topic           TEXT,
            position        INTEGER NOT NULL DEFAULT 0,
            category_id     INTEGER,
            allow_anonymous INTEGER NOT NULL DEFAULT 1,
            discoverable    INTEGER NOT NULL DEFAULT 0,
            archived        INTEGER NOT NULL DEFAULT 0
        );
        CREATE INDEX IF NOT EXISTS idx_channels_category ON channels(category_id, position);
        CREATE TABLE IF NOT EXISTS channel_categories (
            id       INTEGER PRIMARY KEY AUTOINCREMENT,
            name     TEXT NOT NULL UNIQUE,
            position INTEGER NOT NULL DEFAULT 0
        );

        -- Admin-action trail (moderation-completion_20260930): append-only,
        -- every admin verb outcome + lifecycle events; admins query via
        -- AUDIT. Ok is 0/1 (house long pattern).
        CREATE TABLE IF NOT EXISTS audit_log (
            id         INTEGER PRIMARY KEY AUTOINCREMENT,
            actor_user INTEGER,
            actor_name TEXT,
            action     TEXT NOT NULL,
            room       TEXT,
            target     TEXT,
            detail     TEXT,
            ok         INTEGER NOT NULL DEFAULT 1,
            created_ms INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_log(created_ms);
        CREATE INDEX IF NOT EXISTS idx_audit_actor ON audit_log(actor_user, created_ms);
        CREATE INDEX IF NOT EXISTS idx_audit_room ON audit_log(room, created_ms);

        -- Registry outbox (clustering_20260930). Present on SQLite for the
        -- pipeline loopback tests; single-node production never writes it
        -- (the startup refuses sqlite + QORD_NODE_ID) — only the channel
        -- store's same-transaction insert knows this table. The REAL
        -- cluster state (cluster_nodes/room_owners) is server-providers
        -- only: a SQLite file cannot be shared.
        CREATE TABLE IF NOT EXISTS registry_events (
            id         INTEGER PRIMARY KEY AUTOINCREMENT,
            payload    TEXT NOT NULL,
            created_ms INTEGER NOT NULL
        );
        """;

    private readonly string _connectionString;

    public QordDb(string path)
    {
        _connectionString = new SqliteConnectionStringBuilder { DataSource = path }.ToString();
        using var connection = OpenConnection();
        Migrate(connection);
    }

    private sealed record Migration(int Version, string Sql, Func<SqliteConnection, bool>? Skip = null);

    /// <summary>The idempotent schema blob runs on EVERY open (unchanged
    /// pre-runner behavior the drop-recovery tests pin): IF NOT EXISTS
    /// heals missing objects, the legacy-token fold and the FTS 'rebuild'
    /// backfill are themselves idempotent. On top of it, ordered additive
    /// migrations are tracked by PRAGMA user_version
    /// (storage-providers_20260929 Phase 2 — the exception-swallowing
    /// TryMigrate is gone; a genuinely failing migration throws). The
    /// ALTERs are the pre-runner era's: databases migrated back then carry
    /// the columns but no marker, so each carries a column-presence skip
    /// and the runner just advances the version. Server providers keep the
    /// same shape with a schema_migrations table in place of the pragma
    /// (their base schema, unlike SQLite's, is created once — there is no
    /// IF-NOT-EXISTS blob to reconcile).</summary>
    private static readonly Migration[] Migrations =
    [
        new(2, "ALTER TABLE messages ADD COLUMN sender_uid INTEGER",
            c => ColumnExists(c, "messages", "sender_uid")),
        new(3, "ALTER TABLE recordings ADD COLUMN session_id INTEGER NOT NULL DEFAULT 0",
            c => ColumnExists(c, "recordings", "session_id")),
        new(4, "ALTER TABLE messages ADD COLUMN deleted INTEGER NOT NULL DEFAULT 0",
            c => ColumnExists(c, "messages", "deleted")),
        new(5, "ALTER TABLE room_settings ADD COLUMN slowmode_s INTEGER NOT NULL DEFAULT 0",
            c => ColumnExists(c, "room_settings", "slowmode_s")),
        // channel-lifecycle_20260929: backfill a channel row per room that
        // already has data, then ensure defaults — 'general' always (every
        // server needs somewhere to land), Lounge only on an empty registry.
        new(6, """
            INSERT INTO channels (name, kind, position)
            SELECT room, 'text', (ROW_NUMBER() OVER (ORDER BY room) - 1)
            FROM (SELECT DISTINCT room FROM room_members
                  UNION SELECT DISTINCT room FROM messages
                  UNION SELECT DISTINCT room FROM recordings) AS rooms
            WHERE NOT EXISTS (SELECT 1 FROM channels);
            INSERT INTO channels (name, kind, position)
            SELECT 'general', 'text', (SELECT COALESCE(MAX(position), -1) + 1 FROM channels)
            WHERE NOT EXISTS (SELECT 1 FROM channels WHERE name = 'general');
            INSERT INTO channels (name, kind, position)
            SELECT 'Lounge', 'voice', (SELECT COALESCE(MAX(position), -1) + 1 FROM channels)
            WHERE NOT EXISTS (SELECT 1 FROM channels WHERE name = 'Lounge');
            """),
        // moderation-completion_20260930: account-wide disable flag.
        new(7, "ALTER TABLE users ADD COLUMN disabled INTEGER NOT NULL DEFAULT 0",
            c => ColumnExists(c, "users", "disabled")),
        // channel entry policy: allow_anonymous (default 1 = today) +
        // discoverable (default 0).
        new(8, "ALTER TABLE channels ADD COLUMN allow_anonymous INTEGER NOT NULL DEFAULT 1",
            c => ColumnExists(c, "channels", "allow_anonymous")),
        new(9, "ALTER TABLE channels ADD COLUMN discoverable INTEGER NOT NULL DEFAULT 0",
            c => ColumnExists(c, "channels", "discoverable")),
        // editor-share-mix_20261001: edits gain the public /e/<share> replay
        // id (NULL = unshared; the UNIQUE index ignores NULLs).
        new(10, """
            ALTER TABLE edits ADD COLUMN share TEXT;
            CREATE UNIQUE INDEX IF NOT EXISTS idx_edits_share ON edits(share);
            """,
            c => ColumnExists(c, "edits", "share")),
        // message-editing_20261005: the last-edit stamp, 0 = never edited.
        new(11, "ALTER TABLE messages ADD COLUMN edited_ms INTEGER NOT NULL DEFAULT 0",
            c => ColumnExists(c, "messages", "edited_ms")),
    ];

    private static void Migrate(SqliteConnection connection)
    {
        connection.Execute(Schema);
        var current = connection.ExecuteScalar<long>("PRAGMA user_version");
        foreach (var migration in Migrations.Where(m => m.Version > current))
        {
            if (migration.Skip?.Invoke(connection) != true)
                connection.Execute(migration.Sql);
            // PRAGMA takes no bound parameters; the version is a
            // compile-time constant of this assembly, never user input.
            connection.Execute($"PRAGMA user_version = {migration.Version}");
        }
    }

    private static bool ColumnExists(SqliteConnection connection, string table, string column)
        => connection.ExecuteScalar<long>(
            "SELECT COUNT(*) FROM pragma_table_info(@table) WHERE name = @column",
            new { table, column }) > 0;

    /// <summary>Opens a fresh (pooled) connection; dispose when done.</summary>
    public SqliteConnection OpenConnection()
    {
        var connection = new SqliteConnection(_connectionString);
        connection.Open();
        return connection;
    }

    DbConnection IDbConnectionFactory.Open() => OpenConnection();
}

/// <summary>One search hit: the message's identity plus its chat fields —
/// the SEARCH_ROW wire shape is built from this.</summary>
public sealed record ChatSearchRow(long Id, string Room, string From, long TsMs, string Text);

/// <summary>Dapper-backed chat persistence.</summary>
public sealed class SqliteChatStore : IChatStore
{
    private readonly IDbConnectionFactory _db;

    public SqliteChatStore(string dbPath) : this(new QordDb(dbPath))
    {
    }

    public SqliteChatStore(IDbConnectionFactory db) => _db = db;

    public async Task<long> AppendAsync(string room, string sender, string text, long tsMs)
        => await AppendAsync(room, sender, null, text, tsMs);

    public async Task<long> AppendAsync(string room, string sender, long? senderUid, string text, long tsMs)
    {
        using var connection = _db.Open();
        return await connection.ExecuteScalarAsync<long>(
            """
            INSERT INTO messages (room, sender, sender_uid, text, ts_ms) VALUES (@room, @sender, @senderUid, @text, @tsMs);
            SELECT last_insert_rowid()
            """,
            new { room, sender, senderUid, text, tsMs });
    }

    /// <summary>One message row with its room (MSGDEL authorization reads
    /// it — moderation-core_20260929).</summary>
    public StoredMessage? FindMessage(long id)
    {
        using var connection = _db.Open();
        var row = connection.QuerySingleOrDefault(
            "SELECT sender AS Sender, text AS Text, ts_ms AS TsMs, sender_uid AS SenderUid, deleted AS Deleted, edited_ms AS EditedMs, room AS Room FROM messages WHERE id = @id",
            new { id });
        if (row is null)
            return null;
        return new StoredMessage(
            new ChatMessage((string)row.Sender, (string)row.Text, (long)row.TsMs,
                row.SenderUid is long uid ? uid : 0, id, (long)(row.Deleted ?? 0) != 0, (long)(row.EditedMs ?? 0)),
            (string)row.Room);
    }

    /// <summary>Tombstones a message: text cleared, deleted set — the FTS
    /// triggers retire the text from the index (moderation-core_20260929).</summary>
    public async Task TombstoneAsync(long id)
    {
        using var connection = _db.Open();
        await connection.ExecuteAsync(
            "UPDATE messages SET text = '', deleted = 1 WHERE id = @id",
            new { id });
    }

    /// <summary>Edits a message (message-editing_20261005): the WHERE clause
    /// IS the authorization seam — the row must belong to the expected
    /// author and not be a tombstone (anonymous uid 0 matches nothing since
    /// stored sender_uid is NULL for legacy rows). One-statement atomicity
    /// keeps the authorship check race-free. The FTS UPDATE trigger
    /// reindexes the new text in the same statement.</summary>
    public async Task<bool> EditAsync(long id, long senderUid, string text, long editedMs)
    {
        using var connection = _db.Open();
        var affected = await connection.ExecuteAsync(
            """
            UPDATE messages SET text = @text, edited_ms = @editedMs
            WHERE id = @id AND sender_uid = @senderUid AND deleted = 0
            """,
            new { id, senderUid, text, editedMs });
        return affected > 0;
    }

    public async Task<IReadOnlyList<ChatMessage>> RecentAsync(string room, int limit)
    {
        using var connection = _db.Open();
        // Newest N by id, then flipped to replay order (oldest first).
        // Dynamic mapping: on an empty result set SQLite cannot report a
        // decltype for the sender_uid expression and Microsoft.Data.Sqlite
        // would hand Dapper a byte[] field type, breaking record
        // materialization even with zero rows. sender_uid NULL (legacy
        // anonymous rows) maps to the 0 sentinel.
        var rows = await connection.QueryAsync(
            """
            SELECT sender AS Sender, text AS Text, ts_ms AS TsMs, sender_uid AS SenderUid, id AS Id, deleted AS Deleted, edited_ms AS EditedMs
            FROM (SELECT id, sender, sender_uid, text, ts_ms, deleted, edited_ms
                  FROM messages WHERE room = @room
                  ORDER BY id DESC LIMIT @limit)
            ORDER BY id
            """,
            new { room, limit });
        return rows.Select(r => new ChatMessage(
            (string)r.Sender,
            (string)r.Text,
            (long)r.TsMs,
            r.SenderUid is long uid ? uid : 0,
            (long)r.Id,
            (long)(r.Deleted ?? 0) != 0,
            (long)(r.EditedMs ?? 0))).ToList();
    }

    /// <summary>Page-before history (history-pagination_20261005): up to
    /// limit strictly-older rows in wire order; limit+1 answers `remaining`
    /// honestly and the extra OLDEST row is dropped — the page is the newest
    /// limit of the strictly-older window.</summary>
    public async Task<ChatPage> PageBeforeAsync(string room, long beforeId, int limit)
    {
        using var connection = _db.Open();
        // Same dynamic-mapping care as RecentAsync: an empty result set cannot
        // report a decltype for the sender_uid expression; NULL (legacy
        // anonymous rows) maps to the 0 sentinel.
        var rows = await connection.QueryAsync(
            """
            SELECT sender AS Sender, text AS Text, ts_ms AS TsMs, sender_uid AS SenderUid, id AS Id, deleted AS Deleted, edited_ms AS EditedMs
            FROM (SELECT id, sender, sender_uid, text, ts_ms, deleted, edited_ms
                  FROM messages WHERE room = @room AND id < @before
                  ORDER BY id DESC LIMIT @limitPlusOne)
            ORDER BY id
            """,
            new { room, before = beforeId, limitPlusOne = limit + 1 });
        var messages = rows.Select(r => new ChatMessage(
            (string)r.Sender,
            (string)r.Text,
            (long)r.TsMs,
            r.SenderUid is long uid ? uid : 0,
            (long)r.Id,
            (long)(r.Deleted ?? 0) != 0,
            (long)(r.EditedMs ?? 0))).ToList();
        var remaining = messages.Count > limit;
        return new ChatPage(remaining ? messages.TakeLast(limit).ToList() : messages, remaining);
    }

    /// <summary>Full-text search within one room (message-search_20260923):
    /// external-content FTS5 over messages, best-first (bm25 rank, ties by
    /// newest id), limit clamped to 50. The user's double-quotes are escaped
    /// before MATCH; broken FTS5 syntax degrades to a whole-phrase match so
    /// unusual input searches instead of erroring.</summary>
    public async Task<IReadOnlyList<ChatSearchRow>> SearchAsync(string room, string query, int limit = 20)
    {
        if (string.IsNullOrWhiteSpace(query))
            throw new ArgumentException("empty query", nameof(query));
        limit = Math.Clamp(limit, 1, 50);
        using var connection = _db.Open();
        try
        {
            return await SearchCore(connection, room, EscapeFtsQuery(query), limit);
        }
        catch (SqliteException)
        {
            // FTS5 rejected the query. The failure surface is wider than
            // syntax: hyphenated barewords parse as column filters and fail
            // with "no such column" (code 1, no 'fts5' in the message).
            // Fall back to the whole query as one quoted phrase (quotes
            // stripped — re-escaping them would reproduce the error); a
            // genuine database fault fails this attempt too and surfaces.
            var phrase = "\"" + query.Replace("\"", "") + "\"";
            return await SearchCore(connection, room, phrase, limit);
        }
    }

    private static async Task<IReadOnlyList<ChatSearchRow>> SearchCore(
        DbConnection connection, string room, string ftsQuery, int limit)
    {
        var rows = await connection.QueryAsync(
            """
            SELECT m.id AS Id, m.room AS Room, m.sender AS "From", m.ts_ms AS TsMs, m.text AS Text
            FROM messages_fts f JOIN messages m ON m.id = f.rowid
            WHERE messages_fts MATCH @ftsQuery AND m.room = @room
            ORDER BY rank, m.id DESC
            LIMIT @limit
            """,
            new { ftsQuery, room, limit });
        return rows.Select(r => new ChatSearchRow((long)r.Id, (string)r.Room, (string)r.From,
            (long)r.TsMs, (string)r.Text)).ToList();
    }

    /// <summary>Escapes FTS5 string syntax: double-quotes are the only user
    /// input that can break out of a term; everything else either matches or
    /// hits the phrase fallback.</summary>
    private static string EscapeFtsQuery(string query) => query.Replace("\"", "\"\"");

    /// <summary>Bulk purge (moderation-completion_20260930): hard-deletes
    /// the newest matching rows; the FTS-delete and reaction-cascade
    /// triggers fire per row, so the index and aggregates stay honest.
    /// last is clamped (wire cap 500).</summary>
    public async Task<long> PurgeAsync(string room, long? user, int last)
    {
        last = Math.Clamp(last, 1, 500);
        using var connection = _db.Open();
        return await connection.ExecuteAsync(
            """
            DELETE FROM messages WHERE id IN (
                SELECT id FROM messages
                WHERE room = @room
                  AND (@userId IS NULL OR sender_uid = @userId)
                ORDER BY id DESC LIMIT @last)
            """,
            new { room, userId = user, last });
    }
}

/// <summary>Dapper-backed room-token persistence (auth v1: tokens-only).</summary>
public sealed class SqliteTokenStore : ITokenStore
{
    private readonly IDbConnectionFactory _db;

    public SqliteTokenStore(string dbPath) : this(new QordDb(dbPath))
    {
    }

    public SqliteTokenStore(IDbConnectionFactory db) => _db = db;

    public string Mint(string room)
    {
        var token = $"tok_{Guid.NewGuid():N}";
        using var connection = _db.Open();
        var createdMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
        connection.Execute(
            "INSERT INTO tokens (token, room, created_ms) VALUES (@token, @room, @createdMs)",
            new { token, room, createdMs });
        // Mint into invites as well so claim-time consumption sees the token
        // without waiting for the next schema migration pass.
        connection.Execute(
            "INSERT OR IGNORE INTO invites (token, room, max_uses, uses, created_ms) VALUES (@token, @room, -1, 0, @createdMs)",
            new { token, room, createdMs });
        return token;
    }

    public bool Validate(string token, string room)
    {
        if (string.IsNullOrWhiteSpace(token) || string.IsNullOrWhiteSpace(room))
            return false;
        using var connection = _db.Open();
        var tokenRoom = connection.QuerySingleOrDefault<string>(
            "SELECT room FROM tokens WHERE token = @token", new { token });
        return tokenRoom is not null && string.Equals(tokenRoom, room, StringComparison.Ordinal);
    }

    /// <summary>Returns the room's existing invite token, minting one on first
    /// use — gives a stable invite across server restarts.</summary>
    public string GetOrCreateRoomToken(string room)
    {
        using var connection = _db.Open();
        var existing = connection.QuerySingleOrDefault<string>(
            "SELECT token FROM tokens WHERE room = @room LIMIT 1", new { room });
        if (existing is not null)
            return existing;

        var token = $"tok_{Guid.NewGuid():N}";
        var createdMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
        connection.Execute(
            "INSERT INTO tokens (token, room, created_ms) VALUES (@token, @room, @createdMs)",
            new { token, room, createdMs });
        connection.Execute(
            "INSERT OR IGNORE INTO invites (token, room, max_uses, uses, created_ms) VALUES (@token, @room, -1, 0, @createdMs)",
            new { token, room, createdMs });
        return token;
    }
}
