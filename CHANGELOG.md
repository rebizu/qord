# Changelog

All notable changes to qord. Versions follow the milestone tiers in
`conductor/product.md`; dates are ship dates (project started 2026-09-21).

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

> Note: only `v0.5.0` exists as a git tag; earlier versions shipped
> before tagging started. Create the historical tags with
> `git tag v0.x.y <commit>` on each era's last commit if compare links
> are wanted.
