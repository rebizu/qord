# Changelog

All notable changes to qord. Versions follow the milestone tiers in
`conductor/product.md`; dates are ship dates (project started 2026-09-21).

## [1.0.0] — 2026-10-05

The v1.0 gap-closure batch: eight tracks of the polish and
can't-live-without features identified in the gap analysis, plus the
closing container re-verification. Client-first by design — only three
additive wire families landed (`ACTIVITY`, `HISTORY`, `MSGEDIT`/
`MSGEDITED`; `TYPING` shares the grammar of one-way announcements) and
every one followed the fixture-both-sides-one-commit rule.

- **Chat notifications** (`chat-notifications_20261005`): @mentions,
  per-channel unread + mention badges, desktop notifications for
  hidden windows, and the cross-channel `ACTIVITY` pointer relay
  (content-free, per-recipient mention flag computed server-side).
  The track also fixed two latent client bugs: a type-only
  `SfuConnection` import that broke every sidebar channel switch, and
  a mount-time event subscription that left switched-to channels deaf.
- **History pagination** (`history-pagination_20261005`): `HISTORY
  room= before= [limit=]` + the `HISTORY_DONE` terminator (which now
  also ends every AUTH backfill burst); "load older" in the client
  with the viewport pinned across prepends.
- **Chat uploads** (`chat-uploads_20261005`): drag/paste/attach files
  onto member-gated opaque-blob uploads; unguessable range-served
  `/u/{share}` links inline as images or file cards; retention sweep
  via `Upload:*` env caps.
- **Markdown lite** (`markdown-lite_20261005`): escape-first renderer
  (code, bold/italic/strike, autolink) — the app's only `{@html}`
  path, XSS matrix pinned by tests and a live gate.
- **Presence status** (`presence-status_20261005`): server-wide
  account roster (`ROSTER`/`ROSTER_SET`/`ROSTER_ROW`) with online =
  live authenticated socket and client-driven away; the sidebar shows
  the roster with away dots.
- **Settings + quick switcher** (`settings-screen_20261005`): one calm
  settings surface — device pickers (live output switching),
  rebindable mute/deafen/survival chords per origin (collisions
  flagged, never silent), the survival toggle + a default rung pin,
  notification toggle, about panel; Ctrl+K fuzzy channel switcher
  riding the existing fresh-connection switch path. Dark remains the
  only theme, by design.
- **Message editing** (`message-editing_20261005`): author-only
  `MSGEDIT` (the deliberate MSGDEL asymmetry — moderators delete,
  nobody edits others' text), `MSGEDITED` broadcast with a
  server-stamped `edited_ms`, additive replay, FTS reindex pinned on
  all three providers; inline editor with an "(edited)" suffix.
- **Typing indicators** (`typing-indicators_20261005`): ephemeral
  `TYPING` with a ≈1/2s per-session bucket (over-bucket answers OK and
  relays nothing); nothing stored or replayed; the composer renders
  "A is typing…" through a node-tested throttle + reducer.
- **Polish sweep**: multiline composer (Shift+Enter newlines), focus
  traps on the settings dialog and quick switcher, tombstone styling,
  gate process-group cleanup (no more orphaned SFU servers), and the
  AGENTS notes for the whole batch.

## [0.9.0] — 2026-10-02

The editor sprint, container-re-verified — plus post-tag work that
never got its entry until this catch-up.

- **Edit sharing** (`editor-share-mix_20261001`): mintable public
  share ids on `/edits` (idempotent, Crockford 8-char, migrated on all
  providers), member-gated resolve, and the `/e/<share>` replay page
  riding the same playback pair as the editor; EDL v4 per-segment
  gain/pan shared by the preview graph and the export mixdown.
- **Editor QoL** (`editor-qol_20261001`): honest durations for
  stream-uptime recordings (bot files show their real length),
  filmstrip hover-scrubbing, overlay finishing (z-order, opacity,
  drag snapping with alignment guides, auto-wrap, font palette; EDL
  v5 additive).
- **Fresh-install setup panel** (`fresh-install-setup_20261001`,
  post-tag): `/auth/methods` gains `hasOwner`; a fresh server shows a
  setup card (claim the owner account with the boot token) instead of
  a bare login; boot log labels both tokens.
- **Guides** (post-tag): the feature guide (`docs/GUIDE.md`) with
  live-captured screenshots and the tour that captures them, plus the
  bot development guide (`docs/BOTS.md`); example bot `--room`.
- **Post-tag fixes**: the AUTH backfill burst replays to late roster
  subscribers; member-list render fixes (missing import, false archive
  banner, stale re-render) and the previously-orphaned AuditPanel
  mounted.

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
