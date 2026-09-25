# Plan: QordBot Library — Extract Bot Core From the Example

Track: bot-core_20260925 · Spec: [spec.md](./spec.md)
Workflow: [conductor/workflow.md](../../../conductor/workflow.md) (TDD, phase
checkpoints, git notes). All paths repo-relative.

## Phase 1: @qord/bot package + QordBot handshake (TDD)

- [ ] Task: Write failing node tests with an injected fake socket:
      connect() sends nameless JOIN then AUTH, resolves identity with
      role=bot, rejects non-bot identity; line sequence asserted exactly
- [ ] Task: Implement `packages/bot` skeleton (package.json/tsconfig, deps:
      protocol, qov, voice, bot-media) + `QordBot.connect()` — tests green
- [ ] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase 2: play()/stop()/close() pump (TDD)

- [ ] Task: Write failing tests: play() emits PUBLISH then CONFIG, pumps a
      scripted PcmSource on the frame cadence (timer-driven), sends
      SPEAKING on/off, sends UNPUBLISH at EOS, resolves; stop() halts the
      pump mid-stream; close() idempotent; play() after close rejected
- [ ] Task: Implement the encode pump (QovEncoder + QovStreamSender +
      SpeakingAnnouncer wiring) — tests green
- [ ] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase 3: Example rewrite + live regression

- [ ] Task: Rewrite `tools/bots/example.ts` as a thin CLI over QordBot:
      same flags, same checks/output, sources composed via bot-media;
      rebuild example.cjs
- [ ] Task: Live regression against a container: synth, `--file` WAV,
      `--file` MP3, `--source` module gates all exit 0 (record evidence)
- [ ] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase 4: Docs + battery

- [ ] Task: `tools/bots/README.md`: "write your own bot" section with the
      QordBot API as the primary path; tech-stack layout line for
      packages/bot
- [ ] Task: Full battery: `pnpm -r build`, all package tests,
      `npm run selftest`, `dotnet test server/Qord.slnx`; golden diff empty
- [ ] Task: Phase Verification & Checkpoint (Refer to workflow.md)
