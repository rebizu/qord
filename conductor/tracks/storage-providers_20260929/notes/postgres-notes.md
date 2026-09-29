# Postgres provider notes (Phase 3 design)

Target: PostgreSQL ≥ 14, Npgsql, Dapper unchanged. Written before Phase 1
lands so execution is mechanical; revisit against the actual seam once it
exists.

## DDL translation (schema @ SqliteStore.cs, reactions schema incl.)

- `INTEGER PRIMARY KEY AUTOINCREMENT` → `BIGINT GENERATED ALWAYS AS IDENTITY
  PRIMARY KEY`. Insert sites return ids via `INSERT … RETURNING id`
  (replaces all 8 `; SELECT last_insert_rowid()` batches).
- `TEXT` stays `text` — no length juggling needed (unlike MySQL, see
  mysql-notes.md).
- Epoch-ms integer columns stay integers (no `timestamptz` — parity +
  Dapper simplicity beat SQL idiomatics).
- **FK clauses are intentionally OMITTED.** The SQLite schema declares
  `REFERENCES` but connections never enable enforcement (comment at
  SqliteStore.cs:236); Postgres would enforce declared FKs, changing
  behavior (orphan inserts fail, no cascade). Behavioral parity wins:
  declare no FKs, replicate the two reaction cascades as triggers:
  - tombstone cascade: `AFTER UPDATE OF deleted ON messages WHEN
    (new.deleted = 1)` → `DELETE FROM reactions WHERE message_id = new.id`
  - delete cascade: `AFTER DELETE ON messages` → same.
  (PG triggers are `CREATE FUNCTION … RETURNS trigger` + `CREATE TRIGGER`;
  execute both in the migration.)
- `CHECK (id = 1)` on bootstrap: fine on PG.

## Search (replaces FTS5 + its 3 sync triggers + 'rebuild')

```sql
ALTER TABLE messages ADD COLUMN text_tsv tsvector
    GENERATED ALWAYS AS (to_tsvector('simple', text)) STORED;
CREATE INDEX idx_messages_tsv ON messages USING GIN (text_tsv);
```

- Generated column tracks `text` automatically → the FTS5 insert/delete/
  update trigger trio has **no counterpart** (tombstone honesty falls out:
  `text = ''` empties the tsv). The `'rebuild'` backfill has **no
  counterpart** (PG maintains generated columns on every write; the
  Phase 5 importer's inserts populate them).
- `'simple'` config ≈ FTS5's default unicode61 tokenizer (no stemming) —
  deliberate parity choice over the english default.
- Query: `WHERE text_tsv @@ websearch_to_tsquery('simple', @q) AND room =
  @room ORDER BY ts_rank(text_tsv, q) DESC, id DESC LIMIT @limit`.
  `websearch_to_tsquery` is forgiving with user syntax → the FTS5
  phrase-fallback catch (SqliteStore.cs:401-411) becomes a no-op for PG
  (no fallback path needed).
- bm25 vs ts_rank: **ordering parity is the contract, score parity is not**
  (spec).

## Conflict translation

`StorageConflicts.IsStorageError`/unique arms gain:
`PostgresException` → `SqlState == "23505"` (unique_violation; also map
"23P01"/"23000" only if a site needs it — none today). Store methods that
translate to `StorageConflictException` (same set as Phase 1): users
CREATE, sessions INSERT, identities Link, bots INSERT, clips INSERT.

## Idempotency idioms

- `INSERT OR IGNORE` (4 sites: invites fold ×2, room_members, bootstrap)
  → `INSERT … ON CONFLICT DO NOTHING` (exact semantics, no MySQL-style
  caveat).
- `ON CONFLICT … DO UPDATE` (room_settings, room_roles upserts) —
  **identical syntax works on PG**, zero change.
- `IN (list)` from interpolated long ids (reactions ForMessages) → `= ANY(@ids)`
  with a `long[]` param (safer than string interpolation; ids are
  caller-derived longs so interpolation would also be safe, but ANY is the
  PG idiom).

## Config

`QORD_DB_PROVIDER=postgres` + `QORD_DB=<npgsql connection string>`. Startup
prints provider + host (mask credentials). Pooling: Npgsql default; keep
per-operation connections (house pattern unchanged).

## Parity suite hook

xUnit env-gate `QORD_TEST_PG` (connection string, docker: `docker run -e
POSTGRES_PASSWORD=qord -p 5432:5432 postgres:16`). Suite skips when unset.
Same scenario matrix as the SQLite suites + `Assert.Throws<
StorageConflictException>` uniformity.
