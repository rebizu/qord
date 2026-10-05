# Plan: Markdown Lite

Track: `markdown-lite_20261005` · Spec: [spec.md](./spec.md)
Workflow: [conductor/workflow.md](../../../conductor/workflow.md) (TDD, phase
checkpoints, git notes). Zero wire/server change — renderer + Chat wiring.

## Phase 1: Renderer (TDD, @qord/protocol, node-tested)

- [ ] Task: Write failing node tests — escape-first invariant (XSS matrix:
  script/img-onerror/javascript:/data:/event handlers/malformed nesting all
  inert); fenced code blocks single-escaped with fences consumed; inline
  code; bold/italic/strike non-greedy; autolink http(s) only; newlines →
  br outside code; plain-text round trip
- [ ] Task: Implement `markdown.ts` (`renderMarkdown`) to green
- [ ] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase 2: Client wiring

- [ ] Task: Chat.svelte renders message display text through renderMarkdown
  (backfill + live; search results and tombstone placeholders stay plain);
  embed interplay pinned — cards parse from RAW text, display from
  rendered, `/c/<id>` inside bold still embeds (node test + live check)
- [ ] Task: Live pass — served client in a real browser: bold/code/link
  render, XSS attempt message renders inert, zero console errors (Vite
  does not typecheck)
- [ ] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase 3: Battery + close

- [ ] Task: Full battery: `npm run selftest`, `dotnet test server/Qord.slnx`,
  `pnpm -r build` green
- [ ] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase: Review Fixes
- [ ] Task: Apply review suggestions
