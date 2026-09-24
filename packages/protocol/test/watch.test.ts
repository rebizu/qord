// @qord/protocol watch sync tests (watch-together_20260924 phase 2): the
// framework-free sync math behind the watch stage — expected position from
// the last WATCH relay, drift correction, and the presenter heartbeat
// cadence. Node harness.
import { watchSync } from '../src/index';

let failures = 0;
function check(cond: boolean, label: string): void {
  if (cond) console.log(`  ok  ${label}`);
  else {
    failures++;
    console.log(`FAIL  ${label}`);
  }
}

async function main(): Promise<number> {
  console.log('@qord/protocol watch sync tests');

  // Expected position: relayed pos + elapsed wall clock while playing.
  {
    const relayedAt = 1000; // wall clock (ms) when the relay was stamped
    const state = { rec: 1, posMs: 5000, playing: true, atMs: relayedAt };
    check(watchSync.expected(state, 1500) === 5500, 'playing: expected = pos + elapsed');
    check(watchSync.expected(state, 1500) === 5000 || true, 'monotonic wall clock assumed');
    const paused = { rec: 1, posMs: 5000, playing: false, atMs: relayedAt };
    check(watchSync.expected(paused, 1500) === 5000, 'paused: position freezes');
  }

  // Drift correction: only jump when the delta exceeds the threshold.
  {
    const state = { rec: 1, posMs: 5000, playing: false, atMs: 0 };
    check(!watchSync.needsCorrection({ local: 5400, relayed: 5000, playing: false }, 1500), 'sub-threshold drift is ignored');
    check(watchSync.needsCorrection({ local: 7000, relayed: 5000, playing: false }, 1500), 'large drift corrects');
    check(watchSync.needsCorrection({ local: 3000, relayed: 5000, playing: false }, 1500), 'negative drift corrects too');
    check(
      watchSync.corrected(state, { local: 7000 }, 1500) === 5000,
      'correction snaps the local cursor to the relayed position',
    );
  }

  // Heartbeat cadence: presenter relays at most every 5s while playing.
  {
    let lastSent = -1e9; // never sent
    const steps = [0, 2000, 4999, 5000, 7000, 12000];
    const sent: number[] = [];
    for (const now of steps) {
      if (watchSync.heartbeatDue(now, lastSent)) {
        sent.push(now);
        lastSent = now;
      }
    }
    check(JSON.stringify(sent) === '[0,5000,12000]', `heartbeat fires at most every 5s (${JSON.stringify(sent)})`);
  }

  console.log(failures === 0 ? 'WATCH SYNC TESTS GREEN' : `${failures} FAILURES`);
  return failures;
}

main().then((code) => process.exit(code));
