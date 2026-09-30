# Spec: Clustering — Multi-Node qord via HOME Sharding

Track: `clustering_20260930` · Type: Feature · Depends on:
`moderation-completion_20260930` (channels + entry policy are the
sharded surface) and `storage-providers_20260929` (cluster state = the
shared server database) · Status basis: owner-approved 2026-09-30

## Overview

qord becomes **multi-node**: several SFU processes share one
Postgres/MySQL database, and every CHANNEL (room) is owned by exactly one
node at a time. A client that lands on the wrong node gets the reserved
`HOME room= node=<url>` line — already implemented client-side — and
relocates its entire connection (chat, presence, voice, video, media)
to the owning node. **A room lives entirely on one node; there is no
cross-node media relay and no cross-node chat fan-out.** The shared
database is the cluster state: identity, channels, audit, and the new
ownership/node registry. SQLite deployments stay single-node (a SQLite
file cannot be shared); clustering requires `QORD_DB_PROVIDER=postgres|
mysql`.

Owner decisions: server DB required; DB claim + heartbeat assignment;
DB-outbox polling for registry sync; auto re-home on node death.

## Functional requirements

1.  **Node identity + registry** — cluster mode activates when
    `QORD_NODE_ID` is set (requires a server provider; sqlite + node id =
    startup ERR). Each node registers in a `cluster_nodes` table
    (`node_id` PK, `public_url`, `last_heartbeat`) and heartbeats ~every
    5s. `QORD_PUBLIC_URL` (default: the bound `QORD_URLS` first address)
    is the URL clients receive in `HOME`. Single-node deployments
    (no `QORD_NODE_ID`) behave exactly as today.
2.  **Room ownership** — a `room_owners` table (`room` PK, `node_id`,
    `claimed_ms`, `last_heartbeat`). On JOIN: unowned room → claim (the
    unique-PK insert arbitrates a race; the loser reads the winner and
    HOMEs); owned by me → join; owned by another → **`HOME room=
    node=<owner public url>`** instead of OK (no join happens).
    Heartbeats refresh my rooms every ~5s; claims with no heartbeat for
    ~20s are expired and re-claimable (auto re-home). A room with no
    live members releases its claim.
3.  **Cross-node registry sync** — channel/category mutations (create,
    update, rename, archive, unarchive, category CRUD) write a
    `registry_events` outbox row (id, payload, created) in the same
    transaction as the mutation. Every node polls ~1/s, replays events it
    hasn't seen: firing the same local broadcasts it would fire for its
    own members, and applying live-room effects on the owning node
    (rename moves the live registry entry; archive kicks). Members on
    other nodes see sidebar changes within ~a second.
4.  **HOME client behavior** — already implemented: the client closes,
    derives the node WS url, re-handshakes (JOIN+AUTH) on the owner.
    The connection's origin base stays; absolute node URLs are trusted
    as the server sends them (operator's own config).
5.  **Everything else inherits the cluster for free** (all DB-backed):
    identity/sessions work from any node; invites burn once (DB);
    moderation (ban/disable) enforced everywhere; audit is one shared
    trail; channel entry policy flags ride the shared registry;
    history/purge/disable effects are visible from any node.
6.  **Recordings/clips stay bytes-on-the-owning-node** (envelope-only
    files under the owner's QORD_RECORDINGS/QORD_CLIPS). Replay of a
    recording happens from the node that owns the file — operators wanting
    cross-node replay use a shared mount (documented; metadata rows are
    shared and carry absolute paths, the existing behavior).
7.  **Client** — no code changes expected (HOME relocation + already-
    implemented). If gaps surface during the gate, fix in @qord/protocol.
8.  **Wire discipline** — the reserved `HOME` line becomes live (it is
    already in the TS grammar; the golden fixture gains it + the C# side
    executes it). PROTOCOL.md's "reserved" note moves to documented, same
    commit.

## Non-functional requirements

- Envelope-only untouched: media follows the client's socket to the
  owning node; the SFU never relays media cross-node.
- No new dependencies; no message bus; no node-to-node auth surface —
  cross-node coordination is rows in the shared database.
- SQLite + cluster flags is a startup ERR (clear message); server
  providers without `QORD_NODE_ID` keep today's single-node behavior
  byte-for-byte.
- Provider parity: ownership/heartbeat/outbox scenarios tested on
  Postgres AND MySQL.
- A node's death must not corrupt shared state: expired claims are
  overwritten by the next claimant; heartbeats are idempotent updates.

## Gate (acceptance criteria)

1.  Suites green: selftest, `pnpm -r build`, `dotnet test`, node suites.
2.  Loopback/cluster xUnit: ownership store scenarios (claim race
    arbitration, heartbeat refresh, expiry + re-claim, release on last
    leave) on Postgres and MySQL.
3.  Live cluster gate (`tools/gate cluster`): TWO real SFU processes on
    ONE shared Postgres — client joins on node A → receives
    `HOME room=… node=<B url>` → relocates to B → chat + presence live on
    B; a channel created via A appears in B's sidebar within ~2s; rename
    on A moves the live room on B; admin/audit visible from both.
4.  Golden transcript + PROTOCOL.md same commit (HOME un-reserved).
5.  Deploy: compose example with two nodes + a note that HOME urls must
    be client-reachable; OPERATIONS.md cluster section (config, failure
    model, recordings-on-shared-mount guidance).
6.  Owner-run pass: two-node docker compose, join through one node,
    land on the other, chat across two browsers.

## Out of scope

Cross-node media relay; automatic load balancing / reverse proxy shipped
by the project; node-to-node HTTP or auth; cross-node watch-together or
recording-session migration mid-stream; Elastic-style rebalancing of live
rooms; SQLite clustering; cluster-wide admin single-sign-on (each node
trusts the shared DB).
