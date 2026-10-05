# qord operations guide

Running a qord instance day-to-day: configuration, data layout, backup,
upgrade. For the first bring-up see [`deploy/CHECKLIST.md`](../deploy/CHECKLIST.md)
or the README quickstart; for the wire protocol see
[`PROTOCOL.md`](./PROTOCOL.md).

## Configuration reference

The server reads environment variables and/or an `appsettings.json` next
to the binary (`Auth__Oidc__Enabled` style = .NET's `__` → `:` nesting).

### Core paths & binding

| Variable | Default | Meaning |
|---|---|---|
| `QORD_URLS` | `http://127.0.0.1:8080` | bind address(es). Compose sets `http://0.0.0.0:8080`. Put a TLS proxy (e.g. the provided Caddyfile) in front for public HTTPS. |
| `QORD_DB` | `qord.db` | SQLite database path — or, with a server provider (below), that provider's connection string |
| `QORD_RECORDINGS` | `recordings/` | flat recording files (`.qov` per publisher sid) |
| `QORD_CLIPS` | `clips/` | clip blobs, named by share id |
| `QORD_DB_PROVIDER` | `sqlite` | `sqlite` \| `postgres` \| `mysql` — which storage family to compose (storage-providers_20260929) |
| `QORD_IMPORT_DB` | unset | one-way first-boot import: path to an old SQLite `qord.db`, copied into the (empty) target on boot. Refuses a non-empty target; never modifies the source |
| `QORD_WEBDIST` | `webdist` (next to binary) | web client static files |

### Recording caps

| Variable | Default | Meaning |
|---|---|---|
| `Recording:MaxConcurrent` | `2` | recordings written at once; session tracks count against this and `ERR` when full |
| `Recording:MaxFileBytes` | `1073741824` (1 GiB) | per-recording cap; finalizes mid-stream |
| `Recording:RetentionDays` | `0` (forever) | hourly sweep deletes older completed recordings |

### Clip caps

| Variable | Default | Meaning |
|---|---|---|
| `Clip:MaxBytes` | `67108864` (64 MiB) | per-clip upload cap (413 beyond) |
| `Clip:RetentionDays` | `0` (forever) | hourly sweep deletes older clips |

### Upload caps (chat uploads — chat-uploads_20261005)

| Variable | Default | Meaning |
|---|---|---|
| `Upload:MaxBytes` | `26214400` (25 MiB) | per-file upload cap (413 beyond); the endpoint reads at most one byte past the cap |
| `Upload:RetentionDays` | `0` (forever) | hourly sweep deletes older uploads (the `/u/{share}` link dies with the file) |

Uploads are member-gated opaque blobs served sessionlessly from
`/u/{share}/{name}` — the share id is the only capability. Files live
next to clips under the data volume (`/data/uploads` in compose).

Retention sweeps run hourly in the server process (never in tests).

### OIDC sign-in (opt-in)

| Variable | Default | Meaning |
|---|---|---|
| `Auth:Oidc:Enabled` | `false` | off unless **all** of Issuer/ClientId/ClientSecret are valid — the server starts regardless |
| `Auth:Oidc:Issuer` | — | discovery issuer (Google: `https://accounts.google.com`) |
| `Auth:Oidc:ClientId` / `ClientSecret` | — | OAuth client; the secret never leaves the server process |
| `Auth:Oidc:Label` | issuer host | button label on the login screen |

The redirect URI derives from the request **Host** header — tunnels and
reverse proxies must preserve it. `redirect_uri` = your origin +
`/auth/oidc/callback`. See the README's Google checklist for the
owner-run verification steps.

### Native desktop app

- `QORD_URL` / `QORD_DEV_URL` — pre-set the server address, skipping the
  first-run connect screen.
- Otherwise the address is saved in `userData/qord-shell.json`
  (manageable via tray → "switch server…").

## Data layout

Everything needed to restore an instance lives in three things (compose
mounts all under `./data/`):

```
qord.db          # SQLite: users, sessions (hashed tokens), invites,
                 #   bots, room_members/settings/roles, messages +
                 #   messages_fts, recordings, recording_sessions,
                 #   clips, edits, identities, bootstrap
recordings/      # one QOV file per recorded publisher sid (flat)
clips/           # browser-cut clip blobs, file name = 8-char share id
```

- Session and bot tokens are stored **SHA-256-hashed**; invites are
  plaintext. Losing the DB loses all access — there is no reset path
  except a fresh database (new bootstrap token, empty accounts).
- The one-shot `boot_` bootstrap token and the first room invite are
  printed to the log **once** on a fresh database
  (`docker compose logs qord | grep -E 'token|bootstrap'`).

## Storage providers (Postgres / MySQL)

SQLite is the default and stays first-class; Postgres and MySQL are
first-class alternatives for operators who want a managed database server
(backups, HA, familiar tooling). Pick with:

```bash
QORD_DB_PROVIDER=postgres
QORD_DB="Host=db.internal;Username=qord;Password=…;Database=qord"
# or: QORD_DB_PROVIDER=mysql
#     QORD_DB="Server=db.internal;User=qord;Password=…;Database=qord"
```

- **Switching from SQLite**: stop the server, set the provider + connection
  string, point `QORD_IMPORT_DB` at the old `qord.db`, start once — the
  import copies users/sessions/invites/messages/reactions/recordings/clips/
  edits rows with ids preserved (a pre-import session token keeps working).
  The import refuses a non-empty target and never writes the SQLite file.
  Postgres sequences are realigned after import; MySQL's counter advances
  by itself. Remove `QORD_IMPORT_DB` for subsequent starts.
- **What stays local regardless of provider**: recording and clip BYTES are
  flat files under `QORD_RECORDINGS` / `QORD_CLIPS` (envelope-only — the
  database holds metadata rows with absolute file paths). Moving hosts with
  server storage means moving those directories too, at the same path.
- **Search differences** (ordering parity, not score parity):
  - SQLite: FTS5, bm25 ranking; broken query syntax degrades to a phrase match.
  - Postgres: a `tsvector` generated column (`'simple'`, no stemming) +
    `websearch_to_tsquery`; forgiving syntax, no fallback needed.
  - MySQL: InnoDB `FULLTEXT`, natural-language mode + relevance ranking.
    Words of 1–2 chars don't match (`innodb_ft_min_token_size` default 3);
    CJK needs the `ngram` parser variant of the index.
- **MySQL floor**: ≥ 8.0.16 (enforced CHECK constraints). Set
  `innodb_ft_min_token_size=1` if you need short-word search (requires
  rebuilding the FULLTEXT index after changing).
- Live state (rooms, voice, publications) is process memory: without
  `QORD_NODE_ID` one server instance serves one database, as with SQLite.
  With node ids the same database backs a multi-node cluster — see
  §Clustering below.
- **Docker compose**: set `QORD_DB_PROVIDER`, `QORD_DB`, and (for a
  migration) `QORD_IMPORT_DB` in `deploy/.env`; compose passes them
  through. The server-provider database itself is NOT part of the compose
  stack — point at a managed instance or add the service yourself.

## Clustering (clustering_20260930)

Several qord processes can share ONE Postgres/MySQL database, with every
channel owned by exactly one node at a time. A client that joins a room on
the "wrong" node receives `HOME room= node=<owner url>` and relocates its
entire connection (chat, presence, voice, video) to the owner — there is
**no cross-node media relay and no cross-node chat fan-out**; a room lives
entirely on one node. Cross-node coordination is rows in the shared
database: node liveness (`cluster_nodes`, heartbeat ~5s), room ownership
(`room_owners`, heartbeat ~5s, expiry ~20s), and a registry outbox
(`registry_events`, polled ~1/s) that converges channel/category changes
onto every node's sidebar and live rooms within about a second.

- **Activation**: set `QORD_NODE_ID` (unique per node, stable across
  restarts) + `QORD_DB_PROVIDER=postgres|mysql`. SQLite + node id is a
  startup ERR — a SQLite file cannot be shared. Without `QORD_NODE_ID` the
  server is single-node, byte-for-byte today's behavior, on any provider.
- **`QORD_PUBLIC_URL`** is what clients receive in HOME lines. It defaults
  to the first `QORD_URLS` address — set it explicitly to the
  client-reachable address (public host, or a proxy that preserves Host).
  A HOME url clients cannot reach is a misconfigured cluster.
- **Single-node vs cluster decision table**:
  | You want | Run |
  |---|---|
  | One box, one process, simple | SQLite (default) |
  | Managed backups / HA database, one process | server provider, no node id |
  | Several processes on several boxes, one community | server provider + node ids |
- **Failure model**: a dead node's claims stop heartbeating and expire
  after ~20s; the next joiner of that room claims it wherever it lands
  (auto re-home — no operator action). A node that is partitioned but
  alive keeps serving its own members; its heartbeats stop refreshing, so
  once the expiry passes the room can be claimed elsewhere — clients from
  both sides keep working against their own node until they reconnect
  (reconnects HOME to the current owner). There is no split-brain
  arbitration beyond the heartbeat: keep heartbeats healthy (a database
  blip is survived, the next tick retries).
- **Recordings & clips stay bytes-on-the-owning-node**: flat files under
  that node's `QORD_RECORDINGS` / `QORD_CLIPS`; metadata rows (with
  absolute paths) are shared. Replay of a recording happens from the node
  that owns the file. Operators wanting cross-node replay mount a shared
  filesystem (NFS/GlusterFS) at the SAME path on every node — no code
  change, the absolute paths just resolve everywhere. Per-node disks mean
  a recording made on node A is only replayable while A holds those bytes.
