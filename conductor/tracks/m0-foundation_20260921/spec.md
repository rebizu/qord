# Track: M0 Foundation — Monorepo, packages/qov extraction, SFU skeleton, text chat

## Overview

M0 is the foundation milestone of qord (handoff §5). It establishes the pnpm
monorepo, extracts the QOV TypeScript machinery verbatim from `qov-sp` into
`packages/qov`, proves it with the existing selftest green inside the workspace,
scaffolds the C# .NET SFU skeleton (rooms, tokens, framing), and ships a minimal
web client with persisted text chat through the SFU's WebSocket.

**Type:** MVP / Foundation milestone.
**Upstream:** `qov-sp` stays the format home; nothing is absorbed (decision: fresh repo).

## Functional requirements

1. **Monorepo** per handoff §1: `packages/qov`, `packages/protocol`, `apps/web`,
   `server/`, `tools/` under pnpm workspaces.
2. **packages/qov**: extract verbatim from `qov-sp/src/`: `qov-types.ts`,
   `qov-encoder.ts`, `qov-decoder.ts`, `qov-streaming.ts`,
   `qov-streaming-decoder.ts`, `qov-adaptation.ts`, `qoa.ts`, `dct.ts`,
   `dct-decode.ts`, `motion.ts`, `exp-golomb.ts`, `range-coder.ts`,
   `color-utils.ts`, `lz4.ts`. No behavioral changes.
3. **Selftest**: the `qovs_selftest.ts` (streaming sender/receiver over an
   in-process lossy wire) runs inside the workspace; `npm run selftest` at the
   repo root exits 0. The selftest is the executable spec of the media path.
4. **SFU skeleton** (`server/Qord.Sfu`): Kestrel + WebSockets; text-line control
   framing (UTF-8, `\n`-terminated); binary media framed as
   `[u8 sid][u8 mediaType][QOVP packet untouched]`; control verbs `JOIN`, `AUTH`,
   `PUBLISH`, `UNPUBLISH`, `SUBSCRIBE`, `UNSUBSCRIBE`, `KEYFRAME`; room registry;
   invite/room token auth (tokens-only decision); the SFU reads envelopes, never
   payloads.
5. **Text chat**: chat messages flow over the same WebSocket control channel and
   are persisted in SQLite (`Microsoft.Data.Sqlite`); history loads on join.
6. **Web client shell** (`apps/web`): Svelte 5 + Vite; chat view; connects to the
   SFU over WebSocket via `packages/protocol` (client-side verb/framing helpers).

## Non-functional requirements

- TDD per `conductor/workflow.md`: xUnit on the C# side (patterns from
  `qov-sp/csharp_qov/QovLibrary.Tests`), esbuild+node unit tests on the TS side.
- The SFU never parses QOVP payloads — envelope-only handling, asserted in tests.
- Room state and fan-out structures are in place for M1 (N-way audio) to build on
  without rework; replay rings and rung picker are NOT in M0 scope (they arrive
  with M1/M2) but the session/room seams for them exist.
- .NET target: **net10.0** per owner decision 2026-09-21 (recorded in
  `tech-stack.md`; handoff originally said .NET 8 — no design impact).

## Acceptance criteria (M0 gate)

- Two browser windows chat live through the SFU (messages appear in both, survive
  with history after a page reload thanks to SQLite persistence).
- `npm run selftest` green inside the workspace (exit 0).
- `dotnet test server/Qord.sln` green.
- `AGENTS.md` exists and describes the repo conventions.

## Out of scope (M0)

- Voice/audio path, VAD/PTT, Opus/DTX (M1).
- Camera video, simulcast, rung picker, keyframe gating, REPORT merge (M2).
- Replay ring buffers (M1/M2 — the seam exists, the buffer doesn't).
- Screen share, Electron shell (M3).
- VOD recording, docker-compose, docs site (M4).
- Markdown rendering, uploads, presence — minimal plain-text chat is enough to
  prove the pipe; enrichments come with later milestones.
