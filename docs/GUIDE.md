# qord feature guide

A walk through everything qord does, with screenshots of the real app. Every
image here was captured from a live instance by
[`tools/guide/tour.ts`](../tools/guide/tour.ts) (headless Chrome, fake
camera/mic, node bots for the remote participants) — nothing is mocked.

Run your own instance first: see the [README](../README.md) for the
two-minute path (`cd deploy && docker compose up --build -d`).

## Getting in

### The fresh-install setup card

A brand-new server prints two tokens **once** into its log:

```
token (room invite): tok_… (room: general)
bootstrap (claim the owner account, one-shot): boot_…
```

Open the server in a browser and it knows it is awaiting its owner: the
login screen shows a **setup card**. Enter a display name, paste the
`boot_…` token from the log (the card prints the exact `docker compose
logs qord | grep bootstrap` command with a copy button), and claim — you
land in `#general` as the owner. The token only ever lives in the server
log; the first claim wins.

![Fresh-install setup card](guide/img/02-login-setup-card.png)

### Everyone else: claim an invite

The owner mints invites (invites panel → mint). Anyone with an invite
pastes it on the login screen, picks a display name, and lands in the
room as `name#1234`. Sessions persist across reloads; logging out
revokes the session server-side.

![Classic login](guide/img/01-login-classic.png)

### Browse before sign-in

The login screen lists **discoverable** channels (admins flip this per
channel), so visitors can see what a community looks like before
claiming anything.

![Channel browser](guide/img/04-channel-browser.png)

### More than one server

The client is a user agent holding N servers: add as many as you like
from the login screen's server switcher. Invite links
(`/join/<token>`, `qord://join/<token>`) open a foreign-join dialog that
shows the target server's identity before you commit — a token for
server X is only ever sent to X.

![Server switcher](guide/img/32-server-switcher.png)

![Foreign join dialog](guide/img/33-foreign-join.png)

## Chat

Messages persist per channel (full-text search included). Hover a
message for the quick-reaction palette; aggregates show as chips with
the reactors' names.

![Chat with messages and reactions](guide/img/05-chat-messages-reactions.png)

### Search

The header box searches the current channel's history, best matches
first (FTS-backed; on SQLite via FTS5, on Postgres/MySQL via their
native full-text engines).

![Search](guide/img/06-chat-search.png)

### Clip links embed themselves

Paste a clip link (`/c/<id>`) into chat and it renders as an inline
player card — click to watch without leaving the conversation.

![Inline clip card](guide/img/07-chat-clip-card.png)

## Voice

Click a voice channel to join. Participants appear with speaking rings;
push-to-talk (hold-key, Ctrl+Shift+M to mute) and VAD with Opus DTX
silence gating are built in — the DTX suppressed-bytes counter lives
under *settings & machinery*.

## Video

Turn the camera on and you publish a simulcast ladder — the capture mode
(settings → network → camera capture) decides how many rungs: the default
320×240 @ 15 fps publishes native + the 160×120 floor; 640×480 @ 15 fps
and `adaptive` add a third 640×480 rung on top (the WASM encoder carries
it — every modern browser; without it the camera stays at the default
honestly). At 640×480 the mic rides every rung, so viewers hear you at
any quality. Every remote tile carries an honest quality HUD —
resolution, rung, bitrate, fps, loss — and a rung picker: `auto` adapts
to your REPORTed bandwidth (three rungs now), or pin a rung manually
(the badge names the cause: `pinned 640×480`, `pinned 160×120`,
`low bw — 160×120`). `adaptive` publishers show the measured encode time
in *settings & machinery* — the choice is visible, never hidden.

![Voice with two camera tiles](guide/img/12-voice-remote-tile.png)

![Self preview and remote tile](guide/img/13-video-two-members.png)

![Pinned rung badge](guide/img/14-video-badge-pinned.png)

### Survival mode

One toggle, top of the panel: receive pins to the 160×120 floor, your
own publish drops to the low rung only. It keeps video alive at
64 kbps where other apps freeze — the badge says `survival` so nobody
wonders why the picture is small.

![Survival mode](guide/img/15-survival-mode.png)

### Screen share

`share screen` publishes your screen with QOV's text-optimized preset
(crisp UI text at low bitrates); the tile shows a live viewer count.

![Screen share](guide/img/16-screenshare.png)

## Recording & replay

Admins can record any published sid (or a whole room with *rec
session* — every publisher is auto-attached into one session group).
Recordings stream to disk envelope-only (the server never parses
media) and appear in the sidebar's recordings panel.

![Recordings panel](guide/img/17-recordings-panel.png)

The built-in replay player scrubs via the keyframe index.

![Replay player](guide/img/18-recording-player.png)

### Clips

Cut a keyframe-aligned slice of any recording and either download it
or **cut & share** it — the server stores the bytes opaquely and mints
a public share link (`/c/<id>`, 8-char Crockford id, no login needed
for playback).

