# Spec: Inline QOV Clip Player in Chat

Track: `inline-clips_20260924` · Type: Feature (v0.3 tier, track 1 of 4) ·
Depends on: `vod-completion_20260923` (clips, share ids, /c/<id> page,
public meta/bytes endpoints), `message-search_20260923` (chat message
surface is stable) · Status basis: owner-approved 2026-09-24 (auto-embed
trigger, click-to-play card, shared player core, chat-only surface —
all scope options taken as recommended).

## Overview

Clips shared in chat become playable **inline**: any message containing a
clip link renders an embedded player card in the message list. One
shared player core powers both this card and the existing /c/<id>
public page — one player implementation, two surfaces. **Zero wire or
server changes**: the public meta/bytes endpoints and plain chat text
already carry everything.

## Functional requirements

1. **Link detection** — message text is scanned for clip share links:
   same-origin `/c/<id>` paths and absolute URLs whose path is
   `/c/<id>`, where id is the 8-char Crockford base32 share grammar.
   Every distinct link in a message yields one card, in order of
   occurrence; the raw message text always stays visible (cards render
   under the text line). History replay and live messages behave
   identically (both arrive as MSG flow already rendered client-side).
2. **Collapsed card (no bytes loaded)** — before play the card shows
   only public metadata from `GET /clips/{share}/meta`: room, created
   date, duration, size — plus a play affordance. States: loading →
   playable / not-found (404: deleted or revoked link). Click loads the
   ranged bytes and decodes.
3. **Inline playback** — first paint shows frame 0; play/pause toggles
   a timer-driven decode loop (not rAF — background tabs); a seek
   slider scrubs the frame index; reaching the end stops on the last
   frame with replay on the next play click. Bytes are fetched via the
   sessionless `/clips/{share}/bytes` range endpoint exactly like the
   /c page — no session, no identity.
4. **Shared player core** — the decode/scrub loop moves out of
   `tools/clips-player/player.ts` into a new framework-free package
   `@qord/clip-player` (node-testable, injected source/fetch like
   @qord/protocol): link scanner + a clip-player controller (meta
   fetch, decode, play/pause/seek state machine; DOM elements
   injected by the caller). The /c page IIFE and the Svelte chat card
   both consume that core; the /c page's behavior and endpoints are
   unchanged. `npm run build:clips-player` rebuilt after the refactor.

## Non-functional requirements

- Zero new runtime dependencies; zero server/protocol changes (golden
  fixture untouched — no new verbs).
- The core is pure logic + injected element handles, node-tested
  without a browser; the /c page stays sessionless and identity-free.
- Chat renders cards inside the existing message list flow; a slow or
  dead clip link must never block message rendering (cards load
  independently, errors surface on the card only).

## Gate (acceptance criteria)

1. Unit: link scanner (absolute/relative/non-clip paths, id grammar,
   multiples, dedup); player controller play/pause/seek/error state
   machine against an injected fake source (node harness).
2. /c page regression: same bundle rebuilds and the page's endpoints
   and behavior are unchanged (manual check against a live clip).
3. Live pass: user A posts a clip link in chat → user B's message list
   shows the collapsed card with meta; click-to-play decodes and
   scrubs; a deleted clip's link shows the not-found card; history
   replay renders the card for a fresh session.
4. Full battery green (selftest, dotnet, protocol suites, `pnpm -r
   build`) + clips-player bundle rebuild verified.

## Out of scope

Autoplay / in-view autoplay · structured clip messages (wire change) ·
embeds in search results or the recordings panel · editing (v0.4 clip
editor) · transcripts/thumbnails beyond frame-0-on-play · layout changes
to the /c page.
