# Plan: Editor QoL — honest durations, hover-scrubbing, overlay finishing

Track: editor-qol_20261001 · Spec: [spec.md](./spec.md)
Workflow: [conductor/workflow.md](../../../conductor/workflow.md) (TDD, phase
checkpoints, git notes). All paths repo-relative.

## Phase 1: Duration normalization (TDD, node-first) [checkpoint: 93ca5b6]

- [x] Task: Write failing tests (@qord/editor): probe duration + trim
      mapping t0-relative on a synthetic index with a large first chunk
      timestamp (bot stream-uptime shape); µs units asserted at every
      boundary; zero-based indexes unchanged `93ca5b6` (18 checks;
      red = missing exports)
- [x] Task: Implement normalization in the probe/trim source math; wire
      editor page duration displays/labels through it; tests green;
      CDP probe check vs a synthetic (or real bot, if running)
      recording; commit `93ca5b6` (probeSpanUs/probeT0Us/chunkIndexAt;
      SourceMedia.t0Us; players+thumbnails rebase; live uptime
      recording: span 366,667 vs old 300,366,667, editor shows 0.4 s,
      frames paint)
- [x] Task: Phase Verification & Checkpoint (Refer to workflow.md) `93ca5b6`
      (node-only phase: 9/9 editor suites + tsc clean + live probe GREEN;
      owner-blessed 2026-10-01 (waiver at the v0.9.0 pre-tag checkpoint))

## Phase 2: Filmstrip hover-scrubbing

- [x] Task: Write failing tests for the node-testable halves: decode
      request for an arbitrary timestamp + throttle/skip-while-in-flight
      logic (extend the thumbnails pipeline tests where they live)
      `26c384f` (13 checks; no thumbnails node tests existed — the core
      lives in @qord/editor/scrub.ts, the DOM shell stays in tools)
- [x] Task: Implement tools/editor/segment-scrub.ts: tooltip canvas,
      pointermove → source-time math, throttle, hide on leave/drag;
      pipeline extension for arbitrary-timestamp decode (serialize,
      never in the paint path); page.ts untouched `1b098f4`
- [x] Task: CDP pass: hover shows frames matching the pointer time
      (assert against known keyframes), hides on leave/drag; screenshot
      reviewed; battery; commit `1b098f4` (30% → 0.11 s, 80% → 0.29 s
      with a distinct frame; leave + drag hide verified; 32 TS suites +
      selftest + 380/380)
- [x] Task: Phase Verification & Checkpoint (Refer to workflow.md) `1b098f4`
      (owner-blessed 2026-10-01 (waiver at the v0.9.0 pre-tag checkpoint))

## Phase 3: Overlay z-order + opacity (EDL v5 additive core)

- [x] Task: Write failing tests (@qord/editor): v5 validation (opacity
      0–1 default 1; v4/v3/v2 EDLs untouched; additive version bump),
      reorder helper (bring forward/back, clamped), shared draw path
      applies globalAlpha (stub-context pixel check) `73632bb` (13
      checks; red = missing export)
- [x] Task: Implement validation + shared draw path in @qord/editor;
      panel ▲/▼ reorder + opacity slider; history integration; tests
      green; commit `73632bb`
- [x] Task: CDP pass: reorder changes render z at the playhead, opacity
      changes the composite, undo/redo covers both; screenshots; battery
      `73632bb` (black-canvas deterministic: [red,green] → green only
      1118px; green alpha 0 → red 1104px; undo → 1118px; panel ▼ flip
      669px; 33 TS suites + selftest + 380/380)
- [x] Task: Phase Verification & Checkpoint (Refer to workflow.md) `73632bb`
      (owner-blessed 2026-10-01 (waiver at the v0.9.0 pre-tag checkpoint))

## Phase 4: Snapping/alignment guides

- [x] Task: Write failing tests (@qord/editor): snapOverlay math —
      threshold behavior, candidate kinds (canvas center-x/y, edges,
      peer overlay bounds edges/centers at the playhead), active-guide
      reporting, clamping `d0f0602` (14 checks; red = missing export)
- [x] Task: Implement tools/editor/overlay-snap.ts wired into the drag
      handles (candidates computed at drag start; commit through the
      existing history on release); guide lines render in the preview
      loop while snapping; tests green; commit `ad3122a`
- [x] Task: CDP drag pass: snap engages near candidates with visible
      guides and disengages beyond threshold; screenshot; battery `ad3122a`
      (release Δ3.4px → exact alignment, guide rendered; 34 TS suites +
      selftest + 380/380)
- [x] Task: Phase Verification & Checkpoint (Refer to workflow.md) `ad3122a`
      (owner-blessed 2026-10-01 (waiver at the v0.9.0 pre-tag checkpoint))

## Phase 5: Auto-wrap + font picker + final battery

- [x] Task: Write failing tests (@qord/editor): greedy word-wrap
      (measurer-injected; `\n` hard breaks; maxWidth fraction bounds;
      composes with align/rotation/multi-line bounds), font palette
      validation (sans/serif/mono, default sans), v5 compat re-verified
      `5d6a6e0` (15 checks; red = missing export)
- [x] Task: Implement wrap + font in the ONE shared draw path (preview
      and export ride it unchanged); panel controls (wrap toggle +
      width, font select); tests green; commit `5d6a6e0`
- [x] Task: Full battery + visual matrix: `pnpm -r build`, all package
      tests, `npm run selftest`, `dotnet test`; CDP pass covering wrap
      at several widths, fonts, and overlay+wrap+rotation composition;
      screenshots reviewed; AGENTS.md notes; commit `5d6a6e0` (pangram
      wrap → 2 lines within the 0.5 bound; three distinct deterministic
      font hashes; 35 TS suites + selftest + 380/380)
- [x] Task: Phase Verification & Checkpoint (Refer to workflow.md) `5d6a6e0`
      (owner-blessed 2026-10-01 (waiver at the v0.9.0 pre-tag checkpoint))
