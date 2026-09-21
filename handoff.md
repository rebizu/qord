# QOV Chat — Project Handoff ("Qord")

> Handoff document for a new project: a self-hostable community chat with voice and
> video built on QOV + a QOV-S SFU. Positioning: **"Discord for bad internet"** —
> low-bandwidth video floor, royalty-free codec stack, runs on weak hardware, and a
> self-host story Discord will never offer. Working title *Qord* (alternatives: Kova, Relay).
>
> This repo (`qov-sp`) stays the format home; the new project consumes it. All file
> references below are `qov-sp` paths unless prefixed otherwise.

---

## 1. Stack decisions

### Server: C# / .NET 8 (v1)

- WebSockets are built in: ASP.NET Core's Kestrel serves them natively
  (`app.UseWebSockets()`, `System.Net.WebSockets`) — no third-party library needed.
  `System.IO.Pipelines` handles the text-line control framing.
- The SFU is I/O-bound — 20-byte header parse + buffer copy + text control lines — so
  performance is a non-issue at conference-room scale; .NET adds headroom (better tail
  latency and per-connection memory) if rooms grow large.
- **Self-host story:** `dotnet publish --self-contained -p:PublishSingleFile=true`
  gives one binary per OS — the artifact you hand to communities, no runtime install.
- **Reference adjacency:** the most battle-tested QOV-S machinery lives in
  `csharp_qov/QovStreaming.cs` (40+ xUnit cases incl. real-socket loopback and loss
  tests). The SFU lives in the same solution and reuses those harness patterns.
- **Accepted trade-off:** the protocol contract is maintained twice — TS in
  `packages/protocol` for the clients, C# in the server. Mitigation: golden
  control-line transcript tests run against both sides in CI; the TS selftest remains
  the executable spec of the media path.
- **Honest limitation (same under Node):** .NET has no stable WebTransport server API
  either. v1 ships WebSocket-only (port 443, traverses everything, no TURN). The
  datagram leg — where NACK/FEC actually pay off — remains a documented v2 Go sidecar
  (quic-go) behind the same control protocol; the QOV-S core is carrier-agnostic by
  design (streaming spec §1), so the swap stays safe by construction.
- Persistence: `Microsoft.Data.Sqlite`. Auth v1: invite/room tokens only (no SMTP).

### Web client: Svelte 5 + Vite + TypeScript

- Chat-grade dynamic state (presence, tile grids, live stats, message lists) in vanilla
  DOM is where the current repo's approach stops scaling; Svelte is the smallest step up
  from vanilla TS, with no vdom overhead for 30 fps tile-stat updates.
- The media path stays framework-free: `qov-streaming.ts` + WebCodecs
  (`AudioEncoder`/`VideoEncoder`) inside plain TS modules; Svelte components subscribe
  to a stats store.

### Native client: Electron wrapping the same web build (v1)

- Answer to "web + native?": **one codebase, two shells.** `apps/web` builds once;
  Electron loads the same `dist`.
- Electron is chosen over Tauri for v1 because screen share is the flagship feature and
  `getDisplayMedia` is reliable on Win/macOS/Linux in Electron (main-process
  `setDisplayMediaRequestHandler` plumbing). Tauri's Linux webview (webkitgtk) lacks
  display capture. Revisit Tauri when that matures.
- Native-only capabilities: global push-to-talk hotkey, tray, auto-start, per-OS
  screen/window picker.

### Monorepo layout (pnpm workspaces)

```
qord/
  packages/qov/       # extracted from qov-sp src/: qov-types, qov-encoder, qov-decoder,
                      # qov-streaming, qov-adaptation, qoa, dct, dct-decode, motion,
                      # exp-golomb, range-coder, color-utils, lz4
  packages/protocol/  # client-side SFU control layer: text-line verbs, sid framing
  apps/web/           # Svelte client
  apps/native/        # Electron shell (loads apps/web dist)
  server/             # C# .NET SFU (Qord.Sfu): rooms, sessions, replay rings,
                      # rung picker, sqlite — plus Qord.Sfu.Tests (xUnit)
  tools/              # loss simulator, load generator, TS selftests
```

