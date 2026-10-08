/**
 * Video receiver: per (peer, rung) sid — QovStreamReceiver reassembly into
 * QOV video chunks, live decode via QovStreamingDecoder fed from a growing
 * byte buffer (the call.ts guest pattern), canvas rendering gated by the
 * KeyframeGate (frames render only after the rung's keyframe announcement
 * post-subscribe). Observes loss (loss sim = what the viewer experiences)
 * and REPORTs it every 500 ms so the SFU merges it upstream.
 */

import { KeyframeGate, RungOverride, RungPicker, SurvivalMode, type Rung, type RungMode } from '@qord/voice';
import { Verbs } from '@qord/protocol';
import type { SfuConnection } from '@qord/protocol';
import { QovStreamReceiver, QovStreamingDecoder, type StreamDataSource } from '@qord/qov';

const VIDEO_MEDIA_TYPE = 0;
const AUDIO_MEDIA_TYPE = 1;

export interface VideoTileStats {
  rung: Rung;
  kbps: number;
  lossPercent: number;
  framesRendered: number;
  /** Frames presented in the last report window (×2 = fps). */
  fps: number;
}

export interface PeerVideo {
  name: string;
  /** Sharing kind: camera tiles and screen tiles track independently
   * (M3: camera + screen simultaneously = 4 sids for one publisher). */
  kind: 'camera' | 'screen';
  /** Currently subscribed rung sid per rung. */
  sids: Partial<Record<Rung, number>>;
  activeRung: Rung;
  canvas: HTMLCanvasElement;
  stats: VideoTileStats;
}

interface SidState {
  sid: number;
  peer: PeerVideo;
  rung: Rung;
  receiver: QovStreamReceiver;
  decoder: QovStreamingDecoder | null;
  buffer: Uint8Array;
  writePos: number;
  nextFrame: number;
  gate: KeyframeGate;
  ctx: CanvasRenderingContext2D;
  lossSimRate: number;
  packetsSeen: number;
  packetsDropped: number;
  bytesSinceReport: number;
  /** Packets held until the CONFIG header initializes the decoder. */
  pending: Uint8Array[];
  /** Newest decoded frame, awaiting the next presenter tick (pacing). */
  latest: { pixels: Uint8ClampedArray<ArrayBuffer>; width: number; height: number; seq: number } | null;
  paintedSeq: number;
  paintedSinceReport: number;
}

export class VideoReceiver {
  private sids = new Map<number, SidState>();
  private pickers = new Map<string, RungPicker>();
  /** Per-tile manual override (honest-adaptation_20260923): pinned tiles
   * suppress the loss-driven adapter until set back to 'auto'. */
  private overrides = new RungOverride();
  /** Survival mode (survival-mode_20260924): forces the 160×120 floor over
   * every tile while active — pins and the loss adapter are held down. */
  private survival = new SurvivalMode(this.overrides);
  /** Viewer-side loss sim rate (fraction), applied to every sid state —
   * including ones created later by rung switches. */
  private lossSimRate = 0;
  private unsubscribeMedia: (() => void) | null = null;
  private reportTimer: number | null = null;
  private rafId: number | null = null;
  private frameSeq = 0;
  /** Combined publishes (mixed-recordings_20260925) ride their mic audio on
   * the video sid: audio chunks surfacing from a subscribed sid are handed
   * here (the session wires the VoiceReceiver's playback machinery). */
  private audioSink: ((sid: number, chunk: Uint8Array) => void) | null = null;

  constructor(private readonly connection: SfuConnection) {}

  /** Wires live audio playback for combined sids (idempotent). */
  setAudioSink(sink: (sid: number, chunk: Uint8Array) => void): void {
    this.audioSink = sink;
  }

