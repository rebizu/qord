// parseUploadLinks (chat-uploads_20261005 phase 3): upload share links in
// chat text — same-origin /u/<share>/<name> paths and absolute URLs.
// Node-tested; Chat.svelte renders what it returns.
import { parseUploadLinks } from '../src/index';

let failures = 0;
function check(cond: boolean, label: string): void {
  if (cond) console.log(`  ok  ${label}`);
  else {
    failures++;
    console.log(`FAIL  ${label}`);
  }
}

function main(): number {
  console.log('upload links parse from chat text:');
  const a = parseUploadLinks('look at this /u/ABCD2345/shot%20one.png');
  check(a.length === 1 && a[0].shareId === 'ABCD2345' && a[0].name === 'shot one.png',
    'same-origin path with an escaped spaced name parses (links are escaped)');
  check(a[0].url === '/u/ABCD2345/shot%20one.png', 'the url is the escaped serve path');

  console.log('absolute URLs ride the same grammar:');
  const b = parseUploadLinks('see https://elsewhere.example/u/BBBB2222/notes.txt (from B)');
  check(b.length === 1 && b[0].shareId === 'BBBB2222' && b[0].name === 'notes.txt',
    'absolute URL parses');
  check(b[0].url === 'https://elsewhere.example/u/BBBB2222/notes.txt',
    'absolute url keeps its origin');

  console.log('grammar boundaries:');
  check(parseUploadLinks('/u/SHORT/a.png').length === 0, 'short share refused');
  check(parseUploadLinks('/u/ABCD23450/a.png').length === 0, 'nine-char share refused');
  check(parseUploadLinks('/u/ABCD234I/a.png').length === 0, 'I is not Crockford');
  check(parseUploadLinks('/u/ABCD2345').length === 0, 'nameless path refused');
  check(parseUploadLinks('plain text only').length === 0, 'prose ignored');

  console.log('order and dedup:');
  const c = parseUploadLinks('/u/CCCC3333/a.png then /u/AAAA1111/b.zip then /u/CCCC3333/a.png again');
  check(c.length === 2 && c[0].shareId === 'CCCC3333' && c[1].shareId === 'AAAA1111',
    'occurrence order, duplicates collapse');

  console.log('wrapped in punctuation still parses:');
  check(parseUploadLinks('("/u/DDDD4444/x.png")').length === 1, 'quotes and parens stripped');

  console.log(failures === 0 ? 'UPLOAD LINKS GREEN' : `${failures} FAILURES`);
  return failures;
}

declare const process: { exit(code?: number): never };
process.exit(main());
