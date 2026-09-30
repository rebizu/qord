import {
  Verbs,
  ChannelListState,
  type ChannelEntry,
} from '../src/index';

let failures = 0;
function check(ok: boolean, label: string): void {
  if (!ok) {
    failures++;
    console.log(`FAIL  ${label}`);
  } else {
    console.log(`  ok  ${label}`);
  }
}

function entry(name: string, kind: 'text' | 'voice', pos: number, category: string | null, catPos: number, archived = false): ChannelEntry {
  return { name, kind, topic: null, pos, category, catPos, anon: true, disc: false, archived };
}

// ----- grammar round-trips.
check(Verbs.channels() === 'CHANNELS', 'CHANNELS line');
check(
  Verbs.channelCreate('projects', 'text', { topic: 'ship stuff', category: 'Work' }) ===
    'CHANNEL_CREATE name=projects kind=text topic=ship%20stuff category=Work',
  'CHANNEL_CREATE line',
);
check(
  Verbs.channelUpdate('projects', { newName: 'dev', topic: '' }) ===
    'CHANNEL_UPDATE name=projects new_name=dev topic=',
  'CHANNEL_UPDATE clears topic with empty value',
);
check(Verbs.channelUpdate('dev', { category: '' }) === 'CHANNEL_UPDATE name=dev category=', 'empty category= uncategorizes');
check(Verbs.channelArchive('projects') === 'CHANNEL_ARCHIVE name=projects', 'CHANNEL_ARCHIVE line');
check(Verbs.leave() === 'LEAVE', 'LEAVE line');

// ----- reducer: ordering (uncategorized first, categories by position, channels by position).
const state = new ChannelListState();
state.setCategory('Gaming', 1);
state.setCategory('Music', 0);
state.upsert(entry('general', 'text', 0, null, -1));
state.upsert(entry('Lounge', 'voice', 1, null, -1));
state.upsert(entry('fps', 'voice', 3, 'Gaming', 1));
state.upsert(entry('chill', 'voice', 2, 'Music', 0));
state.upsert(entry('memes', 'text', 4, 'Gaming', 1));
const groups = state.active();
check(
  JSON.stringify(groups.map((g) => [g.category, g.channels.map((c) => c.name)])) ===
    JSON.stringify([
      [null, ['general', 'Lounge']],
      ['Music', ['chill']],
      ['Gaming', ['fps', 'memes']],
    ]),
  'groups: uncategorized head, categories by position, channels by position',
);
check(
  JSON.stringify(state.categoriesOrdered().map((c) => c.name)) === JSON.stringify(['Music', 'Gaming']),
  'categoriesOrdered by position',
);

// ----- archive: kept for the admin panel, excluded from active.
const flat = (groups: ReturnType<ChannelListState['all']>) => groups.flatMap((g) => g.channels);
state.upsert(entry('old', 'text', 9, null, -1, true));
check(flat(state.active()).some((c) => c.name === 'old') === false, 'archived hidden from active');
check(flat(state.all()).some((c) => c.name === 'old' && c.archived), 'archived visible in all()');

// ----- replace clears rows the listing no longer carries.
state.replace([entry('general', 'text', 0, null, -1)]);
check(JSON.stringify(flat(state.all()).map((c) => c.name)) === JSON.stringify(['general']), 'replace() prunes stale rows');

// ----- category delete uncategorizes locally.
state.setCategory('Music', 0);
state.upsert(entry('chill', 'voice', 2, 'Music', 0));
state.deleteCategory('Music');
check(flat(state.active()).find((c) => c.name === 'chill')?.category === null, 'deleteCategory uncategorizes its channels');

// ----- broadcast upsert converges (rename: old row replaced by new row).
state.upsert(entry('dev', 'voice', 2, 'Work', 0, false));
state.upsert(entry('dev', 'voice', 2, 'Work', 0, true)); // archived broadcast
check(flat(state.all()).find((c) => c.name === 'dev')?.archived === true, 'broadcast upsert is last-write-wins');

console.log(failures === 0 ? 'CHANNELS TESTS GREEN' : `${failures} FAILURES`);
process.exit(failures === 0 ? 0 : 1);