  /** Subscribes to a peer's video rung and renders into the canvas. When
   * the tile is PINNED (settings default or manual), the pin decides the
   * rung — the ladder publishes [3, 1, 2] and last-event-wins would leave
   * every pinned viewer on the floor rung. 'auto' tiles keep the event
   * rung (screen's dual-rung subscribe path, unchanged). */
  subscribe(peer: PeerVideo, rung: Rung, canvas: HTMLCanvasElement): void {
    const mode = this.modeFor(peer);
    const effective: Rung = mode !== 'auto' && peer.sids[mode] !== undefined ? mode : rung;
    const sid = peer.sids[effective];
    if (sid === undefined || this.sids.has(sid)) return;
    peer.activeRung = effective;
    peer.stats.rung = effective;

    const ctx = canvas.getContext('2d')!;
    const state: SidState = {
      sid,
      peer,
      rung,
      receiver: new QovStreamReceiver(
        (chunk, isAudio) => this.onChunk(state, chunk, isAudio),
        (line) => this.connection.send(line),
        { frameIntervalMs: 33, deadlineCapMs: 100 },
      ),
      decoder: null,
      buffer: new Uint8Array(8 << 20),
      writePos: 0,
      nextFrame: 0,
      gate: new KeyframeGate(),
      ctx,
      lossSimRate: this.lossSimRate,
      packetsSeen: 0,
      packetsDropped: 0,
      bytesSinceReport: 0,
      pending: [],
      latest: null,
      paintedSeq: 0,
      paintedSinceReport: 0,
    };
    state.receiver.start();
    this.sids.set(sid, state);
    // The recorded subscription rung honors the tile's override: a pinned
    // tile subscribes with its rung (re-SUBSCRIBE updates server-side).
    this.connection.send(Verbs.subscribe(sid, this.survival.effectiveMode(this.tileKey(peer))));

    if (this.unsubscribeMedia === null) {
      this.unsubscribeMedia = this.connection.media.add((data) => this.onMedia(data));
      this.reportTimer = window.setInterval(() => this.sendReports(), 500);
    }
  }

  unsubscribe(peer: PeerVideo, rung: Rung): void {
    const sid = peer.sids[rung];
    if (sid === undefined) return;
    const state = this.sids.get(sid);
    if (state) {
      state.receiver.stop();
      this.sids.delete(sid);
      this.connection.send(Verbs.unsubscribe(sid));
    }
    if (this.sids.size === 0) this.stopListeners();
  }

  /** Rung switch (rung picker decision): out of the old rung, into the new. */
  switchRung(peer: PeerVideo, rung: Rung, canvas: HTMLCanvasElement): void {
    this.unsubscribe(peer, peer.activeRung);
    this.subscribe(peer, rung, canvas);
  }

  /** Default rung pin (settings-screen_20261005): NEW tiles materialize
   * this as a per-tile override at creation — badges, adaptation holds
   * and SUBSCRIBE modes all read the usual pinned vocabulary, and a
   * manual per-tile pick still wins. 'auto' = no default pin. */
  private defaultRung: RungMode = 'auto';

  setDefaultRung(mode: RungMode): void {
    this.defaultRung = mode;
  }

  /** Called once when a peer tile is created (before its first
   * SUBSCRIBE), so the pinned default applies from the first frame. */
  pinDefault(peer: PeerVideo): void {
    if (this.defaultRung !== 'auto' && !this.survival.active) {
      this.overrides.set(this.tileKey(peer), this.defaultRung);
    }
  }

  /** Manual per-tile override (honest-adaptation_20260923): 'auto' resumes
   * the loss-driven adapter; a pinned rung suppresses it. Switching rungs
   * re-subscribes (server updates in place) and asks for a fast keyframe
   * (the SFU buckets KEYFRAMEREQ to 1/s). */
  setRungMode(peer: PeerVideo, mode: RungMode, canvas: HTMLCanvasElement): void {
    if (this.survival.active) return; // survival owns every rung while active
    const key = this.tileKey(peer);
    this.overrides.set(key, mode);
    if (mode === 'auto') {
      const sid = peer.sids[peer.activeRung];
      if (sid !== undefined) this.connection.send(Verbs.subscribe(sid, 'auto'));
      return;
    }
    if (peer.activeRung !== mode) {
      this.switchRung(peer, mode, canvas);
      const targetSid = peer.sids[mode];
      if (targetSid !== undefined) this.connection.send(Verbs.keyframeReq(targetSid));
      return;
    }
    // Already on that rung: re-SUBSCRIBE records the pin server-side.
    const sid = peer.sids[mode];
    if (sid !== undefined) this.connection.send(Verbs.subscribe(sid, mode));
  }

