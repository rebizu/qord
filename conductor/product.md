# Qord — Product Definition

## Summary

**Qord** is a self-hostable community chat with voice and video, built on the QOV
format family and a QOV-S SFU server. Positioning: **"Discord for bad internet"** —
a low-bandwidth video floor, a royalty-free codec stack, runs on weak hardware, and
a self-host story Discord will never offer. Qord is Discord-shaped on purpose
(server rail / channel list / main pane / user panel) so target users pay zero
learning cost; the differentiator lives under the hood: visible, honest adaptation
(per-tile quality badges and a "machinery panel") instead of hidden quality swings.

## Resolved project decisions

| Decision | Choice |
|---|---|
| Name / branding | **qord** (lowercase working name; wordmark TBD later) |
| Auth v1 | **Invite/room tokens only** — no SMTP, no password reset flow; **opt-in OIDC sign-in** (config-gated, identity only — generic handler with a Google preset) never replaces the invite as the room-access mechanism |
| Repo strategy | **Fresh repo** (`qord`); `qov-sp` remains the format home and upstream |
| Mobile | **Later** — mobile web is a stretch target; Safari WebCodecs quirks deferred |
| Simulcast rungs (2026-10-08) | **3** — 640×480 + 320×240 + 160×120 floor, carried by the WASM-SIMD encoder (`packages/qov-wasm`); capture modes 320×240@15 (default) / 320×240@30 / 640×480@15 / adaptive-by-encode-time |
| v1 carrier | **WebSocket only** (stream mode); datagram leg is a documented v2 Go sidecar behind the same control protocol |

## Source of truth

- `handoff.md` (this repo) is the founding document: stack decisions (§1), SFU
  architecture (§2), tiered features (§3), UI/UX (§4), milestones (§5), reuse map
  from `qov-sp` (§6), risks (§7).
- `qov-sp` (`~/_mycode/qov-sp`) stays the **format home**: QOV spec, streaming spec,
  conformance tooling. Qord consumes it via extracted packages; it never absorbs it.

## Feature tiers

- **MVP v0.1** — persistent accounts (`name#1234`) with managed invites
  (use-count, expiry, revoke), owner/admin/member roles (shipped: Users
  & Invites track), and opt-in "Sign in with Google" OIDC sign-in
  (config-gated, identity only; shipped: Google Signup track);
  communities → channels (text + voice);
  text chat (markdown, SQLite persistence, uploads); voice channels (VAD + PTT,
  Opus 16 kHz mono over QOV-S with DTX silence gating); presence; camera video with
  three-rung simulcast through the SFU; **screen share as flagship** (picker,
  optimize-for-text preset, viewer count); per-tile quality HUD (the brand).
- **v0.2** — planned as **six tracks, in owner-approved order** (2026-09-23):
  ① VOD completion — clip share URLs + live-tail replay
  (`vod-completion_20260923`, **shipped**); ② message search
  (`message-search_20260923`, **shipped**); ③ honest adaptation — manual
  rung override, low-bandwidth badge, DTX stats
  (`honest-adaptation_20260923`, **shipped**); ④ per-channel permissions
  (`channel-permissions_20260923`, **shipped**); ⑤ native client GA —
  Linux-verified packaging (AppImage/deb), first-run connect screen,
  3-OS owner-run checklist (`native-ga_20260923`, **shipped on Linux;
  macOS/Windows owner-run pending**); ⑥ recording mixing
  (`recording-mixing_20260924`, **shipped** — all six v0.2 tracks done). Foundation shipped in M4:
  stream recording + replay + clips + the docker-compose self-host kit
  (m4-vod-selfhost_20260922).
- **v0.3** — planned as **four tracks, in owner-approved order** (2026-09-24):
  ① inline QOV clip player in chat (`inline-clips_20260924`, **shipped** —
  shared @qord/clip-player core, cards in chat); ② "survival mode" as a first-class toggle
  (`survival-mode_20260924`, **shipped**; device visual pass owner-run); ③ watch-together rooms
  (`watch-together_20260924`, **shipped** — presenter-locked WATCH control
  lines, backfill, stage above chat); ④ bot API
  (`bot-api_20260924`, **shipped** — bot accounts with hashed revocable
  `bot_` tokens, BOT_*/HTTP /bots admin, voice-only enforcement, `name [bot]`
  in client lists, example QOA music bot + node gate; **all four v0.3 tracks
  done**). E2EE DMs (MLS) and SFU federation stay deferred, per handoff
  §v0.3 "explicitly later".

