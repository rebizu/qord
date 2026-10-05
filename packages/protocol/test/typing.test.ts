// Typing indicators client path (typing-indicators_20261005): the
// send-side throttle (at most one TYPING per 2s while the keystroke
// stream runs) and the receive-side reducer (add/refresh, 4s expiry,
// clear-on-MSG, self-ignore). Framework-free; node-tested.
import { TypingThrottle, TypingState } from '../src/index';

let failures = 0;
function check(cond: boolean, label: string): void {
  if (cond) console.log(`  ok  ${label}`);
  else {
    failures++;
    console.log(`FAIL  ${label}`);
  }
}

// Fake clock: the throttle/reducers take injectable `now` millis.
function main(): number {
  console.log('send throttle — at most one per 2s while typing:');
  let now = 1000;
  const throttle = new TypingThrottle();
  check(throttle.due(now), 'first keystroke sends');
  throttle.mark(now);
  now = 1500;
  check(!throttle.due(now), 'within the window: silent');
  now = 3001;
  check(throttle.due(now), 'window passed: sends again');
  throttle.mark(now);
  check(!throttle.due(3002), 'immediate re-mark stays silent');

  console.log('receive reducer — add/refresh:');
  const state = new TypingState();
  state.apply({ name: 'kim', user: 2 }, now = 1000);
  const names1 = state.names(now);
  check(JSON.stringify(names1) === JSON.stringify(['kim']), 'kim is typing');
  state.apply({ name: 'kim', user: 2 }, now = 3000);
  check(state.names(5000).includes('kim'), 'refresh extends past 4s');
  state.apply({ name: 'rene', user: 1 }, now = 4500);
  check(JSON.stringify(state.names(5000)) === JSON.stringify(['kim', 'rene']), 'two typers, name order');

  console.log('4s expiry per typer:');
  check(JSON.stringify(state.names(8499)) === JSON.stringify(['rene']), 'kim expired, rene still typing');
  check(JSON.stringify(state.names(8500)) === JSON.stringify([]), 'rene expired at his own 4s mark');

  console.log('clear-on-MSG:');
  state.apply({ name: 'kim', user: 2 }, 1000);
  state.apply({ name: 'rene', user: 1 }, 1100);
  state.clearBy('kim', 1200);
  check(JSON.stringify(state.names(1300)) === JSON.stringify(['rene']), 'kim’s message clears her indicator instantly');
  state.clearBy('ghost', 1400);
  check(JSON.stringify(state.names(1500)) === JSON.stringify(['rene']), 'clearing a non-typer is inert');

  console.log('self-ignore is the caller’s name filter (names() excludes by identity):');
  state.apply({ name: 'me', user: 9 }, 1600);
  check(!state.names(1700, 9).includes('me'), 'own user id never renders');
  check(state.names(1700).includes('me'), 'without identity it would render (honest default)');

  console.log('the ≥3 aggregate:');
  state.clearAll();
  state.apply({ name: 'a', user: 1 }, 1000);
  state.apply({ name: 'b', user: 2 }, 1000);
  check(state.label(1100) === 'a and b are typing…', 'two names');
  state.apply({ name: 'c', user: 3 }, 1100);
  check(state.label(1200) === 'several people are typing', 'three+ aggregate');
  state.apply({ name: 'a', user: 1 }, 1300);
  check(state.label(1400) === 'several people are typing', 'still aggregate');

  console.log(failures === 0 ? 'TYPING GREEN' : `${failures} FAILURES`);
  return failures;
}

declare const process: { exit(code?: number): never };
process.exit(main());
