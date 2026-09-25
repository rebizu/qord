# Plan: Bot Audio File Playback — Native WAV + Official Decoder Seam

Track: bot-file-playback_20260925 · Spec: [spec.md](./spec.md)
Workflow: [conductor/workflow.md](../../../conductor/workflow.md) (TDD, phase
checkpoints, git notes). All paths repo-relative.

New package `packages/bot-media` follows the @qord/protocol test harness
pattern (esbuild bundle → node, `check()` style) and joins the workspace test
lattice via its own `pnpm test` script.

## Phase 1: PcmSource contract + WAV reader core (TDD) [checkpoint: p1]

- [x] Task: Write failing node tests for the `PcmSource` contract and
      `WavPcmSource` core: 16-bit PCM mono parse, stereo→mono downmix,
      end-of-stream, malformed-header errors (tiny hand-built WAV buffers)
- [x] Task: Implement `packages/bot-media`: package skeleton (tsconfig,
      package.json with test/build scripts, workspace registration),
      `PcmSource` interface, `WavPcmSource` for 16-bit PCM (streaming
      pull-based frames) — tests green in the same stream
- [x] Task: Phase Verification & Checkpoint (Refer to workflow.md)

<!-- checkpoint evidence (Phase 1): red = unresolved ../src/index; green =
14/14 checks (contract constants, EOS pulls, int16 normalization, stereo
mean downmix, frames math incl. no double-division by channels, non-RIFF
rejection, truncated-data throw, PcmSource assignability); pnpm -r build
clean. Commit 34e0567.
-->


## Phase 2: Full WAV coverage + resampler (TDD) [checkpoint: p2]

- [x] Task: Write failing tests: 24-bit and 32-bit int, 32-bit float,
      WAVE_FORMAT_EXTENSIBLE, multichannel (>2) downmix, 44.1/48 kHz →
      16 kHz linear resample (tolerance-checked against reference math),
      truncated-data errors
- [x] Task: Implement the remaining decoders + downmix + `LinearResampler`
      (pure functions, unit-tested); wire into `WavPcmSource` — tests green
- [x] Task: Phase Verification & Checkpoint (Refer to workflow.md)

<!-- checkpoint evidence (Phase 2): red = LinearResampler unresolvable;
green = 15 wide checks (DC-exact linear interpolation, 16k±2 output count,
440 Hz tone preserved through 48k/44.1k resample and awkward chunk sizes;
24-bit /2^23, 32-bit /2^31, IEEE float passthrough, EXTENSIBLE SubFormat
GUID parse, 4-channel mean downmix; named errors for 8-bit and truncated
24-bit). Core 14 + wide 15 green; tsc strict + pnpm -r build clean.
Commit 080d267.
-->


## Phase 3: Example bot --file / --source + optional MP3 [checkpoint: p3]

- [x] Task: Extend `tools/bots/example.ts`: synth source refactored behind
      the `PcmSource` seam; `--file <wav>` mode streams `WavPcmSource`
      frames through the existing QOA path; clean UNPUBLISH/BYE at EOS
- [x] Task: `--source <module>` dynamic-import hook with a clean error
      naming `PcmSource`; add `mpg123-decoder` to `optionalDependencies`
      and register an `mp3:` source recipe (runtime-gated import only);
      rebuild `example.cjs`
- [x] Task: Extend the `--gate` harness to file mode: file-sourced envelope
      counting exit-0; run live against a container/dev server and record
      evidence
- [x] Task: Phase Verification & Checkpoint (Refer to workflow.md)

<!-- checkpoint evidence (Phase 3): all gates live against the container.
  synth regression 40 envelopes GREEN; --file 44.1 kHz stereo WAV
  (downmix+resample) 40 envelopes rms 0.431 GREEN — first fixture was
  anti-phase stereo, which the mean downmix correctly silences;
  --file MP3 via optional mpg123-decoder 39 envelopes rms 0.088 GREEN;
  --source external cjs module 39 envelopes rms 0.212 GREEN; missing
  module -> clean named error, exit 1. tools/bots is now a real workspace
  package (@qord/bots) with workspace deps + optionalDependencies.
  Demo mode ends with UNPUBLISH at EOS. Commit dc75595.
-->


## Phase 4: Docs + battery [checkpoint: p4]

- [x] Task: "Bringing your own decoder" docs: `PcmSource` invariants,
      MP3 recipe (optional dep present → works; else clean error),
      ffmpeg-to-WAV alternative; README/tools pointers
- [x] Task: Full battery: `pnpm -r build`, all package tests incl.
      @qord/bot-media, `npm run selftest`, `dotnet test server/Qord.slnx`;
      wire fixtures unchanged (assert no golden diff)
- [x] Task: Phase Verification & Checkpoint (Refer to workflow.md)

<!-- checkpoint evidence (Phase 4): tools/bots/README.md shipped (usage,
contract invariants, MP3 optional-dep recipe, --source module example with
CJS/ESM interop note, ffmpeg fallback, build command); README "what's
inside" + deploy/CHECKLIST.md step 17 updated. Battery: pnpm -r build 0
errors; all TS suites green (editor ×3, protocol ×6 incl connection,
bot-media ×3, voice ×2, qov selftest, clip-player); dotnet 230/230;
npm run selftest GREEN; golden transcript diff empty. Commit 4e4728e.
-->


## Phase: Review Fixes
- [x] Task: Apply review suggestions 768156d
  - High (bot-core): QordBot.close() resolved play via stop() + play()
    guards post-await sends — close-during-play deadlock with regression
    test (pump.test.ts)
  - Low (file-playback): Mp3FileSource dead premature-EOS branch removed;
    ProbeSource probed-flag sentinel; bots README token-hygiene note
  - Live gate re-run GREEN after fixes (44.1k stereo wav, rms 0.431)
