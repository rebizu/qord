# Spec: Pluggable Storage — SQLite / PostgreSQL / MySQL + First-Boot Import

Track: `storage-providers_20260929` · Type: Feature · Depends on:
`reactions_20260929` (ordering only; the reactions schema must land first —
this track refactors the same storage files) ·
Status basis: owner-approved 2026-09-29

## Overview

Storage is SQLite-only by construction: every store builds its own `QordDb`
from a `dbPath` string, the schema is one idempotent SQLite dialect blob with
FTS5 virtual tables and triggers, and SQLite exception types/codes leak into
the WebSocket hot path (`WebSocketSession.cs:184`), clip minting
(`ClipManager.cs:75`, `SqliteErrorCode == 19`), and OIDC linking
(`OidcService.cs:240,257`). Self-hosters who want a managed database
(backups, HA) — or simply Postgres/MySQL operational tooling — have no path.

This track makes the storage layer **provider-neutral** and adds **Postgres**
and **MySQL** as first-class providers, plus a one-way first-boot import from
SQLite. **SQLite stays the default and remains byte-identical in behavior** —
existing deployments notice nothing.

**Multi-instance/clustering is explicitly NOT this track.** Live state
(rooms, publications, presence, recording FileStreams, OIDC pending map) is
in-process; two SFUs on one database are split-brain by construction. This
track is the prerequisite for a future clustering track (per-room node
ownership over the reserved `HOME room= node=` verb), and moderation was
already deliberately DB-backed with that future in mind
(`SqliteModStore.cs:25-29`).

## Functional requirements

1.  **Provider-neutral seam (zero behavior change)** — `IDbConnectionFactory`
    with ONE shared instance composed in Program.cs (today the schema
    re-runs once per store constructor, 14×). All stores take the factory;
    `QordDb` becomes the SQLite implementation of it.
2.  **Neutral conflict semantics** — constraint violations surface as a
    provider-neutral `StorageConflictException`. The six SQLite-coupled
    catch sites re-target it with behavior preserved: the WebSocket hot
    path still replies `ERR "conflict, try again"` and never drops the
    socket; ClipManager keeps delete-orphan-file → remint-share-id → retry
    (≤3); both OIDC link races keep swallow-and-resolve; `TryMigrate` is
    replaced by Phase 2's runner.
3.  **Store interfaces** — the 12 concrete store classes get interfaces
    (`IChatStore`/`ITokenStore` precedent); `SfuApp`, `WebSocketSession`,
    and HTTP endpoint extensions consume interfaces.
4.  **Real migration runner** — the const `Schema` blob + exception-
    swallowing `TryMigrate` ALTER dance become an ordered, versioned
    migration list: `PRAGMA user_version` (SQLite), `schema_migrations`
    table (Postgres/MySQL). Idempotent on reopen; pre-migration databases
    upgrade cleanly.
5.  **Postgres provider (Npgsql)** — full schema + store family:
    `BIGINT GENERATED ALWAYS AS IDENTITY`, `RETURNING id` replacing the
    eight `last_insert_rowid()` batches, `ON CONFLICT DO NOTHING/DO UPDATE`,
    `= ANY(...)`. Search = `tsvector` generated column + GIN +
    `websearch_to_tsquery('simple', q)` + `ts_rank` (no triggers needed;
    tombstone honesty falls out because the column tracks the row; the FTS5
    phrase-fallback becomes a no-op — websearch syntax is already
    forgiving).
6.  **MySQL provider (MySqlConnector)** — same family, MySQL idioms:
    `BIGINT AUTO_INCREMENT` + `LAST_INSERT_ID()` in the same batch as the
    INSERT (connection-scoped), `INSERT IGNORE` / `ON DUPLICATE KEY UPDATE`.
    Indexed TEXT columns get explicit VARCHAR lengths (utf8mb4 index
    limits); bootstrap `CHECK (id=1)` documented as MySQL ≥ 8.0.16. Search =
    InnoDB `FULLTEXT` + `MATCH … AGAINST` natural-language mode with
    relevance ranking (InnoDB maintains it — no triggers). Documented
    caveats: `innodb_ft_min_token_size` default 3 skips words < 3 chars;
    CJK wants the ngram parser.
7.  **Provider config** — `QORD_DB_PROVIDER` = `sqlite|postgres|mysql`
    (default `sqlite`: existing deployments byte-identical, `QORD_DB` stays
    a file path). With a server provider, `QORD_DB` holds the connection
    string. Startup prints provider + host.
8.  **First-boot import** — `QORD_IMPORT_DB=/path/to/qord.db`: when the
    target provider database is EMPTY, import everything from the SQLite
    source on boot (FK-safe order, ids preserved, batched). One-way; the
    SQLite file is never modified. Covers all tables incl. reactions.
9.  **Deploy + docs** — compose profiles adding postgres/mysql services;
    Dockerfile carries both provider packages (self-contained; libicu72
    note stands); OPERATIONS.md provider section (config, import, per-
    provider search caveats, backup guidance); README pointer.

## Non-functional requirements

-   **Wire untouched**: no WS verbs change, golden transcript untouched,
    PROTOCOL.md untouched. `npm run selftest` green throughout.
-   Existing 27 xUnit files (temp-file SQLite) stay green untouched as the
    default-provider suite; store-seam UNIQUE assertions flip to the
    neutral type (2 sites: the OIDC duplicate-link and duplicate-clip-share
    tests, inner provider exception asserted alongside); schema-level raw
    connection assertions stay provider-specific. Provider-parity suites
    assert `StorageConflictException` uniformly across providers.
-   Envelope-only untouched: storage sees rows, never media.
-   Provider-parity suites are env-gated (`QORD_TEST_PG` / `QORD_TEST_MY`
    connection strings) and SKIP silently when unset — CI and owner boxes
    without docker keep passing.
-   Dapper stays; no EF Core; deps limited to Npgsql + MySqlConnector.

## Gate (acceptance criteria)

1.  Suites green: `npm run selftest`, `pnpm -r build`,
    `dotnet test server/Qord.slnx` (SQLite default), TS untouched.
2.  Env-gated parity suites pass against real Postgres and MySQL (docker):
    full store-level scenarios (claim race, invite consume, bot mint,
    reactions cascade, recordings/clips/edits rows, search incl. tombstone
    honesty, FTS-syntax-ish hostile queries) + conflict semantics (share-id
    remint, OIDC link race).
3.  Loopback xUnit suite (`SfuHost`) runs green against Postgres and MySQL
    via the provider env flip.
4.  Live gate battery (`tools/gate`) run once against Postgres and once
    against MySQL.
5.  Import: a populated SQLite db (users/sessions/invites/messages/
    reactions/recordings/clips rows) imports into both providers; AUTH with
    a pre-import session token works; history, search, and reactions
    summaries match.
6.  Docs: OPERATIONS.md provider section; deploy compose profiles; README
    pointer; AGENTS.md notes at completion.

## Out of scope

Multi-instance/clustering (future track: HOME-based per-room node
ownership); server-side decode/mix; SQLite feature parity shims for
provider-specific search ranking (exact bm25 score equality is NOT
promised — relevance ordering parity, not score parity); load-balancer
guidance beyond sticky-routing notes; MySQL < 8.0; Postgres < 14.
