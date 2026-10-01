# Changelog

All notable changes to qord. Versions follow the milestone tiers in
`conductor/product.md`; dates are ship dates (project started 2026-09-21).

## [0.8.0] — 2026-09-30

Container re-verification release after the biggest batch since v0.7.0
(91 commits): reactions, pluggable storage, explicit channels, moderation
completion, and multi-node clustering — plus release-battery fixes for
deployment-blocking regressions the standing gates had never exercised.

- **Message reactions** (`reactions_20260929`): quick palette on chat
  messages, `REACT`/`UNREACT` with aggregated room broadcasts, count
  chips with reactor names, MSGDEL cascade.
- **Pluggable storage** (`storage-providers_20260929`): Postgres and
  MySQL behind `QORD_DB_PROVIDER` (SQLite unchanged and default),
  provider-neutral store seam, versioned migrations, one-way
  `QORD_IMPORT_DB` first-boot import from SQLite.
- **Channel lifecycle** (`channel-lifecycle_20260929`): explicit channel
  registry — admin create/rename (full data cascade)/archive/categories,
  sidebar, LEAVE-based in-place switching; voice rooms (`vc:*`) remain
  client-derived and join without a registry row.
- **Moderation completion** (`moderation-completion_20260930`): audit
  trail of every admin action (`AUDIT`), bulk `PURGE`,
  `ACCOUNT_DISABLE`/`ENABLE` with live revocation, per-channel entry
  policy (`allow_anonymous`, `discoverable` — browse before sign-in).
- **Clustering** (`clustering_20260930`): several SFU processes share one
  Postgres/MySQL database; every room lives on one node, clients
  relocate via the `HOME` line automatically; auto re-home on node
  death; registry sync ~1s. Requires `QORD_NODE_ID` + a server provider
  (SQLite stays single-node); see `deploy/docker-compose.cluster.yml`
  and OPERATIONS.md §Clustering.
- **Release-battery fixes**: empty `QORD_IMPORT_DB` crash-looped stock
  compose boots; voice was dead on fresh deployments (the `vc:*` JOIN
  regression above); relative `QORD_RECORDINGS` made recording fetches
  500 (paths are absolutized now, clip-share precedent); the web client
  served by v0.7.x images was dead at boot (missing component wiring —
  the release gate now boots the served client in a real browser);
  `QORD_CLIPS` joined the compose env so clip blobs survive container
  recreation; SQLitePCLRaw pinned to 2.1.12 (CVE-2025-6965 memory
  corruption crashed the process under concurrent write load).

## [0.7.0] — 2026-09-29

Container re-verification release: the gate battery re-run green against
the packaged image, now including moderation, federation, search and
permissions probes.

- **Federation client** (`federation-client_20260928`): the app is a user
  agent holding N servers — invites copy as `https://<host>/join/…`
  deep links (manifest at `/.well-known/qord.json` drives the page and
  the foreign-join dialog), sessions are stored and refused
  **origin-scoped** (a token for A is never sent to B), the login
  switcher holds one identity per server, OIDC sign-in works in a popup
  with an explicit consent click, the desktop shell gets switcher parity
  plus `qord://join/<token>`, and token-bearing API paths answer
  wildcard CORS so any qord page can call any deployment. Servers never
  talk to each other — the admin forms the contract, the user holds the
  edge.
- **Moderation** (`moderation-core_20260929`): account-level `moderator`
  role granted by the owner (`ROLE_SET`), with kick (membership +
  session close), ban (every re-entry seam: session AUTH, invite retry,
  claim; `BANLIST`/`UNBAN`, timed bans retire lazily), server-side mute
  (publish/subscribe refusal, live mic teardown), slowmode
  (`SETTINGS_SET … slowmode_s=`), and message deletion
  (author-or-moderator) tombstoning in place with the FTS index synced
  by triggers so deleted text is never served. Every refusal is an ERR,
  never a session abort; moderation stays access control + text
  lifecycle — the SFU never inspects content.
- **Battery fixes**: voice publishes and editor probes read the session
  through the active origin's scoped store (the legacy-key reads went
  anonymous post-federation — caught live by the browser gate), and a
  claimed member joining under their own name now announces their
  account id to the room (the name-equality guard starved rosters, so
  the room-roles and moderation menus had no targets — same class of
  bug as the bots track's placeholder dance, now guarded on identity
  attach instead).

## [0.6.0] — 2026-09-28

Container re-verification release: the full gate battery (now including
the mixed-recording and editor-interaction gates) re-run green against
the packaged image.

- **Mixed recordings**: turning the camera on publishes ONE sid carrying
  camera frames *and* the mic — recording a person yields a single
  `.qov` with picture + sound interleaved. The editor probe classifies
  it `mixed` and places both segments; the session player and
  watch-together stage play both. Bots do the same via
  `example.cjs … --mixed` (`mixed-recordings_20260925`).
