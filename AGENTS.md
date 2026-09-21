# AGENTS.md — qord

Guidance for AI coding agents (and humans) working in this repo. Written and
maintained as the project grows — M0 foundation edition.

## What this is

**qord**: self-hostable Discord-alternative community chat with voice/video,
built on the QOV format family and a QOV-S SFU server. Positioning: "Discord for
bad internet". The founding document is `handoff.md` — read it before anything
else; it is the authority for architecture decisions (§1 stack, §2 SFU design,
§5 milestones/gates, §6 reuse map, §7 risks).

Key product decisions already made: name = qord, auth = invite/room **tokens
only** (no SMTP), fresh repo (`qov-sp` stays the format home upstream), mobile =
later, v1 = **2 simulcast rungs**, v1 carrier = WebSocket only, server =
C# **net10.0** (owner decision 2026-09-21; handoff originally said .NET 8).

## Layout

```
packages/qov/       QOV TS machinery, extracted verbatim from qov-sp src/
                    (qov-types, qov-encoder, qov-decoder, qov-streaming,
                    qov-streaming-decoder, qov-adaptation, qoa, dct, dct-decode,
                    motion, exp-golomb, range-coder, color-utils, lz4)
packages/protocol/  client-side SFU control layer: text-line verbs, sid framing
apps/web/           Svelte 5 + Vite client
apps/native/        Electron shell (M3, not yet present)
server/             C# .NET SFU: Qord.Sfu + Qord.Sfu.Tests (xUnit)
tools/              loss simulator, load generator, TS selftests
conductor/          spec-driven development artifacts (tracks, plan, workflow)
```

## Commands

```bash
pnpm install                  # workspace deps
npm run selftest              # QOV-S machinery selftest — the executable spec
                              # of the media path; MUST stay green
pnpm -r build                 # build all TS workspace packages
dotnet test server/Qord.sln   # C# xUnit suites
pnpm --filter @qord/web dev   # web dev server
```

pnpm is provisioned via corepack (`corepack enable --install-directory
~/.local/bin pnpm`); node ≥ 20, .NET SDK 10.

## Non-negotiables (these are gates, not preferences)

1. **`npm run selftest` stays green.** It is the executable spec of the QOV-S
   streaming machinery (handoff §1: "the TS selftest remains the executable
   spec of the media path").
2. **Milestones are cut-lines: features slide, quality gates don't** (handoff §7).
3. **The SFU never parses media payloads** — envelope-only: 20-byte QOVP header
   for routing, text control lines for control. Payloads are copied, never
   opened. Keyframe announcements arrive as control lines (`KEYFRAME frame_id=N`),
   not from payload inspection.
4. **Protocol contract lives twice** (TS `packages/protocol`, C# `server/`).
   Drift is caught by golden control-line transcript tests — when you change a
   verb or framing, change both sides plus the fixture in the same commit.
5. **Extracted `packages/qov` code stays verbatim** relative to qov-sp unless a
   gate forces a change; qov-sp is the conformance source of truth (handoff §6).

## Conventions

- Conventional Commits (`feat`, `fix`, `test`, `docs`, `chore`, `refactor`) with
  scope, e.g. `feat(sfu): add room registry`.
- TypeScript: strict, ES2020, `moduleResolution: bundler`, no-emit typechecking;
  media-path modules stay framework-free (no Svelte imports in packages/*).
- C#: follow `conductor/code_styleguides/csharp.md`; xUnit tests mirror the
  qov-sp `QovLibrary.Tests` harness style (real-socket loopback where practical).
- Work is planned and tracked in `conductor/` (tracks → plan.md tasks with TDD
  phases); see `conductor/workflow.md` for the task lifecycle.

## Environment notes

- Linux dev box; node 24, pnpm 12 (corepack shim in ~/.local/bin), .NET SDK
  10.0.112 (net10.0 target, per tech-stack decision).
- Upstream checkout: `~/_mycode/qov-sp` (format home; do not modify from here).