---

## 2. SFU architecture (design already agreed — summary)

Star topology: every publisher sends once to the SFU; the SFU copies per subscriber.
The SFU reads the **envelope** (QOVP 20-byte header + text control lines) and never
opens payloads — no decode, no re-encode, no MCU.

Four jobs:

1. **Fan-out** — rooms of N participants; egress is the capacity unit
   (~542 kbps per video rung per viewer at call settings; a 250 Mbps VPS serves
   ~450 viewer-streams).
2. **Simulcast = one QOV-S session per rung.** No format change: a publisher wanting
   two tiers runs two parallel QOV-S senders (independent CONFIG headers + seq spaces).
   Ladder rungs (native → 160×120) become layer definitions for free.
3. **Replay window** — 2–3 s ring buffer of packets (incl. FEC parity) per session,
   serving subscriber NACKs locally. Dead weight over WebSocket (stream mode) but build
   it now; it pays off the moment a datagram carrier exists.
4. **Keyframe gating** — publishers announce `KEYFRAME frame_id=N` as a control line
   (keeps "carrier never parses payload" purity); the SFU admits new subscribers and
   rung switches only at announced keyframes, with a ≤1/s token bucket per publisher
   (spec §7 requirement).

Responsibility split:

- **SFU, per viewer:** rung selection from that viewer's `REPORT` (loss/RTT/buffer).
- **Publisher, per rung:** the existing adaptation ladder. The SFU merges subscriber
  REPORTs per rung (worst loss, max RTT, min buffer) into one synthetic `REPORT`
  upstream — the publisher adapts to its worst subscriber, same as a 1:1 call today.

Control verbs (text lines, UTF-8, `\n`-terminated; binary media framed as
`[u8 sid][u8 mediaType][QOVP packet untouched]`):

```
JOIN <room>              AUTH <token>
PUBLISH <sid> <video|audio>          UNPUBLISH <sid>
SUBSCRIBE <sid> [rung=auto|1|2]      UNSUBSCRIBE <sid>
KEYFRAME frame_id=N      (publisher → SFU announcement; SFU → publisher request reuses
                          the existing §2.2 KEYFRAME control, rate-limited)
```

This lands in the streaming spec as an informative "SFU topology" annex — in the
carrier-agnostic model an SFU is simply a carrier that implements selective forwarding.

---

## 3. Features (tiered)

### MVP v0.1
- Accounts/invite tokens; communities → channels (text + voice).
- Text chat: markdown, persisted history (SQLite), uploads.
- Voice channels: join/leave, VAD + push-to-talk, Opus 16 kHz mono speech chunks over
  QOV-S with DTX silence gating (port from `call.ts` — the RMS gate is built), mic AEC/
  NS/AGC via browser constraints.
- Presence: online/away, mute/deafen, speaking indicator.
- Camera video, 1:1 → N: two-rung simulcast, SFU per-viewer rung, join mid-GOP.
- **Screen share** (flagship): monitor/window picker, "optimize for text" preset
  (screen-tuned encoder settings), viewer count.
- Per-tile quality HUD (see UI section — this is the brand).

### v0.2
- Manual rung override + low-bandwidth badge; DTX stats surfaced.
- Stream recording → QOV VOD files (server writes the bitstream it already receives —
  no transcode farm); clip cutting on keyframe boundaries.
- Message search; roles/permissions (basic admin).
- Native client GA: global PTT hotkey, tray.
- Self-host kit: docker-compose, invite tokens, per-room bitrate budgets and caps.

### v0.3 (differentiators)
- Watch-together rooms (synchronized QOV playback via the SFU).
- Inline QOV player for clips shared in chat (single-file web component).
- "Survival mode" as a first-class feature: the 160×120 rung floor marketed honestly —
  "keeps video alive at 64 kbps where other apps freeze."