- **Graceful restarts**: claims of a restarting node expire like a crash
  (up to ~20s of HOMEs to the old url — clients retry/relocate); the
  registry tables are shared, so a booting node is already consistent and
  skips the outbox history (cursor starts at the head).
- **Try it**: `deploy/docker-compose.cluster.yml` runs two nodes + a
  Postgres; join `general` through port 8081, then through 8082 — the
  second client relocates to the first node. The live gate
  (`pnpm --filter @qord/gate cluster`) proves the whole story on a real
  Postgres, including killing a node mid-run.


## Channel administration (channel-lifecycle_20260929)

Channels are explicit registry rows; the sidebar lists them, and admins
(owner/admin) manage them in the client (create, rename, archive,
categories, ordering). Notes for operators:

- **Rename is a cascade**: renaming a channel moves its messages, members,
  settings, roles, moderation actions, recordings, clips and bot bindings
  in one transaction. Invite links for the old name die with it.
- **Archive, not delete**: archiving hides the channel, kicks live
  members (their sockets survive) and refuses new JOINs. History,
  recordings and settings are untouched and return on unarchive. There is
  deliberately no hard delete.
- **Bootstrap defaults**: fresh servers get `general` (text) + `Lounge`
  (voice). The storage migration backfills a channel per room that
  already has data.
