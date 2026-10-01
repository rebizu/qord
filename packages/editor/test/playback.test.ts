// Playback lifecycle tests (clip-editor_20260924 phase 3): the playhead
// clock and the segment director — activation, seek teardown, end-of-timeline
// stop, PiP layout — driven with fake players (the browser page injects real
// decoders).
import { EditPlaybackClock, EditPlaybackDirector, paintRects, type SegmentPlayer } from '../src/playback';
import { HistoryStack } from '../src/history';
import type { EditDecisions } from '../src/index';

let failures = 0;
function check(cond: boolean, label: string): void {
  if (cond) console.log(`  ok  ${label}`);
  else {
    failures++;
    console.log(`FAIL  ${label}`);
  }
}

const edl: EditDecisions = {
  lanes: { video: 2, audio: 1 },
  segments: [
    { lane: { kind: 'video', index: 0 }, source: { kind: 'recording', id: 3 }, fromUs: 0, toUs: 2_000_000, startUs: 0 },
    { lane: { kind: 'video', index: 1 }, source: { kind: 'recording', id: 4 }, fromUs: 0, toUs: 1_000_000, startUs: 500_000 },
    { lane: { kind: 'audio', index: 0 }, source: { kind: 'clip', shareId: 'abcd2345' }, fromUs: 0, toUs: 3_000_000, startUs: 0 },
  ],
};

interface FakePlayer extends SegmentPlayer {
  disposed: boolean;
  seeks: number[];
}

function makeDirector(created: FakePlayer[]): EditPlaybackDirector {
  return new EditPlaybackDirector(edl, (segment) => {
    const player: FakePlayer = {
      segment,
      disposed: false,
      seeks: [],
      seek() { this.seeks.push(1); },
      paint() {},
      dispose() { this.disposed = true; },
    };
    created.push(player);
    return player;
  });
}

function main(): number {
  console.log('@qord/editor playback tests');

  // --- clock
  const clock = new EditPlaybackClock(edl);
  check(clock.duration === 3_000_000, 'clock duration = timeline duration');
  clock.play();
  check(clock.tick(1000) === 0, 'first tick anchors the wall clock (no jump)');
  check(clock.tick(1033) === 33_000, 'tick advances by elapsed wall time');
  clock.pause();
  check(clock.tick(2000) === 33_000, 'paused tick holds position');
  clock.seek(2_800_000);
  clock.play();
  clock.tick(3000);
  check(clock.tick(3200) === 3_000_000, 'playhead stops at the timeline end');
  check(clock.playing === false, 'end of timeline pauses');
  clock.seek(-5);
  check(clock.position === 0, 'seek clamps below zero');

  // --- director lifecycle
  const created: FakePlayer[] = [];
  const director = makeDirector(created);
  let players = director.tick(0);
  check(players.length === 2, 't=0 activates video lane 0 + audio');
  players = director.tick(1_400_000);
  check(director.activeCount === 3, 't=1.4s all three segments alive (PiP lane joined)');
  players = director.tick(2_500_000);
  check(director.activeCount === 1, 't=2.5s only the audio tail survives');
  // editor-share-mix_20261001 phase 4: the live players are inspectable
  // (the browser audio-chain assertions read gain/pan off them).
  check(director.active.length === 1 && director.active[0] === players[0],
    'active exposes the live players in tick order');
  check(created.filter((p) => p.disposed).length === 2, 'the two ended video players were disposed');
  director.dispose();
  check(director.activeCount === 0 && created.every((p) => p.disposed), 'dispose tears everything down');

  // seek() entry position: a player activated at t=1.4s on the PiP lane
  // (start 0.5s, from 0) must be seeked to source position 0.9s.
  const seeked: FakePlayer[] = [];
  const d2 = new EditPlaybackDirector(edl, (segment) => {
    const player: FakePlayer = {
      segment,
      disposed: false,
      seeks: [],
      seek(us) { (player as unknown as { at: number }).at = us; },
      paint() {},
      dispose() {},
    };
    seeked.push(player);
    return player;
  });
  d2.tick(1_400_000);
  const pip = seeked.find((p) => p.segment.lane.kind === 'video' && p.segment.lane.index === 1);
  check(pip !== undefined && (pip as unknown as { at: number }).at === 900_000,
    'activated player is seeked to the mapped source position');

  // --- PiP layout
  const rects = paintRects(edl, 640, 480);
  check(rects.length === 2, 'one rect per video lane');
  check(rects[0]!.x === 0 && rects[0]!.width === 640, 'lane 0 is full-frame');
  check(rects[1]!.width === 160 && rects[1]!.x + rects[1]!.width === 640 - 8, 'lane 1 is a right-anchored inset');
  const single = paintRects({ lanes: { video: 1, audio: 1 }, segments: [] }, 640, 480);
  check(single.length === 1 && single[0]!.height === 480, 'single video lane fills the canvas');

  // --- history (editor-tools_20260924 phase 2)
  const hist = new HistoryStack('v0');
  check(hist.canUndo === false && hist.canRedo === false, 'fresh history cannot step');
  hist.commit('v1');
  hist.commit('v2');
  check(hist.current === 'v2' && hist.canUndo, 'commit advances to the newest state');
  check(hist.undo() === 'v1' && hist.current === 'v1', 'undo steps back');
  check(hist.redo() === 'v2' && hist.current === 'v2', 'redo steps forward');
  hist.undo();
  hist.commit('v1b');
  check(hist.current === 'v1b' && !hist.canRedo,
    'commit after undo discards the redo branch');
  check(hist.undo() === 'v1' && hist.undo() === 'v0' && hist.undo() === null,
    'undo stops at the oldest state');
  const capped = new HistoryStack('s0', 3);
  capped.commit('s1');
  capped.commit('s2');
  capped.commit('s3');
  capped.commit('s4');
  check(capped.undo() === 's3' && capped.undo() === 's2' && capped.undo() === null,
    'history cap drops the oldest states');
  check(new HistoryStack('a').commit('a') === undefined && !new HistoryStack('a').canRedo,
    'committing an identical state is a no-op (no redo branch noise)');

  console.log(failures === 0 ? 'PLAYBACK TESTS GREEN' : `${failures} FAILURES`);
  return failures === 0 ? 0 : 1;
}

declare const process: { exit(code?: number): never };
process.exit(main());
