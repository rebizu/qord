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
`deploy/data/recordings` and the database in `deploy/data/qord.db`.

**Caps** (compose env, defaults shown):

| Variable | Default | Meaning |
|---|---|---|
| `RECORDING_MAX_CONCURRENT` | `2` | recordings being written at once |
| `RECORDING_MAX_FILE_BYTES` | `1073741824` (1 GiB) | per-recording size cap (finalizes mid-stream) |
| `RECORDING_RETENTION_DAYS` | `0` (keep forever) | background sweep deletes older completed recordings |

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
[handoff.md](./handoff.md).
