# Plan: QordBot Library — Extract Bot Core From the Example

Track: bot-core_20260925 · Spec: [spec.md](./spec.md)
Workflow: [conductor/workflow.md](../../../conductor/workflow.md) (TDD, phase
checkpoints, git notes). All paths repo-relative.

## Phase 1: @qord/bot package + QordBot handshake (TDD) [checkpoint: p1]

- [x] Task: Write failing node tests with an injected fake socket:
      connect() sends nameless JOIN then AUTH, resolves identity with
      role=bot, rejects non-bot identity; line sequence asserted exactly
- [x] Task: Implement `packages/bot` skeleton (package.json/tsconfig, deps:
      protocol, qov, voice, bot-media) + `QordBot.connect()` — tests green
- [x] Task: Phase Verification & Checkpoint (Refer to workflow.md)

<!-- checkpoint evidence (Phase 1): red = unresolved src; green = 6
  handshake checks: nameless JOIN is `JOIN <room>` (no name=), AUTH is
  answered OK-first with IDENT as a separate event line (fixture had to
  match real server order), identity exposure incl. role, member rejection
  with named error + never publishes, anonymous rejection. Strict-mode
  addendum: SfuConnection.sendMedia widened to Uint8Array | ArrayBuffer —
  TS 5.9 BufferSource generics reject ArrayBufferLike-backed views; @qord/bot
  is the first send-path consumer under tsc. pnpm -r build 0 errors, bot +
  protocol suites green. Commits 8881429, 6a433ef.
-->


## Phase 2: play()/stop()/close() pump (TDD) [checkpoint: p2]

- [x] Task: Write failing tests: play() emits PUBLISH then CONFIG, pumps a
      scripted PcmSource on the frame cadence (timer-driven), sends
      SPEAKING on/off, sends UNPUBLISH at EOS, resolves; stop() halts the
      pump mid-stream; close() idempotent; play() after close rejected
- [x] Task: Implement the encode pump (QovEncoder + QovStreamSender +
      SpeakingAnnouncer wiring) — tests green
- [x] Task: Phase Verification & Checkpoint (Refer to workflow.md)

<!-- checkpoint evidence (Phase 2): 10 pump checks green — wire order,
envelope flow, source close, stop-early unpublishes, BYE-once (duplicate
removed: SfuConnection.close owns BYE), announcer disable. DESIGN FINDING:
stop() resolves the play promise directly; interval-clear-only deadlocks a
pending await and drains the event loop. Commit 0b8f2f6.
-->

## Phase 3: Example rewrite + live regression [checkpoint: p3]

- [x] Task: Rewrite `tools/bots/example.ts` as a thin CLI over QordBot:
      same flags, same checks/output, sources composed via bot-media;
      rebuild example.cjs
- [x] Task: Live regression against a container: synth, `--file` WAV,
      `--file` MP3, `--source` module gates all exit 0 (record evidence)
- [x] Task: Phase Verification & Checkpoint (Refer to workflow.md)

<!-- checkpoint evidence (Phase 3): all four gates live-GREEN vs container
  (synth 39 env rms 0.102; 44.1k stereo wav rms 0.431; mp3 optional-decoder
  rms 0.088; external module rms 0.212). ORDER TRAP: SUBSCRIBE needs the
  sid live — gate listener attaches AFTER play() (PUBLISH+CONFIG go out
  synchronously before play's first await). play() returns the encoded-
  frame count; gate frame check is STREAM_MS/100 - 2. Commit 362ea70.
-->

## Phase 4: Docs + battery [checkpoint: p4]

- [x] Task: `tools/bots/README.md`: "write your own bot" section with the
      QordBot API as the primary path; tech-stack layout line for
      packages/bot
- [x] Task: Full battery: `pnpm -r build`, all package tests,
      `npm run selftest`, `dotnet test server/Qord.slnx`; golden diff empty
- [x] Task: Phase Verification & Checkpoint (Refer to workflow.md)

<!-- checkpoint evidence (Phase 4): README QordBot section (connect/play/
  stop/close + the two traps: nameless join, interval-not-rAF); tech-stack
  lists packages/bot. Battery: pnpm -r build 0 errors; 17 TS suite-green
  lines; dotnet 230/230; selftest GREEN; golden diff empty. Owner-requested
  memory: bot development documentation saved (bot-development-docs.md).
-->

## Phase: Review Fixes
- [x] Task: Apply review suggestions 768156d
  - High (bot-core): QordBot.close() resolved play via stop() + play()
    guards post-await sends — close-during-play deadlock with regression
    test (pump.test.ts)
  - Low (file-playback): Mp3FileSource dead premature-EOS branch removed;
    ProbeSource probed-flag sentinel; bots README token-hygiene note
  - Live gate re-run GREEN after fixes (44.1k stereo wav, rms 0.431)