  /** The tile's current override mode (picker active state) — survival
   * forces the floor over any pin while active. */
  modeFor(peer: PeerVideo): RungMode {
    return this.survival.effectiveMode(this.tileKey(peer));
  }

  /** Survival toggle (survival-mode_20260924): moves every live tile to
   * the floor when enabled; on disable, pinned tiles return to their pin
   * and auto tiles stay low for the loss adapter to climb again. */
  setSurvival(on: boolean): void {
    this.survival.setActive(on);
    const peers = new Set([...this.sids.values()].map((state) => state.peer));
    for (const peer of peers) {
      const target = this.survival.effectiveMode(this.tileKey(peer));
      if (target !== 'auto' && peer.activeRung !== target) {
        this.switchTo(peer, target);
      } else if (target === 'auto' && !on && peer.activeRung === 2) {
        // Pinned 'auto' tile held at the floor: re-record 'auto' so the
        // loss adapter owns the rung again.
        const sid = peer.sids[2];
        if (sid !== undefined) this.connection.send(Verbs.subscribe(sid, 'auto'));
      }
    }
  }

  /** Rung switch driven from inside the receiver (survival): the canvas is
   * the one already mounted for the tile — grabbed before the swap. */
  private switchTo(peer: PeerVideo, rung: Rung): void {
    const oldState = this.sids.get(peer.sids[peer.activeRung] ?? -1);
    const canvas = oldState?.ctx.canvas;
    if (!canvas) return;
    this.switchRung(peer, rung, canvas);
    const targetSid = peer.sids[rung];
    if (targetSid !== undefined) this.connection.send(Verbs.keyframeReq(targetSid));
  }

  /**
   * A publication ended on the wire (survival toggle, sharer stop, or the
   * publisher dying). If we were subscribed there: tear down locally (no
   * UNSUBSCRIBE — the publication is gone) and, when the peer's other rung
   * is still alive, re-attach to it on the same canvas so a survival
   * toggle never blanks a viewer. Returns what happened; 'not-subscribed'
   * means the caller must decide tile teardown (the other rung may still
   * be live even though we weren't on the dead one).
   */
  handlePublicationEnded(sid: number): 'dropped' | 'fell-back' | 'not-subscribed' {
    const state = this.sids.get(sid);
    if (!state) return 'not-subscribed';
    const peer = state.peer;
    const deadRung = state.rung;
    const canvas = state.ctx.canvas;
    state.receiver.stop();
    this.sids.delete(sid);
    peer.sids[deadRung] = undefined;
    // Fall back to the nearest surviving rung (any direction on the
    // ladder): a rung ending must never blank a viewer that has another
    // option (survival invariant, generalized to three rungs).
    const surviving = ([3, 2, 1] as Rung[]).find((r) => peer.sids[r] !== undefined);
    if (surviving === undefined) {
      this.stopListenersIfIdle();
      return 'dropped';
    }
    this.subscribe(peer, surviving, canvas);
    this.connection.send(Verbs.keyframeReq(peer.sids[surviving]!));
    return 'fell-back';
  }

  private stopListenersIfIdle(): void {
    if (this.sids.size === 0) this.stopListeners();
  }

  /** Honest tile badge: names the cause ('pinned …' / 'low bw …'), kind-
   * aware so screen tiles never wear camera numbers. */
  badgeFor(peer: PeerVideo): string {
    return this.survival.badge(this.tileKey(peer), peer.activeRung, peer.kind);
  }

  private tileKey(peer: PeerVideo): string {
    return `${peer.name}:${peer.kind}`;
  }

  /** Viewer-side loss simulation (call.ts loss slider semantics). */
  setLossSim(rate: number): void {
    this.lossSimRate = rate;
    for (const state of this.sids.values()) state.lossSimRate = rate;
  }

  /** KEYFRAME announcement from the control channel opens the render gate. */
  handleKeyframe(sid: number, frameId: number): void {
    this.sids.get(sid)?.gate.open(frameId);
  }

