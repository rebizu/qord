# qord fresh-eyes self-host checklist (owner-run, < 15 min)

The repeatable release-gate walkthrough: from a clean `deploy/data` to a
working instance with two members, voice/video, a recording, a clip, a
share link, a moderation round trip, a reaction and a join link — plus an
optional two-node clustering pass.
Every step lists the command (or click) and the **expected outcome** — if a
step doesn't produce it, the gate fails.

Prereqs: Docker + docker compose, a desktop browser, and a second browser
window (or private window) for the two-member steps.

## Bring-up (~2 min after the first image build)

1. **Start the stack** (from `deploy/`):
   `docker compose up --build -d`
   → the first build takes a few minutes; afterwards
   `docker ps` shows `deploy-qord-1` as `Up … (healthy)` within ~15 s.
2. **Read the one-time tokens**:
   `docker compose logs qord | grep -E 'token|bootstrap'`
   → one `token (room invite): tok_…` line and one
   `bootstrap (claim the owner account, one-shot): boot_…` line (with
   `QORD_PUBLIC_URL` set, a `setup: open <url>` line as well).
   Save them. They are printed **once** for a fresh database.
3. **Open** `http://localhost:8080` → the login screen renders a
   **setup card** (a fresh install is awaiting its owner).
4. **Claim the owner account**: on the setup card, enter a display name,
   paste the `boot_…` token (the card shows the log-grep command with a
   copy button), *claim owner account* → you land in `general` as
   `name#1234` with the **owner** role (the one-shot bootstrap claim
   creates the owner account and its standing membership). A wrong or
   burned token shows the server's error inline and keeps the card;
   *claim a regular invite instead* falls back to the classic form.
5. **Mint a member invite**: invites panel → mint for `general`, 1 use → an
   `inv_…` token appears.

## Two-member pass (~3 min)

6. **Second window**: open `http://localhost:8080`, claim the `inv_…` token
   with a different name → both windows show **two members** in the list.
7. **Chat**: send a message from each window → both see both messages;
   search (magnifier) finds them.
8. **Voice**: join the voice channel in both windows → both member tiles
   show speaking rings when you talk. Allow microphone when asked.
9. **Video**: turn on the camera in one window → the other shows the tile
   with the quality HUD; the badge reads `native` (or `160×120` after a
   rung switch).

## Record → replay → clip → share (~3 min)

10. **Record**: start the camera/mic publisher, then in the recordings panel
    press **record** on the sid → the panel shows `recording`.
11. **Stop** after ~10 s → the row finalizes with a size and duration.
12. **Replay + scrub**: open the recording → the player decodes; scrub the
    timeline back and forth → picture follows the keyframe index.
13. **Clip**: mark a range, cut → the clip appears in the panel with the
    cutting client's duration.
14. **Share**: open the clip's `/c/<id>` link in a NEW private window (no
    login) → the public player plays it. Deleting the clip 404s the page.
15. **Watch together** (optional): from the recordings panel start *watch
    together* → the stage appears above chat in BOTH windows; play/pause/seek
    follows the presenter.

## Mixed recording + editor check (~3 min)

16. **Mixed record**: in window one turn on the camera (mic already in from
    step 8) → window two shows ONE video tile. Record ~10 s, stop → the
    recordings panel gains ONE row for the person (not separate video and
    audio rows).
17. **Editor probe**: press **edit** on that row → the source chip reads
    `mixed` and the timeline holds BOTH a video and an audio segment for
    it. Text overlays: add one, drag/rotate/resize it by its handles,
    press Enter inside it for a second line, scrub → it renders over the
    frames. v0.9.0 additions: drag it near the canvas center → red snap
    guides appear and it docks; the row's ▲/▼ re-orders z (draw order
    flips); set `alpha` 0 → it vanishes; toggle wrap + width → a long
    line wraps; the `font` select switches sans/serif/mono; hovering a
    video segment previews the frame under the cursor; a bot-recorded
    audio file shows its REAL length (stream-uptime stamps no longer
    inflate durations). Inspector: select the audio segment, set
    `gain 0.25` + `pan 0.5` → the preview plays quieter and panned.
17b. **Share an edit**: press **share** → the status line shows a copied
    `/e/<id>` link → open it in window two (a member) → the edit replays
    with play/seek and meters. Logged-out (clear localStorage) the link
    shows the sign-in gate; a member of ANOTHER room gets the not-a-member
    gate. Deleting the edit kills the link (404).
