# Contributing

Short version: open an issue first for anything bigger than a typo, keep
PRs small, and make the gates green.

## Build and test

Prerequisites: node ≥ 20 (pnpm via corepack), .NET SDK 10.

```bash
pnpm install                  # workspace deps
npm run selftest              # QOV-S machinery selftest — the executable spec
pnpm -r build                 # typecheck/build all TS workspaces
dotnet test server/Qord.slnx  # C# xUnit suites
```

`npm run selftest` and `dotnet test` must pass before any PR. The project's
quality gates don't slide: a feature can be argued down in scope, a gate
cannot.

## House rules

- **Conventional Commits** (`feat`, `fix`, `test`, `docs`, `chore`,
  `refactor` — with a scope, e.g. `feat(sfu): ...`).
- **The SFU never parses media payloads.** Envelope-only: 20-byte QOVP
  headers for routing, text control lines for control. Payloads are copied,
  never opened — keyframe announcements arrive as control lines, not
  payload inspection.
- **The protocol contract lives twice** — TypeScript in `packages/protocol`
  and C# in `server/`. A verb or framing change means both sides, the
  golden control-line fixture, and `docs/PROTOCOL.md` change in the same
  commit.
- Media-path packages (`packages/qov*`, `packages/protocol`) stay
  framework-free — no Svelte imports there.
- TypeScript is strict; follow the surrounding code's idiom.

## Pull requests

- One concern per PR, with tests that pin it (wire changes get golden
  transcript coverage; storage changes get provider-parity attention).
- Describe what you verified live, not just what compiles — this codebase
  has a habit of wiring bugs that only show up with a real socket.
