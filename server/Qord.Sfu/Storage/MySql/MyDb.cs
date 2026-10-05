using System.Data.Common;
using Dapper;
using MySqlConnector;

namespace Qord.Sfu.Storage;

/// <summary>
/// MySQL implementation of <see cref="IDbConnectionFactory"/>
/// (storage-providers_20260929 Phase 4). QORD_DB carries a
/// MySqlConnector connection string when QORD_DB_PROVIDER=mysql.
/// Requires MySQL ≥ 8.0.16 (enforced CHECK constraints). The schema
/// reconciles on every open (CREATE TABLE IF NOT EXISTS — MySQL has no
/// IF NOT EXISTS for indexes, so the FULLTEXT index lives inside the
/// CREATE TABLE), and additive migrations are tracked in a
/// schema_migrations table.
/// </summary>
public sealed class MyDb : IDbConnectionFactory
{
    public const string ProviderName = "mysql";

    private readonly string _connectionString;

    public MyDb(string connectionString)
    {
        _connectionString = connectionString;
        using var connection = Open();
        Migrate(connection);
    }

    public DbConnection Open()
    {
        var connection = new MySqlConnection(_connectionString);
        connection.Open();
        return connection;
    }

    private static readonly long[] KnownVersions = [1, 2, 3, 4, 5, 6];