18. **Listen test** (headphones on — this is the one only ears can do;
    THE blocking pre-tag checkpoint for a release cut):
    - play the mixed recording in the **session player** and through
      **watch together** in window two → voice is continuous: no crackle,
      no double-speed, no picture/sound drift;
    - with the combined publisher live, turn the camera OFF → window two
      keeps hearing the mic without a glitch (combined → audio-only
      switch), and turning it back on restores the picture;
    - export an edit with a gain/pan-adjusted audio segment (the `.qov`
      downloads) and replay it → the loudness change is audible (pan is
      monitor-only in v1 — exported audio stays mono).

## Bots (optional, ~1 min, needs node)

19. **Mint a bot** (HTTP — the web client has no bots UI):
    `curl -X POST "http://localhost:8080/bots?token=<ses_…>" -d '{"name":"jingle","room":"general"}'`
    → `201` with the `bot_…` token in the body, shown **once**.
20. **Stream audio**:
    `node tools/bots/example.cjs ws://<host>:8080/ws <bot_token>`
    → the member list shows `jingle [bot]` and the voice panel plays the
    synth chord. File playback: add `--file song.wav` (native WAV;
    MP3 needs the optional decoder — see `tools/bots/README.md`), or
    `--mixed song.wav` to publish through the combined mixed path.

## Moderation + link sharing (~2 min, needs the two windows still open)

21. **Grant a moderator**: window one (owner) → window two's member in the
    list → `⋯` → `role…` → `moderator` → window two's account is now a
    moderator (window two's `⋯` menu on OTHERS now offers kick/ban/mute).
22. **Delete a message**: window one posts a message → window two hovers
    it and presses the `✕` button → it tombstones to "message deleted" in
    BOTH windows, and the magnifier no longer finds its text.
23. **Mute + recover**: window two → window one's `⋯` → `mute` → window
    one's live mic tears down and publishing refuses while muted (the
    server gate, not the local mic toggle); `⋯` → unmute restores it.
24. **Slowmode**: window one → *channel settings* → slowmode `5` → window
    two posts twice quickly → the second ERRs with the remaining wait →
    set the field back to `0`.
25. **React**: window two hovers window one's message → the quick palette
    appears → click `👍` → the chip with count `1` (and your name) shows
    in BOTH windows; click it again → the chip disappears (aggregates
    converge without reload).
26. **Share a join link**: window one → invites panel → mint (any uses) →
    **copy link** → open `http://localhost:8080/join/inv_…` in the private
    window → the join page shows the server name and hands the token into
    the login pre-filled; claiming it lands the third member in `general`
    (and the login switcher now lists the session).

## Clustering pass (owner-run, ~5 min, optional — needs the cluster stack)

Runs the two-node stack (`docker compose -f docker-compose.cluster.yml
up --build -d`); needs a **second browser profile or private window** per
node you test through. `QORD_PUBLIC_URL` defaults to the loopback ports —
this pass is single-machine only.

27. **Land on the owner**: open `http://localhost:8081` (node A), sign in
    (bootstrap token from `docker compose logs qord-a`), join `general` →
    normal room. Open `http://localhost:8082` (node B) in the private
    window, sign up, join `general` → the client relocates to node A —
    chat and presence work as if it were one server.
28. **Cross-node sidebar**: through node A, create a channel (e.g. `fps`)
    → within ~2s the node-B window's sidebar shows it (registry outbox).
29. **Rename moves a live room**: join the new channel from the node-B
    window; through node A rename it → the node-B window's tab stays
    connected, the room moves under the new name, messages keep flowing.
30. **Archive kicks across nodes**: archive the channel through node A →
    the node-B member is kicked in place (banner), standing membership
    intact.
31. **Node death re-homes**: `docker compose -f docker-compose.cluster.yml
    stop qord-b` → the node-B window loses its socket; ~20s later, join
    the same channel from a fresh client on **node A**, then
    `start qord-b` again and join through **B** → no relocation loop, the
    room is served by whoever owns it now (expiry re-home).

## Housekeeping

- Stop: `docker compose down` (data persists in `deploy/data/`).
- Reset everything: `docker compose down` then delete `deploy/data/`
  (this erases accounts, recordings and clips — the tokens from step 2 die
  with the database).
- Caps and retention: see the env table in the README self-host section.