  /** CONFIG from the control channel carries the QOV file header (base64). */
  handleConfig(sid: number, base64: string): void {
    const state = this.sids.get(sid);
    if (!state || state.decoder) return;
    try {
      const bin = atob(base64);
      const header = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) header[i] = bin.charCodeAt(i);
      this.initDecoder(state, header);
    } catch {
      // malformed base64 from the wire — ignore, keep rendering gated
      return;
    }
    for (const packet of state.pending.splice(0)) {
      state.receiver.handlePacket(packet);
    }
  }

  async stop(): Promise<void> {
    for (const sid of [...this.sids.keys()]) {
      this.connection.send(Verbs.unsubscribe(sid));
      const state = this.sids.get(sid)!;
      state.receiver.stop();
    }
    this.sids.clear();
    this.stopListeners();
  }

  private stopListeners(): void {
    this.unsubscribeMedia?.();
    this.unsubscribeMedia = null;
    if (this.reportTimer !== null) {
      clearInterval(this.reportTimer);
      this.reportTimer = null;
    }
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  /** Steady presentation clock: chunk arrival is bursty, so decoding stores
   * only the newest frame and this rAF loop paints at display cadence —
   * each sid at most once per tick, never re-painting the same frame. */
  private ensurePresenter(): void {
    if (this.rafId !== null) return;
    const tick = (): void => {
      this.rafId = null;
      if (this.sids.size === 0) return;
      for (const state of this.sids.values()) {
        const frame = state.latest;
        if (!frame || frame.seq === state.paintedSeq) continue;
        state.paintedSeq = frame.seq;
        try {
          // Track the stream's dimensions (screen rungs are big; camera is
          // small): putImageData clips to the canvas bitmap, so a default
          // 300×150 canvas would show only a frame's top-left corner.
          const canvas = state.ctx.canvas;
          if (canvas.width !== frame.width || canvas.height !== frame.height) {
            canvas.width = frame.width;
            canvas.height = frame.height;
          }
          state.ctx.putImageData(new ImageData(frame.pixels, frame.width, frame.height), 0, 0);
          state.peer.stats.framesRendered++;
          state.paintedSinceReport++;
        } catch {
          // canvas gone mid-switch — skip this tick
        }
      }
      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  private onMedia(data: ArrayBuffer): void {
    const bytes = new Uint8Array(data);
    // Combined sids carry both media: video envelopes (0) render, audio
    // envelopes (1) route to the sink. Audio-only sids never reach here —
    // the VoiceReceiver owns them and drops what it didn't subscribe to.
    if (bytes.length < 2 || (bytes[1] !== VIDEO_MEDIA_TYPE && bytes[1] !== AUDIO_MEDIA_TYPE)) return;
    const state = this.sids.get(bytes[0]!);
    if (!state) return;

    state.packetsSeen++;
    // Viewer-side loss sim: drop before the protocol layer (call.ts pattern)
    // so the machinery experiences exactly what the viewer models. The loss
    // rate is a fraction (0.15 = 15%), same as the panel slider.
    if (state.lossSimRate > 0 && Math.random() < state.lossSimRate) {
      state.packetsDropped++;
      return;
    }
    if (!state.decoder) {
      // CONFIG (header) not yet seen: hold packets in wire order so the
      // reassembler never sees an artificial gap once playback starts.
      // Dropping them here would orphan the in-flight frame's fragments
      // and stall the stream until a keyframe happens to re-sync.
      state.pending.push(bytes.subarray(2));
      if (state.pending.length > 512) state.pending.shift();
      return;
    }
    state.receiver.handlePacket(bytes.subarray(2));
  }

  private initDecoder(state: SidState, header: Uint8Array): void {
    state.buffer.set(header, 0);
    state.writePos = header.length;
    const source: StreamDataSource = {
      read: async (offset, length) => state.buffer.subarray(offset, offset + length),
      isAvailable: (offset, length) => offset + length <= state.writePos,
      getSize: () => null, // live stream: open-ended
      getLoadedSize: () => state.writePos,
    };
    state.decoder = new QovStreamingDecoder(source);
    void state.decoder.parseHeader();
  }

  private onChunk(state: SidState, chunk: Uint8Array, isAudio: boolean): void {
    // Combined sid audio: playback through the sink, never the video buffer
    // (audio chunks in the decoder stream are legal but unplayable here).
    if (isAudio) {
      this.audioSink?.(state.sid, chunk);
      return;
    }
    if (state.writePos + chunk.length > state.buffer.length) return; // capacity guard
    state.buffer.set(chunk, state.writePos);
    state.writePos += chunk.length;
    state.bytesSinceReport += chunk.length;
    void this.decodeNext(state);
  }

  private async decodeNext(state: SidState): Promise<void> {
    if (!state.decoder || state.decoder.width === 0) return; // header not parsed yet
    // Live sources grow their frame index explicitly (call.ts pattern);
    // extendIndex stops at the trailing partial chunk on its own.
    await state.decoder.extendIndex();
    while (state.nextFrame < state.decoder.frameCount) {
      const index = state.nextFrame++;
      if (!state.gate.canRender()) continue; // mid-GOP: skip until a keyframe
      try {
        const frame = await state.decoder.decodeFrame(index);
        if (!frame) continue;
        // Every frame must be decoded in order (P-frames reference the
        // previous decoded frame), but painting is decoupled: hold only the
        // newest frame and let the rAF presenter pace the canvas.
        // Uint8ClampedArray<ArrayBuffer> copy — the decoder never touches a
        // SharedArrayBuffer, and the generic keeps ImageData's overload happy.
        state.latest = {
          pixels: new Uint8ClampedArray(frame.pixels) as Uint8ClampedArray<ArrayBuffer>,
          width: state.decoder.width,
          height: state.decoder.height,
          seq: ++this.frameSeq,
        };
        this.ensurePresenter();
      } catch {
        // A P-frame whose reference was skipped at mid-GOP join cannot
        // decode; drop it and re-sync at the next keyframe.
      }
    }
  }

  private sendReports(): void {
    for (const [sid, state] of [...this.sids]) {
      // Per-window measurement: counters reset each report so the HUD badge
      // and the rung picker see CURRENT channel quality, not a lifetime
      // average that dilutes fresh loss and crawls back after recovery.
      const total = state.packetsSeen + state.packetsDropped;
      const lossPercent = total === 0 ? 0 : (state.packetsDropped / total) * 100;
      try {
        this.connection.send(Verbs.report(sid, Number(lossPercent.toFixed(2)), 0, 0));
      } catch {
        return; // connection closed — stop hammering this tick
      }
      state.packetsSeen = 0;
      state.packetsDropped = 0;
      state.peer.stats.lossPercent = Number(lossPercent.toFixed(2));
      state.peer.stats.kbps = Math.round((state.bytesSinceReport * 8) / 500);
      state.peer.stats.fps = state.paintedSinceReport * 2;
      state.paintedSinceReport = 0;
      state.bytesSinceReport = 0;
      // Pinned tiles keep their rung no matter the loss (visible, never
      // hidden — the badge says why the picture looks the way it does).
      if (
        this.survival.canAdapt(this.tileKey(state.peer))
        && state.rung === state.peer.activeRung
      ) {
        this.adaptRung(state, lossPercent);
      }
    }
  }

  /** Viewer adaptation (spec §2.2 + rung hysteresis): the ACTIVE rung's
   * observed loss feeds the picker; a decision to move happens at a
   * keyframe boundary — the gate on the new sid holds rendering until the
   * publisher's next KEYFRAME announcement opens it. */
  private adaptRung(state: SidState, lossPercent: number): void {
    const peer = state.peer;
    const key = `${peer.name}:${peer.kind}`;
    let picker = this.pickers.get(key);
    if (!picker) {
      picker = new RungPicker();
      this.pickers.set(key, picker);
    }
    // The picker's internal rung is only valid while IT owns the tile —
    // pins and manual switches move the subscription behind its back, so
    // re-anchor before every decision (stale-state churn: wasm live gate).
    picker.resync(peer.activeRung);
    const decided = picker.feed(lossPercent);
    if (decided === peer.activeRung) return;
    // The subscriber can only move along rungs the publisher actually
    // publishes; if the decided rung has no sid, hold (a 240p publisher's
    // ladder has no rung 3 — a viewer can never climb there).
    if (peer.sids[decided] === undefined) return;
    this.switchRung(peer, decided, state.ctx.canvas);
    // Ask the publisher for a fast keyframe on the new rung (the SFU
    // buckets KEYFRAMEREQ to 1/s per requester).
    this.connection.send(Verbs.keyframeReq(peer.sids[decided]!));
  }
}
