/**
 * Markdown-lite (markdown-lite_20261005): the escape-first chat renderer.
 * Every character of the input is HTML-escaped BEFORE any transform runs —
 * the only path to {@html} in the chat — so injected markup can never go
 * live. Palette: fenced + inline code, bold/italic/strikethrough, http(s)
 * autolink, <br>. No lists/headers/blockquotes/images (additive later);
 * framework-free, node-tested. Placeholder-collision hardening: NUL is
 * stripped during escape so the internal inline-code placeholders cannot
 * be forged by crafted input.
 */

function escapeHtml(text: string): string {
  return text
    .replace(/\x00/g, '') // placeholder forging
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Inline transforms on escaped text, code spans masked first so their
 * content takes no further markup. */
function renderInline(escaped: string): string {
  const codes: string[] = [];
  let withMask = escaped.replace(/`([^`\n]+)`/g, (_m, code: string) => {
    codes.push(`<code>${code}</code>`);
    return `\x00${codes.length - 1}\x00`;
  });

  withMask = withMask
    .replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>')
    .replace(/\*([^*\n]+)\*/g, '<em>$1</em>')
    .replace(/~~([^~\n]+)~~/g, '<del>$1</del>');

  // Autolink http(s) only — the escaped href is already entity-safe.
  withMask = withMask.replace(/https?:\/\/[^\s]+/g, (match) => {
    const trailing = match.match(/[.,;:!?\u2026]+$/);
    const url = trailing ? match.slice(0, match.length - trailing[0].length) : match;
    const suffix = trailing ? trailing[0] : '';
    return `<a href="${url}" target="_blank" rel="noopener noreferrer">${url}</a>${suffix}`;
  });

  return withMask.replace(/\x00(\d+)\x00/g, (_m, index: string) => codes[Number(index)] ?? '');
}

export function renderMarkdown(text: string): string {
  const escaped = escapeHtml(text);
  const lines = escaped.split('\n');
  const out: string[] = [];
  const inline: string[] = []; // pending outside-code lines
  let inFence = false;
  const fence: string[] = [];

  const flushInline = () => {
    if (inline.length > 0) {
      out.push(inline.map(renderInline).join('<br>'));
      inline.length = 0;
    }
  };

  for (const line of lines) {
    if (line.trimStart().startsWith('```')) {
      flushInline();
      if (inFence) {
        out.push(`<pre><code>${fence.join('\n')}</code></pre>`);
        fence.length = 0;
        inFence = false;
      } else {
        inFence = true;
      }
      continue;
    }
    if (inFence) {
      fence.push(line); // already escaped exactly once; pre preserves newlines
      continue;
    }
    inline.push(line);
  }
  flushInline();
  if (inFence && fence.length > 0) {
    out.push(`<pre><code>${fence.join('\n')}</code></pre>`); // unclosed fence degrades safely
  }
  return out.join('<br>');
}