- **post-v0.4 sprint (2026-09-28 → 30)** — federation phase 1
  (`federation-client_20260928`, **shipped**), moderation core
  (`moderation-core_20260929`, **shipped**), message reactions
  (`reactions_20260929`, **shipped**), pluggable storage — SQLite /
  Postgres / MySQL with first-boot import (`storage-providers_20260929`,
  **shipped**), and explicit channel lifecycle & administration — sidebar,
  admin create/rename/archive/categories (`channel-lifecycle_20260929`,
  **shipped**), moderation completion — audit trail, bulk purge,
  account disable, anonymous/discoverable channels
  (`moderation-completion_20260930`, **shipped**), and clustering —
  multi-node qord via HOME sharding over a shared server DB (a room lives
  on one node; clients relocate automatically; SQLite stays single-node)
  (`clustering_20260930`, **shipped**).
- **v0.4 (owner-anchored 2026-09-24)** — **clip editor**: edit
  clips/recordings like a video editor with video tracks and audio tracks.
  Owner-scoped 2026-09-24 into two tracks (A then B). Stage A shipped:
  (`clip-editor_20260924`, **shipped** — recordable audio sids (audio
  CONFIG slice), sessions/recordings/clips as timeline sources, server-side
  EDL over /edits CRUD, full-page /edit/<id> with synced multi-lane
  playback) and completed by `editor-tools_20260924` (**shipped** —
  scrub/shortcuts/snapping, undo/redo, timeline zoom, clips in the picker,
  per-segment fades + crossfades; PiP/trim visual pass owner-run) and by
  `editor-export_20260924` (**shipped** — client-side export render:
  timeline → one downloadable .qov, composite + QOA mixdown; 194-frame
  live decode verified). **v0.4 complete.** Original stage B text:
  client-side render of the timeline to a single shareable .qov (canvas
  composite + OfflineAudioContext mix → QovEncoder/QoaEncoder).
- **v0.4 post-sprint (2026-10-01)** — edit sharing + per-segment audio
  mixing (`editor-share-mix_20261001`, **shipped** — mintable share ids
  on /edits, member-gated `/e/<share>` replay pages over the existing
  playback engine, editor share button; EDL v4 per-segment gain/pan with
  one shared param derivation for preview and export; pan is
  monitor-only in v1 — exported audio stays mono QOA).
- **v0.4 post-sprint 2 (2026-10-01)** — editor QoL
  (`editor-qol_20261001`, **shipped** — honest durations for
  stream-uptime recordings (bot files show their real length),
  filmstrip hover-scrubbing, overlay z-order + opacity + snapping
  guides + auto-wrap + font palette; EDL v5 additive).
- **v1.0 gap-closure batch (2026-10-05)** — chat notifications
  (`chat-notifications_20261005`, **shipped** — mentions, unread badges,
  desktop notifications; cross-channel unread rides the additive ACTIVITY
  wire line: content-free pointers relayed to other-room standing members,
  the mention flag computed per recipient server-side; the track also
  fixed two latent client bugs — a type-only SfuConnection import that
  broke EVERY sidebar channel switch, and a mount-time event subscription
  that left switched-to channels deaf). Remaining batch tracks registered
  and pending: history pagination, chat uploads, markdown lite, presence
  status (owner decision gate), settings + quick switcher, message
  editing, typing indicators, release-cut v1.0.0 (changelog catch-up
  incl. the missing 0.9.0 entry).
- **v1.0 gap-closure batch (2026-10-05, cont.)** — chat history
  pagination (`history-pagination_20261005`, **shipped** — `HISTORY
  room= before= [limit=]` + `HISTORY_DONE` terminator, which now ALSO
  ends every AUTH backfill burst making the client's replay window
  wire-honest; per-provider page-before store query with parity suites;
  client "load older" with an element-relative viewport pin; the track
  also surfaced that the pane layout lets the message list grow
  unbounded, so the document is often the real scroller).
- **v1.0 gap-closure batch (2026-10-05, cont. 2)** — chat uploads
  (`chat-uploads_20261005`, **shipped** — member-gated opaque-blob
  `POST /rooms/{room}/uploads` with client-declared filename/content-type
  (never sniffed), sessionless range-served `/u/{share}/{tail}` keyed by
  the unguessable Crockford id, uploader/admin DELETE, retention sweep;
  sharing = a normal MSG carrying the `/u` link with inline image/file
  embeds client-side — zero WS change; attach button + paste/drop).
- **v1.0 gap-closure batch (2026-10-05, cont. 3)** — markdown lite
  (`markdown-lite_20261005`, **shipped** — escape-first renderer in
  @qord/protocol: fenced/inline code, bold/italic/strike, http(s)
  autolink; the app's ONLY {@html} path, XSS matrix node-tested and
  live-gated; embed cards still parse raw text; the track also fixed an
  effect-scheduler loop — signal writes inside effect runs now ride a
  microtask-deferred listener).
