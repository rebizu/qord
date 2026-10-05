# Spec: Markdown Lite (`markdown-lite_20261005`)

## Overview

Chat messages render as plain text today; handoff §3 MVP v0.1 promised
"markdown". Gap analysis (2026-10-05) ranked this #4. A minimal, SAFE,
client-side renderer: escape-first, zero wire change, zero server change.
The security posture is the headline: every character of message text is
HTML-escaped before any transform runs, and the only path to `{@html}` in
Chat.svelte is through this renderer — raw text never passes through.

Scope confirmed by owner 2026-10-05 (v1 gap-analysis batch).

## Functional Requirements

### Renderer (@qord/protocol `markdown.ts`, node-tested)

- `renderMarkdown(text: string): string` → HTML string for `{@html}`:
  1. Escape ALL input first (`< > & " '`), unconditionally.
  2. Fenced code blocks (``` fences; language tag tolerated but unused
     v1) → `<pre><code>` with content escaped exactly once (the escape in
     step 1 is the only one — the fence transform must not double-escape).
  3. Inline `` `code` `` → `<code>`.
  4. `**bold**`, `*italic*`, `~~strikethrough~~` (non-greedy, no nesting
     guarantees v1).
  5. Autolink bare `http://` / `https://` URLs → `<a href=… target="_blank"
     rel="noopener noreferrer">`. Only http/https schemes can survive (the
     escape step guarantees `javascript:` etc. cannot become live hrefs —
     pinned by test).
  6. Newlines → `<br>` outside code blocks.
- Transforms run on the ESCAPED text, so markup characters inside code
  survive verbatim and injected HTML never becomes live.
- Plain text without markers round-trips to a single-escaped string.

### Client (apps/web)

- Chat.svelte renders message display text via `renderMarkdown` (history
  backfill + live lines + MSGEDITED when the editing track lands).
- Embed interplay: clip/upload links are parsed from the RAW text by
  `parseClipLinks`/`parseUploadLinks` (cards), while the display text goes
  through `renderMarkdown` — a `/c/<id>` inside bold still embeds. Cards
  render under the rendered text (existing layout).
- Search results, tombstone placeholders, and member lists stay plain
  text (no renderer).

## Non-Functional Requirements

- Framework-free module, node-tested (the qov/protocol packages never
  import Svelte).
- No new dependencies — a hand-rolled renderer (~100 lines), not a
  markdown library; the palette of transforms is bounded by design.
- Zero protocol change; golden fixture untouched.

## Acceptance Criteria

1. Node suite: XSS matrix green (`<script>`, `<img onerror>`,
   `javascript:`/`data:` URLs, event-handler attributes, malformed/nested
   markers — all inert); code block preserves `< > &`; autolink only for
   http/https; bold/italic/strike/inline-code transform correctly; plain
   text unchanged modulo escaping.
2. Chat renders bold/code/links correctly live and from backfill; a
   message containing `/c/<id>` inside `**…**` still embeds its card.
3. `pnpm -r build` + selftest green; served client boots with zero console
   errors (Vite does not typecheck — the live pass is mandatory for the
   Chat.svelte wiring).

## Out of Scope

Lists, headers, blockquotes, tables, images-by-URL, mentions-as-links
(notifications track owns highlighting), markdown in channel topics /
editor overlays / bot messages (bots are voice-only anyway), syntax
highlighting, a markdown library dependency.
