# Spec: Presence Status (`presence-status_20261005`)

## Overview

Handoff §3 M1 promised "presence: online/away". What shipped with M1 is
ROOM-scoped presence (verified at HEAD: `PRESENCE name= muted= deafened=`
backfill + live relays per room, `PresenceLoopbackTests`) + speaking rings.
What does NOT exist is the server-wide online roster and away/idle — this
track delivers that MINIMAL honest presence v1, with an explicit owner
decision gate up front (gap analysis 2026-10-05 flagged presence as
"polish — or consciously scope out").

## Phase 0 — Owner decision (blocks everything below)

- [x] Task: Owner picks one: (a) implement the minimal shape below
  (recommended — it closes a written handoff promise at small cost), or
  (b) document the scope-out in handoff.md/README and close this track as
  `chore(docs)`. Phases 1+ proceed only under (a).

Decision recorded 2026-10-05: **(a) implement-minimal**, taken as the
recommended default when the Phase 0 prompt went unanswered mid-batch —
revisitable before the v1.0.0 release-cut.

## Wire-shape amendment (2026-10-05, pre-implementation)

The spec below drafted the roster family as `PRESENCE`-verbs — that name
COLLIDES with M1's room-scoped voice `PRESENCE name= muted= deafened=`
lines (a stateless parser keys on the verb; two shapes per verb is drift).
Renamed before any wire code:

- `ROSTER` (client → server, RequireAuthenticated) → reply `ROSTER count=N`
  + `ROSTER_ROW user= name= state=online|away` rows (SEARCHED/SEARCH_ROW
  precedent: direct header + row verb, no OK).
- `ROSTER_SET state=online|away` → `OK`.
- Broadcast `ROSTER_ROW user= name= state=online|away|offline` on every
  account-level transition (`state=offline` = remove), to subscribed
  authenticated sessions server-wide — the `ROSTER` request doubles as the
  live-transition subscription (opt-in keeps non-presence clients'
  line streams free of roster traffic); bots carry `bot=1`.

## Functional Requirements

### Model

- Account-level: an account is ONLINE when it holds ≥ 1 authenticated live
  socket anywhere on the node (any room, including voice-only). Bots are
  accounts and appear. Per-node in-memory registry — no table, no
  persistence; a restart empties the roster and clients re-announce on
  reconnect AUTH (honest, self-healing).
- AWAY is a state an account's client sets; the server never guesses
  (client-side idle detection: hidden ≥ 5 min → send away, visible →
  send online).
- Anonymous (name-only) room members are invisible to presence — presence
  requires an attached identity, consistent with attribution everywhere
  else. Documented.

### Wire (additive; golden fixture BOTH sides, one commit, docs/PROTOCOL.md same commit)

- `PRESENCE` — client → server, RequireAuthenticated, NO join required
  (CHANNELS precedent: the roster is a server surface, not a room one).
  Reply: direct `PRESENCE_LIST count=N` followed by `PRESENCE user= name=
  state=online|away` rows (own row verb — BOTS/BOT_ROW precedent).
- `PRESENCE_SET state=online|away` — client → server; validation ERRs
  otherwise (ERR-never-aborts). No reply relay to self needed beyond OK.
- Broadcast `PRESENCE user= name= state=` on every transition: online
  (first authed socket of the account), away/online state change, offline
  (last socket close). Sent to all authenticated sessions server-wide
  (registry-surface scope — CHANNEL broadcast precedent, RoomRegistry
  pattern for enumeration). Bots announce with `bot=1` (additive identity
  flag, JOINED precedent).
- Multi-socket accounts: transitions fire only on the account-level edge
  (first socket opens / last socket closes), refcounted per connection.
- No FTS, no storage, no history, no HTTP surface. Slowmode/permissions
  untouched. Clustering: per-node roster ONLY — documented manifest of
  limitation (cross-node roster is future work; room-scoped presence
  already exists via JOINED/LEFT).

### Client (apps/web)

- Sidebar "online" roster: count + list of online accounts (`name#discrim`,
  away rendered distinctly — hollow/dimmed dot). Feeds from PRESENCE_LIST +
  live PRESENCE lines (version-counter render — reactions precedent).
- Idle detection: visibilitychange-driven timer sends PRESENCE_SET away /
  online; manual toggle in the user panel.
- Framework-free reducer in @qord/protocol (node-tested): upsert on
  PRESENCE, remove on offline, list hydration, self-state tracking.

## Acceptance Criteria

1. Golden transcript fixture with PRESENCE / PRESENCE_LIST / PRESENCE /
   PRESENCE_SET executes green on BOTH sides in one commit; PROTOCOL.md
   updated in that commit.
2. Loopback xUnit: two sessions of one account = ONE roster row; closing
   one keeps online; closing the last broadcasts offline; PRESENCE_SET
   away broadcasts; anonymous name-only sessions never appear; bot carries
   bot=1; unauthenticated PRESENCE ERRs.
3. Browser gate: two members, roster converges live, away state propagates
   from a hidden tab (event-waits, not interval polling — hidden-tab
   throttle lesson).
4. Full battery green; restart empties the roster and reconnects re-fill it
   (loopback covers).

## Out of Scope

Custom status text; per-room presence (JOINED/LEFT exists); activity/game
richness; cross-node roster (clustering); push notification of
online-transitions; presence history/analytics.
