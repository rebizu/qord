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
| `QORD_DB` | `qord.db` | SQLite database path |
| `QORD_RECORDINGS` | `recordings/` | flat recording files (`.qov` per publisher sid) |
| `QORD_CLIPS` | `clips/` | clip blobs, named by share id |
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
