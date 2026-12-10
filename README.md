# qord

Self-hostable community chat — text, voice, and video — built on the QOV
format family and a QOV-S SFU. **"Discord for bad internet"**: low-bandwidth
video, royalty-free codecs, weak-hardware-friendly, with a self-host story
Discord will never offer.

![qord: channel sidebar, voice floor with honest rung badges, and chat with reactions](docs/guide/img/05-chat-messages-reactions.png)

## Quickstart

```bash
pnpm install                      # workspace deps
pnpm --filter @qord/web build     # build the web client
cp -r apps/web/dist/. server/Qord.Sfu/bin/Debug/net10.0/webdist/
cd server/Qord.Sfu && dotnet run  # serves the client + /ws
```

On a fresh database the server prints:

- the **invite token** for `#general` — paste it into the login screen to
  create your account (`name#1234`),
- the one-shot **bootstrap token** — the first claim made with it becomes the
  **owner** (admin: invite minting/listing/revoking).

The login screen knows a fresh install when it sees one (`hasOwner` on
`/auth/methods`) and shows a **setup card**: enter a name, paste the
`boot_…` token (the card prints the `docker compose logs qord | grep
bootstrap` command with a copy button), claim — you land in `#general` as
the owner. The token only ever lives in the server log.

A walkthrough of every feature with screenshots lives in
[docs/GUIDE.md](docs/GUIDE.md); step-by-step recipes with the same
screenshots live in [docs/HOWTO.md](docs/HOWTO.md). Where the project is
headed lives in [docs/ROADMAP.md](docs/ROADMAP.md).

## How sign-in works

- **Invites** are the universal fallback and the *only* room-access mechanism:
  an invite token grants standing membership in one room. Sessions persist
  across reloads; logout revokes server-side.
- **OIDC sign-in** ("Sign in with Google") is **opt-in and config-gated**
  (off by default). It authenticates *identity only* — an OIDC session carries
  no room grant, so joining a room still requires an invite. OIDC-created
  accounts are plain members.