    private const string SchemaV1 = """
        CREATE TABLE IF NOT EXISTS messages (
            id         BIGINT AUTO_INCREMENT PRIMARY KEY,
            room       VARCHAR(100) NOT NULL,
            sender     VARCHAR(255) NOT NULL,
            sender_uid BIGINT,
            text       TEXT NOT NULL,
            ts_ms      BIGINT NOT NULL,
            deleted    INTEGER NOT NULL DEFAULT 0,
            edited_ms  BIGINT NOT NULL DEFAULT 0,
            FULLTEXT KEY idx_messages_text (text),
            INDEX idx_messages_room (room, id)
        ) DEFAULT CHARSET=utf8mb4;

        -- Full-text search (message-search_20260923 parity): InnoDB
        -- maintains the FULLTEXT index at commit — no triggers, and
        -- tombstones (text = '') de-index automatically. Caveats (documented
        -- in OPERATIONS.md): innodb_ft_min_token_size default 3 skips words
        -- of 1–2 chars; CJK needs the ngram parser variant.

        CREATE TABLE IF NOT EXISTS tokens (
            token      VARCHAR(128) PRIMARY KEY,
            room       VARCHAR(100) NOT NULL,
            created_ms BIGINT NOT NULL
        ) DEFAULT CHARSET=utf8mb4;

        CREATE TABLE IF NOT EXISTS users (
            id         BIGINT AUTO_INCREMENT PRIMARY KEY,
            name       VARCHAR(32) NOT NULL,
            discrim    VARCHAR(8) NOT NULL,
            role       VARCHAR(16) NOT NULL,
            email      VARCHAR(255),
            created_ms BIGINT NOT NULL,
            disabled   INTEGER NOT NULL DEFAULT 0,
            UNIQUE (name, discrim)
        ) DEFAULT CHARSET=utf8mb4;

        CREATE TABLE IF NOT EXISTS sessions (
            id         BIGINT AUTO_INCREMENT PRIMARY KEY,
            user_id    BIGINT NOT NULL,
            token_hash VARCHAR(64) NOT NULL UNIQUE,
            created_ms BIGINT NOT NULL,
            revoked    INTEGER NOT NULL DEFAULT 0
        ) DEFAULT CHARSET=utf8mb4;

        CREATE TABLE IF NOT EXISTS invites (
            token      VARCHAR(128) PRIMARY KEY,
            room       VARCHAR(100) NOT NULL,
            max_uses   INTEGER NOT NULL,
            uses       INTEGER NOT NULL DEFAULT 0,
            expires_ms BIGINT,
            created_by VARCHAR(100),
            revoked    INTEGER NOT NULL DEFAULT 0,
            created_ms BIGINT NOT NULL
        ) DEFAULT CHARSET=utf8mb4;

        CREATE TABLE IF NOT EXISTS bootstrap (
            id         INTEGER PRIMARY KEY CHECK (id = 1),
            token_hash VARCHAR(64),
            created_ms BIGINT NOT NULL
        ) DEFAULT CHARSET=utf8mb4;

        CREATE TABLE IF NOT EXISTS room_members (
            user_id    BIGINT NOT NULL,
            room       VARCHAR(100) NOT NULL,
            created_ms BIGINT NOT NULL,
            PRIMARY KEY (user_id, room)
        ) DEFAULT CHARSET=utf8mb4;

        CREATE TABLE IF NOT EXISTS identities (
            id           BIGINT AUTO_INCREMENT PRIMARY KEY,
            provider     VARCHAR(64) NOT NULL,
            provider_uid VARCHAR(255) NOT NULL,
            email        VARCHAR(255),
            user_id      BIGINT NOT NULL,
            created_ms   BIGINT NOT NULL,
            UNIQUE (provider, provider_uid)
        ) DEFAULT CHARSET=utf8mb4;

        CREATE TABLE IF NOT EXISTS recordings (
            id         BIGINT AUTO_INCREMENT PRIMARY KEY,
            room       VARCHAR(100) NOT NULL,
            sid        INTEGER NOT NULL,
            publisher  BIGINT NOT NULL,
            file_path  VARCHAR(512) NOT NULL,
            size_bytes BIGINT NOT NULL DEFAULT 0,
            started_ms BIGINT NOT NULL,
            ended_ms   BIGINT,
            state      VARCHAR(16) NOT NULL DEFAULT 'recording',
            session_id BIGINT NOT NULL DEFAULT 0,
            INDEX idx_recordings_room (room, id)
        ) DEFAULT CHARSET=utf8mb4;

        CREATE TABLE IF NOT EXISTS recording_sessions (
            id         BIGINT AUTO_INCREMENT PRIMARY KEY,
            room       VARCHAR(100) NOT NULL,
            started_ms BIGINT NOT NULL,
            ended_ms   BIGINT,
            state      VARCHAR(16) NOT NULL DEFAULT 'recording',
            INDEX idx_recording_sessions_room (room, id)
        ) DEFAULT CHARSET=utf8mb4;

        CREATE TABLE IF NOT EXISTS clips (
            id           BIGINT AUTO_INCREMENT PRIMARY KEY,
            room         VARCHAR(100) NOT NULL,
            recording_id BIGINT NOT NULL,
            uploader     BIGINT NOT NULL,
            share_id     VARCHAR(8) NOT NULL UNIQUE,
            file_path    VARCHAR(512) NOT NULL,
            size_bytes   BIGINT NOT NULL,
            duration_ms  BIGINT NOT NULL,
            created_ms   BIGINT NOT NULL,
            INDEX idx_clips_recording (recording_id, id)
        ) DEFAULT CHARSET=utf8mb4;

        CREATE TABLE IF NOT EXISTS uploads (
            id           BIGINT AUTO_INCREMENT PRIMARY KEY,
            room         VARCHAR(100) NOT NULL,
            uploader     BIGINT NOT NULL,
            share_id     VARCHAR(8) NOT NULL UNIQUE,
            name         VARCHAR(255) NOT NULL,
            content_type VARCHAR(255) NOT NULL,
            file_path    VARCHAR(512) NOT NULL,
            size_bytes   BIGINT NOT NULL,
            created_ms   BIGINT NOT NULL,
            INDEX idx_uploads_created (created_ms, id)
        ) DEFAULT CHARSET=utf8mb4;

        CREATE TABLE IF NOT EXISTS bots (
            id         BIGINT AUTO_INCREMENT PRIMARY KEY,
            user_id    BIGINT NOT NULL,
            room       VARCHAR(100) NOT NULL,
            token_hash VARCHAR(64) NOT NULL UNIQUE,
            created_ms BIGINT NOT NULL,
            revoked    INTEGER NOT NULL DEFAULT 0,
            INDEX idx_bots_user (user_id)
        ) DEFAULT CHARSET=utf8mb4;

        CREATE TABLE IF NOT EXISTS edits (
            id         BIGINT AUTO_INCREMENT PRIMARY KEY,
            room       VARCHAR(100) NOT NULL,
            user_id    BIGINT NOT NULL,
            title      VARCHAR(255) NOT NULL,
            edl        MEDIUMTEXT NOT NULL,
            created_ms BIGINT NOT NULL,
            updated_ms BIGINT NOT NULL,
            share      VARCHAR(16) NULL,
            INDEX idx_edits_room (room, id)
        ) DEFAULT CHARSET=utf8mb4;

        CREATE TABLE IF NOT EXISTS room_settings (
            room       VARCHAR(100) PRIMARY KEY,
            post_min   VARCHAR(16) NOT NULL DEFAULT 'member',
            voice_min  VARCHAR(16) NOT NULL DEFAULT 'member',
            slowmode_s BIGINT NOT NULL DEFAULT 0
        ) DEFAULT CHARSET=utf8mb4;
        CREATE TABLE IF NOT EXISTS room_roles (
            room      VARCHAR(100) NOT NULL,
            user_id   BIGINT NOT NULL,
            role      VARCHAR(16) NOT NULL,
            PRIMARY KEY (room, user_id)
        ) DEFAULT CHARSET=utf8mb4;

        CREATE TABLE IF NOT EXISTS mod_actions (
            id         BIGINT AUTO_INCREMENT PRIMARY KEY,
            room       VARCHAR(100) NOT NULL,
            user_id    BIGINT NOT NULL,
            kind       VARCHAR(16) NOT NULL,
            expires_ms BIGINT,
            reason     TEXT,
            created_by VARCHAR(100),
            created_ms BIGINT NOT NULL,
            INDEX idx_mod_actions_target (room, user_id, kind)
        ) DEFAULT CHARSET=utf8mb4;

        CREATE TABLE IF NOT EXISTS reactions (
            id         BIGINT AUTO_INCREMENT PRIMARY KEY,
            message_id BIGINT NOT NULL,
            user_id    BIGINT NOT NULL,
            emoji      VARCHAR(32) NOT NULL,
            created_ms BIGINT NOT NULL,
            UNIQUE (message_id, user_id, emoji),
            INDEX idx_reactions_message (message_id, emoji)
        ) DEFAULT CHARSET=utf8mb4;

        -- Reaction cascades (reactions_20260929): no enforced FKs (SQLite
        -- parity), so the cleanup ships as triggers. MySQL has no WHEN
        -- clause — the guard moves into the body. qord never enables
        -- foreign keys anywhere.
        DROP TRIGGER IF EXISTS reactions_message_tombstone;
        CREATE TRIGGER reactions_message_tombstone
        AFTER UPDATE ON messages FOR EACH ROW
        BEGIN
            IF NEW.deleted = 1 THEN
                DELETE FROM reactions WHERE message_id = NEW.id;
            END IF;
        END;

        DROP TRIGGER IF EXISTS reactions_message_delete;
        CREATE TRIGGER reactions_message_delete
        AFTER DELETE ON messages FOR EACH ROW
        BEGIN
            DELETE FROM reactions WHERE message_id = OLD.id;
        END;

        -- Explicit channels (channel-lifecycle_20260929): name-keyed, kind
        -- advisory, archive-only (no hard delete).
        CREATE TABLE IF NOT EXISTS channels (
            name            VARCHAR(100) PRIMARY KEY,
            kind            VARCHAR(16) NOT NULL DEFAULT 'text',
            topic           VARCHAR(255),
            position        BIGINT NOT NULL DEFAULT 0,
            category_id     BIGINT,
            allow_anonymous INTEGER NOT NULL DEFAULT 1,
            discoverable    INTEGER NOT NULL DEFAULT 0,
            archived        INTEGER NOT NULL DEFAULT 0,
            INDEX idx_channels_category (category_id, position)
        ) DEFAULT CHARSET=utf8mb4;
        CREATE TABLE IF NOT EXISTS channel_categories (
            id       BIGINT AUTO_INCREMENT PRIMARY KEY,
            name     VARCHAR(100) NOT NULL UNIQUE,
            position BIGINT NOT NULL DEFAULT 0
        ) DEFAULT CHARSET=utf8mb4;

        -- Admin-action trail (moderation-completion_20260930).
        CREATE TABLE IF NOT EXISTS audit_log (
            id         BIGINT AUTO_INCREMENT PRIMARY KEY,
            actor_user BIGINT,
            actor_name VARCHAR(100),
            action     VARCHAR(64) NOT NULL,
            room       VARCHAR(100),
            target     VARCHAR(100),
            detail     VARCHAR(512),
            ok         INTEGER NOT NULL DEFAULT 1,
            created_ms BIGINT NOT NULL,
            INDEX idx_audit_created (created_ms),
            INDEX idx_audit_actor (actor_user, created_ms),
            INDEX idx_audit_room (room, created_ms)
        ) DEFAULT CHARSET=utf8mb4;

        -- Cluster coordination (clustering_20260930): server providers only.
        -- A SQLite file cannot be shared, so single-node deployments never
        -- see these tables.
        CREATE TABLE IF NOT EXISTS cluster_nodes (
            node_id        VARCHAR(100) PRIMARY KEY,
            public_url     VARCHAR(255) NOT NULL,
            last_heartbeat BIGINT NOT NULL
        ) DEFAULT CHARSET=utf8mb4;
        CREATE TABLE IF NOT EXISTS room_owners (
            room           VARCHAR(100) PRIMARY KEY,
            node_id        VARCHAR(100) NOT NULL,
            claimed_ms     BIGINT NOT NULL,
            last_heartbeat BIGINT NOT NULL,
            INDEX idx_room_owners_node (node_id)
        ) DEFAULT CHARSET=utf8mb4;
        CREATE TABLE IF NOT EXISTS registry_events (
            id         BIGINT AUTO_INCREMENT PRIMARY KEY,
            payload    TEXT NOT NULL,
            created_ms BIGINT NOT NULL
        ) DEFAULT CHARSET=utf8mb4;
        """;

