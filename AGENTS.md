# AGENTS.md — qord

Guidance for AI coding agents (and humans) working in this repo. Written and
maintained as the project grows — M0 foundation edition.

## What this is

**qord**: self-hostable Discord-alternative community chat with voice/video,
built on the QOV format family and a QOV-S SFU server. Positioning: "Discord for
bad internet". The founding document is `handoff.md` — read it before anything
else; it is the authority for architecture decisions (§1 stack, §2 SFU design,
§5 milestones/gates, §6 reuse map, §7 risks).

Key product decisions already made: name = qord, auth = invite/room **tokens
only** (no SMTP), fresh repo (`qov-sp` stays the format home upstream), mobile =
later, v1 = **2 simulcast rungs**, v1 carrier = WebSocket only, server =
C# **net10.0** (owner decision 2026-09-21; handoff originally said .NET 8).

## Layout

```
packages/qov/       QOV TS machinery, extracted verbatim from qov-sp src/
                    (qov-types, qov-encoder, qov-decoder, qov-streaming,
                    qov-streaming-decoder, qov-adaptation, qoa, dct, dct-decode,
                    motion, exp-golomb, range-coder, color-utils, lz4)
packages/protocol/  client-side SFU control layer: text-line verbs, sid framing
apps/web/           Svelte 5 + Vite client
apps/native/        Electron shell (loads apps/web dist)
server/             C# .NET SFU: Qord.Sfu + Qord.Sfu.Tests (xUnit)
tools/              loss simulator, load generator, TS selftests
conductor/          spec-driven development artifacts (tracks, plan, workflow)
```

## Commands

```bash
pnpm install                  # workspace deps
npm run selftest              # QOV-S machinery selftest — the executable spec
                              # of the media path; MUST stay green
pnpm -r build                 # build all TS workspace packages
dotnet test server/Qord.slnx  # C# xUnit suites (.slnx = .NET 10 solution format)
pnpm --filter @qord/web dev   # web dev server (proxies /ws to the SFU)
```

Running the whole thing locally (what the M0 gate did):

```bash
pnpm --filter @qord/web build
cp -r apps/web/dist/. server/Qord.Sfu/bin/Debug/net10.0/webdist/
cd server/Qord.Sfu && dotnet run   # serves the web client + /ws, prints invite token
```

