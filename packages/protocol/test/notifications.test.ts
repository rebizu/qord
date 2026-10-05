// Mentions + unread tracker (chat-notifications_20261005 phases 1):
// extractMentions token-boundary matching and the UnreadTracker reducer.
// Node-tested; apps/web only renders/feeds it.
import { AuthStore, UnreadTracker, extractMentions } from '../src/index';

let failures = 0;
function check(cond: boolean, label: string): void {
  if (cond) console.log(`  ok  ${label}`);
  else {
    failures++;
    console.log(`FAIL  ${label}`);
  }
}

/** Map-backed fake AuthStore — the same injected-store seam the auth flow
 * tests use. */
function fakeStore(): AuthStore & { dump(): Map<string, string> } {
  const map = new Map<string, string>();
  return {
    get: (k) => map.get(k) ?? null,
    set: (k, v) => void map.set(k, v),
    remove: (k) => void map.delete(k),
    dump: () => map,
  };
}

function main(): number {
  console.log('extractMentions matches @name at token boundaries:');
  check(extractMentions('hey @rene look', 'rene'), 'plain @name mentions');
  check(extractMentions('hey @Rene look', 'rene'), 'case-insensitive');
  check(extractMentions('@rene', 'rene'), 'whole-text mention');
  check(extractMentions('@rene!', 'rene'), 'trailing punctuation is a boundary');
  check(extractMentions('(@rene)', 'rene'), 'surrounding punctuation is a boundary');

  console.log('extractMentions respects boundaries:');
  check(!extractMentions('hey @reneb look', 'rene'), 'longer handle is not a mention');
  check(!extractMentions('mail me a@rene', 'rene'), 'preceded by a word char is an email, not a mention');
  check(!extractMentions('rene is nice', 'rene'), 'the bare name without @ never mentions');
  check(!extractMentions('@someoneelse hi', 'rene'), 'another handle does not mention');
  check(!extractMentions('anything', ''), 'an empty name never mentions');
  check(!extractMentions('@rene', 'rené'), 'accented name needs the accent');

  console.log('extractMentions handles unicode + special names:');
  check(extractMentions('@René hi', 'rené'), 'unicode name, case-insensitive');
  check(!extractMentions('@rene1 hi', 'rené'), 'a different unicode name does not mention');
  check(extractMentions('ping @rene(1) now', 'rene(1)'), 'regex-special characters are literal');
  check(extractMentions('@kim lee: hi', 'kim lee'), 'names with spaces mention across the space');

  console.log('unread tracker counts live lines in unseen channels:');
  const store = fakeStore();
  const t = new UnreadTracker(store, 'rene');
  let r = t.onLiveMessage('general', { from: 'kim', text: 'hello', wireId: 10, seen: false });
  check(r.mentioned === false, 'plain line is not a mention');
  check(t.entry('general').unread === 1, 'unseen channel counts the line');
  t.onLiveMessage('general', { from: 'kim', text: 'again @rene', wireId: 11, seen: false });
  check(t.entry('general').unread === 2 && t.entry('general').mentions === 1,
    'a mention bumps both counters');
  check(t.entry('general').lastSeenMsgId === 11, 'the wire id cursor advances');

  console.log('own lines never count:');
  t.onLiveMessage('general', { from: 'rene', text: 'me @rene', wireId: 12, seen: false });
  check(t.entry('general').unread === 2, 'my own line is skipped entirely');

  console.log('seen lines do not count but still report mentions:');
  r = t.onLiveMessage('general', { from: 'kim', text: '@rene you there', wireId: 13, seen: true });
  check(r.mentioned === true, 'the mention flag rides even a seen line');
  check(t.entry('general').unread === 2 && t.entry('general').mentions === 1,
    'seen lines leave the counters alone');

  console.log('replay (backfill/history) never counts:');
  r = t.onLiveMessage('general', { from: 'kim', text: '@rene old', wireId: 5, seen: false, replay: true });
  check(r.mentioned === true, 'replay mention still flags (hidden-window notify)');
  check(t.entry('general').unread === 2, 'replay lines never bump counters');

  console.log('totals feed the title badge:');
  t.onLiveMessage('dev', { from: 'kim', text: 'hi @rene', wireId: 20, seen: false });
  t.onLiveMessage('dev', { from: 'kim', text: 'hi', wireId: 21, seen: false });
  t.onLiveMessage('lounge', { from: 'kim', text: 'plain', wireId: 22, seen: false });
  const totals = t.totals();
  check(totals.unread === 5, 'totals sum across channels');
  check(totals.mentionChannels === 2, 'channels-with-mentions count once each');

  console.log('markSeen zeroes one channel and keeps its cursor:');
  t.markSeen('general');
  check(t.entry('general').unread === 0 && t.entry('general').mentions === 0,
    'counters clear');
  check(t.entry('general').lastSeenMsgId === 13, 'the cursor survives the clear');

  console.log('state persists through the injected store:');
  const t2 = new UnreadTracker(store, 'rene');
  check(t2.entry('general').unread === 0 && t2.entry('dev').unread === 2,
    'a fresh tracker reloads the same numbers');
  t2.markSeen('dev');
  const t3 = new UnreadTracker(store, 'rene');
  check(t3.entry('dev').unread === 0, 'clears persist too');

  console.log('identity can late-bind (awaitIdent):');
  const t4 = new UnreadTracker(fakeStore(), null);
  t4.setMe('rene');
  t4.onLiveMessage('x', { from: 'kim', text: '@rene', seen: false });
  check(t4.entry('x').mentions === 1, 'mentions match after setMe');

  console.log('the server-side mentioned flag overrides the text scan:');
  const t5 = new UnreadTracker(fakeStore(), 'kim');
  const r5 = t5.onLiveMessage('dev', { from: 'owner', text: '', wireId: 30, seen: false, mentioned: true });
  check(r5.mentioned === true, 'an ACTIVITY mention flag rides');
  check(t5.entry('dev').mentions === 1, 'the override counts as a mention');
  const r6 = t5.onLiveMessage('dev', { from: 'owner', text: '', wireId: 31, seen: false, mentioned: false });
  check(r6.mentioned === false && t5.entry('dev').mentions === 1,
    'mentioned=0 stays a plain activity bump');

  console.log('unknown channels read as zero:');
  check(t.entry('nope').unread === 0 && t.entry('nope').mentions === 0, 'absent entry is zeroed');

  console.log(failures === 0 ? 'NOTIFICATIONS STATE GREEN' : `${failures} FAILURES`);
  return failures;
}

declare const process: { exit(code?: number): never };
process.exit(main());
