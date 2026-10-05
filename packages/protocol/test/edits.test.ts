// Message editing client path (message-editing_20261005): the EditState
// reducer applies MSGEDITED events to a message list — last edit wins,
// unknown message ids record harmlessly (the message may arrive later on
// a fresh backfill) — and the wire builder escapes like every text arg.
// Node-tested; the Svelte pane renders what it produces.
import { Verbs, EditState, parseServerLine } from '../src/index';

let failures = 0;
function check(cond: boolean, label: string): void {
  if (cond) console.log(`  ok  ${label}`);
  else {
    failures++;
    console.log(`FAIL  ${label}`);
  }
}

function main(): number {
  console.log('wire builder:');
  check(Verbs.msgEdit('general', 41, 'edited words') === 'MSGEDIT room=general msg=41 text=edited%20words',
    'msgEdit escapes room + text');
  check(Verbs.msgEdit('my room', 7, 'a=b & c') === 'MSGEDIT room=my%20room msg=7 text=a%3Db%20%26%20c',
    'msgEdit escapes reserved characters');

  console.log('EditState applies live edits:');
  const edits = new EditState();
  edits.apply({ msg: 41, user: 7, name: 'rene', text: 'edited words', editedMs: 1790000050000 });
  check(edits.entry(41)?.text === 'edited words', 'edit recorded by msg id');
  check(edits.entry(41)?.editedMs === 1790000050000, 'edited stamp rides');

  console.log('last edit wins; unknown ids record harmlessly:');
  edits.apply({ msg: 41, user: 7, name: 'rene', text: 'second edit', editedMs: 1790000099000 });
  check(edits.entry(41)?.text === 'second edit', 're-apply overwrites (duplicate/late relays converge)');
  edits.apply({ msg: 999, user: 7, name: 'rene', text: 'for later', editedMs: 1 });
  check(edits.entry(999)?.text === 'for later', 'unknown msg id still recorded');
  check(edits.entry(1234) === undefined, 'untouched ids stay undefined');

  console.log('the wire round-trips through the parser:');
  const ev = parseServerLine('MSGEDITED msg=5 user=1 name=a%23b text=x%20y edited_ms=42');
  check(ev.kind === 'msgEdited' && ev.msg === 5 && ev.name === 'a#b' && ev.text === 'x y' && ev.editedMs === 42,
    'MSGEDITED parses into the reducer shape');
  if (ev.kind === 'msgEdited') {
    edits.apply(ev);
    check(edits.entry(5)?.text === 'x y', 'parsed event applies directly');
  }

  console.log(failures === 0 ? 'EDITS GREEN' : `${failures} FAILURES`);
  return failures;
}

declare const process: { exit(code?: number): never };
process.exit(main());