    private static void Migrate(DbConnection connection)
    {
        connection.Execute("""
            CREATE TABLE IF NOT EXISTS schema_migrations (
                version    BIGINT PRIMARY KEY,
                applied_ms BIGINT NOT NULL
            )
            """);
        var applied = connection.Query<long>("SELECT version FROM schema_migrations").ToHashSet();
        connection.Execute(SchemaV1);
        if (applied.Add(1))
            InsertMarker(connection, 1);
        foreach (var version in KnownVersions.Where(v => v > 1 && !applied.Contains(v)))
        {
            if (version == 2)
            {
                // channel-lifecycle_20260929: backfill + bootstrap defaults.
                connection.Execute("""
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
                    """);
            }
            if (version == 4)
            {
                // moderation-completion_20260930: channel entry-policy flags
                // (MySQL has no ADD COLUMN IF NOT EXISTS — versioned).
                try
                {
                    connection.Execute("ALTER TABLE channels ADD COLUMN allow_anonymous INTEGER NOT NULL DEFAULT 1");
                    connection.Execute("ALTER TABLE channels ADD COLUMN discoverable INTEGER NOT NULL DEFAULT 0");
                }
                catch (MySqlException e) when (e.Number == 1060)
                {
                    // duplicate column: pre-flags database — done.
                }
            }
            if (version == 3)
            {
                // moderation-completion_20260930: account-wide disable flag
                // (MySQL has no ADD COLUMN IF NOT EXISTS — versioned).
                try
                {
                    connection.Execute("ALTER TABLE users ADD COLUMN disabled INTEGER NOT NULL DEFAULT 0");
                }
                catch (MySqlException e) when (e.Number == 1060)
                {
                    // 1060 duplicate column: pre-flags database — done.
                }
            }
            if (version == 6)
            {
                // message-editing_20261005: the last-edit stamp (0 = never
                // edited) — MySQL has no ADD COLUMN IF NOT EXISTS, so
                // versioned with the 1060 duplicate-column catch (fresh
                // databases carry it in the base schema).
                try
                {
                    connection.Execute("ALTER TABLE messages ADD COLUMN edited_ms BIGINT NOT NULL DEFAULT 0");
                }
                catch (MySqlException e) when (e.Number == 1060)
                {
                    // 1060 duplicate column: base schema already has it.
                }
            }
            if (version == 5)
            {
                // editor-share-mix_20261001: the public /e/<share> replay id
                // (NULL = unshared; the UNIQUE index ignores NULLs) — MySQL
                // has no ADD COLUMN/INDEX IF NOT EXISTS, so versioned with
                // the duplicate-object catches. SEPARATE catches: fresh
                // databases carry the column in the base schema (1060) and
                // must still get the index.
                try
                {
                    connection.Execute("ALTER TABLE edits ADD COLUMN share VARCHAR(16) NULL");
                }
                catch (MySqlException e) when (e.Number == 1060)
                {
                    // 1060 duplicate column: base schema already has it.
                }
                try
                {
                    connection.Execute("ALTER TABLE edits ADD UNIQUE INDEX idx_edits_share (share)");
                }
                catch (MySqlException e) when (e.Number == 1061)
                {
                    // 1061 duplicate key name: index already there.
                }
            }
            InsertMarker(connection, version);
        }
    }

    private static void InsertMarker(DbConnection connection, long version)
        => connection.Execute(
            "INSERT INTO schema_migrations (version, applied_ms) VALUES (@version, @appliedMs) ON DUPLICATE KEY UPDATE version = version",
            new { version, appliedMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() });
}