M0 behavior notes: the member list updates only from JOINED/LEFT broadcasts
(late joiners don't backfill presence — that arrives with M1 presence work);
chat history (last 50) replays to a session right after AUTH.

pnpm is provisioned via corepack (`corepack enable --install-directory
~/.local/bin pnpm`); node ≥ 20, .NET SDK 10.

## Non-negotiables (these are gates, not preferences)

1. **`npm run selftest` stays green.** It is the executable spec of the QOV-S
   streaming machinery (handoff §1: "the TS selftest remains the executable
   spec of the media path").
2. **Milestones are cut-lines: features slide, quality gates don't** (handoff §7).
3. **The SFU never parses media payloads** — envelope-only: 20-byte QOVP header
   for routing, text control lines for control. Payloads are copied, never
   opened. Keyframe announcements arrive as control lines (`KEYFRAME frame_id=N`),
   not from payload inspection.
4. **Protocol contract lives twice** (TS `packages/protocol`, C# `server/`).
   Drift is caught by golden control-line transcript tests — when you change a
   verb or framing, change both sides plus the fixture in the same commit.
   `docs/PROTOCOL.md` is the human-readable reference; keep it in the same
   commit when verbs change.
5. **Extracted `packages/qov` code stays verbatim** relative to qov-sp unless a
   gate forces a change; qov-sp is the conformance source of truth (handoff §6).

## Conventions

- Conventional Commits (`feat`, `fix`, `test`, `docs`, `chore`, `refactor`) with
  scope, e.g. `feat(sfu): add room registry`.
- TypeScript: strict, ES2020, `moduleResolution: bundler`, no-emit typechecking;
  media-path modules stay framework-free (no Svelte imports in packages/*).
- C#: follow `conductor/code_styleguides/csharp.md`; xUnit tests mirror the
  qov-sp `QovLibrary.Tests` harness style (real-socket loopback where practical).
- Work is planned and tracked in `conductor/` (tracks → plan.md tasks with TDD
  phases); see `conductor/workflow.md` for the task lifecycle.

## Environment notes

- Linux dev box; node 24, pnpm 12 (corepack shim in ~/.local/bin), .NET SDK
  10.0.112 (net10.0 target, per tech-stack decision).
- Upstream checkout: `~/_mycode/qov-sp` (format home; do not modify from here).

## M2 video notes (added after M2 implementation)

- Video control verbs: `PUBLISH <sid> video rung=1|2` (video requires rung),
  `PUBLISHED/UNPUBLISHED ... rung=`, `PUBS` (name:sid:media[:rung] entries),
  `CONFIG sid= data=<base64>` (QOV file header, QOV-S §2.1), `REPORT sid=
  loss= rtt= buf=` (merged worst-loss/max-rtt/min-buf, relayed ≤1/500 ms),
  `KEYFRAME sid= frame_id=` (publisher announcements, relayed to that sid's
  subscribers), `KEYFRAMEREQ sid=` (≤1/s per requester token bucket).
- Dual-rung simulcast = two sids per video publisher (native + 160×120),
  each with its own QovStreamSender. Camera capture is capped at
  320×240 @ ~15 fps — the JS QOV encoder at 30 fps dual-rung crashes tabs.
  (Superseded by the WASM path — see the wasm-encoder notes below.)
- The sender encode loop is timer-driven, NOT rAF: background tabs pause
  rAF and would silently stop the stream for everyone else.
- `QovStreamingDecoder` on a live stream: feed chunks into a growing buffer,
  call `extendIndex()` before checking `frameCount` (it never grows on its
  own), and init from the CONFIG header bytes.
- Missing k=v args on control lines are ERRs, never session-aborts
  (RequireArg); malformed-line regression covered in VideoControlLoopbackTests.

## Identity & auth notes (added after Users & Invites implementation)

- Auth v1 stays tokens-only (handoff §8.2): invite/room tokens grant room
  access. `CLAIM invite= name= room= [discrim=]` exchanges a token for an
  account (`name#1234`, discriminator auto-assigned, rerollable pre-burn)
  plus a `ses_` session token. The startup **bootstrap** token (printed once
  on a fresh DB) claims the owner account instead; `ses_`/`boot_` tokens are
  stored SHA-256-hashed, invites plaintext.
- `AUTH <token>` is multi-token and order-free: `ses_` = identity + requires
  standing room membership; `inv_`/legacy `tok_` = membership grant (burns a
  use, attributed to the resolved account when one exists). A session auth
  refused for missing membership KEEPS the identity so the follow-up invite
  AUTH attaches it (never silently anonymous).
- Anonymous legacy flow unchanged: `JOIN room name=x` + `AUTH tok_` → bare
  `OK`, no `IDENT`; such senders stay unattributed in history
  (`sender_uid = 0`).
- `INVITE_MINT room= uses= [expires_ms=]`, `INVITE_LIST`, `INVITE_REVOKE
  token=` are owner/admin only (members get ERR, never a session abort);
  `SESSION_REVOKE token=` needs no auth — possession of the token revokes it
  (logout revokes server-side). Storage conflicts (`SqliteException`, e.g.
  the UNIQUE claim race) are ERRs, never session aborts;
  replies `CLAIMED`/`IDENT`/`INVITES`/`INVITE`. Wire grammar pinned by the
  golden transcript (`tools/golden/control-transcript.json`) executed by
  BOTH @qord/protocol and Qord.Sfu.Tests — change both sides + fixture in
  one commit.
- Identity rides existing events additively: `JOINED`/`LEFT`/`MSG` carry
  `user=` (+`discrim=` on JOINED) only for claimed accounts.
- SQLite (QordDb): `users` (UNIQUE name+discrim), `sessions` (hashed),
  `invites` (max_uses<0 = unlimited legacy), `bootstrap` (singleton), plus
  `room_members` (invite-consumed standing membership). Pre-identity DBs
  migrate in place (tokens → unlimited invites; messages += sender_uid).
- Client: `AuthFlow` (@qord/protocol, injected store/socket factory — node
  testable) drives CLAIM; the session lives in localStorage `qord.session`
  and the login screen auto-resumes; logout clears it (leave keeps it).

## OIDC sign-in notes (added after Google Signup implementation)

- `Auth:Oidc` config (appsettings.json or `Auth__Oidc__*` env vars):
  `Enabled` (default **false**), `Issuer`, `ClientId`, `ClientSecret`,
  `Label` (default = issuer host). Off-unless-valid binding: missing/
  invalid config logs a warning and the provider stays off — the server
  starts regardless. ClientSecret never leaves the server process.
- Generic discovery-based relying party; RS256 id_token validation is
  hand-rolled (signature vs per-callback JWKS fetch, iss/aud/exp/nonce) —
  no new NuGet deps. `state`+`nonce` on every handshake (in-memory pending
  map, 10-min single-use; restart invalidates in-flight logins).
  `redirect_uri` derives from the request Host header — tunnels/proxies
  must preserve Host.
- HTTP surface (no WS verbs changed, golden transcript untouched):
  `GET /auth/methods` always mapped (`{"providers":[]}` when off),
  `GET /auth/oidc/login` (302 → IdP), `GET /auth/oidc/callback`
  (302 `/auth/oidc/complete.html#session=ses_…`; handshake failures are
  400/502 text, never crashes). OIDC sessions carry **no room grant** —
  the unchanged multi-token AUTH flow still gates rooms via invites.
- Account resolution: known `(provider, provider_uid)` → sign in; verified
  email matching a user → link; else member account (display name trimmed/
  capped at CLAIM's 32 chars, fallback email local-part then "user").
  Unverified emails never link, never match, never stored on the account.
  New `identities` table, UNIQUE (provider, provider_uid); UNIQUE races
  surface as SqliteException → treated as already-linked (track-1
  storage-conflict rule).
- Client: framework-free `parseAuthMethods`/`fetchAuthMethods`/
  `captureCallbackSession` in @qord/protocol (node-tested, injected
  fetch/store); Login.svelte renders "sign in with {label}" only for
  advertised providers (off ⇒ UI unchanged);
  `apps/web/public/auth/oidc/complete.html` stores the fragment session
  under `qord.session` and `location.replace('/')`; Vite dev proxy
  forwards `/auth` alongside `/ws`.
- Real-Google setup + owner-run live checklist: README.md.

## Recording & VOD notes (added after M4 implementation)

- Envelope-only preserved: the recorder reassembles QOV-S fragments from the
  20-byte QOVP header fields only (`QovChunkReassembler` mirrors the
  reliable-carrier subset of the client `QovStreamReceiver` — fragment
  payloads concatenated in FragmentId order, audio-batch bodies split by
  [u16 BE length]); payloads are written byte-for-byte, never parsed.
  Keepalive/FEC/frame-id-0 packets are ignored.
- File layout: `[CONFIG header (24 or 32 bytes, QOV v3 = 32!)][reassembled
  chunk stream][END = FF 00 00×8]`. The CONFIG control line carries the file
  header (captured per room+sid, owner-scoped); duration derives from chunk
  timestamps (µs). Flat files under `QORD_RECORDINGS`, metadata rows in the
  shared db (`recordings` table).
- Wire grammar (golden fixture, both sides, one commit): client verbs
  `RECORD_START sid=` / `RECORD_STOP sid=` (admin-gated, k=v like
  CONFIG/KEYFRAME) and `RECORDINGS room=` (member-gated listing);
  broadcasts `RECORDING rec= sid= state=started|stopped` relay to the whole
  room (sender included, PUBLISH pattern); listing replies
  `RECORDINGS count=N` + `RECORDING_ROW rec= room= publisher=<name%23discrim>
  started_ms= ended_ms= size= state=`. Listing rows use their own verb so a
  stateless parser can tell them from the broadcast (INVITES/INVITE
  precedent). Auto-finalize on UNPUBLISH (stopped relay precedes
  UNPUBLISHED) and on disconnect. Anonymous publishers are refused
  (attribution needs an account).
- Serving: `GET/HEAD /recordings/{id}?token=ses_…` — session must be a
  member of the recording's room (403), unknown 404; range processing
  (206) drives the replay decoder. MapMethods for GET+HEAD (minimal APIs do
  NOT map HEAD from MapGet — found live).
- Caps: `Recording:MaxConcurrent` (default 2, ERR on RECORD_START),
  `MaxFileBytes` (default 1 GiB, finalizes mid-stream), `RetentionDays`
  (default 0 = keep forever; hourly PeriodicTimer sweep, Program.cs only —
  never in tests).
- Startup self-heal: a hard kill leaves rows in state 'recording';
  `RecordingManager.RecoverOrphans` (Program.cs, pre-host) finalizes them
  at boot — END chunk appended when the file survived, real size recorded,
  live set never touched. Crash harness: `tools/gate/m4_crash.ts`
  (record → SIGKILL → restart → decode).
- Client: framework-free `HttpRangeDataSource` (HEAD sizing with a
  `bytes=0-0` GET fallback reading Content-Range; MUST bind native fetch —
  a bare fetch reference on a class field throws "Illegal invocation" in
  browsers), `RecordingListCollector` (count + rows), `clipByteRange`
  (keyframe-aligned; returns headerSize because v3 headers are 32 bytes —
  the clip file is `[0,headerSize)` + `[from,to)`). Player: range source →
  `QovStreamingDecoder` (`getFileStats()` gives chunks/duration for the
  timeline and clips; canvas dims come from the decoder header — QovFrame
  carries pixels only).
- Self-host: `deploy/` (Dockerfile multi-stage single-file + web dist,
  compose with `./data` volume + `Recording__*`/`Auth__Oidc__*` env,
  Caddyfile TLS variant). Runtime image needs **libicu72** (self-contained
  .NET segfaults in CultureInfo without it) and the workspace copy needs
  the root `tsconfig.base.json`. Gate tool: `tools/gate/m4_record.ts`
  (node publisher + owner recorder, 19 checks: record → serve → decode →
  scrub → clip).

## Clips & live-tail notes (added after vod-completion_20260923)

- Clips are **opaque client-cut blobs** (envelope-only preserved): the
  browser sends `clipByteRange` bytes; the server only ever
  `File.WriteAllBytes` / `Results.File` them. `duration_ms` is
  self-reported by the cutting client — the server cannot parse
  timestamps and must never try.
- Surface: `POST /recordings/{id}/clips?token=&duration_ms=` (member of
  the recording's room; 413 over `Clip:MaxBytes` default 64 MiB — the
  endpoint reads at most one byte past the cap), `GET
  /recordings/{id}/clips` (member listing, uploader `name#discrim` via
  users join), `DELETE /clips/{id}` (uploader or account admin/owner —
  roles are account-level, there is no per-room admin), `GET
  /clips/{share}/bytes` (NO session — the share id is the key, range
  served) and `/clips/{share}/meta` (room/date/size/duration,
  deliberately no identities). `Clip:RetentionDays` 0 = forever,
  hourly sweep.
- Share ids: 8-char Crockford base32 (no I/L/O/U), 40 crypto bits,
  UNIQUE with mint-retry — the file name carries the id so a retry
  never leaves debris. Deleting a clip 404s its `/c/<id>` page.
- Wire: `CLIP clip=<id> rec=<rec> state=minted|deleted` broadcast to the
  room on HTTP upload/delete (RECORDING pattern; golden fixture both
  sides). It is the only WS addition — everything else is HTTP.
- Live-tail overlay polls the file length ~1s and `extendIndex()`s; it
  depends on recording writes being **write-through** (header flushed at
  Start, `Flush()` per chunk) — FileStream buffering used to hide bytes
  until finalize, which made live files read 0 bytes.
- A publisher **hard-disconnect now relays `RECORDING stopped`** to the
  room (HandleDisconnect returns the finalized rows; the session
  broadcasts before leaving). Panels/overlays hang on this event.
- Static assets must NOT live under `/clips/*`: the `DELETE
  /clips/{clipId:long}` route's 405 fallback shadows them (Allow:
  DELETE). The player bundle lives at dist root `/clips-player.js`,
  page at `public/clips/player.html` served by the `/c/{share}`
  endpoint (absolute `/clips-player.js` src — relative paths break
  under `/c/<id>`). Rebuild the bundle with `npm run build:clips-player`
  after touching tools/clips-player or packages it embeds.

## Message search notes (added after message-search_20260923)

- `messages_fts` is an **external-content FTS5** table over
  `messages(text)` (text stored once), kept in sync by an AFTER INSERT
  trigger — never write chat rows without the schema open. The schema's
  idempotent `INSERT INTO messages_fts(messages_fts) VALUES('rebuild')`
  backfills pre-index history on every open (cheap at self-host scale).
- `SEARCH room= q= [limit=]` is gated like chat: authenticated session,
  must equal the joined room (anonymous-but-authed guests can search —
  they can already chat there). Replies: `SEARCHED count=N` + best-first
  `SEARCH_ROW msg= room= from= ts= text=` (own verbs, RECORDINGS
  precedent; golden fixture both sides).
- FTS5 failure surface is wider than syntax: hyphenated barewords
  ("release-v2") parse as column filters and error with "no such column"
  (code 1, no 'fts5' marker). SqliteChatStore.SearchAsync falls back to
  a whole-quoted-phrase MATCH on ANY first-attempt SqliteException; a
  genuine DB fault fails the retry too. User double-quotes are escaped
  before MATCH.
- Vite does **not** typecheck apps/web — a missing import compiles clean
  and only fails at runtime. Run the live pass before believing a build.

## Honest adaptation notes (added after honest-adaptation_20260923)

- Re-`SUBSCRIBE sid= rung=` on an already-subscribed sid **updates the
  recorded rung in place** (Publication.AddSubscriber is an upsert) —
  the manual rung override is one verb. Subscribed events re-fire
  (viewers-count refresh, harmless).
- Override decision logic lives in @qord/voice `RungOverride`
  (node-tested: pin suppresses adaptRung, auto resumes, per-tile
  independent, honest badge text); VideoReceiver composes it — same seam
  split as RungPicker/KeyframeGate. `subscribe()` sends the tile's mode,
  not a hard-coded auto; report-tick adaptation is skipped for pinned
  tiles.
- Badge vocabulary: `pinned native` / `pinned 160×120` (manual),
  `low bw — 160×120` (auto-adapted to the low rung), '' (nothing to
  say). VoicePanel machinery adds the suppression ratio
  (chunksSuppressed ÷ all windows); the loss-drop counter predates.
- The visual tile pass (pin a tile, force loss, watch badges) needs a
  real camera/mic — owner-run, same as the M2 HUD check.

## Per-channel permissions notes (added after channel-permissions_20260923)

- `room_settings(room, post_min, voice_min)` + `room_roles(room, user_id,
  role)` — thresholds default 'member' (rooms are open until gated);
  role 'member' in room_roles means NO row (implicit default, not a
  grant). Account owner/admin fold to room admin everywhere; a per-room
  'member' entry can never demote them.
- Verbs: `SETTINGS room=` read (member-visible, carries
  `you=<effective role>` so clients self-gate the editor) — the SAME
  line shape is the change broadcast, sent PER-RECIPIENT after OK (each
  member's copy carries their own role; OK-first because RoomRelay is
  fire-and-forget and relay-then-OK races). `SETTINGS_SET room= post=
  voice=` and `ROOM_ROLE room= user= role=` are effective-room-admin
  gated; `ROOM_ROLES room=` lists grants with names.
- Enforcement points: MSG (post_min), audio PUBLISH + audio-sid
  SUBSCRIBE (voice_min). Anonymous sessions sit at the member floor.
- Vite does not typecheck: composition wiring bugs (a store never passed
  in Program.cs) compile clean and only surface live — always verify
  enforcement with a real socket after wiring changes.

## Clip editor notes (added after clip-editor_20260924)

- Edits are **pure JSON metadata** (`edits` table, `/edits` CRUD): the
  server parse-checks the body (≤ 64 KiB) and stores it verbatim — it
  never interprets media semantics inside an EDL (envelope-only, clips
  `duration_ms` precedent). Membership gates create/list/read; save/
  delete need the owning user or an account admin. **Missing-param 400
  precedes the 403 membership check** (params first, /bots convention).
- `@qord/editor` (framework-free, node-tested): EDL validation (lane
  bounds, trim sanity, probed source-duration bounds, same-lane overlap
  rejection — v1 forbids overlap, arrange instead), timeline math
  (`segmentsActiveAt`/`segmentAt`/`clampSegmentToSource`), and the
  playback pair: `EditPlaybackClock` (wall-clock playhead, end-stop) +
  `EditPlaybackDirector` (segment create/dispose keyed by
  lane:source:start:trim; seek maps timeline → source position). Browser
  players inject via one factory.
- Editor page (`/edit/<id>`, static shell + `/editor.js` iife at dist
  root — keep bundles OUT of `/edit/*`, the /c shadowing trap's cousin):
  source catalog over a room WS (RECORDINGS + SESSIONS listings),
  per-source probe through the range decoder — **the header's
  audioChannels field is the video/audio lane discriminator**; audio
  files pre-decode chunk-by-chunk (WebCodecs opus + pure-TS QoaDecoder,
  receiver's flags branch) into one whole-trim AudioBuffer per segment
  mixed through WebAudio; video lanes composite (lane 0 full-frame,
  deeper PiP right-anchored). Recordings panel: "new edit" + per-row
  "edit" seeds a 10-min trim that auto-heals to the probed duration.
- **getFileStats().duration is already µs** — the m4 clip flow consumes
  it as ms (clipByteRange), so check units per call site before
  rescaling. Known quirk: a recording's duration comes from chunk
  timestamps; the bot's are stream-uptime, so its audio recordings
  report inflated durations (PCM playback is still correct — chunks are
  concatenated in file order).
- The perms-track composition lesson bit AGAIN: SfuHost passed the edits
  store (all xUnit green) while Program.cs silently didn't — the live
  app 404'd /edits. Any new store needs BOTH compositions checked.

## Bot API notes (added after bot-api_20260924)

- `bots` table (user_id → users role `bot`, room, token_hash UNIQUE,
  revoked) + `SqliteBotStore` (Mint/Resolve/List/Revoke). **Bot ids are the
  ACCOUNT id everywhere** — BOT reply, BOT_ROW, BOT_REVOKE, HTTP — the same
  id JOINED/MSG/IDENT carry; revocation is `UPDATE bots … WHERE user_id=@id`
  and never deletes the account row. A first draft leaked the bots-table
  AUTOINCREMENT id into listings while the mint reply carried the users id —
  two namespaces broke revoke; keep one.
- AUTH is now three-token: `ses_` (identity + membership), `bot_` (resolve →
  attach → membership gate → OK + IDENT role=bot), invite/legacy. The bot
  path shares `AnnounceIdentityCorrection` with the session path — bots JOIN
  nameless ("anon" placeholder), so the placeholder→account correction is
  what announces `JOINED name=… bot=1`; without it rooms never learn the
  flag. Omitting the correction on a second AUTH path is the trap the OIDC
  track already documented once.
- Voice-only enforcement lives in the dispatch (`RequireNotBot`): video
  PUBLISH, second audio PUBLISH (`Room.HasAudioPublication`), MSG, SEARCH,
  RECORD_START → ERR "bots are voice-only", never session aborts. The
  RECORD_START bot check precedes the `_recordings` deref (hosts without a
  RecordingManager). Admin verbs refuse via RequireAdmin (bot ≠ admin).
- Wire (golden fixture both sides, one commit): `BOT_MINT name= room=` →
  `BOT id= name= discrim= room= token=` (token ONCE), `BOT_LIST` →
  `BOTS count=` + `BOT_ROW id= name= room= created_ms= revoked=`,
  `BOT_REVOKE id=` → OK. `JOINED` gained additive `bot=1` (only with
  `user=`). HTTP: POST/GET/DELETE `/bots?token=<admin ses_>` — 403
  non-admin, POST 201 carries the token, GET never does, DELETE 404
  unknown/dead.
- Example bot (`tools/bots/example.ts` → esbuild → `.cjs`): synth chord →
  `QovEncoder.encodeAudio` (**QOA**, flags=0 — node has no WebCodecs opus)
  → `QovStreamSender` (flush per frame) → envelopes; `--gate <inv>`
  subscribes a listener and counts envelopes (exit-code gate). The browser
  receiver branches on the AUDIO flags byte: OPUS → WebCodecs, 0 → pure-TS
  `QoaDecoder` → direct buffer scheduling (`scheduleSamples`). QOA
  round-trip symmetry checked in node (1600 samples, max err 0.0034).
- Voice-panel participant rendering (`name [bot]` + audio actually playing
  through AudioContext) needs a real mic to join voice — owner-run, like
  the M2 HUD pass. The member-list `[bot]` tag and the envelope-counting
  gate are the agent-verifiable halves.

## Native GA notes (added after native-ga implementation)

- Packaging = electron-builder 26 (`apps/native/electron-builder.yml`):
  AppImage + deb are the Linux targets (verified on the dev box); dmg/nsis
  are scaffolded for owner-run builds (`dist:mac`/`dist:win`, build ON the
  target OS). `publish: never` — no update server in v1; upgrading =
  install the newer artifact (userData survives).
- Builder gotchas (26.x): `executableName` must be set because the scoped
  `@qord/native` name can't be sanitized into paths; the `deb:` section is
  TOP-LEVEL in the yml (not under `linux:`), and deb needs
  `packageName` + `artifactName` overrides or fpm writes into a
  nonexistent `dist/@qord/` directory; `syncDesktopName: true` keeps
  WM_CLASS == the .desktop entry for taskbar icon association. Deb
  `Homepage:` is the RFC 2606 placeholder `https://qord.example` until the
  owner names a real URL.
- Icon: `tools/native-icon/gen_icon.py` (stdlib PNG writer, 4x
  supersampled) regenerates `apps/native/build/icon.png` — rerun after
  motif changes; electron-builder feeds it to all targets.
- First-run connect screen: no saved server (or an unreachable one) opens
  `connect.html`; addresses normalize (default `http://`) and probe
  `GET /auth/methods` — the always-mapped endpoint — before saving to
  `userData/qord-shell.json`. `QORD_URL`/`QORD_DEV_URL` still bypass the
  screen entirely (M3 dev behavior). Tray has "switch server…" (re-opens
  the page; non-destructive). Config logic is framework-free
  (`src/serverConfig.ts`, node-tested like @qord/protocol).
- Live gate: `tools/gate` → `pnpm run native [sfu] [--appimage
  dist/qord-0.2.0.AppImage]` drives the REAL shell over CDP (stdlib WS
  client — no new deps): first-run page, form connect, relaunch resume,
  dead-server fallback, env-override precedence. Same suite covers the
  dev tree and the packaged artifact. Note: `req.destroy()` after a WS
  upgrade kills the socket — don't "clean up" that driver's handshake.

## Recording session notes (added after recording-mixing implementation)

- "Mixing" is playback-only: the SFU still writes one envelope-only file
  per publisher sid; `recording_sessions` rows + `recordings.session_id`
  (0 = standalone) group them, and SessionPlayer.svelte sums decoded QOA
  in the browser via WebAudio. Never add server-side decode/mix.
- Wire: `SESSION_START/STOP room=` (admin-gated like RECORD_START, one
  active session per room), `SESSIONS room=` (member-visible);
  replies `SESSION_STARTED sess= room= recorded=` / `SESSION_STOPPED
  sess= room=` are DIRECT and precede the fire-and-forget relays
  (RECORDING per track, then the whole-room `SESSION sess= room= state=`
  broadcast) — remote members' copies arrive in any order. RECORDING_ROW
  gained ` sess=` at the END (additive; golden fixture both sides).
- Attach points: SESSION_START snapshots the live PUBS set; CONFIG is
  the attach moment for mid-session joiners (header just became
  recordable). Unslotted/anonymous/headerless sids are silently skipped
  — `recorded=` stays honest, and the default `Recording:MaxConcurrent`
  caps session tracks exactly like explicit ones.
- Recovery: RecoverOrphans also completes crash-stuck session rows at
  MAX(track ended_ms) — the count it returns still means tracks healed.
- Live gate: `tools/gate` → `pnpm run sessions` (needs
  `Recording__MaxConcurrent>=3` and a fresh bootstrap token). WebAudio
  plan per audio track is built from the indexed chunk timestamps
  (DTX gaps honored); it is not rebuilt during one playback — reopen the
  player to pick up tracks landed after play started.

## Inline clip notes (added after inline-clips implementation)

- Clip links in chat auto-embed: `parseClipLinks` (in @qord/clip-player)
  scans message text for `/c/<id>` paths + absolute URLs — 8-char
  Crockford grammar, occurrence order, dedup; cards render under the raw
  text. Collapsed cards fetch ONLY public /meta; bytes load on play.
- `@qord/clip-player` is the ONE player core: ClipPlayerController owns
  the meta fetch, ranged bytes, decode cursor and the 33ms timer loop
  (never rAF); surfaces (chat card, /c page) only wire DOM. The /c page
  bundle (npm run build:clips-player) aliases this package — rebuild the
  bundle after touching it. Serialize paints (the ticker skips while a
  decode is in flight) so slow decodes can't paint out of order.
- Clip file paths are stored ABSOLUTE (ClipManager GetFullPath at
  insert) — Results.File cannot resolve CWD-relative paths (500). Dev
  rows written before this fix may still 500 until retention sweeps them.

## Survival mode notes (added after survival-mode implementation)

- Survival = one global flag in the voice session (`qord.survival` in
  localStorage, remembered across reloads). Receive: SurvivalMode
  (@qord/voice) composes the per-tile RungOverride — every tile's
  effective mode is the 160×120 floor, the loss adapter is held, per-tile
  pickers render held (and setRungMode is a no-op). Send: fresh publishes
  allocate only the low rung sid; toggling mid-publish switches topology
  live (UNPUBLISH native on enable; re-PUBLISH + CONFIG +
  SimulcastRouter.forceKeyframe on disable).
- CRITICAL invariant: a rung's envelope writer must read the pipeline's
  sid at SEND time — retargetNative moves a live rung to a fresh sid, and
  a closure over the old sid silently sends video to an unpublished sid.
- Viewers survive one rung ending: UNPUBLISHED falls back to the peer's
  surviving rung on the same canvas (VideoReceiver.handlePublicationEnded)
  — the tile drops only when both rungs are gone. Don't regress this when
  touching the UNPUBLISHED path.
- Honest copy: toggle reads "survival mode", tagline "keeps video alive at
  64 kbps where other apps freeze", badges "survival 160×120" / "survival
  low" (kind-aware). The device visual pass (tiles + real send switch)
  is owner-run like the M2/M3 checks.

## Mixed recordings notes (added after mixed-recordings_20260925)

- ONE mixed sid per person: non-survival cameraOn publishes a single video
  sid whose encode loop interleaves gated Opus mic windows
  (VideoSender `combined` + `feedAudio`; VoiceSender.setSink redirects
  transmitted windows AFTER DTX/PTT gating, so suppression stays honest).
  The standalone audio sid is unpublished on cameraOn and re-allocated on
  cameraOff. Survival keeps its video-only low rung + separate audio sid
  (the topology is torn down and rebuilt — screen share keeps the old
  in-place switch).
- Honest-CONFIG rule for combined publishers: the CONFIG header must carry
  the real dims AND real audio fields (audioChannels/audioRate) — the
  editor probe classifies by the index's chunk types (`classifyMedia` in
  @qord/editor: `mixed` requires evidence of BOTH; the header alone lies),
  but players extract the audio track only when the header declares it.
- Envelope mediaType is per-packet and honest: 0 video, 1 audio (browser
  convention). The SFU never looks at it; browser receivers route on it.
- The bot mixed path publishes AUDIO (bots are voice-only) and rides Video
  packets on that sid — legal because the SFU is envelope-only (routes and
  records by sid, never opening packets). `QovStreamSender.sendChunk`
  flushes the pending audio batch before any video chunk, keeping frame
  ids ordered; `playMixed` in @qord/bot encapsulates it.
- Voice sockets authenticate multi-token, SESSION FIRST
  (SfuConnection `authTokens: [ses_, roomToken]`): the session AUTH is
  refused for missing vc membership but KEEPS the identity, so the
  room-token grant lands on the account — standing vc membership (VOD
  endpoints gate on it) and attributable publishes (the recorder refuses
  anonymous publishers). Invite-before-session leaves the grant
  unattributed and recordings unretrievable.
- Consumers classify mixed by CONTENT (chunk types in the index), never by
  the header: SessionPlayer (canvas + mixer track from one row, Opus
  decode via WebCodecs alongside QOA), ClipPlayerController (onAudio
  events as the playhead crosses indexed AUDIO chunks; createClipAudioSink
  is node-safe), WatchStage (same plan + index-based cursor so rewinds
  replay). Editor sources pre-decode audio for audio+mixed files.
- Browser recordings stamp performance.now()-based timestamps (NOT
  zero-based, unlike node senders) — clip cuts must start at the first
  keyframe's own timestamp, not 0.
- Live gates: `pnpm --filter @qord/gate mixed-record` (bot --mixed → real
  recording → standalone decode) and `pnpm --filter @qord/gate
  mixed-browser` (real headless Chrome with fake media devices → combined
  publish → record → decode → clip → editor placement; both ends of the
  track).

## Federation Phase 1 notes (added after federation-client_20260928)

- The client is now a **user agent holding N servers**: `ServerList`
  (@qord/protocol, `qord.servers` + `qord.activeOrigin` in localStorage)
  with one live connection; ALL per-origin client state flows through
  `scopedStore(store, origin)` (`qord.<origin>.*`) and sockets through
  `wsUrlFor(origin)`. The invariant — a token for X is only ever sent to X
  — is enforced by construction (scoped stores) and live-gated (cross-origin
  AUTH refusal in the federation gate). A session-less Login prop (`origin`
  vs `activeOrigin`) crashes the whole app at mount with `new URL(undefined)`
  — Vite does not typecheck props across components (bit again, 2026-09-29).
- Server side: `FederationEndpoints.cs` = `/.well-known/qord.json`
  (always mapped; `Server:Name/Description/Icon`, default `qord`) +
  `/join/{token}` static handoff page (renders identity, redirects to
  `/?join=<token>`) + `UseFederationCors` — wildcard CORS + 204 preflights
  scoped to token-bearing paths ONLY (manifest, /auth/methods, oidc
  login/callback, /recordings, /clips, /edits, /bots); static shells,
  webdist, /ws stay outside. The middleware must be registered FIRST in
  SfuApp.Build so the headers land no matter which endpoint answers.
- OIDC popup mode: `/auth/oidc/login?opener=<origin>` binds a strict
  http(s)-origin into the pending state (400 on path/query/fragment/non-http
  — it becomes a postMessage targetOrigin); callback redirects to
  `complete.html#session=…&popup=1&opener=…`; the consent page requires a
  click and posts to the EXACT opener origin; home side
  `acceptPopupMessage` rejects everything else (port differences included).
  Classic (no-opener) fragments are byte-identical to before.
- Join grammar lives twice, deliberately: `parseJoinLink` (@qord/protocol,
  URL-normalized origin) for the web, `parseJoinTarget`/`routeJoinInput`
  (apps/native, local copy — the main process loads compiled files, no
  workspace dep) for the shell. Keep the two grammars in sync when
  extending.
- Bare `qord://join/<token>` (no server in the link) loads the SAVED server
  with `?join=` — ONE join implementation (the web client's), two entry
  surfaces. `?join=` handoff: same-origin → prefill the invite field;
  foreign origin → the ForeignJoin dialog (manifest + methods in parallel).
- `HOME room= node=<url>` parses client-side and SfuConnection relocates
  (close → nodeWsUrl derivation → full JOIN+AUTH re-handshake) — RESERVED,
  no server emits it; documented in PROTOCOL.md; golden fixture lands with
  the clustering track (documented deviation from both-sides-one-commit).
- Gates: `pnpm --filter @qord/gate federation` (two real SFUs, 21 checks —
  self-contained, spawns + tears down its instances) and
  `pnpm --filter @qord/gate native <sfu> --login <inv> --join <inv>`
  (paste-join + migration proof; 19 checks). Gate-herding lessons: the
  native gate MUST sweep the debug-port process group after kills (a leaked
  shell holds the CDP port AND the single-instance lock, poisoning every
  later scenario — silently); the shell loads the server-hosted web build,
  so refresh `server/Qord.Sfu/bin/Debug/net10.0/webdist` from
  `apps/web/dist` before any native/web live gate or you test a stale
  client; a chrome error page KEEPS the target URL (isSfuPage false-passes)
  and denies localStorage — wait for document readiness before touching
  storage.

## Moderation core notes (added after moderation-core_20260929)

- Roles: account-level `moderator` sits between member and admin —
  `UserRoles.IsModerationAdmin` (owner/admin/moderator) gates the
  moderation verbs; `IsAdmin` is UNCHANGED (INVITE_MINT/SETTINGS_SET/
  RECORD_START etc. refuse moderators); `IsGrantable` = admin|moderator|
  member (owner is bootstrap, bots are minted). ROLE_SET is owner-only,
  never-self, replies `ROLE user= role=` directly. **ROLE_SET must take
  effect on LIVE sessions**: enforcement reads `CurrentRole()` (fresh from
  the store) — the session's `User` snapshot predates the grant and using
  it made the moderator's own verbs refuse until reconnect (caught by the
  live gate).
- Enforcement seams: bans at AUTH ses/bot, invite-AUTH **before burning the
  invite** when an identity is attached (the mint-then-claim catch), and
  CLAIM post-mint (formal — fresh accounts can't be banned; the account-
  scoped limit is documented). Mute at the voice_min seam (audio PUBLISH +
  audio-sid SUBSCRIBE) with server-side teardown of live audio
  (`UnpublishAllAudioAsync` — recordings finalize first, UNPUBLISHED
  relays). Enforcement reads mods lazily (expiry at lookup); the hourly
  sweep is Program.cs-only.
- Kick teardown = socket **ABORT, never CloseAsync**: the close handshake
  waits for the peer's ack which a kicked client with no outstanding
  receive never sends; the stall escaped as a non-caught exception that
  killed the MODERATOR's connection. Tests: kicked sockets read as
  WebSocketException (reset), not a clean Close frame.
- Wire: empty k=v VALUES are legal (tombstone replay sends `text=`) —
  both parsers relaxed, empty KEYS/duplicates still malformed. MSG lines
  carry additive `id=` (the MSGDEL handle) and `deleted=1` on tombstone
  replay. FTS integrity = triggers: AFTER DELETE **and AFTER UPDATE OF
  text** (the update trigger is what makes tombstones search-honest — a
  delete-only trigger misses the tombstone UPDATE).
- Recovery joins in gates/tests use the CLIENT RESUME FLOW (session AUTH
  refused → invite on the same socket) — a fresh CLAIM mints a NEW
  account, and moderation is account-scoped: the "same user returning" is
  the original id only through the resume path.
- Gate/test-herding: SfuHost opts into DOTNET_USE_POLLING_FILE_WATCHER
  (each WebApplication's config-reload watcher holds an inotify instance;
  a ~45-host suite run exhausted the 256 limit mid-run) and clears its
  SQLite connection pools on dispose; xUnit sockets that get kicked read
  WebSocketException — expect-helpers must catch and stop.

## Release-cut v0.7.0 notes (added after release-cut_20260929 Phase 2)

- **Identity announce keys on the ATTACHED IDENTITY, never the display
  name** (`AnnounceIdentityCorrection(user, previousUser, previousName)`):
  announce fires when no account was attached or the account changed. The
  old name-equality guard silenced the announce for the COMMON claimed
  flow (login socket CLAIMs, chat socket JOINs name=<account>, then AUTH
  ses_ — the join broadcast is anonymous by construction), so rosters
  keyed members `n:<name>` and ChannelSettings' roleTargets /
  MemberActions had no ids to target. Clients already handle the
  LEFT+JOINED pair (bot placeholder dance precedent); re-announces are
  idempotent upserts. Pinned by
  `IdentityLoopbackTests.SameNameSessionAuthStillAnnouncesTheAccount`.
- Session reads in app/editor code go through the ACTIVE ORIGIN's scoped
  store (`activeSessionToken()` / `qord.<origin>.session`); any direct
  `qord.session` read is a federation bug (voice attribution, editor
  probes — both caught live by the container battery).
- `tools/gate/*.cjs` bundles are GITIGNORED build artifacts — a stale one
  embeds an old protocol parser (perms_live crashed on tombstone history
  replay with the pre-empty-k=v grammar). Rebuild before live gates;
  they are not release artifacts.
- Probes/gates sharing a database must RESET global state they depend on
  (channel post thresholds, mutes): a perms probe that gates `general`
  to admins-only breaks the next probe's member posts. Battery-killer
  that looks like a moderation bug and isn't.

## Reactions notes (added after reactions_20260929)

- Wire (golden fixture both sides): `REACT/UNREACT room= msg=
  emoji=<escaped utf8>` → OK + `REACTED msg= user= name= emoji= count=N`
  / `UNREACTED … count=N` room relays carrying the POST-apply aggregate
  (stateless clients converge; the actor receives her own relay copy —
  BroadcastAsync excludes nobody). History replay appends
  `REACTIONS msg= emoji= count= names=` per (message, emoji) AFTER the
  MSG backfill. Names escape PER NAME and join with RAW commas (MEMBERS
  precedent) — a whole-value escape breaks the client split.
- Enforcement: claimed accounts only (anonymous ERR), bots voice-only
  (RequireNotBot), palette-bound server-side (`ReactionPalette` — must
  match @qord/protocol `REACTION_PALETTE` byte for byte, ❤️ includes its
  variation selector), tombstones refuse reacts, idempotent both ways
  (duplicate react / missing-pair unreact = OK, silent; relays fire on
  CHANGE only). Not slowmode-coupled: the palette bounds spam (≤6
  distinct reacts per user per message).
- Storage: `reactions` UNIQUE(message_id, user_id, emoji), INSERT OR
  IGNORE makes the race the idempotent path. The MSGDEL/hard-delete
  cascade is TRIGGERS on messages — qord never enables foreign keys, ON
  DELETE CASCADE is dead letter (FTS-trigger precedent).
- Client: @qord/protocol `ReactionState` (node-tested reducer; chips keyed
  by wire msg id; `mine` = user-id match on live lines OR the local name
  among backfill names — reload approximation, name collisions accepted;
  own live unreact drops the name locally). Chat.svelte renders via a
  version counter (plain-TS state + Svelte, no proxies).
- Gate races to remember: the fire-and-forget relay can land BEFORE the
  direct OK — wait on the event, not the ack ordering. Live gate:
  `pnpm --filter @qord/gate reactions`.

## Storage provider notes (added after storage-providers_20260929)

- Storage is **provider-pluggable**: `QORD_DB_PROVIDER` = `sqlite` (default,
  byte-identical behavior) | `postgres` | `mysql`. With a server provider,
  `QORD_DB` carries that provider's connection string (Npgsql /
  MySqlConnector); unknown providers exit rather than creating a rogue
  SQLite file. Program.cs composes ONE `IDbConnectionFactory` and calls
  `StorageFamilies.Compose(db)` — the ONLY place that names provider
  families. Never construct stores by hand in composition roots (the trap
  has now fired FOUR times: perms, edits, session reads, and here the
  SQLite family wired to a Postgres factory + RecordingManager/ClipManager
  hardcoding their stores — live-boot caught it with every suite green;
  StorageSet carries ALL family stores incl. recordings/clips, managers
  take explicit stores).
- Provider-neutral seam (`Storage/Db.cs`): stores implement interfaces and
  take `IDbConnectionFactory`; UNIQUE races surface as
  `StorageConflictException` (inner provider exception) — translated in
  the race-capable store methods (user Create, session Issue, identity
  Link, bot Mint, clip Insert). `StorageConflicts` is the ONE place that
  knows provider exception shapes (Sqlite 19 / PG 23505 / MySQL 1062);
  the WebSocket safety net catches neutral-or-provider and replies
  `ERR "conflict, try again"` without dropping the socket.
- Migrations: SQLite runs the idempotent schema blob on EVERY open (it is
  a reconciler — drop-recovery + FTS rebuild depend on it; do NOT
  version-gate it) with additive ALTERs tracked by `PRAGMA user_version`
  (column-presence skips for pre-runner dbs). Server providers reconcile
  IF-NOT-EXISTS DDL every open + a `schema_migrations` table. A failing
  migration throws — nothing is swallowed anymore.
- Search parity (ordering, not scores): SQLite FTS5 bm25 with the
  phrase-fallback; PG = `text_tsv` tsvector GENERATED column ('simple') +
  GIN + `websearch_to_tsquery` (no triggers, no fallback — tombstone
  honesty falls out); MySQL = InnoDB FULLTEXT natural-language mode
  (1–2-char words don't match by default; CJK needs ngram). Documented in
  OPERATIONS.md.
- **Dapper-on-server-providers materialization rules** (kept in
  conductor/tracks/storage-providers_20260929/notes/*.md — read before
  touching provider stores): PG folds unquoted aliases (quote every
  alias; record ctor params must equal column names exactly; ctor types
  must match reader types exactly — `sid::bigint` cast for the byte Sid;
  NULL bigint → 0 = the anonymous sentinel). MySQL preserves alias case;
  derived tables need aliases; no CREATE INDEX IF NOT EXISTS / CREATE OR
  REPLACE TRIGGER (DROP IF EXISTS + CREATE); MySqlConnector's found-rows
  default makes upsert affected-counts ambiguous (React asks first);
  MySQL AUTO_INCREMENT self-advances past explicit ids, PG sequences need
  setval (importer handles both).
- First-boot migration: `QORD_IMPORT_DB=/old/qord.db` copies all 17
  tables into an EMPTY target (ids preserved, read-only source, refuses
  non-empty). Docker compose passes QORD_DB_PROVIDER/QORD_DB/
  QORD_IMPORT_DB through; the server DB itself stays external.
- Gates honor `QORD_DB_PROVIDER` + `QORD_DB` (a FRESH database per run —
  reused dbs skip the bootstrap print and the gate times out; drop with
  PG `WITH (FORCE)` or the previous instance's sockets block the drop).
  Battery green: reactions/moderation/federation gates × postgres:16 and
  mysql:8.4 (docker), plus live SFU boots with import on both.
- Parity suites: `PostgresParityTests`/`MySqlParityTests` are env-gated
  (`QORD_TEST_PG`/`QORD_TEST_MY`, per-test databases, skip silently when
  unset). Build gates: `dotnet test` (SQLite default) + parity runs need
  docker. **Incremental builds can mask compile errors in freshly-edited
  composition code — the live boot and `--no-incremental` caught what
  three green builds hid.**

## Channel lifecycle notes (added after channel-lifecycle_20260929)

- Channels are **explicit registry rows keyed by name** (the wire identity
  everywhere; renames cascade across all twelve name-keyed tables plus the
  live room in ONE store transaction — `SqliteChannelStore.NameKeyedTables`
  is the list, shared by all three provider stores). `kind` is advisory
  text|voice (no enforcement); **archive-only** — no hard delete exists;
  the migration (sqlite user_version 6 / schema_migrations 2) backfills a
  channel per room that already has data and bootstraps general + Lounge
  (the Lounge guard checks the NAME, not table emptiness).
- Wire: `CHANNELS`/`CHANNEL_ROW` listing + `CHANNEL_*`/`CATEGORY_*` admin
  verbs + full-row `CHANNEL` broadcast to ALL joined sessions server-wide
  (registry mutations concern the server, not one room —
  `RoomRegistry.AllMembers`). `catpos` rides the row so broadcast upserts
  can be placed; `topic=` (empty) clears, `category=` (empty)
  uncategorizes; category 0 = clear in the store Update. Golden fixture
  both sides.
- **CHANNELS requires authenticated but NOT joined** (the sidebar lists
  before joining — RequireAuthenticated alone, never the joined guard).
- **Archive broadcast PRECEDES the kicks**: kicked members are already out
  of `AllMembers` and would never see the row otherwise. Kicks use
  `LeaveCurrentRoomAsync` (extracted from the disconnect finally; shared
  by LEAVE and archive kicks) — socket + standing membership survive.
- INVITE_MINT requires the channel to exist; JOIN of unknown/archived
  channels ERRs. `ResolveCategoryId` returns null (absent = keep/create
  uncategorized), 0 (empty = clear) or the id — the three-state matters.
- Client: ChannelSidebar (reducer in @qord/protocol channels.ts) +
  reconnect-based switching — a fresh SfuConnection per channel gives
  full history + presence backfill per click (documented deviation from
  the spec's LEAVE→JOIN wording; LEAVE stays wire-supported). A
  self-addressed LEFT we did not ask for = archive kick → banner.
- **Test-infrastructure rule learned here: canceling a ClientWebSocket
  ReceiveAsync ABORTS the socket** — ExpectLine helpers must issue ONE
  read spanning the remaining window and register event waiters BEFORE
  sending the request (a line burst fires all events before a later
  registration). The moderation suite's 1s-poll helper only ever worked
  because its kick tests expect socket death.
- Gate: `pnpm --filter @qord/gate channels` (honors the provider env
  passthrough — run it against Postgres/MySQL with a FRESH database).

## Moderation-completion notes (added after moderation-completion_20260930)

- **Audit seam**: `AuditedVerbs` (23 admin verbs) + a capture list in
  `HandleControlAsync` — the FIRST reply line an admin verb produces is its
  outcome (ERR prefix = refusal). Written AFTER the reply flushes (never
  delays it); audit failures are swallowed. The verb's `reason=` arg wins
  as `detail`, else the reply text. AUDIT listing is admin-only,
  newest-first, cap 200.
- **PURGE is a HARD delete** (rows gone; FTS-delete + reaction-cascade
  triggers clean the index/aggregates — no tombstones). Live clients keep
  rendering purged messages until reload (ids aren't client-known).
- **ACCOUNT_DISABLE order matters**: SetDisabled → RevokeAllFor → ACCOUNT
  reply → THEN the per-socket teardown (UnpublishAllMediaAsync +
  CloseByModerationAsync per joined socket). Sessions die WITH the disable,
  so a re-AUTH is 'invalid token' (not 'account disabled'); the
  attached-identity invite seam covers any socket that still carries
  identity. Strictly-above-target via RequireActorAboveTargetRole (owner
  untouchable, never self). A name-only anonymous flow is unattributable
  and re-enterable with an invite — the documented evasion limit (same as
  bans).
- **Channel entry policy**: allow_anonymous (DEFAULT 1) + discoverable
  (DEFAULT 0). Locked channels refuse name-only JOINs at the JOIN — nothing
  is authenticated at JOIN (AUTH rides post-JOIN), so a claimed member
  presents their session token INLINE (`JOIN room name=x token=ses_…`,
  checked against standing membership + disable flag); TS Verbs.join grew
  the optional token. Discoverable channels are the ONLY ones an
  unauthenticated connection sees in CHANNELS (browse before sign-in).
- Gates: `pnpm --filter @qord/gate moderation2` (purge count + relay,
  member refusal, disable reply + live close + dead-session reconnect +
  history-visible, AUDIT with reason detail, anon/disc broadcast +
  unauthenticated browse + anonymous join + locked refusal; honors the
  provider env passthrough). Parity batteries extended to 14/14 on
  Postgres + MySQL.
- One herding flake observed ONCE (AuthenticatedListingUnchangedByDiscovery
  count assertion under full-suite parallel load), gone across 8+ straight
  green runs — same family as the earlier kick-teardown flake. If it
  resurfaces, suspect broadcast/listing interleaving on a fresh socket, not
  the policy.

## Clustering notes (added after clustering_20260930)

- Cluster state lives in the SHARED server database: `cluster_nodes`
  (heartbeat ~5s), `room_owners` (claim + heartbeat ~5s, expiry ~20s,
  auto re-home via a freshness-predicated steal in `ClaimRoom`), and
  `registry_events` (outbox). No node-to-node messaging exists — rows ARE
  the protocol. `QORD_NODE_ID` activates; sqlite + node id is a startup
  ERR; no node id = byte-for-byte single-node on any provider.
- A room lives entirely on one node: foreign JOIN → `HOME room=
  node=<owner url>` and NO join (the socket stays usable but unjoined —
  LEAVE on it is the RequireJoined ERR). The claim is released on the
  last live leave (`ReleaseIfEmpty`); heartbeats refresh only rooms with
  live local members, and the sweep runs AFTER the refresh (order matters
  — sweep-first would eat rooms one tick old).
- The registry outbox write must be IN THE MUTATION'S TRANSACTION — every
  mutating `IChannelStore` method takes `outboxEvent`; `registry_events`
  exists on SQLite too so the pipeline is loopback-testable (single-node
  production never writes it), but `cluster_nodes`/`room_owners` are
  server-providers only. The rename CASCADE moves `room_owners` rows on
  PG/MySQL — a stranded claim under the old name would split ownership
  from the live room (the gate depends on it; SQLite skips the statement,
  it has no such table).
- Replay mirrors the single-node handlers EXACTLY: channel ops fire the
  same `BroadcastChannelRowAsync` emitter (live and replay cannot drift);
  rename moves the LIVE registry entry (`RoomRegistry.Rename` re-keys,
  members' RoomName follow); archive broadcasts THEN kicks in place;
  category ops replay as nothing (the handlers broadcast nothing). The
  origin's poller skips its own events (`by=` in the payload) — its
  handler already broadcast synchronously. `RegistrySync` starts its
  cursor at the outbox head: registry tables are shared, a booting node
  is already consistent, and live-room effects have no audience pre-join.
- **HOME mid-handshake relocation (client)**: relocation cancels the old
  handshake's waiters (they resolve with the HOME line itself) and the
  interrupted `connect()` awaits the reconnect — without this, the new
  node's replies satisfied the old waiters in shifted order and AUTH
  consumed a stray IDENT (caught by the gate, fixed in @qord/protocol).
- **Gate herding**: `dotnet run` is FORBIDDEN in gates — killing the
  wrapper orphans the real server (keeps port + db pool). Spawn the
  compiled binary with `detached: true` and kill the process GROUP
  (`-pid`) — the apphost re-execs the runtime into a different pid
  (native gate's leaked-shell lesson, again). Two sequential `freePort()`
  probes can return the SAME just-released port — probe distinct. The
  bootstrap token prints ONCE per database: only the first node waits
  for it. The cluster gate spawns its own docker postgres (with `Port=`
  in the connection string — forgetting it silently targets whatever
  listens on 5432, e.g. the parity container, and every token looks
  stale) and tears it down.
- Timers (5s heartbeat/sweep, 1s registry poll) live in Program.cs ONLY
  (retention-sweep precedent); loopback tests drive `HeartbeatTick()` /
  `PollOnce()` directly with an injected clock.

## Release-cut v0.8.0 notes (added after release-cut_20260930)

- The battery caught FOUR deployment-facing regressions, none covered by
  the standing suites: (1) compose defaults set EMPTY env values —
  `${VAR:-}` means the variable IS set to "", so `QORD_IMPORT_DB`'s
  `is not null` check crashed every stock `docker compose up`; treat
  empty as unset for all optional env reads (QORD_PUBLIC_URL precedent).
  (2) channel-lifecycle's JOIN registry gate had no `vc:*` exemption —
  the client's voiceSession joins `vc:<chatRoom>` on demand, so VOICE
  WAS DEAD on any deployment younger than its first voice room; the
  registry gate now skips `vc:`-prefixed rooms (INVITE_MINT still
  refuses them — TOKEN is the voice path). (3) mixed-browser/editor
  gates minted voice invites via INVITE_MINT — switched to TOKEN (the
  product's own path). (4) RecordingManager stored CWD-relative paths —
  Results.File 500'd every fetch when the serving context's CWD
  differed; absolutize at the source (clip-share precedent, twice now).
- NEW release gate: the battery must BOOT THE SERVED CLIENT in a real
  browser (headless Chrome → login → claimed session → chat view, zero
  console errors) — the v0.7.x images shipped a client that died at
  boot (missing ChannelBrowser import + missing onSwitchRoom destructure
  in apps/web; Vite does not typecheck, third occurrence of the family).
- Gate-herding for the v0.8.0 battery: editor-handles/mixed-browser/
  sessions/search/perms/m4_crash are EXTERNAL-SFU probes — they take
  `QORD_WS` + a boot/invite token and HOLD (vod/m4_crash expect the
  operator to SIGKILL the server mid-hold); sessions needs
  `Recording__MaxConcurrent>=3`; the bootstrap token is one-shot so each
  boot-consuming gate gets its own fresh data cycle. Chrome leaks from
  failed gate runs poison later runs (80 leaked processes → WebCodecs
  undefined + blank pages under memory pressure): `pkill chrome` (no -f)
  between batteries, and never pattern-kill with a string your own
  command line contains.
- Parity containers: run them WITHOUT `--rm` (both vanished twice mid
  battery — externally removed; --restart unless-stopped survives).

## Edit share & audio mixing notes (added after editor-share-mix_20261001)

- Edits mint public share ids: `POST /edits/{id}/share` is IDEMPOTENT
  (reads the row first; owner/account-admin gated; 3-attempt Crockford
  remint on StorageConflictException) and `GET /edits/share/{share}`
  resolves `{room,name,edl}` — no identities — to members of the edit's
  room (membership IS the gate; deleting the edit 404s the page). Share
  minting shared `ShareIds` with clips. `edits.share` migration traps,
  one per provider: SQLite — the schema BLOB must never reference a
  migration-owned column/index (a blob index fires before the ALTER on
  legacy dbs); MySQL — fresh dbs carry the column in the base schema, so
  the versioned migration needs SEPARATE 1060/1061 catches or fresh dbs
  lose the index; PG — plain `ADD COLUMN IF NOT EXISTS` reconcile.
  MySQL found-rows: a same-value SetShare reports 0 affected — the
  read-first mint flow makes that a vanishing race only.
- `/e/<share>` REPLAYS THE EDIT (owner rejected render-upload 2026-10-01):
  the page resolves through the gated API with the viewer's session,
  probes ONLY referenced sources, and rides the same
  EditPlaybackClock/Director/players as the editor. The server serves the
  shell for any share-shaped path (it cannot membership-check without the
  token) — 403/404/anonymous gates render client-side, and `hidden`
  loses to the shell's `display:contents`: hide the transport inline.
  Bundles at dist root (`/edit-share.js`), never under `/e/*`. The IAB
  browser caches the bundle across webdist refreshes —
  `fetch('/edit-share.js', {cache:'reload'})` before judging visual
  changes.
- EDL v4: per-segment `gain` (0–2, default 1, 0 = mute) and `pan`
  (−1–1); no version constant exists in the codebase (v2/v3 are
  documented optionals — compat is pinned by test, not a constant).
  `segmentAudioParams(seg, us)` is the ONE derivation (fades multiply
  into gain; pan position-independent); the export mixdown consumes it
  directly and the preview graph mirrors it structurally
  (source → fade-envelope → GainNode → StereoPannerNode). **Pan is
  preview-only in v1 — the .qov audio track is mono QOA; stereo export
  is the documented follow-up.** `drawOverlays`/`drawMeters` take
  optional state so preview, export and the share page share ONE draw
  path. Export split into `buildExport`/`runExport` — the debug hook's
  `exportBytes()` renders without downloading (gate/RMS checks:
  0.25-gain export measured 0.24998× unity RMS).
- Editor page: the inspector gained gain/pan — and the fade inputs
  finally EXIST in the shell (they were dormant null-guarded binds since
  v0.4). `bindScalar` ignores edits with no selection (undo sets
  `selected = null`); drivers must re-select after undo/restore before
  editing. RECORD_START races PUBLISH: wait for the owner's PUBLISHED
  relay first (`sid is not published`). Live-pass fixture tool:
  `tools/gate/edit_share_setup.ts` (video + QOA audio recordings, two
  edits, owner/member/outsider sessions in one JSON line).

## Editor QoL notes (added after editor-qol_20261001)

- Honest durations: chunk timestamps are the PUBLISHER's clock (bot
  stream-uptime, performance.now) — `getFileStats().duration` is
  max(timestamp) and reports uptime+span. `probeSpanUs`/`probeT0Us`
  (@qord/editor) normalize: span = max−min over MEDIA chunks; the END
  chunk (type 0xFF, stamped 0) is a TERMINATOR — always last, excluded
  from span/t0 AND from `chunkIndexAt`'s binary search (its 0 stamp
  would zero an uptime t0 and break monotonicity). SourceMedia carries
  `t0Us` — content-time seeks/decodes rebase through
  `frameIndexAt(stats, us, media.t0Us)`. Watch for header/config chunks
  sharing the first frame's stamp: newest-tie-break lands on the frame.
- Hover-scrubbing: `segment-scrub.ts` (tooltip) rides
  `thumbnails.decodeFrameCanvas` (arbitrary-timestamp decode, per-source
  serialization + LRU shared with the filmstrip) gated by
  `createScrubGate` (@qord/editor, timer-free — the pointermove stream
  drives it; intervalMs paces the IDLE side only, a settle starts the
  parked latest unconditionally).
- EDL v5 (additive, no version constant — house style): overlay
  `opacity` (0–1), `maxWidth` (0.05–1, greedy word-wrap via the
  injected measurer, `\n` = hard break, oversized words get their own
  line), `font` palette (sans/serif/mono → OVERLAY_FONT_STACKS; direct
  `fontFamily` wins when both set); `moveOverlay` reorders
  non-mutatingly (array order IS z). drawOne applies globalAlpha inside
  save/restore — preview/export/share stay one path.
- Overlay drag snapping: `snapOverlayPosition` (@qord/editor, px math)
  + `tools/editor/overlay-snap.ts` (peers = overlays active at the
  playhead; guides render from drawOverlayHandles while the drag is
  held, cleared on release). Inspectors: z ▲▼, alpha, font select,
  wrap toggle + width.
- CDP-pass lessons: hidden IAB tabs INTENSIVE-throttle setInterval (the
  33ms loop drops to ~1/min — use the visibility capability or ≥1.4s
  settles before pixel sampling); the video noise's own green/red
  pixels are a ~600-count floor — deterministic overlay checks need a
  black canvas (playhead past the timeline) and identical glyphs;
  driver mutations MUST `h.commit()` (undo restores the last snapshot;
  uncommitted changes vanish — the hook now exposes commit()).

## Fresh-install setup notes (added after fresh-install-setup_20261001)

- `GET /auth/methods` carries additive `hasOwner` (false ONLY when the
  bootstrap token is still claimable — row exists, unredeemed). A
  pre-bootstrap/legacy DB (no row) and a redeemed row are both `true`:
  normal running servers. `IBootstrapStore.IsClaimable()` implements it
  on SQLite/PG/MySQL with provider-neutral SQL (`SELECT COUNT(*) …
  token_hash IS NOT NULL`); composed via StorageFamilies like every
  store. No token material ever crosses the HTTP surface — the
  owner-claim-requires-the-log-token property is untouched.
- `parseAuthMethods`/`fetchAuthMethods` now return
  `{ providers, hasOwner }` — NOT a bare array. `hasOwner` defaults
  true and only an EXPLICIT boolean false is a fresh install (old
  servers, garbage, failed fetches all render the classic login).
  ForeignJoin passes `.providers` to decideJoin (unchanged shape).
- Login.svelte's setup card shows when `!hasOwner && !setupDismissed`
  (the fallback link restores the classic form for non-owner visitors
  on a fresh install — never remove that escape hatch). It claims via
  the EXISTING `AuthFlow.claim(boot, name, 'general')`; a refusal keeps
  the card with the server's ERR inline. hasOwner true/unknown must
  keep the login UI byte-identical.
- First-boot print labels: `token (room invite): tok_…` and
  `bootstrap (claim the owner account, one-shot): boot_…`; with
  `QORD_PUBLIC_URL` set, a `setup: open <url>` line (empty counts as
  unset — the compose `${VAR:-}` rule).
- Live gate: `pnpm --filter @qord/gate fresh-setup` against a prebuilt
  image (`docker build -f deploy/Dockerfile -t qord:setup-live .`) —
  throwaway container+volume, real Chrome via CDP: card → wrong-token
  ERR → owner claim → wire flip → session-less second visitor sees the
  classic login; screenshots under /tmp/qord-setup-live/.
- Gate herding: ONE CDP debug port PER chrome — `chrome.kill()` only
  signals the main process and a surviving child HOLDS the debug port
  (a follow-up chrome on the same port silently connects to the DEAD
  run's pages; the first fresh-setup run "verified" visitor 2 against
  the owner's still-open chat). Kill chromes by process GROUP
  (spawn detached + `kill(-pid)`), and never `pkill -f` a string your
  own command line contains — it kills your own shell mid-command.

## v1.0 gap-closure batch notes (added after release-cut-v1_20261005)

Eight tracks (notifications, history-pagination, uploads, markdown-lite,
presence, settings+switcher, message-editing, typing) + the release cut.

- **Svelte 5 scheduler traps (production only, dev masks them)**: a
  `$derived` reading a template-read signal loops the production
  scheduler; an effect writing a signal it also reads does the same.
  House patterns: effects only SUBSCRIBE (`$effect(() =>
  onNotificationsChange(() => channelsVersion++))`), plain-TS reducer
  state renders through version counters read INSIDE the template
  expression (`(version, state.rows())`), keyed subtrees (`{#key}`) for
  component swaps. `queueMicrotask` runs BEFORE Svelte flushes — use
  `tick()`/rAF for post-flush DOM work.
- **Scoped-store keys MUST start with `qord.`** — `scopeKey` only
  namespaces `qord.*` keys; a bare `keybind.mute` silently ignored the
  origin (caught by the persisted-key test). Shapes now in use:
  `qord.<origin>.session`, `.qord.keybind.<action>`, `.qord.survival`,
  `.qord.device.{mic,camera,output}`, `.qord.rung.default`,
  `.qord.unread.v1`, `.qord.notify.v1`, `.qord.servers`.
- **The author-only edit seam** is one WHERE clause
  (`sender_uid = @uid AND deleted = 0`) — anonymous rows store NULL and
  can never match; moderators deliberately cannot edit others' text.
  FTS honesty rides SQLite's `AFTER UPDATE OF text` trigger, PG's
  generated tsvector, MySQL's InnoDB FULLTEXT — pinned by parity tests
  (new text found, old gone).
- **`SfuEvent` replays to late subscribers** (c1c3658 — the fix that
  made reloads/switches render rosters). Consequence for TESTS: a
  waiter attached after living traffic receives the buffered past —
  gates call `events.clearBuffer()` (the checkpoint) before attaching
  waiters, or stale events win races (moderation's mute checks lost to
  a replayed ses-refusal). `Map.get` returns undefined: raw-buffer
  assertions need `.has()` — `undefined === null` is false.
- **Multi-token AUTH is the resume flow**: `authTokens: [ses, inv]` —
  the ses refusal keeps the identity, the invite grants and attaches.
  Gates must NOT emulate it with a failed `connect()` + manual
  `authWithToken` — that fights the reconnect machinery and the
  refused handshake's retries race later waiters.
- **Serving a web page in an iframe-adjacent shell?** N/A — but the
  headless-voice rule is: fake devices (`--use-fake-device/
  ui-for-media-stream`) AND `--autoplay-policy=no-user-gesture-
  required` — AudioContext.resume() waits for a REAL gesture and
  synthetic clicks are not gestures; the voice join hangs at
  'connecting' forever without it.
- **Gate herding, third generation**: `timeout` SIGTERMs node and
  SKIPS the cleanup finally — leaked chromes (WebCodecs poisoning
  under memory pressure) and leaked SFUs follow; prefer generous
  timeouts inside the gate over outer `timeout`. Backgrounding
  `DIR=$(…) && server … &` makes `$!` the SUBSHELL — the kill hits the
  wrapper and the server survives (20 orphans, owner-spotted); spawn
  the server as its own statement. Stale `.cjs` bundles embed old
  grammars — rebuild (bot `--gate` grew a value) before live gates.
  ONE CDP debug port per chrome: a leaked shell holds port 9223 AND
  poisons the next run's pages silently. The owner runs desktop
  Chrome + 8080 (deploy compose): never `pkill chrome`; kill gate
  chromes by their `/tmp/qord-*` user-data-dir, and parameterize
  probes away from 8080 (`QORD_M3_PORT`).
- **m3_screen retired** from the standing battery: its M3-era wire
  driver rotted (media checks fail at HEAD) and the scenario
  (screen share at the low rung) is superseded by mixed-browser's
  screen legs.
- **The Dockerfile is battery-covered**: the uploads track's ENV line
  lost its continuation backslash and the image was unbuildable until
  the release battery caught it. Any deploy/ edit re-runs the image
  build + fresh-setup.
- **Channel switching is membership-gated** (token model: ses AUTH
  requires a standing membership row) — the quick switcher reaches
  only channels the account belongs to. Gates seed membership via the
  resume flow. Owner decision pending: auto-grant on open channels.

## Self-host welcome pages notes (added after landing-site_20261006)

- The product landing site lives at `landing/` (four static pages on shared
  `site.css`/`site.js`, no build step, no webfonts, no external requests) and
  rides the web client dist into every deployment: `apps/web`'s build runs
  `tools/landing/dist-copy.mjs`, which copies `landing/` → `dist/welcome/`,
  `docs/` → `dist/docs/`, and `README.md` → `dist/README.md`. The pages'
  repo-relative links (`../docs/…`, `../README.md`) resolve against the served
  root unchanged — do not rewrite them per deployment.
- Serving needed ONE server change: the default content-type provider 404s
  `.md`; Program.cs maps it to `text/plain; charset=utf-8` (browsers render
  inline). Verified live: `/welcome/`, `/welcome/site.css`, `/docs/*.md`,
  `/docs/guide/img/*.png`, `/README.md` all 200 next to `/auth/methods`.
- The login screen carries a small "what is qord?" link to `/welcome/`
  (Login.svelte `.about`, target=_blank) so a fresh visitor can learn what
  they're joining before claiming an invite.
- Spec-page fixtures (QOVP fragments, QOA frame, QOV keyframe ops) are
  generated by the REAL packages/qov machinery; the one-off generator pattern
  is esbuild-bundle-and-run (tools/selftest precedent). Landing pages are
  `no-build` — changes to them need no vite rebuild, only the dist copy when
  serving from the SFU.
- Design/verification workflow lives in DESIGN.md + `.impeccable/`
  (impeccable skill); full-page captures and interaction probes run via
  headless Chrome CDP (captureBeyondViewport — the in-app browser stitcher
  repeats viewport 1). Chrome profiles cache assets across runs: wipe per
  run or cache-bust.

## Release packaging notes (added after dist-all_20261006)

- `tools/release/dist-all.sh` cuts installable artifacts in one run:
  server `.deb` (systemd unit, data /var/lib/qord, conffile
  /etc/qord/qord.env, runs as the `qord` system user), server `.rpm`
  (needs rpmbuild — build inside a RHEL/Fedora container; the block is
  extractable and runs verbatim), server Windows `.zip` (START-qord.bat,
  data .\data — a signed .msi needs Windows tooling), generic tarball,
  desktop shell AppImage/deb, sha256sums + MANIFEST. `--release` also
  `gh release create`s. Landing page links the releases page.
- Three packaging traps, all hit and fixed: (1) `dotnet publish -o` does
  NOT clean the target — a stale webdist nests the fresh `cp -r
  apps/web/dist .../webdist` one level down (webdist/dist) and ships an
  old client; rm the staging dir per run. (2) rpm's default brp-strip
  corrupts .NET single-file bundles ("Arithmetic overflow while reading
  bundle", 99MB→12MB): the spec sets `%global __os_install_post %{nil}`.
  (3) `%setup -q` expects Source0 to unpack as %{name}-%{version} — stage
  as qord-server-<v> or pass `-n`; `%{_unitdir}` is from
  systemd-rpm-macros, absent on minimal images (hardcode
  /usr/lib/systemd/system).
- The packaged server runs with DOTNET_SYSTEM_GLOBALIZATION_INVARIANT=1
  (deb/rpm/zip) so no libicu dependency — diverges from the Docker image,
  which installs libicu72 instead.
- PWA: apps/web ships manifest.webmanifest + icon-192/512
  (tools/native-icon/gen_icon.py now takes `[size] [output]`) so browsers
  offer "install app" on the served client; no service worker on purpose
  (the app is useless offline).
- Verified: deb installed+booted in ubuntu:24.04, rpm built+installed+booted
  in rockylinux:9 (both via docker), tarball boots on the host, win zip
  structure inspected. All serve /, /welcome/, /docs/, /manifest.

## Windows Inno installer notes (added after dist-all_20261006, same day)

- `tools/release/dist-all.sh` now also builds `qord-server_<v>_windows-setup.exe`
  via Inno Setup 6.0.5 compiled under Wine in docker (image
  `tools/release/Dockerfile.inno`, auto-built on first use; `--no-inno` skips).
  The `.iss` (tools/release/windows.iss) does a PER-USER install
  ({localappdata}\Programs\qord, no UAC, Discord's pattern) with desktop
  shortcut + login-autostart tasks; the packaged bat points data at
  %LOCALAPPDATA%\qord\data. Fixed GUID in AppId → in-place upgrades.
- Four traps, each cost a build: (1) downloads moved OFF files.jrsoftware.org
  to the issrc GitHub releases (tag form `is-6_7_3`); (2) bookworm's
  innoextract 1.9 reads installers only up to Inno 6.0.5 — newer loaders are
  rejected, so 6.0.5 is the pin; the setup exe is EXTRACTED with innoextract
  (silent install under xvfb quietly does nothing); (3) ISCC.exe is 32-bit —
  a wine64-only prefix fails it with c0000135 hidden by WINEDEBUG=-all;
  multiarch i386 wine32 is required; (4) /bin/sh (dash) in RUN can't do
  `${VAR//./_}` — pass the release tag as its own ARG. Also: ISCC treats a
  leading-slash script path as an option — pass `Z:\repo\...` wine paths.
- Verify the built installer with innoextract -l (payload listing); exe
  lands root-owned in /tmp (container) — copy, don't move, then clean the
  tmp file via an alpine rm container.

## WASM video encoder notes (added after wasm-encoder_20261008)

- `packages/qov-wasm` (@qord/qov-wasm): Rust/wasm-pack SIMD128 port of the
  encoder hot loops — FDCT/IDCT-Raw (f32x4, two separable passes, no
  transpose) + quantize+zigzag+deadzone+RLE (scalar, js_round semantics).
  Two flavors per transform: f64 scalar (byte-identical to the TS
  hot-loop port — the correctness anchor) and SIMD (decode-equivalent;
  a single coefficient tie-flip drifts ~0.1-0.6% of bytes at delta ≤19
  and stays CONSTANT — parity gate: maxAbsDelta ≤ 30 (the pipeline's own
  loss budget, m2_roundtrip MAE<30) + ≤1% divergent bytes + keyframe
  purity). `pnpm --filter @qord/qov-wasm test` = kernel 10/10 + parity.
- The spike verdict (tracks/wasm-encoder_20261008/notes/spike.md): SIMD
  is 21-22× the TS hot loop; the hot loop was ~90% of a 640×480 frame —
  additive projection 240p30 ≈ 10ms / 480p15 ≈ 49ms vs 33/67ms budgets.
  Real-encoder stripe-fixture: 2× end to end (skip-heavy content stresses
  it less); worst-case all-coded fixtures stress it more.
- QovWasmEncoder mirrors the QovEncoder surface (drop-in): keyframes stay
  TS (QOI-style plane coder, byte-identical), P-frames ride the Rust
  PlanePFrameCoder (residual, skip threshold, skip chains, block coding,
  clamp(prev+rec) reconstruction). `encodeAudioOpus` mirrors the TS
  audio-chunk framing — combined publishers are legal on the WASM path;
  `setQuality` moves lossyParams mid-stream and the per-block qp-delta
  byte (0x40+Δ) keeps the decoder honest. Honest throws for out-of-scope
  configs (alpha, QOA, motion, refresh, range, structured, lossless).
- Node/browser entry split: the pure core (src/encoder.ts) has NO node
  builtins; src/index.ts wires the nodejs glue (pkg/), browser.ts the web
  glue (pkg-web/); apps/web vite-aliases @qord/qov-wasm → browser.ts.
  Feature detection = the SIMD module compiling at init (never UA-sniff);
  failure ⇒ TS encoder fallback. Toolchain: rustup + wasm-pack live in
  ~/.local/bin (symlinked) so pnpm script `sh` finds them.
- Wire: rungs are 1|2|3 (additive; 640×480 = rung 3, highest) — golden
  fixture both sides + PROTOCOL.md; PUBS/PUBLISHED rung parsing is
  count-agnostic (any numeric rung). The SFU stays count-agnostic (fan-out
  by sid subscribers; rung is passthrough).
- Camera topology: 240p modes keep the combined single-sid shape
  (mixed-recordings preserved byte-for-byte); 480p/adaptive publish
  [3, 1, 2] with the mic interleaved on EVERY rung sid (viewers hear the
  capture at any rung); session recordings keep only the publisher's
  HIGHEST camera rung (Room.IsTopCameraRung) so the mic never sums twice —
  screen rungs stay per-sid. Adaptive topology changes rebuild the camera
  (survival precedent); fps-only switches apply live.
- LIVE-GATE lessons (tools/gate wasm-live): headless background tabs
  suspend rAF (the receiver paints on rAF) — checks that read pixels must
  `Target.activateTarget` the tab first; the PUBLISHER needs
  --disable-background-timer-throttling (66ms encode interval throttled
  to ~1/s otherwise). `bindVideoCanvas` walked hardcoded [1,2] on every
  panel re-render and silently re-subscribed pinned rung-3 tiles to the
  floor — the rebind must resolve the tile's PIN (receiver modeFor).
  RungPicker state goes stale while a tile is pinned — resync to the
  actual rung before every adaptation feed (a release-at-3 "climbed"
  1→2→3 and churned switches). pnpm passes `--` through to gate argv.
  The loss ratchet at 25% multi-drops (3→2→1) — assert the invariant
  (below 3, recovers to 3 when loss clears), not an exact rung.