- Bot API (music bots emit Opus chunks).
- E2EE DMs (MLS — large, explicitly later). Federation between SFUs (room links).

### Non-goals for v1
- Game-streaming-grade 60 fps motion — the worst case for this codec family; position
  screen share (UI content, QOV's best case) first.
- Mobile native apps. Mobile web is a stretch target; Safari/WebKit WebCodecs quirks
  need early testing, and the QOA path is the fallback (it already exists in TS).
- Channel-wide E2EE.

---

## 4. UI / UX

### Principles
1. **Discord-shaped.** Server rail / channel list / main pane / user panel. Zero
   learning cost for the target user; the differentiator is under the hood, not in
   navigation.
2. **Honest quality.** Adaptation is visible, never hidden: a tiny per-tile badge
   (`rung 2 · 197 kbps · 1.2% loss`), and an expandable "machinery panel" per stream
   showing ladder events, NACK/FEC counters, RTT, DTX — carried over from the call
   demo (`call.html` already renders this feedback→knob loop; it is the product's
   personality and its support story). Collapsed by default; one keystroke to reveal.
3. **Calm.** Dark theme default, monochrome + one accent color, no decorative
   animation; respect `prefers-reduced-motion`.
4. **Keyboard-first.** Ctrl+Shift+M mute, Ctrl+Shift+D deafen, Ctrl+K quick switcher,
   hold-key push-to-talk (configurable; global hotkey in native).

### Layout sketch

```
┌───┬──────────────┬───────────────────────────────────────────────┐
│ S │ # general    │  [chat view]              [voice channel view]│
│ e │ # dev        │  message list              ┌────┐ ┌────┐      │
│ r │              │  (virtualized)             │ A  │ │ B  │      │
│ v │ 🔊 voice     │  composer ────────────     │    │ │    │      │
│ e │   ● A (2 rung│  uploads: QOV clips        └────┘ └────┘      │
│ r │   ○ B        │  play inline                ┌────────────┐    │
│ s │   ○ C [128k] │                             │ C (screen) │    │
│   ├──────────────┤                             └────────────┘    │
│ + │ 🎙 🔊 ⚙ me   │  tile menu: pin · rung · stats               │
└───┴──────────────┴───────────────────────────────────────────────┘
```

### Screens
- Token import / login.
- Community + channel list; chat view (virtualized list, composer, inline QOV player).
- Voice channel: tile grid (speaker-spotlight beyond 4 tiles), speaking ring, tile
  context menu (pin / force rung / stats panel).
- Screen share: streamer side = picker + "optimize for text" toggle + preview + viewer
  count; viewer side = quality selector + fullscreen.
- Settings: devices, keybinds, theme, network (force rung, built-in loss simulator for
  demos), about.
- Admin: tokens, room caps, bitrate budgets.

### Voice UX details
- Click a voice channel → instant join; camera OFF by default, one click to enable.
- Connection chip shows carrier (WS relay now; datagram later) — honest about mode.
- Leaving voice ≠ leaving the community; leaving with a live stream asks to confirm.
- DTX is user-visible in settings ("don't transmit silence") with a suppressed-bytes
  counter, because it's a feature, not a hidden optimization.

---

## 5. Milestones (cut-lines, in the repo's gate style)

| M | Scope | Gate |
|---|---|---|
| **M0** Foundation (~1 wk) | Monorepo; extract `packages/qov` with existing selftest green; SFU skeleton (rooms, tokens, framing); text chat persisted; web client shell | Two browser windows chat live; `npm run selftest` green inside the workspace |
| **M1** Voice (1–2 wk) | Voice channels N-way audio via SFU (publish once, fan out); VAD + PTT; Opus DTX; presence; speaking rings | 3-way audio; loss simulator shows DTX suppression; no echo with AEC constraints |
| **M2** Video (2 wk) | Camera 2-rung simulcast; SFU rung picker + keyframe gating; REPORT merge → publisher ladder; quality HUD | 3-way video; two viewers on different rungs simultaneously; join mid-GOP shows picture ≤1 s; rung switches only at keyframes |
| **M3** Screen share + native (2 wk) | `getDisplayMedia` → QOV (optimize-for-text preset); Electron shell; PTT hotkey; tray | Screen share readable at low rung under simulated 300 kbps; native captures on all 3 OSes |
| **M4** Self-host + VOD (2 wk) | Stream recording → QOV file + inline replay; clips; docker-compose; tokens/caps; docs | Recorded stream scrubs via keyframe index; fresh-eyes self-host from README in <10 min |

---

## 6. Reuse map from `qov-sp`

| New location | From | Notes |
|---|---|---|
| `packages/qov/*` | `src/qov-*.ts`, `qoa.ts`, `dct*.ts`, `motion.ts`, `exp-golomb.ts`, `range-coder.ts`, `color-utils.ts`, `lz4.ts` | Extract verbatim; keep `qov-sp` conformance as the source of truth |
| `packages/protocol` | `src/qov-streaming.ts` control layer + `qov-streaming-spec.md` §2 | Add SFU verbs + sid framing |
| SFU server | `csharp_qov/QovStreaming.cs` (patterns) + `tools/qovs-relay.mjs` (spirit) | Replay-window and loopback/loss xUnit harness patterns; the old relay stays a test carrier |
| Voice capture path | `call.ts` mic pipeline | Capture clock, AEC constraints, DTX RMS gate, Opus via WebCodecs |
| Quality HUD + ladder wiring | `call.ts` + `src/qov-adaptation.ts` | Carries over with its unit tests (selftest + C# xUnit precedents) |
| Screen-share encoder settings | BANDWIDTH-EXPLORATION.md knobs | Dead-zone/block-skip measured wins are screen-content wins |

---

## 7. Risks & honest caveats

- **.NET/WebTransport gap** — v1 is WebSocket (stream mode): SFU value = fan-out,
  simulcast, keyframe gating; the NACK cache idles until a datagram carrier lands.
  Mitigation: carrier abstraction from day one; Go sidecar is a v2 item, not a rewrite.
- **Dual protocol contract** — control verbs exist in TS (`packages/protocol`) and C#
  (`server/`). Mitigation: golden control-line transcript tests executed against both
  implementations in CI, so drift fails a gate rather than a call.
- **Electron heft** — accepted for capture reliability; Tauri revisit documented.
- **Safari/iOS** — WebCodecs AudioEncoder (Opus) support must be verified early if
  mobile matters; QOA fallback exists but sounds worse. Mobile web = stretch.
- **Egress cost/abuse** — per-room bitrate budgets, participant caps, tokens; publish
  the sizing math (~0.55 Mbps per viewer per video rung).
- **Keyframe storms** — mass join triggers publisher keyframes; ≤1/s token bucket plus
  staggered admission (joiners share the next keyframe instead of each requesting one).
- **Replay-ring memory** — bound total buffered bytes per room, not per session.
- **Solo-timeline optimism** (this repo's own documented risk) — milestones are
  cut-lines: features slide, quality gates don't.

---

## 8. Open decisions (project owner)

1. Name and branding (working title *Qord*; accent color, wordmark).
2. Auth: tokens-only v1 (recommended) vs full accounts (needs SMTP + reset flow).
3. Repo strategy: fresh `qord` repo consuming extracted `packages/qov`, vs monorepo
   absorbing `qov-sp` (recommended: fresh repo; qov-sp stays the format home).
4. Mobile web priority (decides how early Safari WebCodecs gets tested).
5. Rung count for v1: 2 (native + 160×120) vs 3 (add the letterbox mid-rung from
   BANDWIDTH-EXPLORATION). Recommended: 2, add the third when a use case demands it.
