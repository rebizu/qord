# qord

Self-hostable community chat — text, voice, and video — built on the QOV
format family and a QOV-S SFU. **"Discord for bad internet"**: low-bandwidth
video, royalty-free codecs, weak-hardware-friendly, with a self-host story
Discord will never offer.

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
  recording are refused server-side. See [Bots](#bots).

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

Open `http://<host>:8080`, claim the invite, done — recordings live in
`deploy/data/recordings`, clips in `deploy/data/clips`, and the database
in `deploy/data/qord.db` (the volume is all the state; wiping it resets
the instance).

**What's inside** (everything below runs in the single container): text chat
with per-room FTS5 search; persistent accounts (`name#1234`) claimed via
invite/bootstrap tokens, plus opt-in Google sign-in; per-channel post/voice
role gates; N-way voice and 2-rung simulcast video with a survival-mode
toggle; screen share; admin-gated **recording sessions** (one envelope-only
file per publisher, synced multi-track playback); browser-cut **clips** with
public share pages (`/c/<id>`); a **clip editor** (`/edit/<id>`) that renders
a timeline to a downloadable `.qov`, with canvas text overlays you drag,
rotate and resize by their handles (multi-line via newlines); synchronized
**watch-together** playback;
and admin-minted **bots** (`bot_` tokens, voice-only, file playback with
native WAV + optional MP3 — see [`tools/bots/`](./tools/bots/)).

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
  configuration reference, data layout, backup/restore, upgrades
- [CHANGELOG.md](./CHANGELOG.md) — what shipped in each version

## License

[BSD 3-Clause](./LICENSE). The media path is built on the QOV format
family — documentation and reference implementations live in the
[QOV project (qov-sp)](https://github.com/rebizu/qov-sp).
