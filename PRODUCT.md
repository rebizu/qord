# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

Delegated: small static site at `landing/` — `index.html` (landing), `product.html`
(feature tour), `design.html` (design-system page), sharing `site.css`/`site.js`;
system font stack, no build step, no external requests — chosen for the brand
ethos: the pages must load on bad internet. User-confirmed 2026-10-05 (single
page), extended to the three-page site by user request 2026-10-06.

## Users

Three audiences, confirmed "all of the above" (2026-10-05):

1. **Self-hosters** (primary conversion): homelabbers and community owners who
   want to run their own server. Job: judge whether qord is credible, then run
   it (`docker compose up` or one binary).
2. **Community owners shopping** for a Discord alternative: job: understand the
   product experience fast — video floor, chat, clips, moderation.
3. **Developers / format crowd**: job: evaluate the engineering — QOV format
   family, QOV-S SFU envelope-only design, protocol docs, source.

## Product Purpose

Self-hostable community chat — text, voice, and video — built on the QOV format
family and a QOV-S SFU. v1.0.0 tagged 2026-10-05. Success: a community that
stays connected on connections where other apps freeze, on hardware the
community owns.

## Positioning

**"Discord for bad internet."** Low-bandwidth video (2-rung simulcast,
160×120 floor, survival mode at 64 kbps), royalty-free codec stack (QOV/QOA +
Opus via WebCodecs), weak-hardware-friendly, and a self-host story Discord will
never offer. Discord-shaped on purpose (zero learning cost); the
differentiator is under the hood: **visible, honest adaptation** — per-tile
quality badges and a machinery panel instead of hidden quality swings. The SFU
never parses media payloads (envelope-only: 20-byte header routing, text
control lines).

## Operating Context

- Self-host: `docker compose up` (deploy/), single self-contained .NET 10
  binary, Caddy TLS variant; SQLite default, Postgres/MySQL via env; first-boot
  migration from SQLite.
- Fresh install prints an invite token + one-shot bootstrap token; the login
  screen detects a fresh install and shows a setup card.
- Clustering: multi-node via shared server DB; clients relocate via HOME.
- Native desktop shells (Electron): AppImage/deb verified on Linux; dmg/nsis
  owner-run builds.
- Client is a user agent holding N servers (federation phase 1); invite links
  are shareable URLs.

## Capabilities and Constraints

- Text: markdown-lite (escape-first), reactions, author-only editing, history
  pagination, uploads (/u/{share} links), search (FTS5/tsvector/FULLTEXT),
  typing indicators, notifications/unread badges, presence roster.
- Voice/video: N-way Opus DTX voice, PTT/VAD, 2-rung simulcast camera,
  screen share, per-tile quality HUD, survival mode toggle, watch-together
  stage.
- VOD: per-publisher stream recording, replay player, clips with public share
  pages (/c/{share}), live-tail, recording sessions (browser-mixed playback),
  clip editor (EDL: lanes, trims, fades, gain/pan, overlays, PiP; export to
  .qov; /e/{share} replay pages).
- Ops: channels/categories/archive, per-channel thresholds, invites (+OIDC
  opt-in), roles (owner/admin/moderator), kick/ban/mute/purge, audit trail,
  bots (voice-only machine accounts, HTTP + wire mint API).
- Constraints: WebSocket-only carrier in v1 (datagram documented v2); dark is
  the only theme, on purpose; no mobile native; no channel-wide E2EE; no
  public repo/release URLs yet — CTAs must stay self-contained (inline
  quickstart) or relative to the repo.

## Brand Commitments

- Name: **qord** — lowercase in product UI, "Qord" at sentence start.
- Palette: calm dark only (`--bg-0 #0b0d10` → `--bg-3 #1f252d`), monochrome +
  one accent `#4f8cff` (icon uses `#5B8CFF`), danger `#ff5f56`, lines
  `#232a33`. No decorative animation in product; respect
  `prefers-reduced-motion`.
- Personality: honest, calm, engineered. The quality HUD **is** the brand —
  adaptation visible, never hidden. No marketing fluff; say what happened and
  what to do.
- Icon motif: bold lowercase `q` (annulus bowl + descender stem) in accent
  blue on a rounded dark tile (tools/native-icon/gen_icon.py).

## Evidence on Hand

- 30 real product screenshots: `docs/guide/img/*.png` (chat+reactions, video
  floor with badges, survival mode, screen share, recordings, editor timeline,
  audit trail, quick switcher, …). Use these; never mock the UI.
- `CHANGELOG.md` (full v1.0.0 history), `docs/GUIDE.md`, `README.md`
  (quickstart), `docs/OPERATIONS.md` (env caps), `docs/PROTOCOL.md`.
- No testimonials, customers, benchmarks, pricing, or download stats exist —
  never fabricate them.

## Product Principles

1. **Show, don't claim**: the page demonstrates the machinery (badges, real
   screenshots, real commands) rather than adjectives.
2. **The page eats its own cooking**: self-contained, system fonts, tiny
   payload, readable on a bad connection.
3. **Honesty about trade-offs** is the brand: WebSocket-only carrier, dark
   only, mono audio export — stated plainly.
4. **Calm**: engineered rhythm, no hype, no gamification.

## Accessibility & Inclusion

Respect `prefers-reduced-motion`; body text contrast ≥ 4.5:1 on the dark
grounds; keyboard-reachable controls; meaningful alt text on screenshots.
