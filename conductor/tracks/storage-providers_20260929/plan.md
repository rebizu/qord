# Plan: Pluggable Storage — SQLite / PostgreSQL / MySQL + First-Boot Import

Track: `storage-providers_20260929` · Spec: [spec.md](./spec.md)
Workflow: [conductor/workflow.md](../../../conductor/workflow.md) (TDD, phase
checkpoints, git notes). All paths repo-relative. Ordered after
`reactions_20260929` (same storage files land first).

## Phase 1: Provider-neutral seam (SQLite-only, zero behavior change) [checkpoint: 5a27796]

- [x] Task: Write failing tests — neutral conflict semantics: a UNIQUE
  violation crossing into session/manager code surfaces as
  `StorageConflictException` (CLAIM name race → `ERR "conflict, try again"`
  with the socket alive; ClipManager share-id collision deletes the orphan
  file, remints, retries ≤3; OidcService link races swallow-and-resolve);
  all stores accept a shared `IDbConnectionFactory` and the schema
  bootstraps exactly once for N stores [5a27796]
- [x] Task: Implement `IDbConnectionFactory` + `StorageConflictException`;
  `QordDb` becomes the SQLite implementation; one factory composed in
  Program.cs injected into every store; interfaces for the 12 concrete
  stores; re-target the 6 catch sites; SfuApp/WebSocketSession/endpoints
  consume interfaces — all existing suites green untouched [5a27796]
- [ ] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase 2: Versioned migration runner [checkpoint: d4c3fb7]

- [x] Task: Write failing tests — migrations apply in order on a fresh db;
  reopening is a no-op (idempotent); a pre-migration database (missing
  additive columns / pre-FTS tables) upgrades cleanly; the exception-
  swallowing `TryMigrate` is gone [d4c3fb7]
- [x] Task: Implement the versioned migration list (`PRAGMA user_version`
  for SQLite; `schema_migrations` for server providers) replacing the
  const Schema blob + TryMigrate [d4c3fb7]
- [ ] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase 3: Postgres provider (Npgsql) [checkpoint: 44ed9a7]

- [x] Task: Write failing env-gated parity tests (`QORD_TEST_PG`) —
  store-level scenarios (claim race, invite TryConsume, bot mint, reactions
  cascade, recordings/clips/edits rows, search incl. tombstone honesty +
  hostile queries), conflict semantics (share-id remint, OIDC link race),
  identity-preserved inserts [44ed9a7]
- [x] Task: Implement the Postgres schema + store family (identity
  columns, `RETURNING id`, `ON CONFLICT`, tsvector generated column + GIN +
  `websearch_to_tsquery`/`ts_rank`), `QORD_DB_PROVIDER` config, startup
  printout; loopback xUnit suite green against PG via the provider flip
  [44ed9a7]
- [ ] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase 4: MySQL provider (MySqlConnector) [checkpoint: 207a70b]

- [x] Task: Write failing env-gated parity tests (`QORD_TEST_MY`) — same
  matrix as Phase 3 plus the MySQL-specifics: `LAST_INSERT_ID()` identity
  reads within one batch, VARCHAR-length uniqueness (name+discrim, token
  hashes, share ids), FULLTEXT search parity + <3-char-word caveat pinned
  by test [207a70b]
- [x] Task: Implement the MySQL schema + store family (AUTO_INCREMENT +
  `LAST_INSERT_ID()` batches, `INSERT IGNORE`/`ON DUPLICATE KEY UPDATE`,
  InnoDB FULLTEXT), provider config; loopback suite green against MySQL
  via the provider flip [207a70b]
- [ ] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase 5: First-boot import + deploy + docs [checkpoint: 5c9233b]

- [x] Task: Write failing tests — `QORD_IMPORT_DB` on an empty provider db
  imports every table (ids preserved, FK-safe order, batched); a
  NON-empty target refuses to import; the SQLite source file is never
  modified; post-import AUTH with a pre-import session token works and
  history/search/reactions match [5c9233b]
- [x] Task: Implement the importer; deploy compose profiles (postgres +
  mysql services, env wiring); Dockerfile provider packages; OPERATIONS.md
  provider section (config, import, per-provider search caveats, backups);
  README pointer [5c9233b]
- [ ] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase 6: Parity battery + close [checkpoint: 9a0529c]

- [x] Task: Run the live gate battery (`tools/gate`) once against Postgres
  and once against MySQL; spec gate criteria 1–6 verified; AGENTS.md track
  notes; stop for review [9a0529c]
- [ ] Task: Phase Verification & Checkpoint — storage-providers gate
