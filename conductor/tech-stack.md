# Qord — Technology Stack

From handoff §1. The full rationale lives there; this records the choices.

## Server: C# / .NET 10 (decision 2026-09-21, was .NET 8 in handoff §1)

- Owner decision 2026-09-21: target **net10.0** — the local toolchain is .NET SDK
  10.0.112 with no net8 runtime installed; handoff §1 originally said .NET 8.
  Nothing in the SFU design depends on the difference.
- ASP.NET Core (Kestrel) with native WebSockets (`app.UseWebSockets()`); text-line
  control framing over `System.IO.Pipelines`.
- SFU is I/O-bound (20-byte header parse + buffer copy + text control lines);
  .NET gives headroom for tail latency and per-connection memory.
- Self-host artifact: `dotnet publish --self-contained -p:PublishSingleFile=true`
  — one binary per OS.
- Persistence: **SQLite via `Microsoft.Data.Sqlite` + Dapper** for all server
  data access (owner decision 2026-09-21). Auth v1: invite/room tokens only
  (no SMTP).
- Layout: `server/Qord.Sfu` (rooms, sessions, replay rings, rung picker, sqlite) +
  `server/Qord.Sfu.Tests` (xUnit). Reuses harness patterns from
  `qov-sp/csharp_qov/QovStreaming.cs` (40+ xUnit cases incl. real-socket loopback
  and loss tests).
- Accepted trade-off: protocol contract maintained twice (TS client side, C#
  server side); golden control-line transcript tests run against both in CI so
  drift fails a gate, not a call.

## Web client: Svelte 5 + Vite + TypeScript

- Chat-grade dynamic state (presence, tile grids, live stats, message lists) in
  Svelte; no vdom overhead for 30 fps tile-stat updates.
- Media path stays framework-free: `qov-streaming.ts` + WebCodecs
  (`AudioEncoder`/`VideoEncoder`) in plain TS modules; Svelte components subscribe
  to a stats store.

## Native client (later, M3): Electron wrapping the same web build

- One codebase, two shells: `apps/web` builds once; Electron loads the same `dist`.
- Chosen over Tauri v1 for reliable `getDisplayMedia` on Win/macOS/Linux
  (main-process `setDisplayMediaRequestHandler`). Revisit Tauri when webkitgtk
  display capture matures.

## Monorepo: pnpm workspaces

```
qord/
  packages/qov/       # extracted from qov-sp src/ (see reuse map)
  packages/qov-wasm/  # Rust/wasm-pack SIMD128 port of the encoder hot loops
                      # (parity-gated vs TS; wasm-encoder_20261008)
  packages/protocol/  # client-side SFU control layer: text-line verbs, sid framing
  packages/bot-media/ # bot audio playback: PcmSource contract + native streaming
                      # WAV reader (bot-file-playback_20260925)
  packages/bot/       # QordBot core: handshake, publish+CONFIG, PcmSource pump
                      # (bot-core_20260925)
  apps/web/           # Svelte client
  apps/native/        # Electron shell (M3)
  server/             # C# .NET SFU (Qord.Sfu) + Qord.Sfu.Tests
  tools/              # loss simulator, load generator, TS selftests
```

## Standing code requirements

- **Readability + modularization** (owner directive 2026-09-25): features
  are implemented in their own focused modules; monolithic files are split
  by concern BEFORE feature work lands in them (see
  `code_styleguides/general.md` — enforced by review as a style
  violation). Triggered by `tools/editor/page.ts` (~1.2k lines).

## Video encoder WASM path: Rust + wasm-pack (decision 2026-10-08, wasm-encoder_20261008 Phase 0)

- The QOV encoder's hot loops (DCT, IDCT-Raw reconstruction, quantize +
  run-length) move to **Rust compiled to WASM SIMD128** in the new
  `packages/qov-wasm` workspace package (`@qord/qov-wasm`); built with
  **wasm-pack** (`--target nodejs --release`), which joins the toolchain
  (rustup stable + wasm32-unknown-unknown target + wasm-pack 0.15).
- Scope guard: `packages/qov` stays **verbatim** (qov-sp extraction rule);
  the WASM module is a NEW package wrapping the hot loops behind the
  encoder surface consumers already use. The TS encoder remains the
  conformance reference and the automatic fallback when WASM/SIMD is
  unavailable (feature-detected, never UA-sniffed).
- Parity gate: WASM output must decode (QovStreamingDecoder) to pixels
  within the lossy epsilon of the TS encoder's output; spike anchors
  already show byte-identical RLE streams (see
  `conductor/tracks/wasm-encoder_20261008/notes/spike.md`).
- Measured basis (spike, node v24 x64): SIMD kernel 21–22× the TS hot loop;
  projected 320×240@30 ≈ 10 ms and 640×480@15 ≈ 49 ms full-frame — both
  within frame budgets; three-rung sum fits at 15 fps.

## Carried from qov-sp (upstream)

- TypeScript: ES2020 target, strict, `moduleResolution: bundler` (per qov-sp
  tsconfig).
- Selftest tooling: esbuild-bundled TS run under node (`npm run selftest`).
- Test carrier: `tools/qovs-relay.mjs` (the old relay stays a test carrier).
