# Plan: Native GA — Packaging + First-Run Connect + 3-OS Checklist

Track: native-ga_20260923 · Spec: [spec.md](./spec.md)
Workflow: [conductor/workflow.md](../../../conductor/workflow.md) (TDD, phase
checkpoints, git notes). All paths repo-relative.

## Phase 1: Server-URL config — connect screen (TDD) [checkpoint: adb7953]

- [x] Task: Write failing node:test suite for framework-free
  `serverConfig` — URL normalization (default `http://` scheme, trim
  trailing `/`, reject non-http(s)), load/save round-trip through an
  injected store, probe contract (injected fetch → ok on
  `{providers:[...]}` JSON)
- [x] Task: Implement `serverConfig.ts`; wire `main.ts` (first-run
  connect page, saved-server load failure → connect page with error, env
  overrides) + `connect.html` + preload bridge (`connectToServer`,
  pending error) + tray "switch server"; suite green
- [x] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase 2: Packaging — electron-builder + icon [checkpoint: pending]

- [ ] Task: Generate `build/icon.png` 512×512 via committed stdlib
  `tools/native-icon/gen_icon.py`; icon committed
- [ ] Task: `electron-builder.yml` (AppImage+deb verified targets; dmg +
  nsis scaffolded; explicit files list; appId/productName; publish
  never) + `dist` scripts + version 0.2.0 + `.gitignore` for artifacts
- [ ] Task: Build + verify on this box: AppImage smoke-launch against a
  live local SFU; deb inspection (dpkg-deb info/contents: control
  fields, `.desktop`, icon) without system install
- [ ] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase 3: GA checklist + docs [checkpoint: pending]

- [ ] Task: `apps/native/GA-CHECKLIST.md` — 3-OS owner-run checklist;
  Linux section = gate-executed steps; upgrade-over-old + unsigned-build
  notes (macOS Gatekeeper, Windows SmartScreen)
- [ ] Task: README (install artifacts, connect screen, QORD_* env table,
  build-from-source) + AGENTS.md native notes + product.md v0.2 track ⑤
  shipped
- [ ] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase 4: Gate [checkpoint: pending]

- [ ] Task: Gate verification — spec acceptance criteria 1–4: unit
  suite, packaged artifacts built + verified (AppImage launch incl.
  connect flow → login → restart-resume → tray switch-server; deb
  inspection), full battery (`npm run selftest`, `dotnet test`, protocol
  suites, `pnpm -r build`), checklist matches reality
- [ ] Task: Phase Verification & Checkpoint — gate, stop for review