- **Bots** are admin-minted machine accounts (`name#1234`, role `bot`) with a
  revocable `bot_` token. They join rooms like any client but are
  **voice-only**: exactly one live audio sid; chat, search, video and
  recording are refused server-side. See [Bots](#bots) and the bot development guide, [docs/BOTS.md](docs/BOTS.md).
- **Federation basics** (linking two servers): the client is a user agent
  holding N servers — invite links are shareable URLs, sessions stay scoped
  to the origin that issued them, and one live connection is active at a
  time. See [Linking two servers](#linking-two-servers).

## Moderation

Rooms are moderated by **account-level moderators and up** (plus per-room
`admin` grants — the same effective-admin rule as channel settings):

- **Granting**: `ROLE_SET user=<id> role=<moderator|admin|member>` is
  **owner-only** (owner UI: the member list's `role…` action). Moderators
  can kick, ban, mute and delete messages; they cannot mint invites or
  change channel settings — those stay owner/admin.
- **Kick** removes room membership and closes the target's session; **ban**
  additionally blocks every re-entry seam (session AUTH, the invite retry,
  claim) until `UNBAN` or expiry — `BAN room= user= [expires_ms=]
  [reason=]`, listed in the moderators' ban panel (`BANLIST`). Bans are
  **account-scoped**: anonymous (pre-account) members can be kicked by
  name but not banned — entry control for them stays invites.
- **Mute** is enforced server-side at the voice gates: a muted account
  can't publish or subscribe to audio, and a live mic is torn down
  immediately (`UNPUBLISHED` to the room). `expires_ms` is optional;
  expired actions retire themselves.
- **Message deletion** (`MSGDEL msg=<id>`) is author-or-moderator;
  messages tombstone in place (history shows "message deleted") and the
  search index is synced by triggers so deleted text is never served.
- **Slowmode** is per-room (`SETTINGS_SET … slowmode_s=<seconds>`, `0`
  = off): the gap is enforced per session with an ERR, never a
  disconnect.
- Every moderation refusal is an ERR on the wire, never a session abort;
  moderation is **access control + text lifecycle only — the SFU never
  inspects message or media content**.

## Channels

Channels are explicit: an admin creates them (text or voice), names them,
groups them into ordered categories, and archives them — from the channel
sidebar's **manage channels** section. Everyone sees the list; who can
read or speak still flows through invites, per-channel roles and
thresholds (see Moderation). Renaming a channel moves its history,
members and recordings with it; archiving hides a channel without
touching its data (there is no hard delete). Fresh servers start with
`general` and a `Lounge` voice channel.

## The chat surface

- **Markdown-lite** in messages: `` `code` ``, fenced blocks, **bold**,
  *italic*, ~~strike~~, and `https://` autolinks — rendered
  escape-first (the only HTML path in the client, XSS-matrix tested).
- **Reactions**: a fixed quick palette per message with count chips.
- **Editing**: hover your own message → ✎ (Enter saves, Esc cancels) —
  author-only by design (moderators can delete others' messages but
  never edit them); edited rows show an "(edited)" suffix and stay
  search-honest.
- **History**: "load older" pages back through `HISTORY` with the
  viewport pinned.
- **Uploads**: drag, paste, or 📎 — files become unguessable
  `/u/{share}` links that inline as images or file cards. Caps via
  `Upload:*` (see [docs/OPERATIONS.md](docs/OPERATIONS.md)).
- **Typing indicators**: live-only, bucketed at ~1 announce per 2 s,
  4 s expiry, cleared the moment the message lands.
- **Presence**: the sidebar roster shows who is online (away when
  their window hides for 5 minutes).
- **Notifications**: unread + mention badges per channel, desktop
  pings for mentions while the window is hidden (🔔 in the header).
- **Settings (⚙) and Ctrl+K**: device pickers (output switches live),
  rebindable mute/deafen/survival chords per server, the survival
  toggle, a default video rung for new tiles, the camera capture mode,
  and a fuzzy channel switcher. Dark is the only theme, on purpose.

## Moderation extras

Beyond kick/ban/mute: owners and admins get an **audit trail** panel
(every admin action and refusal, filterable), **bulk purge**
(delete a member's recent messages in a channel, or the channel's last N),
and **account disable** — server-wide, kicks the account everywhere and
refuses every way back in until re-enabled. Channels can be locked against
anonymous (name-only) joins and marked **discoverable**, which lists them
on the sign-in screen so visitors can browse and join the public ones.

## Linking two servers

Two qord deployments are "linked" at invite granularity: **the admin forms
the contract (mints the invite), the user holds the edge (keeps the
session)**. There is no server-to-server protocol, no shared accounts, no
room sync.

1. **Mint an invite on server B** (an admin on B: the invites panel or
   `INVITE_MINT`), then click **copy link** — you get
   `https://b.example/join/inv_…`.
2. **Share the link** with anyone. Opening it shows B's name/icon and hands
   the invite straight into the login (`?join=` prefill). A bare `inv_…`
   paste still works everywhere.
3. **Join from another server**: a user signed in on A who opens B's link
   gets the foreign-join dialog — B's identity, their A display name
   prefilled, and (if B advertises OIDC) a "sign in with …" popup that
   returns the session only after an explicit consent click.
4. **Switch between them** with the server switcher on the login screen;
   each server keeps its own session, rooms and identity. The desktop shell
   has switcher parity, accepts pasted join links in its connect screen,
   and registers the `qord://join/<token>` protocol handler.

Operator notes:

- Name your deployment for the federation surfaces:
  `Server__Name` (default `qord`), `Server__Description`, `Server__Icon`
  (a URL). These feed `GET /.well-known/qord.json` and the `/join/<token>`
  page.
- **Wildcard CORS**: qord answers `Access-Control-Allow-Origin: *` (plus
  preflights) on the token-bearing API paths — `/auth/methods`, the OIDC
  handshake, `/recordings`, `/clips`, `/edits`, `/bots` and the manifest —
  so any qord page can call any deployment. This is deliberate and safe
  under the bearer-token model: every request carries its own token, there
  are no cookies or ambient credentials to leak, and room access still
  requires an invite. Static shells and the WebSocket stay outside the
  CORS scope.
- Tokens never leave the origin that issued them (client-side invariant,
  live-gated): a session for A is refused on B.

## Bots

An admin (owner or admin account) mints a bot into one room — over the
WebSocket (`BOT_MINT name=musicbot room=general`) or the HTTP admin surface:

```bash
# Mint (the bot_ token is returned ONCE, stored only as a SHA-256 hash)
curl -X POST "http://your.host/bots?token=<admin ses_ token>&name=musicbot&room=general"
# → 201 {"id":2,"name":"musicbot","discrim":"9296","room":"general","token":"bot_…"}

curl "http://your.host/bots?token=<admin ses_ token>"          # list (no tokens)
curl -X DELETE "http://your.host/bots/2?token=<admin ses_ token>"  # revoke
```

The bot connects over the same WebSocket: `JOIN general` → `AUTH bot_…`
(→ `IDENT … role=bot`) → `PUBLISH 7 audio` → stream QOV-S audio chunks.
Members see `musicbot [bot]` in the lists. Revocation kills the token (AUTH
refuses) without deleting the account row.

A runnable example lives at `tools/bots/example.ts` (bundled to `example.cjs`):
it streams a synthesized two-tone chord through the QOV audio path and — with
`--gate <invite_token>` — proves the media path by subscribing a second
connection and counting arriving envelopes:

```bash
esbuild tools/bots/example.ts --bundle --platform=node --format=cjs \
  --outfile=tools/bots/example.cjs --log-level=warning
node tools/bots/example.cjs ws://your.host/ws bot_… --gate inv_…
```

## Enabling Google sign-in (preset)

The OIDC handler is generic (any discovery-capable provider); Google is the
documented, tested preset.

1. **Google Cloud Console** → [APIs & Services → Credentials](https://console.cloud.google.com/apis/credentials)
   → **Create credentials → OAuth client ID → Web application**.
2. Add an **Authorized redirect URI** — qord's callback path appended to your
   public origin:
   - production: `https://your.host/auth/oidc/callback`
   - local dev:  `http://localhost:8080/auth/oidc/callback` (localhost is
     exempt from Google's HTTPS rule)
3. **Configure the server** — `appsettings.json` next to the server binary:

   ```json
   {
     "Auth": {
       "Oidc": {
         "Enabled": true,
         "Issuer": "https://accounts.google.com",
         "ClientId": "<client-id>.apps.googleusercontent.com",
         "ClientSecret": "<client-secret>",
         "Label": "Google"
       }
     }
   }
   ```

   or environment variables (`Auth__Oidc__Enabled=true`,
   `Auth__Oidc__Issuer=…`, `Auth__Oidc__ClientId=…`,
   `Auth__Oidc__ClientSecret=…`, `Auth__Oidc__Label=Google`).

4. Restart and check `GET /auth/methods` — it should list
   `{"providers":[{"id":"oidc","label":"Google","url":"/auth/oidc/login"}]}`,
   and the login screen shows **sign in with Google**.

Config is **off unless valid**: a missing field or a malformed issuer logs a
warning and keeps the provider off — the server starts regardless. The client
secret never leaves the server process.

First sign-in with a **verified** Google email creates a member account
(`name#1234`, discriminator auto-assigned). Signing in again resolves the same
account; a verified email that matches an existing qord account links the
Google identity to it. Unverified emails never link.

### Real-Google manual checklist (owner-run once)

- [ ] OAuth client created; redirect URI matches your origin exactly
      (scheme + host + `/auth/oidc/callback`).
- [ ] Server restarted with the config; `/auth/methods` lists the provider.
- [ ] Browser: login screen shows the button → consent screen → redirected
      back into qord, signed in.
- [ ] Member list shows your `name#1234`; a second Google login resolves the
      same account (no duplicate).
- [ ] Joining a room **without** an invite is refused (room access unchanged).
- [ ] Set `Auth:Oidc:Enabled` to `false`, restart → button gone, invite flow
      untouched.

### HTTPS & tunnels

The OAuth `redirect_uri` is derived from the request **Host** header, so your
tunnel/reverse proxy must preserve it (cloudflared, ngrok and nginx do by
default). For Google, non-localhost origins must be **HTTPS** — either put a
real TLS host in front (`QORD_URLS` binds wherever you point it) or tunnel a
public HTTPS hostname to the server. The qord protocol itself is
origin-relative, so nothing else changes.

## Self-hosting (docker compose)

The `deploy/` kit builds a single image (self-contained SFU + web client)
with persistent data under one volume:

```bash
cd deploy
docker compose up --build -d
docker compose logs qord        # prints the invite + bootstrap tokens once
```

Open `http://<host>:8080` — a fresh install shows the **setup card**: name +
`boot_…` token → *claim owner account* → you're the owner, in `#general`.
Claim the invite for member accounts, done — recordings live in
`deploy/data/recordings`, clips in `deploy/data/clips`, and the database
in `deploy/data/qord.db` (the volume is all the state; wiping it resets
the instance).

**What's inside** (everything below runs in the single container): text chat
with per-room FTS5 search; persistent accounts (`name#1234`) claimed via
invite/bootstrap tokens, plus opt-in Google sign-in; **moderation** —
account-level moderators and up kick/ban/mute/slowmode and delete messages
(tombstones in place, search synced), with a moderators' ban panel; a full
**admin audit trail** (`AUDIT`), bulk purge, account disable, and per-channel
entry policy (lock a channel against anonymous joins, or make it
**discoverable** on the login screen); **message reactions** (quick palette,
aggregated chips); per-channel post/voice role gates; **link sharing** — invites copy as `https://<host>/join/…`
deep links, sessions stay scoped to the issuing origin, and the login switcher
holds one identity per server (see [Linking two servers](#linking-two-servers));
N-way voice and simulcast video — a three-rung ladder (640×480 / 320×240
/ 160×120) carried by a WASM-SIMD encoder with capture modes (320×240@15
default, @30, 640×480@15, adaptive-by-encode-time) and a survival-mode
toggle; screen share; admin-gated **recording sessions** (one envelope-only
file per publisher, synced multi-track playback); browser-cut **clips** with
public share pages (`/c/<id>`); a **clip editor** (`/edit/<id>`) that renders
a timeline to a downloadable `.qov`, with canvas text overlays you drag,
rotate and resize by their handles (multi-line via newlines, z-order,
opacity, snap-to-align guides, auto-wrap, a sans/serif/mono palette),
filmstrip hover-scrubbing, honest source durations (bot/uptime recordings
show their real length), per-segment gain/pan in the inspector (pan is
monitor-only — exported audio is mono), and **share links** (`/e/<id>`,
the *share* button) that replay the edit for room members — membership is
the gate; synchronized **watch-together** playback;
and admin-minted **bots** (`bot_` tokens, voice-only, file playback with
native WAV + optional MP3 — see [`tools/bots/`](./tools/bots/)).

**Going multi-node**: one community can span several SFU processes sharing a
Postgres/MySQL database — every channel lives on one node, clients relocate
automatically, and a dead node's rooms re-home within ~20s. Requires
`QORD_DB_PROVIDER=postgres|mysql` + `QORD_NODE_ID` per node (SQLite stays
single-node). See [`deploy/docker-compose.cluster.yml`](./docker-compose.cluster.yml)
and [OPERATIONS.md §Clustering](./docs/OPERATIONS.md#clustering).

**Mixed recordings** (one file, both media): turning the camera on publishes
ONE sid carrying camera frames *and* the mic — recording a person yields a
single `.qov` with picture + sound interleaved (the editor probes it as
`mixed`, the timeline places both segments, and every player plays both).
Bots do the same via `node tools/bots/example.cjs <ws> <bot_token> --mixed
song.wav`. Survival mode keeps the old topology (video-only low rung + mic
on its own sid). The recorder stays envelope-only: mixed files are just
bytes to it.

**Caps** (compose env, defaults shown):

| Variable | Default | Meaning |
|---|---|---|
| `RECORDING_MAX_CONCURRENT` | `2` | recordings being written at once (session tracks count against this) |
| `RECORDING_MAX_FILE_BYTES` | `1073741824` (1 GiB) | per-recording size cap (finalizes mid-stream) |
| `RECORDING_RETENTION_DAYS` | `0` (keep forever) | background sweep deletes older completed recordings |
| `CLIP_MAX_BYTES` | `67108864` (64 MiB) | per-clip upload cap |
| `CLIP_RETENTION_DAYS` | `0` (keep forever) | background sweep deletes older clips |
| `SERVER_NAME` | `qord` | server identity in `/.well-known/qord.json` and the `/join/…` pages (optional extras: `Server__Description`, `Server__Icon` — a URL — set directly in compose) |

**Naming your server** feeds the federation surfaces: the manifest
(`GET /.well-known/qord.json`), the `/join/<token>` deep-link page, and the
foreign-join dialog on OTHER servers when their users open your links.

**Google sign-in on a public host** needs HTTPS and a preserved Host header:
point your domain at the box and run the provided
[`deploy/Caddyfile`](./deploy/Caddyfile) (automatic TLS) in front of the
container, then follow [Enabling Google sign-in](#enabling-google-sign-in-preset)
with `AUTH_OIDC_*` env vars in compose.

## Development

```bash
npm run selftest            # QOV-S machinery selftest (executable spec)
pnpm -r build               # typecheck/build all TS workspaces
dotnet test server/Qord.slnx  # C# xUnit suites (SFU + identity + OIDC)
pnpm --filter @qord/web dev # web dev server (proxies /ws and /auth to :8080)
```

Architecture and agent guidance: [AGENTS.md](./AGENTS.md); founding document:
[handoff.md](./handoff.md). Further documentation:

- [docs/PROTOCOL.md](./docs/PROTOCOL.md) — wire protocol reference
  (control-line verbs, media envelopes, HTTP surface) for building bots
  and alternative clients
- [docs/OPERATIONS.md](./docs/OPERATIONS.md) — running an instance:
  configuration reference, data layout, backup/restore, upgrades,
  storage providers, and clustering (multi-node via HOME sharding,
  `deploy/docker-compose.cluster.yml`)
- [CHANGELOG.md](./CHANGELOG.md) — what shipped in each version

## License

[BSD 3-Clause](./LICENSE). The media path is built on the QOV format
family — documentation and reference implementations live in the
[QOV project (qov-sp)](https://github.com/rebizu/qov-sp).