- **Invites reference channels by name**: minting an invite for a channel
  that does not exist is refused.


## Edit sharing (editor-share-mix_20261001)

Saved edits can be shared as read-only replay links. Operator notes:

- **Mint**: the edit's owner (or an account admin) presses **share** in
  the editor — or `POST /edits/{id}/share?token=<ses_…>`. Idempotent: the
  same 8-char Crockford share id comes back every time. `GET
  /edits/share/{share}` resolves `{room,name,edl}` for MEMBERS of the
  edit's room (membership is the gate; no identities in the payload).
- **Replay page**: `/e/<share>` — members replay the edit in the browser
  (sources stream through the existing gated range endpoints with the
  viewer's session). Deleting the edit kills the link (404). There is no
  per-share revocation in v1 — deleting the edit is the off switch.
- **Providers**: `edits.share` exists on all three (SQLite migration 10,
  Postgres reconcile, MySQL version 5) — pre-share databases migrate in
  place on open; nothing to do manually.
- **Proxy**: same rule as clips — static assets live at dist root
  (`/edit-share.js`), never under `/e/*`; the `/e/{share}` route serves
  the page shell for any share-shaped path and the page renders the
  403/404 gates client-side.

## Moderation completion (moderation-completion_20260930)

- **Audit trail**: every admin verb's outcome (success AND refusal) lands
  in `audit_log` — actor, room, target, detail (the verb's `reason=` when
  given), timestamp. Owners/admins query it from the audit panel
  (`AUDIT action=… room=… actor=…`, newest first, capped at 200). Kept
  forever; the table is append-only.
- **Bulk purge** (`PURGE room= [user=] [last=N]`, moderator+): HARD-deletes
  the newest N messages (default 50, cap 500), optionally one user's. The
  FTS index and reactions cascade via triggers. There is no undo; live
  clients keep rendering until reload (documented limitation).
- **Account disable** (`ACCOUNT_DISABLE user= [reason=]`, owner/admin,
  strictly-above-target — the bootstrap owner is untouchable): revokes all
  sessions, kicks every live socket server-wide, refuses all entry seams
  (session/bot AUTH, invite burn, JOIN). History/messages/recordings stay
  visible; `ACCOUNT_ENABLE` restores entry (via fresh invite — revoked
  sessions stay revoked). A name-only anonymous flow is unattributable and
  re-enterable (documented evasion limit, same as bans).
- **Channel entry policy**: `CHANNEL_UPDATE anonymous=0` locks a channel
  against name-only JOINs (claimed members present their session token
  inline at JOIN); `discoverable=1` lists a channel to UNAUTHENTICATED
  visitors (the login screen's channel browser). Defaults preserve today's
  behavior (anonymous allowed, not discoverable).

## Backup & restore

1. (Cleanest) stop the container: `docker compose stop` — SQLite in
   flight plus a copy taken mid-write can be inconsistent.
2. Copy the three items above — e.g. the whole `deploy/data/` directory.
   `sqlite3 qord.db ".backup backup.db"` works live if stopping is not an
   option.
3. Restore by putting them back at the **same paths**.

> **Path caveat:** clip file paths are stored **absolute** in the DB
> (rows written by `ClipManager`). Restoring to a different mount path
> (or a changed `QORD_CLIPS`) breaks clip serving with 500s until those
> rows are deleted or paths adjusted. Recordings resolve relative to
> `QORD_RECORDINGS` and are not affected. Keep the restore path identical
> to the backup path.

## Upgrade

- **Docker**: pull/rebuild the image and `docker compose up -d`. The
  data volume is untouched.
- **Native artifact**: install the newer AppImage/deb — userData (saved
  server address) survives; there is no update server in v1
  (`publish: never`).
- **Databases migrate in place** on open: pre-identity DBs gain invite
  tables and `messages.sender_uid`; the FTS index backfills via an
  idempotent `rebuild` on every open. No manual migration steps exist —
  but there is **no tested downgrade**; back up before upgrading (see
  owner debt: DB upgrade-path test).
- **Crash self-heal**: a hard kill can leave recordings stuck in state
  `recording`; boot runs `RecordingManager.RecoverOrphans`, finalizing
  those files (END chunk appended, real size recorded) and completing
  crash-stuck recording-session rows. Nothing to do manually.

## Health & logs

- Container `HEALTHCHECK` (curl, 30s interval) — `docker ps` shows
  `Up (healthy)` within ~15 s of start.
- One-time tokens appear only in the first-boot log; if lost, mint a new
  invite with the owner account (`INVITE_MINT` / `POST /bots`-style admin
  surface) — or a new bootstrap only via a fresh DB.
- Watch disk usage: recordings default to 1 GiB each and "keep forever"
  retention (`0` days). Set `Recording:RetentionDays` /
  `Clip:RetentionDays` if the box is not backed up.

## Reverse proxy notes

- Preserve the `Host` header (Caddyfile, nginx, cloudflared all do by
  default) — OIDC redirect derivation depends on it.
- WebSocket upgrade for `/ws` must pass through (any standard proxy
  config does; the Vite dev proxy already forwards `/ws` and `/auth`).
- Static assets must never be served under `/clips/*` — the `DELETE
  /clips/{id}` route shadows them (player bundles live at dist root).
