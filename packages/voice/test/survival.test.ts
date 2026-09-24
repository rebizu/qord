// @qord/voice SurvivalMode tests (survival-mode_20260924 phase 1): the
// global low-bandwidth override layered above per-tile rung pins, and the
// publish-topology decision (single low sid vs dual-rung, live switch).
import { RungOverride, SurvivalMode } from '../src/index';

let failures = 0;
function check(cond: boolean, label: string): void {
  if (cond) console.log(`  ok  ${label}`);
  else {
    failures++;
    console.log(`FAIL  ${label}`);
  }
}

async function main(): Promise<number> {
  console.log('@qord/voice SurvivalMode tests');

  // --- effective mode: survival forces the floor, off restores the pin.
  {
    const pins = new RungOverride();
    pins.set('alice', 1); // viewer pinned native
    const survival = new SurvivalMode(pins);

    check(survival.effectiveMode('alice') === 1, 'survival off keeps the tile pin');
    survival.setActive(true);
    check(survival.effectiveMode('alice') === 2, 'survival forces 160×120 over a native pin');
    check(survival.effectiveMode('bob') === 2, 'survival forces 160×120 over auto');
    check(!survival.canAdapt('alice'), 'loss adapter may not bump the tile while survival is on');
    survival.setActive(false);
    check(survival.effectiveMode('alice') === 1, 'turning survival off restores the pin');
    check(survival.canAdapt('bob'), 'auto tiles adapt again when survival is off');
  }

  // --- badges: survival copy wins while on; delegates when off.
  {
    const pins = new RungOverride();
    pins.set('alice', 1);
    const survival = new SurvivalMode(pins);

    survival.setActive(true);
    check(survival.badge('alice', 2, 'camera') === 'survival 160×120', 'camera badge under survival');
    check(survival.badge('screen1', 2, 'screen') === 'survival low', 'screen badge under survival (kind-aware)');
    survival.setActive(false);
    check(survival.badge('alice', 1, 'camera') === 'pinned native', 'badge delegates to the pin when off');
    check(survival.badge('bob', 2, 'camera') === 'low bw — 160×120', 'badge delegates to adaptation when off');
  }

  // --- publish topology: single low sid when on, dual when off.
  {
    const survival = new SurvivalMode(new RungOverride());
    const sids: [number, number] = [3, 4]; // [rung1 native, rung2 low]

    check(JSON.stringify(survival.publishSids(sids)) === '[3,4]', 'off: publish both rungs');
    survival.setActive(true);
    check(JSON.stringify(survival.publishSids(sids)) === '[4]', 'on: publish only the low rung');
    check(
      JSON.stringify(survival.switchTransition(sids, false, true)) === JSON.stringify({ unpublish: 3 }),
      'enabling mid-publish unpublishes the native rung',
    );
    check(
      JSON.stringify(survival.switchTransition(sids, true, false)) === JSON.stringify({ publish: 3 }),
      'disabling mid-publish re-publishes the native rung',
    );
    check(survival.switchTransition(sids, true, true) === null, 'no transition when the flag did not change');
  }

  console.log(failures === 0 ? 'SURVIVAL TESTS GREEN' : `${failures} FAILURES`);
  return failures;
}

main().then((code) => process.exit(code));
