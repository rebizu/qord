/**
 * Video receiver: per (peer, rung) sid — QovStreamReceiver reassembly into
 * QOV video chunks, live decode via QovStreamingDecoder fed from a growing
 * byte buffer (the call.ts guest pattern), canvas rendering gated by the
 * KeyframeGate (frames render only after the rung's keyframe announcement
 * post-subscribe). Observes loss (loss sim = what the viewer experiences)
 * and REPORTs it every 500 ms so the SFU merges it upstream.
 */

import { KeyframeGate, RungPicker } from '@qord/voice';
import { Verbs } from '@qord/protocol';
import type { SfuConnection } from '@qord/protocol';
import { QovStreamReceiver, QovStreamingDecoder, type StreamDataSource } from '@qord/qov';

const VIDEO_MEDIA_TYPE = 0;

export interface VideoTileStats {
  rung: 1 | 2;
  kbps: number;
  lossPercent: number;
  framesRendered: number;
}

export interface PeerVideo {
  name: string;
  /** Currently subscribed rung sid per rung. */
  sids: Partial<Record<1 | 2, number>>;
  activeRung: 1 | 2;
  canvas: HTMLCanvasElement;
  stats: VideoTileStats;
}

interface SidState {
  peer: PeerVideo;
  rung: 1 | 2;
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
}

export class VideoReceiver {
  private sids = new Map<number, SidState>();
  private unsubscribeMedia: (() => void) | null = null;
  private reportTimer: number | null = null;

  constructor(private readonly connection: SfuConnection) {}

  /** Subscribes to a peer's video rung and renders into the canvas. */
  subscribe(peer: PeerVideo, rung: 1 | 2, canvas: HTMLCanvasElement): void {
    const sid = peer.sids[rung];
    if (sid === undefined || this.sids.has(sid)) return;
    peer.activeRung = rung;
    peer.stats.rung = rung;

    const ctx = canvas.getContext('2d')!;
    const state: SidState = {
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
      lossSimRate: 0,
      packetsSeen: 0,
      packetsDropped: 0,
      bytesSinceReport: 0,
      pending: [],
    };
    state.receiver.start();
    this.sids.set(sid, state);
    this.connection.send(Verbs.subscribe(sid, 'auto'));

    if (this.unsubscribeMedia === null) {
      this.unsubscribeMedia = this.connection.media.add((data) => this.onMedia(data));
      this.reportTimer = window.setInterval(() => this.sendReports(), 500);
    }
  }

  unsubscribe(peer: PeerVideo, rung: 1 | 2): void {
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
  switchRung(peer: PeerVideo, rung: 1 | 2, canvas: HTMLCanvasElement): void {
    this.unsubscribe(peer, peer.activeRung);
    this.subscribe(peer, rung, canvas);
  }

  /** Viewer-side loss simulation (call.ts loss slider semantics). */
  setLossSim(rate: number): void {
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
  }

  private onMedia(data: ArrayBuffer): void {
    const bytes = new Uint8Array(data);
    if (bytes.length < 2 || bytes[1] !== VIDEO_MEDIA_TYPE) return;
    const state = this.sids.get(bytes[0]!);
    if (!state) return;

    state.packetsSeen++;
    // Viewer-side loss sim: drop before the protocol layer (call.ts pattern)
    // so the machinery experiences exactly what the viewer models.
    if (state.lossSimRate > 0 && Math.random() * 100 < state.lossSimRate) {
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
    void isAudio; // video-only subscription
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
        state.ctx.putImageData(
          new ImageData(frame.pixels, state.decoder.width, state.decoder.height),
          0, 0,
        );
        state.peer.stats.framesRendered++;
      } catch {
        // A P-frame whose reference was skipped at mid-GOP join cannot
        // decode; drop it and re-sync at the next keyframe.
      }
    }
  }

  private sendReports(): void {
    for (const [sid, state] of this.sids) {
      const total = state.packetsSeen + state.packetsDropped;
      const lossPercent = total === 0 ? 0 : (state.packetsDropped / total) * 100;
      try {
        this.connection.send(Verbs.report(sid, Number(lossPercent.toFixed(2)), 0, 0));
      } catch {
        return; // connection closed — stop hammering this tick
      }
      state.peer.stats.lossPercent = Number(lossPercent.toFixed(2));
      state.peer.stats.kbps = Math.round((state.bytesSinceReport * 8) / 500);
      state.bytesSinceReport = 0;
    }
  }
}
