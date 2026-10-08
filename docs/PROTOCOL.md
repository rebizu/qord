# qord wire protocol reference

The human-readable contract behind `packages/protocol` (TS) and
`server/Qord.Sfu/Protocol` (C#). Both implementations are pinned to the
same golden transcript (`tools/golden/control-transcript.json`) — **any
verb/framing change must update both sides plus the fixture in the same
commit.** When this document and the code disagree, the code wins; fix the
doc in the same commit.

## Transport

Everything runs over one WebSocket at `/ws`. Two frame kinds are
multiplexed on the same socket:

- **Text frames** — control lines (UTF-8, `\n`-terminated).
- **Binary frames** — media envelopes (see [Media envelopes](#media-envelopes)).

The server **never parses media payloads** (the envelope-only rule): it
reads only the envelope routing prefix and the 20-byte QOVP header for
fan-out, and copies payload bytes untouched. Keyframe awareness comes from
`KEYFRAME` control lines, never from payload inspection.

## Control-line grammar

```
VERB <positional>... <key>=<value>...
```

- UTF-8 text, one line per `\n`, verb first (uppercase `[A-Z]` token).
- Positional args (no `=`) and `k=v` args may mix; a `k=v` value that can
  contain spaces or non-ASCII (chat text, names, search queries) is
  URI-escaped with `encodeURIComponent` (C# `Uri.EscapeDataString`).
- Missing required `k=v` args produce an `ERR` reply — never a session
  abort. Malformed lines are likewise answered with `ERR` where a verb can
  be recovered, and dropped otherwise; only protocol-level corruption
  closes the socket.
- Storage conflicts (e.g. UNIQUE races) surface as `ERR`, never aborts.

### Handshake

A fresh session sends `JOIN` then `AUTH` (multi-token and order-free):

```
JOIN general name=alice
AUTH ses_abc123            → OK + IDENT user=1 name=alice discrim=1234 role=member
```

- `ses_…` — account session; identity + requires standing room membership
  (the `JOIN`ed room). A refused room membership keeps the identity so a
  follow-up invite `AUTH` attaches it.
- `inv_…` / legacy `tok_…` — invite: grants standing membership in one
  room, burns a use.
- `bot_…` — bot token: identity + membership, replies `IDENT … role=bot`.
  Bots connect `JOIN`-nameless; the placeholder→account correction is
  announced as `JOINED name=… bot=1`.
- `boot_…` — one-shot bootstrap token (fresh DB only): the first claim
  becomes the **owner**.
- Anonymous flow (no `AUTH`): bare `OK`, no `IDENT`; such senders stay
  unattributed (`sender_uid = 0`) in history.

## Client → server verbs

| Verb | Args | Gate | Purpose |
|---|---|---|---|
| `JOIN` | `room` [positional], `name=` (optional) | — | enter a room; nameless allowed (identity attaches at AUTH) |
| `AUTH` | `token` (positional) | — | authenticate; see handshake above |
| `MSG` | `text=` | session, `post_min`, slowmode | chat message (bots refused); a per-room `slowmode_s` gap is enforced per session — too fast is an ERR, never an abort |
| `PRESENCE` | `muted=` `deafened=` | session | voice state broadcast |
| `SPEAKING` | `state=on\|off` | session | speaking indicator |
| `PUBLISH` | `sid` [positional], `media=audio\|video`, `rung=1\|2\|3` (video requires), `kind=screen` (optional) | session, `voice_min` for audio; bots: one audio sid only, video refused | start publishing a media track |
| `UNPUBLISH` | `sid` | publisher | stop a track |
| `SUBSCRIBE` | `sid`, `rung=auto\|1\|2\|3` | member (voice_min for audio sid) | subscribe; re-SUBSCRIBE on a subscribed sid updates the rung in place |
| `UNSUBSCRIBE` | `sid` | subscriber | stop receiving |
| `KEYFRAME` | `sid=` `frame_id=` | publisher | announce a keyframe (relayed to that sid's subscribers) |
| `KEYFRAMEREQ` | `sid=` | subscriber | request a keyframe (≤1/s token bucket) |
| `CONFIG` | `sid=` `data=` (base64 QOV file header) | publisher | attach stream header (drives decoders and recording attach) |
| `REPORT` | `sid=` `loss=` `rtt=` `buf=` | subscriber | merged worst-loss / max-rtt / min-buf, relayed ≤1/500 ms |
| `TOKEN` | `room=` | — | mint a legacy room token |
| `CLAIM` | `invite=` `name=` `room=` [`discrim=`] | — | exchange an invite for an account + `ses_` session |
| `INVITE_MINT` | `room=` `uses=` [`expires_ms=`] | admin | create invite (`max_uses<0` = unlimited) |
| `INVITE_LIST` / `INVITE_REVOKE` | — / `token=` | admin | invite management |
| `SESSION_REVOKE` | `token=` | none (possession revokes) | logout / kill a `ses_` token server-side |
| `BOT_MINT` | `name=` `room=` | admin | mint a voice-only bot; reply carries the `bot_` token **once** |
| `BOT_LIST` / `BOT_REVOKE` | — / `id=` | admin | bot management (ids are the **account** id) |
| `RECORD_START` / `RECORD_STOP` | `sid=` | admin, attributed account | per-sid recording (caps apply) |
| `RECORDINGS` | `room=` | member | list room recordings |
| `SEARCH` | `room=` `q=` [`limit=`] | session, joined room | FTS5 chat search; hyphenated/odd queries fall back to quoted-phrase |
| `HISTORY` | `room=` `before=` [`limit=`] | joined (bots voice-only) | history-pagination_20261005: up to `limit` messages strictly older than `before` (a stored MSG id) — default 50, clamp 100, oldest → newest in the backfill's shape. Reply: `OK`, the MSG burst, then `HISTORY_DONE` |
| `SETTINGS` | `room=` | member | read channel thresholds; reply carries `you=` (own role) |
| `SETTINGS_SET` | `room=` `post=` `voice=` | effective room admin | set post/voice gates |
| `ROOM_ROLE` | `room=` `user=` `role=` | effective room admin | grant/revoke room role (`role=member` = no row) |
| `ROOM_ROLES` | `room=` | member | list room role grants |
| `SESSION_START` / `SESSION_STOP` | `room=` | admin | recording session (snapshots live PUBS; one per room) |
| `SESSIONS` | `room=` | member | list recording sessions |
| `WATCH_START` / `WATCH_TS` / `WATCH_STOP` / `WATCH_TAKE` | `rec=`, `pos=` `state=`, — / `to=` | member | watch-together playback control |
| `BYE` | — | — | leave (session kept) |

## Server → client lines

Two shapes exist: **direct replies** (answer a verb on that socket) and
**room broadcasts** (relayed to every member, sender included). Listing
rows use their own verb (`RECORDING_ROW`, `SEARCH_ROW`, `BOT_ROW`,
`INVITE`, `ROOM_ROLE_ROW`, `SESSION_ROW`) so a stateless parser can tell
them from broadcasts. Count headers precede rows
(`RECORDINGS count=N`, `BOTS count=N`, `INVITES count=N`, `SEARCHED
count=N`, `ROOM_ROLES count=N`, `SESSIONS count=N`).

| Line | Kind | Carries |
|---|---|---|
| `OK` / `ERR reason=` | reply | ERR never aborts the session |
| `IDENT user= name= discrim= role=` | reply to AUTH | role: `owner\|admin\|member\|bot` |
| `CLAIMED user= name= discrim= role= session=ses_…` | reply to CLAIM | the session token |
| `TOKEN token=…` | reply to TOKEN | legacy room token |
| `JOINED name= [user=] [discrim=] [bot=1]` | broadcast | identity fields only for claimed accounts |
| `LEFT name=` | broadcast | — |
| `MSG from= ts= text= [user=] id= [deleted=1] [edited_ms=]` | broadcast + history replay | `user=` only for claimed accounts; `id=` is the stored row (the MSGDEL handle); tombstone replays carry empty `text=` and `deleted=1` — an EMPTY k=v value is legal wire data; `edited_ms=` rides additively when the row was edited (absent = never, message-editing_20261005) |
| `ACTIVITY room= name= [user=] mentioned=0\|1` | direct, cross-room | chat-notifications_20261005: relayed after a MSG broadcast to every session joined to a DIFFERENT channel whose account holds standing membership in `room` (room_members). Content-free — NO text rides it. `user=`/`name=` describe the SENDER; `mentioned=` was computed per RECIPIENT server-side (token-boundary `@name` match of the recipient's display name — a text-lifecycle scan, SEARCH precedent). Anonymous sessions, non-members, and the sender's own other-room sessions get nothing; history replay never produces ACTIVITY |
| `HISTORY_DONE room= count= remaining=0\|1` | reply + AUTH-burst terminator | closes every HISTORY reply AND every successful AUTH's backfill burst (after the replayed MSG/REACTIONS lines — history-pagination_20261005); `remaining=1` means even older messages exist — the client's "load older" hides only on 0. Additive: pre-0.9 clients ignore the unknown line |
| `ROSTER` | reply: `ROSTER count=N` + `ROSTER_ROW` rows | presence-status_20261005: the server-wide account roster (authenticated only); the request DOUBLES as the session's live-transition subscription |
| `ROSTER_SET state=online\|away` | `OK` | client-driven away state (the client owns idle detection); ERR on other values |
| `ROSTER_ROW user= name= state=online\|away\|offline [bot=1]` | broadcast (subscribed sessions, server-wide) | account-level transitions: online (first authed socket), away/online, offline (last socket close = remove); triggerer excluded from its own transition; anonymous name-only sessions invisible; per-node (clustering limitation) |
| `MEMBERS names=a,b` | reply to JOIN | presence backfill note: joins only (M1 note) |
| `PUBS entries=name:sid:media[:rung][:kind],…` | reply | current publications |
| `PUBLISHED name= sid= media= [rung=] [kind=screen]` | broadcast | mirrors PUBLISH |
| `UNPUBLISHED name= sid= media= [rung=] [kind=]` | broadcast | subscribers fall back to a peer's surviving rung (survival invariant) |
| `VIEWERS sid= count=` | broadcast | subscriber count refresh |
| `PRESENCE name= muted= deafened=` | broadcast | voice state |
| `SPEAKING name= state=on\|off` | broadcast | — |
| `KEYFRAME sid= frame_id=` | relay | publisher → subscribers |
| `CONFIG sid= data=` | relay | QOV file header (base64) |
| `RECORDING rec= sid= state=started\|stopped` | broadcast | sender included; a publisher hard-disconnect relays `stopped` |
| `RECORDINGS count=N` + `RECORDING_ROW rec= room= publisher=name%23discrim started_ms= ended_ms= size= state= [sess=]` | listing | `sess=0` = standalone |
| `CLIP clip= rec= state=minted\|deleted` | broadcast | HTTP upload/delete side effect |
| `SEARCHED count=N` + `SEARCH_ROW msg= room= from= ts= text=` | listing | best-first |
| `SETTINGS room= post_min= voice_min= you=` | reply **then** per-recipient broadcast | each member's copy carries their own role; OK precedes the relay |
| `ROOM_ROLE room= user= role=` | broadcast | change notice |
| `ROOM_ROLES count=N` + `ROOM_ROLE_ROW user= name= role=` | listing | — |
| `SESSION_STARTED sess= room= recorded=` / `SESSION_STOPPED sess= room=` | direct reply | precede the fire-and-forget relays |
| `SESSION sess= room= state=started\|stopped` | broadcast | whole-room notice |
| `SESSIONS count=N` + `SESSION_ROW sess= room= started_ms= ended_ms= recordings= state=` | listing | — |
| `INVITES count=N` + `INVITE token= room= max_uses= uses= expires_ms= [revoked=]` | listing | invites are stored plaintext (sessions/bots are hashed) |
| `BOTS count=N` + `BOT_ROW id= name= room= created_ms= revoked=` | listing | never carries tokens |
| `BOT id= name= discrim= room= token=bot_…` | reply to BOT_MINT | token shown once |
| `WATCH rec= pos= state= by= at=` / `WATCH_TAKEN by= at=` / `WATCH_STOP rec=` | broadcast | watch-together |
| `HOME room= node=<url>` | direct reply to JOIN | cluster mode only (clustering_20260930): the room is owned by another node — the client relocates its whole connection to `node` (http(s) → ws(s), `/ws` appended), re-running JOIN + AUTH with the same identity. NO join happens on this node (the socket stays usable but unjoined). `node=` rides raw (the client uses it verbatim); single-node deployments never emit it |
| `KICKED room= user= by=` | broadcast | moderation kick/ban notice (sender included; the target receives it before its socket is torn down). `user=` is an account id, or a room-member name for anonymous kicks |
| `BANS count=N` + `BAN_ROW user= [reason=] [expires_ms=] [created_by=]` | listing | active bans, newest first; expired rows excluded lazily; optional fields omitted when unset (INVITE precedent) |
| `MSGDEL msg=` | broadcast | message tombstoned (text cleared in history replay) |
| `MSGEDITED msg= user= name= text= edited_ms=` | broadcast | an edit landed (message-editing_20261005): author + server-stamped time on every copy, the sender included — stateless clients converge |
| `TYPING room= user= name=` | broadcast | ephemeral composition signal (typing-indicators_20261005): live only — never stored, never replayed; `user=` rides claimed accounts only; sender's own copy included, clients ignore self |
| `ROLE user= role=` | direct reply to ROLE_SET | the granted role (CLAIMED/INVITE precedent — no OK) |

## Media envelopes

Binary frame layout:

```
[u8 sid][u8 mediaType][QOVP packet — untouched]
```

The QOVP header is the 20-byte big-endian v2 header from the QOV-S
streaming spec (see the [QOV documentation](https://github.com/rebizu/qov-sp)):
magic `QOVP`, packet type, seq, frame id, fragment id/count, payload size.
The SFU routes on sid + fragment metadata only; clients reassemble via
`QovStreamReceiver` (audio batches split by `[u16 BE length]` bodies).
Receive flags on audio chunks select the decoder: OPUS (WebCodecs) vs
flags `0` (QOA, pure-TS `QoaDecoder`).

## HTTP surface (no WebSocket verbs)

- `GET /auth/methods` — always mapped; `{"providers":[]}` when OIDC off.
- `GET /auth/oidc/login`, `GET /auth/oidc/callback` — opt-in OIDC
  handshake (302 flow; sessions carry **no room grant**).
- `GET/HEAD /recordings/{id}?token=ses_…` — range-served recording bytes
  (room membership required). Note: HEAD is mapped explicitly.
- `POST/GET /recordings/{id}/clips`, `DELETE /clips/{id}` — browser-cut
  clip blobs (opaque bytes + self-reported `duration_ms`).
- `GET /clips/{share}/bytes` and `/meta` — public share pages
  (`/c/<id>`); the 8-char Crockford share id is the key, no session.
- `POST /rooms/{room}/uploads?token=&filename=&content_type=` —
  chat-uploads_20261005: member-gated opaque blobs (client-declared
  filename/content type stored verbatim, never sniffed; `Upload:MaxBytes`
  cap 413). Reply 201 `{shareId, name, size, path}`.
- `GET /u/{share}/{tail}` — sessionless range-served bytes; the
  unguessable share id IS the key, the tail is opaque. 404 unknown/deleted.
- `DELETE /uploads/{share}?token=` — uploader or account admin; the
  message that carried the link keeps a dead link. Sharing = a normal MSG
  whose text carries `/u/{share}/{name}` (inline-embeds client-side).
- `POST/GET/DELETE /bots?token=<admin ses_>` — bot admin surface.
- `/edits` CRUD — clip-editor EDLs (pure JSON metadata, ≤ 64 KiB,
  stored verbatim).

## Federation surface (federation-client_20260928)

Two deployments are "linked" at invite granularity: the admin mints the
contract (an invite), the user holds the edge (a session). There is **no
server-to-server protocol**.

- `GET /.well-known/qord.json` — always mapped; `{"server":"qord","name":…}`
  plus optional `description` / `icon` (config `Server:Name` /
  `Server:Description` / `Server:Icon`, default name `qord`). Foreign qord
  pages fetch it to show who they are joining.
- `GET /join/<token>` — static deep-link page (no auth, any token shape):
  renders the server identity and hands the invite to the web app via
  `/?join=<token>`; the login screen prefills it. Validation happens on
  CLAIM/AUTH, never on the page.
- **Wildcard CORS** (`Access-Control-Allow-Origin: *` + 204 preflights) is
  scoped to the token-bearing API paths — the manifest, `/auth/methods`,
  the OIDC login/callback, `/recordings`, `/clips`, `/edits`, `/bots` — so
  any qord page may call any deployment. Consistent with the bearer-token
  model: auth rides the request itself, there are no cookies or ambient
  credentials to leak. Static shells (`/c/<id>`, `/edit/<id>`), the web
  dist and `/ws` stay outside the scope.
- **OIDC popup mode**: `GET /auth/oidc/login?opener=<origin>` binds a strict
  http(s) origin into the in-memory handshake state (anything with a path,
  query, fragment or non-http scheme is a 400). The callback redirects to
  `complete.html#session=…&popup=1&opener=…`; the consent page requires an
  explicit click and `postMessage`s the session to the opener with the
  exact origin as `targetOrigin` — never `*`, never auto-stored. The home
  page accepts only well-formed handoffs from the exact origin it waits on.
- The client invariant: a token for origin X is only ever sent to X. All
  per-origin client state lives under `qord.<origin>.*`; the one-time
  migration moves the legacy `qord.session` under its issuing origin on
  first boot.

## Moderation verbs (moderation-core_20260929)

- `ROLE_SET user= role=` — **owner-only** role grant (`admin|moderator|
  member`; owner is bootstrap, bots are minted); replies `ROLE user= role=`.
  Self-change ERR; the account-level `moderator` role admits moderation
  verbs but never the admin-only set.
- `KICK room= user=` — effective room moderation admin (account role folds
  up; room_roles `admin` counts; per-room `moderator` does not). Removes
  room membership, closes the target's room session; `OK` first, then the
  `KICKED` relay. Anonymous members are kickable by room-name.
- `BAN room= user= [expires_ms=] [reason=]` / `UNBAN room= user=` /
  `BANLIST room=` — account-scoped (anonymous can't be banned — documented
  limit; entry control for them stays invites). Enforced at AUTH, the
  invite-AUTH-with-attached-identity (mint-then-claim catch) and CLAIM
  post-mint; `ERR reason=banned from this room`. Timed bans expire lazily.
  BANLIST is moderation-gated.
- `MUTE room= user= [expires_ms=]` / `UNMUTE room= user=` — voice mute,
  same store; enforced at audio PUBLISH and audio-sid SUBSCRIBE (the
  voice_min seam); a live audio publish is torn down server-side
  (UNPUBLISHED relay).
- `MSGDEL msg=` — author or moderator; tombstones the message (FTS delete
  trigger keeps search honest).
- `TYPING room=` — composition signal (typing-indicators_20261005):
  chat-eligibility gate (joined, anonymous-but-authed members may
  announce, bots refused); ≈1 relay per 2s per session — over-bucket
  replies `OK` and relays NOTHING (the bucket bounds spam without
  erroring typers). Nothing stored, nothing replayed, no HTTP surface.
- `MSGEDIT room= msg= text=` — **author-only** (the deliberate MSGDEL
  asymmetry: moderators may delete others' messages, NOBODY edits them),
  claimed accounts only, bots refused, tombstones refuse, `room=` must
  match the joined room, `text=` non-empty and ≤ 4000 plain chars.
  Replies direct `OK` then broadcasts `MSGEDITED`. Slowmode is NOT
  consulted (an edit is not a post). The AFTER UPDATE OF text trigger
  reindexes FTS (message-editing_20261005).


## Channel lifecycle (channel-lifecycle_20260929)

Channels are explicit registry rows keyed by **name** (the wire identity
everywhere — messages, members, recordings, settings). `kind` is advisory
`text|voice` (no enforcement). There is **no hard delete** — archive only.
Fresh servers bootstrap `general` (text) + `Lounge` (voice); the storage
migration backfills a channel per room that already has data.

| Direction | Line | Meaning |
|---|---|---|
| C→S | `CHANNELS` | list channels. Authenticated (joined NOT required — the sidebar lists before joining). Members see active channels; admins also see `archived=1` rows. |
| S→C | `CHANNELS count=N` + `CHANNEL_ROW name= kind= [topic=] pos= catpos= [category=] archived=0|1` | listing rows; `catpos` is the category position (-1 uncategorized) so clients can order groups; topic/category omitted when unset |
| C→S | `CHANNEL_CREATE name= kind= [topic=] [category=]` | admin (account owner/admin; NOT room-admin; bots refused). category by NAME. |
| C→S | `CHANNEL_UPDATE name= [new_name=] [topic=] [kind=] [pos=] [category=]` | admin. `new_name=` renames — the cascade moves every name-keyed table (messages, members, settings, roles, mod actions, recordings, clips, bots, edits, invites, tokens) plus the live room in one transaction. `topic=` (empty) clears; `category=` (empty) uncategorizes; omitted = keep. |
| C→S | `CHANNEL_ARCHIVE name=` / `CHANNEL_UNARCHIVE name=` | admin. Archive kicks live members in place (socket + standing membership survive; LEFT relay); unarchive restores. |
| C→S | `CATEGORY_CREATE name=` / `CATEGORY_UPDATE name= [new_name=] [pos=]` / `CATEGORY_DELETE name=` | admin. Deleting a category uncategorizes its channels. Clients re-run `CHANNELS` after category ops (no broadcast). |
| S→C | `CHANNEL name= kind= [topic=] pos= catpos= [category=] archived=0|1` | full-row broadcast after every channel mutation, sent to ALL joined sessions server-wide (channel mutations concern the registry, not one room). Stateless clients upsert. |
| C→S | `LEAVE` | leave the current room in place: OK, then the normal LEFT relay. Standing membership untouched; the connection may `JOIN` another channel without reconnecting. |

Join discipline: `JOIN` of an unknown channel → `ERR "no such channel"`;
archived → `ERR "channel archived"`. `INVITE_MINT room=` requires the
channel to exist (`ERR "no such channel"` — invites reference channels by
name and a mint for a missing channel is a dead link).

## Change discipline

- Additive optional `k=v` fields are the safe change shape (`sess=` on
  `RECORDING_ROW`, `bot=1` on `JOINED` followed this rule).
- New verbs or changed framing → update `packages/protocol`,
  `server/Qord.Sfu/Protocol`, and `tools/golden/control-transcript.json`
  in one commit; both sides' transcript tests enforce it.
- Relay ordering gotchas to preserve: OK-first before per-recipient
  SETTINGS relays; `SESSION_STARTED` before session relays; `RECORDING
  stopped` before `UNPUBLISHED` on disconnect.
