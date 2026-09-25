# Plan: Editor Polish — Waveforms, Thumbnails, Text Overlays, Preview QoL

Track: editor-polish_20260925 · Spec: [spec.md](./spec.md)
Workflow: [conductor/workflow.md](../../../conductor/workflow.md) (TDD, phase
checkpoints, git notes). All paths repo-relative.

Owner directive (see spec NFR-1): the page monolith is split FIRST — every
later phase lands features in their own module, never in a growing page.ts.

## Phase 1: Modularize the editor page (refactor, no behavior change) [checkpoint: p1]

- [x] Task: Split `tools/editor/page.ts` into `tools/editor/` modules —
      `state.ts` (EDL + selection + undo/redo wiring), `timeline.ts`
      (ruler/lanes/segments/interaction), `preview.ts` (stage render loop),
      `sources.ts` (catalog + probe/decode cache) — page.ts becomes a thin
      composition shell; bundle rebuild + live page smoke test identical
- [x] Task: Phase Verification & Checkpoint (Refer to workflow.md)

<!-- checkpoint evidence (Phase 1): page.ts 1172 -> 372 lines; modules
  sources 188 / players 161 / state 73 / timeline 258 / preview 42 /
  export 186. NEW strict typecheck (tools/editor/tsconfig.json, chained
  into build:editor) exposed 3 latent issues, fixed: EncodedAudioChunkInit
  'format' is not a member (opus-decode runtime bug), SegmentPlayer.paint
  missing the alpha param implementations always passed, AudioTrack
  ArrayBuffer typing. Live /edit/1 smoke green (dev hook, no error box).
  Commit fff5161.
-->

## Phase 2: EDL v3 overlays — core (TDD, node-tested) [checkpoint: p2]

- [x] Task: Write failing tests in `@qord/editor`: v3 validation (overlays
      array: non-empty text, 0–1 fractions, z-order, v2 EDLs without
      overlays still valid), overlay layout math (position fractions →
      pixels, rotation, alignment anchors), label truncation math
- [x] Task: Implement v3 schema + validation + `overlayLayout` +
      `truncateLabel` helpers — tests green
- [x] Task: Phase Verification & Checkpoint (Refer to workflow.md)

<!-- checkpoint evidence (Phase 2): 21 overlay checks green (v2 compat,
  validation rules, active-at z-order, pixel layout with height-scaled
  fontSize, null when inactive, truncation). All 4 editor suites + tsc
  + bundle green. Commit $SHA.
-->

## Phase 3: Overlays — preview + export (TDD) [checkpoint: p3]

- [x] Task: Write failing tests: renderPlan grows overlay layers for
      playhead-covered overlays in array z-order; preview/export share the
      same draw path (export determinism); EDL size guard still ≤ 64 KiB
- [x] Task: Implement export overlay compositing (`@qord/editor/export`) +
      `tools/editor/overlays.ts` (form UI + preview canvas draw) — tests
      green; live check: overlay visible in preview and in exported .qov
- [x] Task: Phase Verification & Checkpoint (Refer to workflow.md)

<!-- checkpoint evidence (Phase 3): plan test red->green (per-frame
  z-order + duration extension). Live: text button + panel through the
  real UI; 'POLISH v3' drawn on the cleared stage (screenshot); export
  ran 90 frames and downloaded a 7 kB .qov (overlay extended the render
  past zero segments). Shared draw path = drawOverlays over
  overlayLayout in both preview and export. CANVAS LESSON: preview
  never cleared per frame — overlays accumulated; fixed. Commit 5cea8d5.
-->

## Phase 4: Waveforms + filmstrip thumbnails [checkpoint: p4]

- [x] Task: Write failing tests: peak bucketization (bucket count, min/max
      peaks, cache key = segment+width+zoom, invalidation on trim/zoom)
- [x] Task: Implement `@qord/editor` peak math + `tools/editor/waveforms.ts`
      (draw from decoded AudioBuffers under trim bounds, debounced
      regeneration) — tests green
- [x] Task: Implement `tools/editor/thumbnails.ts`: per-segment filmstrip,
      N frames across the trim, LRU cache keyed (source, sourceUs, size),
      serialized decode per source, skip-while-in-flight; zoom/trim
      invalidation
- [x] Task: Phase Verification & Checkpoint (Refer to workflow.md)

<!-- checkpoint evidence (Phase 4): peaks red->green (min/max init bug
  caught by a positive-only-signal test). Live with real recorded sources
  (audio = WAV bot recording, video = synthetic gradient publisher): both
  classified + probed, waveform canvas painted on the audio block,
  filmstrip canvas painted on the video block, preview stage renders the
  decoded frame. CLASSIFIER FIX: header audioChannels lies for video
  publishers — first chunk type byte < 0x10 = video. Commit 54189ad.
-->

## Phase 5: Preview QoL + battery [checkpoint: p5]

- [x] Task: Implement `tools/editor/labels.ts` + `meters.ts` (segment
      labels, playback RMS meters) + selection affordances (outline +
      toolbar duration readout) — node tests for label/meter math where
      pure
- [x] Task: Full battery: `pnpm -r build`, all package tests,
      `npm run selftest`, `dotnet test server/Qord.slnx`; golden untouched;
      /edits API unchanged; live visual pass checklist for the owner
      (waveforms/thumbnails/overlays/QoL in the real page)
- [x] Task: Phase Verification & Checkpoint (Refer to workflow.md)

<!-- checkpoint evidence (Phase 5): rmsWindow node-tested (constant/
  sub-range/clamp/silence/empty). Live: meters react to WAV playback,
  SEL readout, selection outline, contrast-chip labels (screenshots).
  Battery: pnpm -r build 0 errors; 19 TS suite-green; dotnet 230/230;
  selftest GREEN; golden diff empty. Commit 2f5faf6.

  OWNER VISUAL CHECKLIST (real mic/camera, owner-run):
  [ ] waveforms follow zoom + trim and survive undo/redo
  [ ] filmstrips follow zoom + trim; hover feels responsive
  [ ] overlay text visible at correct times in preview; exported .qov
      shows identical overlays when replayed
  [ ] meters track real voice loudness; labels readable over bright video
  [ ] overall layout judgment (owner catches UI bugs in screenshots)
-->

## Phase: Review Fixes
- [x] Task: Apply review suggestions e2dfa5a
  - Medium: vacuous sparse-bucket assertion replaced with real expectations
  - Medium: peak computation chunked (≤2 M-sample slices, microtask yields)
    off the render path for long trims; sync fast-path keeps short trims
    instant (regression checked live)
  - Low: dead code removed (void media, mediaUs field)
