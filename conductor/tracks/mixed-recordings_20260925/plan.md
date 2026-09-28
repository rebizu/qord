# Plan: Mixed Audio+Video Recordings — One File, Both Media

Track: mixed-recordings_20260925 · Spec: [spec.md](./spec.md)
Workflow: [conductor/workflow.md](../../../conductor/workflow.md) (TDD, phase
checkpoints, git notes). All paths repo-relative.

## Phase 1: Probe 'mixed' kind + recorder proof (TDD, node-first) [checkpoint: 5cc1059]

- [x] Task: Write failing tests (`@qord/editor`): classification over
      chunk-type lists — both kinds present ⇒ `mixed`; video-only / audio-only
      unchanged; empty/unknown unchanged `63dc8e5`
- [x] Task: Implement the mixed-aware classifier in `@qord/editor` + wire
      the page probe (`tools/editor/sources.ts`) to scan chunk types from
      the index (not just first byte); update CatalogSource/editor lane
      plumbing for `mixed` — tests green `6220cbb`
- [x] Task: Recorder proof: bot mixed recording decodes standalone with
      both media (extend a gate script or a node selfcheck); recorder code
      expected unchanged (envelope-only) — assert, don't assume `5cc1059`
- [ ] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase 2: Bot mixed mode (TDD where pure + live gate) [checkpoint: c9580b7]

- [x] Task: Implement `--mixed <wav>` in `tools/bots/example.ts`: ONE sid
      (video CONFIG with honest audio fields) whose timer interleaves
      generated frames + WAV-sourced QOA audio through QovStreamSender;
      `--gate` counts BOTH envelope kinds on that sid; rebuild example.cjs `c9580b7`
- [x] Task: Live gate: `--mixed /tmp/gate-song.wav --gate <inv>` exits 0
      (video+audio envelopes observed); RECORD the mixed sid and decode
      the file standalone (frames + audio present) `c9580b7`
- [ ] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase 3: Browser combined publisher [checkpoint: 5d571a9]

- [x] Task: Camera-on publishes ONE combined video sid: the video encode
      loop interleaves the mic capture (existing QOA path) — honest CONFIG
      (dims + audioChannels/rate); mic-only / camera-off / survival paths
      unchanged (survival keeps video-only low rung) `5d571a9`
- [x] Task: Live check (owner-assisted for real devices; agent-verified via
      a scripted mic-less fallback or synthetic audio injection):
      combined sid publishes, records, and the file classifies `mixed` `5d571a9`
- [ ] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase 4: Consumers — editor, SessionPlayer, clip player, watch stage [checkpoint: d97ce02]

- [x] Task: Editor: adding a mixed source places BOTH segments (video +
      audio) from one file; preview plays picture + sound; export mixes
      its audio (module-local changes; no page.ts growth) `d97ce02`
- [x] Task: SessionPlayer: a mixed session track renders its canvas AND
      feeds the audio mix (content-classified, one decoder) `d97ce02`
- [x] Task: Clip player (@qord/clip-player) + watch stage: mixed files get
      picture + sound (clip player audio scheduling from the mixed
      decoder; watch stage via the replay path) `d97ce02`
- [ ] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase 5: Battery + docs [checkpoint: ea72a6e]

- [x] Task: Full battery: `pnpm -r build`, all package tests,
      `npm run selftest`, `dotnet test server/Qord.slnx`; golden diff
      empty; /edits + recorder surfaces unchanged `ea72a6e`
- [x] Task: Docs: README recordings section notes mixed files; editor
      sources doc; AGENTS.md notes the honest-CONFIG rule for combined
      publishers `ea72a6e`
- [ ] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase: Review Fixes
- [x] Task: Apply review suggestions `30b7c61`
