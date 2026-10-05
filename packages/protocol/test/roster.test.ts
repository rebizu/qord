// RosterState reducer (presence-status_20261005): the server-wide account
// roster — ROSTER listing rows + live ROSTER_ROW transitions (state=offline
// removes). Node-tested; the sidebar renders what entries() produces.
import { RosterState } from '../src/index';

let failures = 0;
function check(cond: boolean, label: string): void {
  if (cond) console.log(`  ok  ${label}`);
  else {
    failures++;
    console.log(`FAIL  ${label}`);
  }
}

function main(): number {
  console.log('listing hydration replaces and sorts by name:');
  const r = new RosterState();
  r.replace([
    { user: 3, name: 'zoe', state: 'online' },
    { user: 1, name: 'rene', state: 'away', bot: true },
    { user: 2, name: 'kim', state: 'online' },
  ]);
  const entries = r.entries();
  check(entries.length === 3, 'three accounts');
  check(entries.map((e) => e.name).join() === 'kim,rene,zoe', 'sorted by name');
  check(entries.find((e) => e.user === 1)?.state === 'away', 'away state rides');

  console.log('live transitions upsert and remove:');
  r.apply({ user: 4, name: 'ida', state: 'online' });
  check(r.entries().some((e) => e.user === 4), 'online transition adds');
  r.apply({ user: 1, name: 'rene', state: 'online' });
  check(r.entries().find((e) => e.user === 1)?.state === 'online', 'away clears on the online transition');
  r.apply({ user: 4, name: 'ida', state: 'offline' });
  check(!r.entries().some((e) => e.user === 4), 'offline removes the account');
  check(r.entries().length === 3, 'count honest after the round trip');

  console.log('bot flag rides the additive field:');
  check(r.entries().find((e) => e.user === 1)?.bot === true, 'bot=1 kept from the listing');
  r.apply({ user: 5, name: 'botto', state: 'online', bot: true });
  check(r.entries().find((e) => e.user === 5)?.bot === true, 'bot=1 from a live line too');

  console.log('unknown shapes are inert:');
  r.apply({ user: 0, name: 'anon', state: 'online' });
  check(!r.entries().some((e) => e.user === 0), 'user 0 (unattributed) never enters the roster');

  console.log(failures === 0 ? 'ROSTER STATE GREEN' : `${failures} FAILURES`);
  return failures;
}

declare const process: { exit(code?: number): never };
process.exit(main());
