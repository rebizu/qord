# Plan: Markdown Lite

Track: `markdown-lite_20261005` · Spec: [spec.md](./spec.md)
Workflow: [conductor/workflow.md](../../../conductor/workflow.md) (TDD, phase
checkpoints, git notes). Zero wire/server change — renderer + Chat wiring.

## Phase 1: Renderer (TDD, @qord/protocol, node-tested) [checkpoint: 2e2076d]

- [x] Task: Write failing node tests — escape-first invariant (XSS matrix:
  script/img-onerror/javascript:/data:/event handlers/malformed nesting all
  inert); fenced code blocks single-escaped with fences consumed; inline
  code; bold/italic/strike non-greedy; autolink http(s) only; newlines →
  br outside code; plain-text round trip
- [x] Task: Implement `markdown.ts` (`renderMarkdown`) to green. v1
  contract pinned by tests: NO nesting guarantees — inner stars degrade the
  outer transform to italic fragments + literal text (never mangled);
  NUL stripped during escape (placeholder forging)
- [x] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase 2: Client wiring [checkpoint: 5b62a47]

- [x] Task: Chat.svelte renders message display text through renderMarkdown
  (backfill + live; search results and tombstone placeholders stay plain);
  embed interplay pinned — cards parse from RAW text, display from
  rendered, `/c/<id>` inside bold renders bold (the raw parse is
  untouched); this is the app's ONLY {@html} path
- [x] Task: Live pass — the markdown live gate (real SFU + real Chrome):
  bold/italic/code render, https autolink with safe attributes, the XSS
  attempt renders as visible text with NO live script/img and the
  injection callback never firing, code fence single-escaped, zero console
  errors. Found in-flight and fixed: the mount effect wrote
  channelsVersion INSIDE the effect run — an effect writing a
  template-read signal loops the scheduler (effect_update_depth_exceeded,
  intermittent, captured by a loop-log patch in the served bundle); the
  glue now notifies listeners on a MICROTASK and the badge refresh rides
  the listener (9bc1580)
- [x] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase 3: Battery + close

- [x] Task: Full battery: `npm run selftest` GREEN, `dotnet test
  server/Qord.slnx` 408/408, protocol suites 15/15, `pnpm -r build` clean;
  all three client gates GREEN (markdown ×4 consecutive, uploads,
  notifications)
- [x] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase: Review Fixes
- [ ] Task: Apply review suggestions