- **v1.0 gap-closure batch (2026-10-05, cont. 4)** — presence status
  (`presence-status_20261005`, **shipped** — server-wide account roster:
  online = ≥1 authed live socket, client-driven away (idle detection in
  the client), per-node in-memory; `ROSTER`/`ROSTER_SET`/`ROSTER_ROW`
  verbs with opt-in live subscriptions (the ROSTER request subscribes);
  closes the handoff M1 presence promise at the server-wide level; the
  wire family is named ROSTER — PRESENCE stays M1's room-scoped voice
  state).
- **v1.0 gap-closure batch (2026-10-05, cont. 5)** — settings + quick
  switcher (`settings-screen_20261005`, **shipped** — one Esc-closable
  settings surface: device pickers (output applies live via
  AudioContext.setSinkId, mic/camera at next open), rebindable
  mute/deafen/survival chords stored per origin (collisions flagged,
  never silent; every chord carries a modifier), the survival toggle
  and a default rung pin for new video tiles (materialized through the
  existing RungOverride seam), and an about panel (manifest identity,
  client version, identity, leave/logout); Ctrl+K fuzzy channel
  switcher riding the existing fresh-connection switch path; dark
  stays the only theme by design. The gate surfaced a product-shaped
  edge worth knowing: channel switching is membership-gated — the
  switcher reaches only channels your account holds a membership row
  for).
- **v1.0 gap-closure batch (2026-10-05, cont. 6)** — message editing
  (`message-editing_20261005`, **shipped** — `MSGEDIT` is AUTHOR-ONLY
  (the deliberate MSGDEL asymmetry: moderators delete, nobody edits
  others' text), claimed-only, bots refused, tombstones refuse; direct
  OK then the room-wide `MSGEDITED` broadcast (author + server-stamped
  `edited_ms`, sender's copy included); MSG replay rows carry additive
  `edited_ms`; FTS honesty rides the existing AFTER UPDATE OF text
  trigger, pinned by test on SQLite + PG tsvector + MySQL FULLTEXT;
  client inline editor (Enter/Esc, empty-refuses) with an (edited)
  suffix; edits capped at 4000 plain chars — an edit cannot grow a row
  past posting bounds).
- **v1.0 gap-closure batch (2026-10-05, cont. 7)** — typing indicators
  (`typing-indicators_20261005`, **shipped** — ephemeral `TYPING room=`
  with the chat-eligibility gate (anonymous-but-authed may announce,
  bots refused), a ≈1/2s per-session server bucket that answers OK and
  silently skips the relay over-bucket; the room-wide relay carries
  identity additively and NOTHING is stored or replayed; the composer
  renders "A is typing…" / "A and B are typing…" / "several people are
  typing" through the node-tested throttle + reducer (4s lazy expiry,
  clear-on-MSG, self-ignore)).

**v1.0.0 (tagged 2026-10-05)** — the closing release cut: changelog
catch-up (0.9.0 + the batch), the full container battery vs the
packaged image (which caught the Dockerfile having been unbuildable
since the uploads track — fixed), Postgres/MySQL parity for the new
stores, the served-client boot gate, the docs re-audit (README chat
surface, OPERATIONS Upload:* caps, five new guide shots via
tour-batch, AGENTS batch notes), and version reconciliation to 1.0.0.
Known open decision: channel switching stays membership-gated (the
quick switcher reaches only channels the account holds).

## Non-goals for v1

- Game-streaming-grade 60 fps motion (worst case for this codec family); screen
  share (UI content, QOV's best case) leads instead.
- Mobile native apps; mobile web is a stretch target only.
- Channel-wide E2EE.

## Milestones (cut-lines, in qov-sp gate style)

| M | Scope | Gate |
|---|---|---|
| **M0** Foundation (~1 wk) | Monorepo; extract `packages/qov` with existing selftest green; SFU skeleton (rooms, tokens, framing); text chat persisted; web client shell | Two browser windows chat live; `npm run selftest` green inside the workspace |
| **M1** Voice (1–2 wk) | Voice channels N-way audio via SFU; VAD + PTT; Opus DTX; presence; speaking rings | 3-way audio; loss simulator shows DTX suppression; no echo with AEC constraints |
| **M2** Video (2 wk) | Camera 2-rung simulcast; SFU rung picker + keyframe gating; REPORT merge → publisher ladder; quality HUD | 3-way video; two viewers on different rungs simultaneously; join mid-GOP shows picture ≤1 s; rung switches only at keyframes |
| **M3** Screen share + native (2 wk) | `getDisplayMedia` → QOV (optimize-for-text preset); Electron shell; PTT hotkey; tray | Screen share readable at low rung under simulated 300 kbps; native captures on all 3 OSes |
| **M4** Self-host + VOD (2 wk) | Stream recording → QOV file + inline replay; clips; docker-compose; tokens/caps; docs | Recorded stream scrubs via keyframe index; fresh-eyes self-host from README in <10 min (shipped: m4-vod-selfhost_20260922) |

Milestones are cut-lines: features slide, quality gates don't.