- **Editor polish**: zoom-aware waveforms, filmstrip thumbnails, EDL v3
  rich-text overlays in preview AND export, preview QoL; the 1.2k-line
  editor page monolith split into focused modules
  (`editor-polish_20260925`).
- **Editor follow-ups**: canvas text overlays with drag/select/rotate/
  size handles and explicit multi-line text (newlines); filmstrip
  styling (`editor-followups_20260928`).
- **Deploy fix**: the image now pins `QORD_CLIPS=/data/clips` — the
  CWD-relative default put clip files in the ephemeral container layer,
  so share links died on recreation while their db rows survived (found
  by the release battery's compose env audit, bd6f45c).

## [0.5.0] — 2026-09-25

First tagged release; the post-sprint self-host kit re-verified end to
end in the container battery (7 green gates).

- **Bots can play files**: `PcmSource` contract (`@qord/bot-media`) with
  native streaming WAV + optional MP3 decoding; `QordBot` core
  (`@qord/bot`) wraps the connect/join/publish lifecycle
  (`bot-file-playback_20260925`, `bot-core_20260925`).
- Fixed a handshake race: a room broadcast relayed between `JOIN` and
  `AUTH` could satisfy the client's wait for the direct `OK` and break
  the handshake — direct replies are matched only (found by the release
  battery, e2056f0).
- Bot docs consolidated at `tools/bots/README.md`.

## [0.4.0] — 2026-09-24

- **Clip editor** (`/edit/<id>`): multi-lane timeline over
  recordings/sessions/clips with synced playback, scrub/shortcuts/
  snapping, undo/redo, zoom, per-segment fades and crossfades
  (`clip-editor`, `editor-tools`).
- **Editor export**: client-side render of a timeline to one downloadable
  `.qov` (canvas composite + QOA mixdown), 194-frame live decode
  verified (`editor-export`).
- Server-side EDL storage: pure-JSON `/edits` CRUD (≤ 64 KiB, stored
  verbatim — the server never interprets edit semantics).

## [0.3.0] — 2026-09-24

- **Inline clip players in chat**: `/c/<id>` links auto-embed cards
  (public `/meta` only until play).
- **Survival mode**: one toggle floors all video to the 160×120 rung and
  holds the loss adapter — video survives where other apps freeze.
- **Watch-together rooms**: presenter-locked `WATCH_*` control lines with
  backfill, staged above chat.
- **Bot API**: admin-minted voice-only bot accounts (hashed, revocable
  `bot_` tokens; `BOT_*` verbs + HTTP `/bots`), `[bot]` tags in client
  lists, example QOA music bot with an envelope-counting gate.

## [0.2.0] — 2026-09-24

- **VOD completion**: clip share URLs (`/c/<id>`) and live-tail replay of
  in-progress recordings.
- **Message search**: FTS5-backed `SEARCH` with safe fallback parsing.
- **Honest adaptation**: manual per-tile rung override, low-bandwidth
  badges, DTX suppression stats.
- **Per-channel permissions**: post/voice role gates per room.
- **Native client GA** (Linux): electron-builder AppImage/deb packaging,
  first-run connect screen, tray "switch server".
- **Recording mixing**: admin recording sessions — one envelope-only file
  per publisher, synced multi-track playback.

## [0.1.0] — 2026-09-22

The M0–M4 foundation plus accounts:

- **M0**: monorepo; `packages/qov` extracted verbatim from
  [qov-sp](https://github.com/rebizu/qov-sp) with the selftest green; SFU
  skeleton (rooms, tokens, framing); persisted text chat; web client.
- **M1**: N-way voice over QOV-S (Opus/DTX, VAD + PTT), presence,
  speaking rings.
- **M2**: 2-rung camera simulcast, SFU rung picker + keyframe gating,
  REPORT-merged publisher ladder, per-tile quality HUD.
- **M3**: screen share (optimize-for-text preset, viewer count), Electron
  shell.
- **M4**: stream recording → QOV file + inline replay, clips,
  docker-compose self-host kit, recording caps/retention.
- **Users & Invites**: persistent accounts (`name#1234`), invite
  mint/list/revoke, bootstrap owner token, `ses_` sessions.
- **OIDC sign-in**: opt-in "Sign in with Google" (generic discovery-based
  provider, off unless valid, identity only — rooms still need invites).

> Note: git tags exist for `v0.5.0` and newer (`v0.6.0`, `v0.7.0`,
> `v0.8.0`, …). Versions 0.1.0–0.4.0 shipped before tagging started —
> create historical tags with `git tag v0.x.y <commit>` on each era's
> last commit if compare links are wanted.