![Cut and share a clip](guide/img/19-clip-cut-share.png)

![Public clip page](guide/img/20-clip-page.png)

## Watch together

`watch together` on any recording puts a synchronized stage above the
chat: the presenter loads and plays, everyone follows. Control can be
handed over; leaving never disturbs the rest.

![Watch together stage](guide/img/22-watch-stage.png)

### Recording sessions

`rec session` groups every publisher into one session; the session
player syncs multi-track playback in the browser (mixing happens
client-side — the server never decodes anything).

![Session player](guide/img/21-session-player.png)

## Clip editor

`edit` on a recording (or *new edit*) opens the full-page editor:
video+audio lanes, clips/recordings/sessions as sources, fades,
per-segment gain/pan, rich text overlays with drag/snapping/opacity,
scrubbing filmstrip thumbnails, and a client-side export to one
shareable `.qov`.

![Editor timeline](guide/img/23-editor-timeline.png)

### Shared edit replay

Edits mint public share ids too: `/e/<id>` replays the edit through
the same playback engine, gated on room membership — the viewer needs
to be a member of the edit's room, nothing else leaks.

![Shared edit replay](guide/img/24-edit-share-replay.png)

## Moderation

Account-level moderators (and owners/admins) get per-member actions:
kick, ban (timed), voice mute, purge of recent messages, and
owner-only account disable and role grants. Roles are granted with
`role…` and take effect on live sessions immediately.

![Member actions](guide/img/27-member-actions.png)

Bans are listed and revocable in place; the audit trail records every
admin verb's outcome (newest first, filterable) for accountability.

![Ban list](guide/img/28-ban-list.png)

![Audit trail](guide/img/31-audit-trail.png)

### Channel settings

Per-channel settings: topic, post/voice minimum roles, and entry
policy (anonymous joins, discoverability). Every room role is
granular; account-level roles always fold in.

![Channel settings](guide/img/30-channel-settings.png)

Invites are minted per room with use counts and expiry, revocable, and
double as the only room-access mechanism (auth tokens only — no SMTP,
no passwords).

![Invites panel](guide/img/29-invites-panel.png)

## Bots

Building a bot? [BOTS.md](BOTS.md) is the full development guide
(library, audio sources, mixed mode, raw wire). Admins mint bot
accounts (`BOT_MINT` or `POST /bots`) with hashed,
revocable `bot_` tokens. Bots are voice-only publishers: the example
bot in [`tools/bots`](../tools/bots) streams a synth, a WAV/MP3 file,
or a mixed audio+video stream into any room:

```bash
node tools/bots/example.cjs ws://your-server/ws bot_… --mixed --room vc:general
```

Bots appear in participant lists with a `[bot]` tag and are enforced
voice-only server-side (no chat, no search, no recordings).

## Native desktop app

The Electron shell (`apps/native`) wraps the same client with a
first-run server connect screen, tray integration, and
`qord://join/…` deep links. Linux AppImage/deb are build-verified;
macOS/Windows packaging is owner-run (see `apps/native`).

## The v1.0 chat surface

Captured live by `tools/guide/tour-batch.ts` — the same
nothing-mocked rule as every shot above.

### Presence — the roster

The channel sidebar lists every account with a live socket, server-wide.
Away (hollow dot) is client-driven: a hidden window for five minutes.

![presence roster](img/34-roster.png)

### Settings — one calm surface

The ⚙ in the header opens devices (output switches live, mic/camera at
the next open), rebindable mute/deafen/survival chords stored per
server, the survival toggle, a default rung for new video tiles
(320×240 native / 160×120 / 640×480), the camera capture mode, and the
about panel.

![settings](img/35-settings.png)

### Ctrl+K — the quick switcher

Fuzzy filter over the channel list with category headers; Enter lands in
the channel through a fresh connection, so history and presence come
back fully. The sidebar's "find channel" affordance opens the same
switcher.

![quick switcher](img/36-quick-switcher.png)

### Editing your own messages

Hover a message you sent → ✎ → inline editor (Enter saves, Esc
cancels). Author-only by design: moderators can delete others'
messages but nobody edits another person's text. Edited rows show an
"(edited)" suffix, and search finds the new wording, not the old.

![message editing](img/37-message-edit.png)

### Typing indicators

Live-only, never stored: a small line above the composer ("owner is
typing…" — several people at three or more), expiring after four
seconds of silence and cleared the instant the message lands.

![typing indicator](img/38-typing.png)

## Self-hosting & operations

Everything runs in one container (self-contained SFU + web client)
with all state in a volume. Postgres/MySQL are first-class storage
providers (`QORD_DB_PROVIDER`), multi-node clustering ships behind
`QORD_NODE_ID`, and recording retention/limits are env-tuned. See
[OPERATIONS.md](OPERATIONS.md) for the operational details and
[deploy/](../deploy) for compose files, the Caddy TLS variant, and the
owner checklist.
