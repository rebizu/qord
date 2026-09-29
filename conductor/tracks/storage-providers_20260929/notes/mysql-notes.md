# MySQL provider notes (Phase 4 design)

Target: MySQL ≥ 8.0 (CHECK enforcement needs ≥ 8.0.16), MySqlConnector
(async-friendly, Dapper-compatible), InnoDB, utf8mb4, ROW_FORMAT=DYNAMIC.
Written before Phase 1 lands so execution is mechanical.

## DDL translation

- `INTEGER PRIMARY KEY AUTOINCREMENT` → `BIGINT AUTO_INCREMENT PRIMARY KEY`.
  Identity reads: keep the batch pattern — `INSERT …; SELECT
  LAST_INSERT_ID();` is **connection-scoped** and a single batch rides one
  connection, so the existing per-batch shape ports 1:1 (MySqlConnector
  batches on `;`).
- **Indexed TEXT columns become VARCHAR** (utf8mb4 index limits, 3072-byte
  key cap with DYNAMIC rows). Lengths from the wire grammar:
  - `tokens.token`, `invites.token` VARCHAR(128) (`inv_` + 64 hex = 68)
  - `sessions.token_hash`, `bots.token_hash` VARCHAR(64) (sha256 hex)
  - `users.name` VARCHAR(32) (CLAIM cap), `users.discrim` VARCHAR(8)
  - `clips.share_id` VARCHAR(8) (Crockford, 40 bits)
  - `identities.provider` VARCHAR(64), `identities.provider_uid`
    VARCHAR(255)
  - `room` everywhere an index touches it: VARCHAR(100) — messages,
    recordings, recording_sessions, clips, bots, edits, room_settings,
    room_roles, mod_actions, room_members, invites, tokens
  - `users.email` VARCHAR(255); `reactions.emoji` VARCHAR(32)
  - `mod_actions.kind` VARCHAR(16); `room_settings.post_min/voice_min`
    VARCHAR(16); `room_roles.role` VARCHAR(16)
  - message `text` stays TEXT (never indexed by btree)
- **FK clauses intentionally omitted** (same parity argument as PG — see
  postgres-notes.md); the two reaction cascades become MySQL triggers
  (`AFTER UPDATE ON messages FOR EACH ROW IF NEW.deleted = 1 THEN … END IF`
  / `AFTER DELETE …`). MySQL triggers are per-row bodies — fine.
- `CHECK (id = 1)` on bootstrap: enforced only on MySQL ≥ 8.0.16 — document
  the floor in OPERATIONS.md (older servers would accept a second row; we
  don't support them).

## Search (replaces FTS5)

- `FULLTEXT KEY idx_messages_text (text)` on messages; query:
  `SELECT …, MATCH(text) AGAINST (@q IN NATURAL LANGUAGE MODE) AS relevance
  FROM messages WHERE room = @room AND MATCH(text) AGAINST (@q IN NATURAL
  LANGUAGE MODE) ORDER BY relevance DESC, id DESC LIMIT @limit` (relevance
  in ORDER BY reuses the WHERE expression — InnoDB computes it once).
- InnoDB maintains the FT index on INSERT/UPDATE/DELETE at commit → the
  trigger trio and 'rebuild' have **no counterpart**; tombstones
  (`text = ''`) de-index automatically.
- Parity notes (document in OPERATIONS.md): `innodb_ft_min_token_size`
  default **3** — words of 1–2 chars don't match (FTS5/PG match them);
  default parser has no stemming (parity with 'simple'/unicode61); CJK
  needs `WITH PARSER ngram` on the index (offer as a documented variant,
  not the default DDL). No MyISAM-style 50% threshold on InnoDB.
- The FTS5 phrase-fallback becomes a no-op: natural-language mode never
  errors on user syntax.

## Idempotency idioms (with care)

- `INSERT OR IGNORE` → **do NOT blanket-map to `INSERT IGNORE`** (it
  downgrades unrelated errors — bad charset, truncation — into warnings,
  changing failure semantics). Use `ON DUPLICATE KEY UPDATE <pk> = <pk>`
  (no-op upsert) at the 4 sites: invites fold ×2, room_members, bootstrap.
  Same for the reactions React upsert.
- `ON CONFLICT … DO UPDATE` (room_settings, room_roles) →
  `ON DUPLICATE KEY UPDATE post_min = VALUES(post_min), …` (VALUES() is
  deprecated in 8.0.20+ but works through 8.x; use the alias syntax
  `AS new ON DUPLICATE KEY UPDATE post_min = new.post_min` — 8.0.19+).

## Conflict translation

`MySqlException.Number == 1062` (dup entry; optionally 1022 for dup key on
FK-less index writes) in the `StorageConflicts` arms; same translating
methods as PG (users CREATE, sessions INSERT, identities Link, bots INSERT,
clips INSERT).

## Misc

- Dapper `long?`/dynamic-row materialization: verify the empty-set byte[]
  decltype quirk (SqliteStore.cs:362 comment) has no MySQL analog — MySQL
  reports column types regardless of row count, so RecentAsync's dynamic
  mapping should be simpler; parity tests pin it.
- Connection string in `QORD_DB` when `QORD_DB_PROVIDER=mysql`; include
  `AllowUserVariables=true` only if needed (it isn't today).
- Parity suite env-gate `QORD_TEST_MY` (docker: `docker run -e
  MYSQL_ROOT_PASSWORD=qord -p 3306:3306 mysql:8`).

## Phase 5 importer (both providers)

Table order (soft — no enforced FKs, batching only): users → sessions →
tokens → invites → bootstrap → room_members → identities → bots →
messages → reactions → room_settings → room_roles → mod_actions →
recordings → recording_sessions → clips → edits. Ids preserved via
explicit-id inserts; after import: PG `setval(pg_get_serial_sequence(t,
id), max(id))` per table, MySQL `ALTER TABLE t AUTO_INCREMENT = max+1`.
Refuse when the target has any rows; never write the SQLite source.


## MySQL dialect lessons (learned in Phase 4 — keep for future migrations)

- `CREATE INDEX IF NOT EXISTS` does NOT exist (MariaDB-only) — indexes go
  INLINE in the CREATE TABLE (`INDEX idx_... (cols)`), which is itself
  idempotent per open.
- `CREATE OR REPLACE TRIGGER` does NOT exist either (MariaDB-only) — use
  `DROP TRIGGER IF EXISTS` + `CREATE TRIGGER` (the SQLite house pattern).
  MySQL has no WHEN clause on triggers — the guard moves into a
  BEGIN..END body; the server parses it inside a batched schema string
  (DELIMITER is a CLI fiction).
- Every derived table needs its own alias (`FROM (...) AS recent`) —
  SQLite/PG don't care.
- MySqlConnector defaults to FOUND-rows semantics (`UseAffectedRows=false`),
  so `ON DUPLICATE KEY UPDATE x = x` returns 1 on BOTH branches — the
  React idempotency check asks first (SELECT exists) instead of trusting
  the affected count. Never use INSERT IGNORE (downgrades unrelated
  errors to warnings).
- MySQL PRESERVES alias case, so `SELECT x AS SenderUid` works for Dapper
  record matching without quoting (PG folds — quoted there).
- Explicit-id inserts AUTO-advance the AUTO_INCREMENT counter (unlike PG's
  sequences) — the Phase 5 importer needs no realignment pass for MySQL.
