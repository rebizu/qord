# Plan: M0 Foundation

Track: m0-foundation_20260921 · Spec: [spec.md](./spec.md)
Workflow: [conductor/workflow.md](../../../conductor/workflow.md) (TDD, phase
checkpoints, git notes). All paths repo-relative.

## Phase 1: Monorepo scaffold + packages/qov extraction + selftest green [checkpoint: 1a09cb0]

- [x] Task: Scaffold pnpm workspace per handoff §1
  - Root `package.json` (workspaces via `pnpm-workspace.yaml`), root scripts
    (`selftest`, `build`), base `tsconfig.json` (ES2020, strict, bundler
    resolution, allowImportingTsExtensions — matching qov-sp),
    `.gitignore`, empty `packages/qov`, `packages/protocol`, `apps/web`,
    `server/`, `tools/` layout, initial `AGENTS.md`.
- [x] Task: Extract packages/qov verbatim from qov-sp per reuse map §6
  - Copy `qov-types.ts`, `qov-encoder.ts`, `qov-decoder.ts`, `qov-streaming.ts`,
    `qov-streaming-decoder.ts`, `qov-adaptation.ts`, `qoa.ts`, `dct.ts`,
    `dct-decode.ts`, `motion.ts`, `exp-golomb.ts`, `range-coder.ts`,
    `color-utils.ts`, `lz4.ts` into `packages/qov/src/`; add `package.json`
    (`@qord/qov`), `tsconfig.json`; no source edits beyond import-path
    compatibility; diff-verify against upstream.
- [x] Task: Port the selftest into tools/selftest and wire `npm run selftest`
  - Move `qov-analysis-tools/qovs_selftest.ts` to `tools/selftest/` with imports
    pointed at `@qord/qov`; esbuild devDependency; root script `selftest`;
    **Command:** `npm run selftest` must exit 0.
- [x] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase 2: SFU skeleton — framing, rooms, tokens (C# / net10.0, TDD) [checkpoint: 1118dec]

- [x] Task: Write failing xUnit tests for control-line framing + envelope framing
  - `Qord.Sfu.Tests`: verb parse/serialize for `JOIN/AUTH/PUBLISH/UNPUBLISH/
    SUBSCRIBE/UNSUBSCRIBE/KEYFRAME` (accept/reject cases), line framing rules
    (UTF-8, `\n`-terminated), binary envelope `[u8 sid][u8 mediaType][QOVP]`
    round-trip; assert the SFU layer never inspects payload bytes.
- [x] Task: Implement framing to green
  - `Qord.Sfu/Protocol/`: `ControlLine` parser/writer, `MediaEnvelope` reader,
    `System.IO.Pipelines`-based line reader over `WebSocket`.
- [x] Task: Write failing xUnit tests for rooms + tokens
  - Room registry (create/join/leave, membership events), token store
    (`AUTH` accept/reject, token minting), session-per-connection lifecycle,
    fan-out addressing per sid (publish registry; subscribers list per sid).
- [x] Task: Implement rooms/tokens/sessions to green
  - `Qord.Sfu/Rooms/`, `Qord.Sfu/Auth/`, `Qord.Sfu/Sessions/`; in-memory
    registries behind interfaces (SQLite persistence lands with chat in
    Phase 3); Kestrel host with `app.UseWebSockets()` wiring it together.
- [x] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase 3: Text chat persisted + web client shell + M0 gate [checkpoint: 0e017b6]

- [x] Task: Write failing tests for chat verb + SQLite persistence (C# side)
  - `MSG <text>` control verb on the control channel; message store
    (`Microsoft.Data.Sqlite`): append + last-N history per room; AUTH-required
    semantics; history replay on JOIN.
- [x] Task: Implement chat + persistence to green
  - Wire message handlers into sessions/rooms; `Qord.Sfu/Storage/` sqlite
    store; server serves the built web client in dev.
- [x] Task: packages/protocol client layer + TS unit tests
  - `@qord/protocol`: verb builders/parsers mirroring the C# framing, sid
    envelope writer, WebSocket session helper; node-runnable unit tests
    (esbuild, same harness pattern as the selftest).
- [x] Task: apps/web Svelte 5 + Vite chat shell
  - Minimal Discord-shaped shell (server rail/channel list/main pane/user panel
    placeholders), chat view (message list + composer) over `@qord/protocol`;
    loads history on join; no media code yet.
- [x] Task: Minimal golden control-line transcript test (TS vs C#)
  - Shared transcript fixture (a recorded verb/envelope sequence) executed
    against `@qord/protocol` and `Qord.Sfu` so drift fails a gate (handoff §7
    mitigation, minimal form).
- [x] Task: M0 gate verification
  - **Command:** `npm run selftest` (exit 0), `dotnet test server/Qord.sln`,
    `pnpm -r build`; then two-browser-window live chat check with a scripted
    WebSocket client standing in for the second window where browser automation
    is unavailable, plus manual steps recorded for the owner.
- [x] Task: Phase Verification & Checkpoint (Refer to workflow.md) — M0 gate
  - Confirm gate criteria from spec.md; attach verification report as git note;
    stop for owner review.

## Phase: Review Fixes
- [x] Task: Apply review suggestions 0e017b6
  - High: per-operation SQLite connections (concurrent chat writes)
  - Medium: accumulate WebSocket frames until EndOfMessage
  - Low: RoomEvent carries session reference (broadcast exclusion by identity)
  - Low: .gitignore covers dev db at server/Qord.Sfu/qord.db
  - Low: styleguide note — 4-space dotnet indent is the project standard
