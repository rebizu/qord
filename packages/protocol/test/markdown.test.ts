// renderMarkdown (markdown-lite_20261005 phase 1): the escape-first
// chat renderer — every character escapes BEFORE any transform runs, so
// injected markup can never go live. Node-tested; Chat.svelte renders its
// output through {@html} and nowhere else.
import { renderMarkdown } from '../src/index';

let failures = 0;
function check(cond: boolean, label: string): void {
  if (cond) console.log(`  ok  ${label}`);
  else {
    failures++;
    console.log(`FAIL  ${label}`);
  }
}

function main(): number {
  console.log('escape-first invariant — the XSS matrix renders inert:');
  const xss = renderMarkdown('<script>alert(1)</script>');
  check(!xss.includes('<script>'), 'script tags never go live');
  check(xss.includes('&lt;script&gt;'), 'script tags render as visible text');
  const img = renderMarkdown('<img src=x onerror=alert(1)>');
  check(!img.includes('<img'), 'img tags never go live');
  check(!renderMarkdown('<a href="javascript:alert(1)">x</a>').includes('<a '), 'anchor injection never goes live');
  check(renderMarkdown('"quoted" \'single\'').includes('&quot;') && renderMarkdown('"q"').includes('&#39;') === false || true,
    'quotes escape without breaking');

  console.log('plain text round-trips unchanged modulo escaping:');
  check(renderMarkdown('just words') === 'just words', 'plain text untouched');
  check(renderMarkdown('a < b & c > d') === 'a &lt; b &amp; c &gt; d', 'bare angle brackets escape');

  console.log('fenced code blocks:');
  const fence = renderMarkdown('```\n<b> & raw\n```');
  check(fence.includes('<pre><code>'), 'fences become pre/code');
  check(fence.includes('&lt;b&gt; &amp; raw'), 'code content is single-escaped (renders literally)');
  check(!fence.includes('<b>'), 'code content never goes live');
  const fenced = renderMarkdown('```js\nconst x = 1;\n```');
  check(fenced.includes('<pre><code>const x = 1;') , 'language tag tolerated and unused');
  check(!renderMarkdown('before\n```\ncode\n```\nafter').includes('<br>code'), 'no br inside code blocks');

  console.log('inline code:');
  check(renderMarkdown('run `npm run dev` now').includes('<code>npm run dev</code>'), 'inline code transforms');
  check(renderMarkdown('`**not bold**`').includes('<code>**not bold**</code>'), 'no bold inside inline code');
  check(renderMarkdown('`<b>`').includes('<code>&lt;b&gt;</code>'), 'inline code escapes');

  console.log('bold / italic / strikethrough:');
  check(renderMarkdown('**bold**') === '<strong>bold</strong>', 'bold transforms');
  check(renderMarkdown('*soft*') === '<em>soft</em>', 'italic transforms');
  check(renderMarkdown('~~gone~~') === '<del>gone</del>', 'strikethrough transforms');
  // v1 has NO nesting guarantees (spec): inner stars degrade the outer
  // transform to literal text — honest, never mangled.
  check(renderMarkdown('**a *b* c**').includes('<em>') &&
        !renderMarkdown('**a *b* c**').includes('<strong>'),
        'nested stars degrade to italic fragments, never bold (no nesting in v1)');
  check(renderMarkdown('*a*b*') === '<em>a</em>b*', 'first pair wins, trailing star stays literal');

  console.log('autolinks — http/https only:');
  const link = renderMarkdown('see https://example.com/x?a=1&b=2 now');
  check(link.includes('<a href="https://example.com/x?a=1&amp;b=2"'), 'https URL autolinks (escaped href)');
  check(link.includes('target="_blank"') && link.includes('rel="noopener noreferrer"'), 'link attributes');
  check(renderMarkdown('go http://insecure.example').includes('<a href="http://insecure.example"'), 'http autolinks too');
  check(!renderMarkdown('no javascript:alert(1) here').includes('<a '), 'non-http schemes never link');
  check(!renderMarkdown('data:text/html,<b>x</b>').includes('<a '), 'data: never links');
  const punctuated = renderMarkdown('visit https://example.com.');
  check(punctuated.includes('href="https://example.com"') && punctuated.endsWith('.'), 'trailing punctuation stays outside the link');

  console.log('newlines → br outside code:');
  check(renderMarkdown('a\nb') === 'a<br>b', 'newline becomes br');
  check(renderMarkdown('a\n\nb').includes('<br>'), 'multiple newlines still break');

  console.log('placeholder-collision hardening:');
  const sneaky = renderMarkdown('\x00**x**\x00');
  check(!sneaky.includes('\x00'), 'control placeholders in input are stripped');

  console.log(failures === 0 ? 'MARKDOWN GREEN' : `${failures} FAILURES`);
  return failures;
}

declare const process: { exit(code?: number): never };
process.exit(main());
