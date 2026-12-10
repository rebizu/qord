# qord how-to

Task recipes for running and using a qord server, with screenshots. For the
feature-by-feature tour see [GUIDE.md](GUIDE.md); for configuration depth
(caps, storage providers, clustering, backups) see
[OPERATIONS.md](OPERATIONS.md).

## Contents

1. [Run your own server in five minutes](#run-your-own-server-in-five-minutes)
2. [Claim the owner account](#claim-the-owner-account)
3. [Invite people](#invite-people)
4. [Chat: messages, reactions, edits, search, uploads](#chat-messages-reactions-edits-search-uploads)
5. [Voice and video](#voice-and-video)
6. [Record and replay](#record-and-replay)
7. [Cut a clip and share it](#cut-a-clip-and-share-it)
8. [Record a multi-track session](#record-a-multi-track-session)
9. [Watch together](#watch-together)
10. [Edit recordings into new videos](#edit-recordings-into-new-videos)
11. [Moderate your server](#moderate-your-server)
12. [Configure a channel](#configure-a-channel)
13. [Link two servers](#link-two-servers)
14. [Presence, settings, quick switching](#presence-settings-quick-switching)
15. [Run a bot](#run-a-bot)

## Run your own server in five minutes

You need: docker + docker compose. That's it — the image carries the server
and the web client.

```bash
cd deploy
docker compose up --build -d
docker compose logs qord        # prints the invite + bootstrap tokens ONCE
```

Open `http://<host>:8080`. A fresh install knows it's fresh and shows the
**setup card** instead of the login form. Save the `tok_…` invite from the
logs for members, and keep the `boot_…` token until you've claimed owner.

## Claim the owner account

1. On the setup card, enter your display name.
2. Paste the `boot_…` token from `docker compose logs qord | grep bootstrap`
   (the card prints the command with a copy button).
3. **claim owner account** — you land in `#general` as the owner. The token
   only ever lived in the server log; a second claim can't steal it.

![Fresh-install setup card](guide/img/02-login-setup-card.png)

Owner powers: minting invites, minting bots, channel creation, recording
sessions, audit trail, role grants. Everything below assumes you're in.

## Invite people

1. Open **INVITES (ADMIN)** in the sidebar.
2. Set the number of uses → **mint**. Each row shows its uses and expiry;
   **copy link** gives you a shareable `https://<host>/join/inv_…` deep
   link, **revoke** kills it instantly.
3. Send the link to people. Anyone opening it gets your server's name/icon
   and the invite prefilled into their login screen. A bare `inv_…` paste
   works too.

![Invites panel with mint, copy link and revoke](guide/img/29-invites-panel.png)

An invite grants **standing membership in one room** — that's the whole
access model. No open sign-up, no email.

Visitors who have nothing yet can still browse: channels marked
**discoverable** appear on the sign-in screen, and they can claim an invite
for any public channel they find there.

![Classic login with invite claim](guide/img/01-login-classic.png)

![Channel browser on the sign-in screen](guide/img/04-channel-browser.png)

## Chat: messages, reactions, edits, search, uploads

- **Post** in any channel you're a member of. Markdown-lite: `` `code` ``,
  fenced blocks, **bold**, *italic*, ~~strike~~, autolinks.
- **React** with the fixed quick palette; chips aggregate per emoji.
- **Edit** your own message: hover → ✎ (Enter saves, Esc cancels). Edits
  show an "(edited)" suffix and stay search-honest.
- **Delete** (the ×) leaves a tombstone in place; moderators can delete
  yours but never edit them.
- **Upload** by drag, paste or 📎 — files land behind unguessable
  `/u/{share}` links and inline as images or file cards.
- **Search** from the box in the channel header — server-side FTS,
  best-first ranking.
- A `/c/<id>` clip link in a message embeds itself as a playable card.

![Messages with reactions, edit affordances and a clip card](guide/img/05-chat-messages-reactions.png)

![Editing a message and typing indicators](guide/img/37-message-edit.png)

![Typing indicators](guide/img/38-typing.png)

![Full-text search](guide/img/06-chat-search.png)

![Clip link embedded as a card](guide/img/07-chat-clip-card.png)

## Voice and video

1. Click a voice channel (the seeded `Lounge`, for example) — you're in
   voice, no publish ceremony.
2. Talk. Mic audio streams as Opus with DTX (silence isn't transmitted);
   the panel shows every participant with their real connection health
   (loss and suppression ratios, not theater).
3. **camera off/on** toggles your camera — video publishes as a rung
   ladder (640×480 / 320×240 / 160×120) and adapts to your bandwidth.
4. Pin someone's tile and choose their rung if you want to override the
   adapter — badges stay honest about who chose what
   (`pinned native` vs `low bw — 160×120`).
5. **share screen** shares a window or display (sharer-only control).
6. **survival mode** caps everything at 160×120 on the floor — video keeps
   moving at ~64 kbps where other apps freeze.

![Voice room with participants and local preview](guide/img/12-voice-remote-tile.png)

![Two members on camera](guide/img/13-video-two-members.png)

![Honest rung badge on a pinned tile](guide/img/14-video-badge-pinned.png)

![Survival mode](guide/img/15-survival-mode.png)

![Screen share](guide/img/16-screenshare.png)

## Record and replay

1. Owner/admin: **REC** in the RECORDINGS panel records the channel's live
   publishers — one envelope-only file per person.
2. **stop** finalizes. Rows list size, duration and state.
3. Click a row → the player opens with a real timeline (scrub, seek) driven
   by range requests — nothing downloads the whole file first.

![Recordings panel with rec/stop and rows](guide/img/17-recordings-panel.png)

![Recording player with timeline](guide/img/18-recording-player.png)

## Cut a clip and share it

1. In the player, select a range on the timeline (keyframe-aligned cuts).
2. **cut** uploads the selection as a standalone clip — the browser does
   the cutting, the server stores opaque bytes.
3. **share** mints a public `/c/<id>` link. Anyone with the link gets a
   clean playback page — no login, no metadata about who recorded it.

![Cutting a clip from the recording player](guide/img/19-clip-cut-share.png)

![Public clip page](guide/img/20-clip-page.png)

## Record a multi-track session

1. Owner/admin: **rec session** starts a synchronized session — every
   publisher in the room is snapshotted into its own track file, all
   sharing one session id.
2. **stop session** finalizes everything at once.
3. Replay opens a single player: video tracks composite on one canvas, the
   audio tracks sum in the browser, in sync.

![Session player playing back multiple tracks](guide/img/21-session-player.png)

## Watch together

1. Open a recording and **load & watch** — you become the presenter.
2. Your play/pause/seek now drives everyone in the room; a banner shows who
   holds control, and you can hand it over or end the watch.

![Watch stage with presenter control](guide/img/22-watch-stage.png)

## Edit recordings into new videos

1. In the recordings panel, **new edit** (or **edit** on a row) opens the
   editor at `/edit/<id>`.
2. Drop sources onto lanes (video lane 0 full-frame, deeper lanes PiP;
   audio sources mix). Trim, arrange, reorder — everything is non-destructive
   metadata.
3. Inspector: per-segment gain/pan, fades, text overlays (drag, resize,
   z-order, opacity, font palette, word-wrap), filmstrip hover-scrubbing.
4. **export** renders a downloadable `.qov`; **share** mints a `/e/<id>`
   link that replays the edit for room members — membership is the gate.

![Clip editor timeline](guide/img/23-editor-timeline.png)

![Shared edit replay](guide/img/24-edit-share-replay.png)

## Moderate your server

Roles: member → moderator → admin → owner (account-level). Moderators kick,
ban, mute and delete; minting invites and channel settings stay admin+.

- **Role grants** are owner-only: open someone's member actions →
  `role…`.
- **Kick** removes membership and closes the session. **Ban** also blocks
  every re-entry seam until expiry or `unban` — bans are account-scoped
  and listed in the moderators' ban panel.
- **Mute** is enforced at the voice gates and tears down a live mic
  immediately, optionally expiring.
- Slowmode, bulk purge and account disable are covered in
  [GUIDE.md](GUIDE.md#moderation) — every refusal is an ERR on the wire,
  never a disconnect.

![Member actions on a roster entry](guide/img/27-member-actions.png)

![Moderators' ban panel](guide/img/28-ban-list.png)

![Audit trail](guide/img/31-audit-trail.png)

## Configure a channel

Owner/admin, from the sidebar's **channel settings**:

- per-channel **post/voice role thresholds** (who may post or publish),
- **lock** against anonymous (name-only) joins — claimed members present
  their session inline,
- **discoverable** to list the channel on the sign-in screen,
- topics, categories, ordering, rename and archive (archive hides without
  deleting; history, members and recordings move with a rename).

![Channel settings](guide/img/30-channel-settings.png)

## Link two servers

qord federation is invite-granular: the admin of server B mints an invite,
the user keeps their session on server A. No server-to-server protocol, no
shared accounts.

1. On B: mint an invite, **copy link** → `https://b.example/join/inv_…`.
2. Open B's link while signed in on A: the **foreign-join dialog** shows
   B's identity, prefills your A display name, and (if B advertises OIDC)
   offers a "sign in with …" popup that only returns a session after an
   explicit consent click.
3. Switch between A and B with the server switcher — each keeps its own
   session, rooms and identity. Tokens never leave the origin that issued
   them.

![Server switcher holding one session per server](guide/img/32-server-switcher.png)

![Foreign-join dialog](guide/img/33-foreign-join.png)

## Presence, settings, quick switching

- The sidebar roster shows who's online (away when their window hides for
  5 minutes); bots carry a `[bot]` tag.
- The ⚙ settings panel: device pickers (output switches live),
  rebindable mute/deafen/survival chords per server, survival toggle,
  default video rung, camera capture mode.
- `Ctrl+K` opens the fuzzy channel quick switcher — it reaches the
  channels your account belongs to.

![Sidebar roster with presence](guide/img/34-roster.png)

![Settings panel](guide/img/35-settings.png)

![Quick switcher](guide/img/36-quick-switcher.png)

## Run a bot

1. Owner/admin mints a bot into one room — over the WebSocket
   (`BOT_MINT name=musicbot room=general`) or the HTTP admin surface
   `POST /bots?token=<admin ses_>` (the `bot_` token is returned exactly
   once, stored only as a SHA-256 hash).
2. The bot connects like any client: `JOIN` → `AUTH bot_…` → publish audio.
   Bots are voice-only — chat, search, video and recording are refused
   server-side.
3. The bundled example streams a synthesized chord and proves the media
   path end-to-end:

   ```bash
   esbuild tools/bots/example.ts --bundle --platform=node --format=cjs \
     --outfile=tools/bots/example.cjs --log-level=warning
   node tools/bots/example.cjs ws://your.host/ws bot_… --gate inv_…
   ```

Full development guide (playback of files, mixed audio, streaming APIs):
[docs/BOTS.md](BOTS.md).

## Where to go next

- [GUIDE.md](GUIDE.md) — every feature, toured
- [OPERATIONS.md](OPERATIONS.md) — configuration, storage providers,
  clustering, backups, upgrades
- [PROTOCOL.md](PROTOCOL.md) — the wire, for bots and alternative clients
- [BOTS.md](BOTS.md) — building bots on the QOV audio path
