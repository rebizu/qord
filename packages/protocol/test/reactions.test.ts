// ReactionState reducer (reactions_20260929 phase 3): per-message
// aggregates fed by REACTIONS history rows + live REACTED/UNREACTED
// relays. Node-tested; Chat.svelte only renders chips().
import { ReactionState } from '../src/index';

let failures = 0;
function check(cond: boolean, label: string): void {
  if (cond) console.log(`  ok  ${label}`);
  else {
    failures++;
    console.log(`FAIL  ${label}`);
  }
}

function main(): number {
  console.log('backfill renders chips in first-seen order:');
  const rs = new ReactionState(7, 'rene');
  rs.backfill(41, '🎉', 3, ['kim', 'lee', 'sam']);
  rs.backfill(41, '👍', 1, ['kim']);
  const chips = rs.chips(41);
  check(chips.length === 2 && chips[0].emoji === '🎉' && chips[1].emoji === '👍',
    'chips keep first-seen emoji order');
  check(chips[0].count === 3 && chips[0].names.length === 3, 'backfill count + names render');
  check(chips[0].mine === false, 'another crowd is not mine');

  console.log('reload path matches mine by name:');
  rs.backfill(42, '👍', 2, ['rene', 'kim']);
  check(rs.chips(42)[0].mine === true, 'my name among the backfill names marks mine');

  console.log('live reacted upserts from the wire count:');
  rs.reacted(41, 7, 'rene', '👍', 2);
  const after = rs.chips(41);
  check(after[1].count === 2, 'count reconciles to the wire value');
  check(after[1].mine === true, 'my user id on the live line marks mine');
  check(after[1].names.includes('rene'), 'the reactor name lands');

  check(rs.chips(41).map((c) => c.emoji).join() === '🎉,👍', 'order survives upserts');

  console.log('another user never marks mine:');
  rs.reacted(43, 9, 'sam', '😂', 1);
  check(rs.chips(43)[0].mine === false, 'user 9 is not me');

  console.log('idempotent re-delivery cannot double-count:');
  rs.reacted(41, 7, 'rene', '👍', 2);
  const stable = rs.chips(41);
  check(stable[1].count === 2 && stable[1].names.filter((n) => n === 'rene').length === 1,
    'same user twice keeps one name and the wire count');

  console.log('unreacted reconciles, drops the name, and clears:');
  rs.reacted(45, 9, 'sam', '👍', 2);
  rs.unreacted(45, 9, 'sam', '👍', 1);
  let chips45 = rs.chips(45);
  check(chips45[0]?.count === 1 && !chips45[0].names.includes('sam'),
    "another user's unreact drops their name from the local list");
  rs.unreacted(41, 7, 'rene', '👍', 1);
  let chips41 = rs.chips(41);
  check(chips41.find((c) => c.emoji === '👍')?.count === 1, 'count drops with the relay');
  check(rs.chips(41).find((c) => c.emoji === '👍')?.mine === false, 'my unreact clears the marker');
  rs.unreacted(41, 9, 'sam', '👍', 0);
  check(rs.chips(41).find((c) => c.emoji === '👍') === undefined, 'a chip at zero is gone');

  console.log('tombstone clears everything:');
  rs.reacted(44, 7, 'rene', '🎉', 5);
  rs.clear(44);
  check(rs.chips(44).length === 0, 'MSGDEL drops the chips');

  console.log('unknown messages render nothing:');
  check(rs.chips(999).length === 0, 'no chips without state');

  console.log(failures === 0 ? 'REACTIONS STATE GREEN' : `${failures} FAILURES`);
  return failures;
}

declare const process: { exit(code?: number): never };
process.exit(main());
