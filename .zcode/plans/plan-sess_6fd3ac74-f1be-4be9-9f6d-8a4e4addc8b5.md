# Pluggable storage: SQLite / PostgreSQL / MySQL (+ first-boot migration)

## Context (from exploration)

- All data access is Dapper raw SQL in ~14 store classes (`server/Qord.Sfu/Storage/*`), each constructed from a `dbPath` string in `Program.cs:19-23` and each rebuilding its own `QordDb` (schema re-runs 14×). Only `IChatStore`/`ITokenStore` are interfaced; the rest are concrete end-to-end (SfuApp, WebSocketSession, endpoint extensions).
- Port blockers found: FTS5 + sync triggers + `'rebuild'` backfill (`SqliteStore.cs:32-50`); `last_insert_rowid()` in 8 insert batches; `INSERT OR IGNORE` ×4; 6 `SqliteException` catch sites — WebSocket hot path (`WebSocketSession.cs:184`), clip share-id retry on `SqliteErrorCode == 19` (`ClipManager.cs:75`), 2 OIDC link races (`OidcService.cs:240,257`), `TryMigrate` swallowing (`SqliteStore.cs:292`), FTS phrase-fallback (`SqliteStore.cs:401`).
- **Multi-instance is explicitly out of scope**: live state (rooms, publications, presence, recording FileStreams, OIDC pending map) is in-process; two instances on one DB = split-brain. Clustering becomes its own future conductor track using the reserved `HOME room= node=` verb (client relocation already implemented in `packages/protocol`). Postgres/MySQL still buys managed backups/HA for the single instance. Moderation was deliberately DB-backed with exactly this future in mind (`SqliteModStore.cs:25-29`).
- Wire protocol untouched: no WS verbs change, golden transcript untouched. Sequencing: starts after the in-flight reactions track lands (schema is a moving target).

## Phase 0 — conductor track
Create `conductor/tracks/storage-providers_<date>/` (spec.md + plan.md) per workflow.

## Phase 1 — provider-neutral seam, SQLite-only refactor (zero behavior change)
- `IDbConnectionFactory` (`DbConnection Open()`); `QordDb` becomes the SQLite implementation. ONE factory instance built in Program.cs, injected into all 14 stores (kills the 14× schema re-runs; bootstrap runs once).
- New `StorageConflictException` (constraint violation); all 6 catch sites re-target it: `WebSocketSession.cs:184` keeps sessions alive with `ERR "conflict, try again"`; `ClipManager` keeps its delete-file → remint-share-id → retry-3 loop; OIDC races keep their swallow-and-resolve semantics.
- Interfaces for the 12 concrete stores; SfuApp/WebSocketSession/endpoints signatures switch to interfaces (InMemoryChatStore precedent).
- Existing 27 xUnit files (temp-file SQLite) stay green untouched; the 3 `Assert.Throws<SqliteException>` tests remain valid at the store seam.

## Phase 2 — real migration runner
Split the const `Schema` into an ordered, versioned migration list. SQLite: `PRAGMA user_version`; PG/MySQL: `schema_migrations` table. Deletes `TryMigrate`'s exception-swallowing ALTER dance. Still SQLite-only, green.

## Phase 3 — Postgres provider (Npgsql)
- PG family for all stores: `BIGINT GENERATED ALWAYS AS IDENTITY`, `RETURNING id` (replaces the 8 `last_insert_rowid()` batches), `ON CONFLICT DO NOTHING/DO UPDATE`, `= ANY(...)`. Keep INTEGER ms-epoch columns as-is.
- Search: `text_tsv tsvector GENERATED ALWAYS AS (to_tsvector('simple', text)) STORED` + GIN index (no triggers needed — generated column updates itself, matching the external-content FTS5 semantics), `websearch_to_tsquery('simple', q)` + `ts_rank` ordering; the FTS5 phrase-fallback becomes a no-op (websearch syntax is already forgiving). Tombstone honesty falls out for free (column tracks the row).
- Config: `QORD_DB_PROVIDER` = `sqlite|postgres` (default `sqlite` keeps every existing deployment byte-identical); with a non-sqlite provider, `QORD_DB` holds the connection string. Startup prints provider + masked host.
- Env-gated parity suite (xUnit, skips when `QORD_TEST_PG` unset) running the store-level scenarios against real PG; existing sqlite suite untouched.

## Phase 4 — MySQL provider (MySqlConnector)
- Same family, MySQL idioms: `BIGINT AUTO_INCREMENT` + `LAST_INSERT_ID()` in the same batch as the INSERT (connection-scoped — works with the batch pattern), `INSERT IGNORE` / `ON DUPLICATE KEY UPDATE`.
- Schema differences handled deliberately: indexed TEXT columns get explicit VARCHAR lengths (utf8mb4 index limits: tokens, token_hash, name+discrim UNIQUE, share ids…); bootstrap `CHECK (id=1)` documented as requiring MySQL ≥ 8.0.16.
- Search: InnoDB `FULLTEXT` index + `MATCH … AGAINST` natural-language mode with relevance ranking (triggers not needed — InnoDB maintains it). Documented caveats: `innodb_ft_min_token_size` default 3 makes 2-char words unsearchable; CJK needs the ngram parser (document both in OPERATIONS.md).
- Same env-gated parity suite with `QORD_TEST_MY`.

## Phase 5 — first-boot migration (one-way, to either provider)
- `QORD_IMPORT_DB=/path/to/old/qord.db`: on boot, when the target provider's DB is EMPTY, import everything from the SQLite source (FK-safe table order, batched inserts, ids preserved — recording/clip rows keep their file references). One-way; the SQLite file is never touched. Program.cs prints "imported N rows from <path>".
- `deploy/`: docker-compose profiles adding postgres/mysql services + env wiring; Dockerfile gains the two provider packages (self-contained, libicu72 note stands).
- Docs: OPERATIONS.md provider section (config, import, search caveats per provider, backup guidance); README pointer; AGENTS.md track notes at completion.

## Phase 6 — parity battery + gate
- Run the existing live gates/battery (`tools/gate`, perms/reactions probes) once against Postgres and once against MySQL via the env flip — the release-cut battery precedent, proving enforcement/search/history behave identically before this is tag-worthy.

## Non-goals (documented in the spec)
- No multi-instance/clustering (future track: per-room node ownership via HOME; this storage seam is its prerequisite).
- No server-side decode/mix, no WS wire changes, SQLite stays the default and first-class provider.