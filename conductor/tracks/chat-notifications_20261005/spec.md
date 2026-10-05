# Spec: Chat Notifications (`chat-notifications_20261005`)

## Overview

Mentions, unread badges, and desktop notifications. Today a member who looks
away has NO signal that anyone addressed them — the gap analysis (2026-10-05)
ranked this the #1 can't-live-without hole for a community chat. Pure
client-side: no wire change, no server change, nothing in the golden fixture.

Scope confirmed by owner 2026-10-05 (v1 gap-analysis batch). Design details
proposed — revise freely before implementation.

## Amendment (2026-10-05, in-flight — Phase 2 discovery)

The original spec claimed "zero wire change". That is **wrong**: a client
connection is joined to exactly ONE channel (fresh-connection switching),
so a member sitting in `dev` never receives `general`'s MSG lines —
cross-channel unread is impossible client-side alone. The fix, approved as
an in-flight amendment:

- New additive server→client line `ACTIVITY room= user= name= mentioned=0|1`,
  relayed after the MSG broadcast to every session joined to a DIFFERENT
  channel whose account holds standing membership in `room` (room_members).
  No text rides the line — the recipient's own mention flag is computed
  server-side by the same token-boundary `@name` match as the client's
  `extractMentions` (a text-lifecycle scan, the same class as SEARCH/slowmode;
  media untouched, envelope-only untouched). Anonymous (name-only) sessions
  get no ACTIVITY — no account, no standing membership.
- `UnreadTracker.onLiveMessage` accepts an explicit `mentioned` override
  (the server already decided) alongside its own text scan.
- Golden transcript fixture + BOTH sides + docs/PROTOCOL.md in ONE commit,
  per non-negotiable #4.

## Functional Requirements

### Framework-free core (@qord/protocol, node-tested)

- `extractMentions(text, myName)` — case-insensitive `@name` match on the
  member's own display name at token boundaries. `@everyone`/`@here` do NOT
  exist in v1. Honest limitation: matching is display-name-based (the client
  has no per-message recipient concept); name collisions are accepted —
  reactions' reload approximation precedent.
- Unread tracker: per-channel counters `{ unread, mentions, lastSeenMsgId }`
  keyed under the ACTIVE ORIGIN's scoped store (`qord.<origin>.*` — any
  direct `qord.*` read is a federation bug, v0.7.0 lesson).
  - LIVE MSG lines received while the channel is NOT the active one bump
    `unread` (+`mentions` when the line mentions me).
  - History backfill (AUTH replay) and HISTORY page loads (the
    history-pagination track) NEVER count as unread — they are the past.
  - Activating a channel, or the window receiving focus while the channel is
    active, clears that channel's counters. The sender's own lines never
    count.
  - Persisted across reloads through an injected store (AuthFlow precedent —
    node-testable with a fake store).

### Client (apps/web)

- ChannelSidebar: per-channel badge — total unread; distinct accent treatment
  when `mentions > 0`. Badge clears with the tracker.
- `document.title` gains an unread prefix (`(3) qord`) while any channel has
  unread; plain title when clear.
- Desktop notifications: when `document.hidden` AND the incoming live line is
  a mention → `Notification` (sender name, text snippet truncated ~120
  chars). Click focuses the window (and switches channel when the target
  channel is not active). v1 = mentions only, and only while hidden.
- Permission: request on first enable of the bell toggle (header control,
  persisted in the scoped store); denied/blocked degrades to silent
  (badge-only) with no error loops. Electron shells surface HTML5
  notifications natively — verify in the native CDP gate.

## Non-Functional Requirements

- Zero protocol change: no new verbs, golden fixture untouched.
- Framework-free logic lives in @qord/protocol; Svelte components only wire
  DOM/state (version-counter render pattern — reactions precedent).
- Multi-server safe: all state flows through the active origin's scoped
  store; switching servers swaps counters, never merges them.

## Acceptance Criteria

1. Node suite: mention extraction (boundaries, case, unicode names),
   unread reducer (live vs backfill vs own lines, clear-on-activate,
   clear-on-focus, persistence round trip) green.
2. Live (two members): B reads channel A while sitting in B; a plain message
   bumps A's badge, a mention additionally flags accent; activating A clears
   both; reload keeps state consistent (no phantom unread from backfill).
3. Hidden-window mention fires a notification (browser gate via CDP with a
   hidden tab); visible-window mentions fire nothing; click focuses.
4. Full battery: `npm run selftest`, `dotnet test server/Qord.slnx`,
   `pnpm -r build` green; served client boots with zero console errors
   (release-gate precedent).

## Out of Scope

`@everyone`/`@here`; sounds; per-channel notification preferences (the
settings-screen track may relocate the v1 bell toggle); server-side
push/mobile; notification of reactions; cross-node presence awareness.
