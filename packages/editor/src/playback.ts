/**
 * Edit playback lifecycle (clip-editor_20260924 phase 3): the state machine
 * that decides WHICH segments must be alive at the playhead and drives
 * create/dispose transitions as it moves. Framework-free — the browser page
 * injects factories that open real decoders (range-sourced QovStreamingDecoder
 * for video, WebCodecs Opus / pure-TS QOA + WebAudio for audio); node tests
 * drive it with fakes.
 */

import { segmentsActiveAt, timelineDurationUs, type EditDecisions, type EditSegment } from './index';

/** One live segment instance. Video segments paint into the composite;
 * audio segments schedule into the WebAudio graph. `mediaTimeUs(us)` maps
 * timeline position → source position for seeking. */
export interface SegmentPlayer {
  readonly segment: EditSegment;
  /** Advances internal decode/scheduling to the timeline position `us`
   * (called on activation with the entry position, and on seeks). */
  seek(us: number): void;
  /** Video only: paint the current frame into the composite canvas at the
   * given blend alpha (fades × crossfades). */
  paint(ctx: CanvasRenderingContext2D, rect: PaintRect, alpha?: number): void;
  dispose(): void;
}

export interface PaintRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Opens decode/playback for one segment. Returns null when the segment has
 * nothing this renderer can play (e.g. missing source). */
export type SegmentPlayerFactory = (segment: EditSegment) => SegmentPlayer | null;

/** Computes the video lane's paint rectangles: lane 0 full-frame, deeper
 * lanes as picture-in-picture insets cascading down the right edge. */
export function paintRects(edl: EditDecisions, width: number, height: number): PaintRect[] {
  const videoLanes = Math.max(1, edl.lanes.video);
  const rects: PaintRect[] = [];
  for (let i = 0; i < videoLanes; i++) {
    if (i === 0) {
      rects.push({ x: 0, y: 0, width, height });
    } else {
      const insetWidth = Math.round(width / 4);
      const insetHeight = Math.round(height / 4);
      const slot = i - 1;
      rects.push({
        x: width - insetWidth - 8,
        y: 8 + slot * (insetHeight + 8),
        width: insetWidth,
        height: insetHeight,
      });
    }
  }
  return rects;
}

/** Drives segment activation against the injected factory. `tick(us)` is the
 * playhead loop's single entry point: it returns the players that must paint
 * this frame and disposes players whose segment ended or was seeked away. */
export class EditPlaybackDirector {
  private readonly live = new Map<string, SegmentPlayer>();

  constructor(
    private readonly edl: EditDecisions,
    private readonly factory: SegmentPlayerFactory,
  ) {}

  /** Players to paint/schedule at `us`, after activating/deactivating. */
  tick(us: number): SegmentPlayer[] {
    const wanted = segmentsActiveAt(this.edl, us);
    const wantedKeys = new Set(wanted.map((seg) => keyOf(seg)));

    for (const [key, player] of this.live) {
      if (!wantedKeys.has(key)) {
        player.dispose();
        this.live.delete(key);
      }
    }
    for (const seg of wanted) {
      const key = keyOf(seg);
      if (this.live.has(key)) continue;
      const player = this.factory(seg);
      if (player === null) continue;
      player.seek(us - seg.startUs + seg.fromUs);
      this.live.set(key, player);
    }
    return [...this.live.values()];
  }

  /** Disposes everything (pause/teardown). */
  dispose(): void {
    for (const player of this.live.values()) player.dispose();
    this.live.clear();
  }

  get activeCount(): number {
    return this.live.size;
  }

  /** The live players in tick order (editor-share-mix_20261001 phase 4):
   * the browser audio-chain assertions and debug hooks read them. */
  get active(): SegmentPlayer[] {
    return [...this.live.values()];
  }
}

function keyOf(seg: EditSegment): string {
  const source = seg.source.kind === 'recording' ? `recording:${seg.source.id}` : `clip:${seg.source.shareId}`;
  return `${seg.lane.kind}:${seg.lane.index}:${source}:${seg.startUs}:${seg.fromUs}-${seg.toUs}`;
}

/** The playhead: pure advancing clock, node-testable. Position is in
 * microseconds; `tick(nowMs)` advances by wall time while playing and stops
 * at the timeline end. */
export class EditPlaybackClock {
  private positionUs = 0;
  private lastNowMs: number | null = null;
  private _playing = false;
  private readonly durationUs: number;

  constructor(edl: EditDecisions) {
    this.durationUs = timelineDurationUs(edl);
  }

  get playing(): boolean {
    return this._playing;
  }

  get position(): number {
    return this.positionUs;
  }

  get duration(): number {
    return this.durationUs;
  }

  play(): void {
    if (this.durationUs === 0) return;
    this._playing = true;
    this.lastNowMs = null; // next tick starts the wall clock fresh
  }

  pause(): void {
    this._playing = false;
  }

  seek(us: number): void {
    this.positionUs = Math.max(0, Math.min(us, this.durationUs));
    this.lastNowMs = null;
  }

  /** Advances by elapsed wall time; returns the new position. Reaching the
   * end pauses (replay-at-end is the user's re-press, clips precedent). */
  tick(nowMs: number): number {
    if (this._playing) {
      if (this.lastNowMs !== null) {
        this.positionUs += Math.round((nowMs - this.lastNowMs) * 1000);
      }
      this.lastNowMs = nowMs;
      if (this.positionUs >= this.durationUs) {
        this.positionUs = this.durationUs;
        this._playing = false;
      }
    }
    return this.positionUs;
  }
}
