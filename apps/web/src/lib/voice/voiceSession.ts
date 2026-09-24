/**
 * VoiceSession: orchestrates the voice-channel connection (vc:<room>) on top
 * of the M0 pieces — token handoff over the text connection, mic capture,
 * VoiceSender/VoiceReceiver, presence + speaking state. Framework-free; the
 * Svelte panel mirrors state through `subscribe`.
 */

import { Verbs } from '@qord/protocol';
import { SfuConnection, type ServerEvent } from '@qord/protocol';
import type { RungMode } from '@qord/voice';
import type { VoiceMode } from './sender';
import { VoiceSender } from './sender';
import { VoiceReceiver } from './receiver';
import { openMic, type MicCapture } from './capture';
import { VideoSender } from './video-sender';
import { VideoReceiver } from './video-receiver';
import { ScreenSender } from './screen-sender';

export interface VideoTileState {
  /** Tile identity: `name` plus the sharing kind (camera + screen are
   * separate tiles for the same publisher). */
  key: string;
  name: string;
  kind: 'camera' | 'screen';
  rung: 1 | 2;
  kbps: number;
  lossPercent: number;
  framesRendered: number;
  fps: number;
}

export interface VoiceParticipant {
  name: string;
  muted: boolean;
  deafened: boolean;
  speaking: boolean;
  self: boolean;
  /** Bot account (bot-api_20260924): JOINED rode bot=1. */
  bot?: boolean;
}

export interface VoiceSettings {
  dtx: boolean;
  mode: VoiceMode;
  lossRate: number;
  pttKey: string;
}

export interface VoiceState {
  status: 'idle' | 'connecting' | 'joined' | 'error';
  error: string;
  participants: VoiceParticipant[];
  settings: VoiceSettings;
  videoTiles: VideoTileState[];
  cameraOn: boolean;
  screenOn: boolean;
  /** Survival mode (survival-mode_20260924): pins subscriptions to the
   * 160×120 floor and publishes only the low rung. Remembered. */
  survival: boolean;
  /** Sharer-only: the last VIEWERS count for the screen publication (👁 N). */
  screenViewers: number;
  stats: {
    suppressedBytes: number;
    chunksSent: number;
    chunksSuppressed: number;
    packetsDroppedByLoss: number;
    packetsReceived: number;
  };
}

export class VoiceSession {
  private textConnection: SfuConnection | null = null;
  private voiceConnection: SfuConnection | null = null;
  private mic: MicCapture | null = null;
  private sender: VoiceSender | null = null;
  private receiver: VoiceReceiver | null = null;
  private videoSender: VideoSender | null = null;
  private screenSender: ScreenSender | null = null;
  private videoReceiver: VideoReceiver | null = null;
  private peerVideos = new Map<string, import('./video-receiver').PeerVideo>();
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private participants = new Map<string, VoiceParticipant>();
  private sidOwners = new Map<number, string>(); // sid → publisher name (others)
  private videoSidOwners = new Map<number, { key: string; rung: 1 | 2 }>(); // sid → peer video tile
  private listeners = new Set<(state: VoiceState) => void>();
  private unsubscribeEvents: (() => void) | null = null;

  private state: VoiceState = {
    status: 'idle',
    error: '',
    participants: [],
    videoTiles: [],
    cameraOn: false,
    screenOn: false,
    survival: typeof localStorage !== 'undefined' && localStorage.getItem('qord.survival') === '1',
    screenViewers: 0,
    settings: { dtx: true, mode: 'vad', lossRate: 0, pttKey: 'Space' },
    stats: { suppressedBytes: 0, chunksSent: 0, chunksSuppressed: 0, packetsDroppedByLoss: 0, packetsReceived: 0 },
  };

  subscribe(listener: (state: VoiceState) => void): () => void {
    this.listeners.add(listener);
    listener(this.state);
    return () => this.listeners.delete(listener);
  }

  private update(patch: Partial<VoiceState>): void {
    this.state = {
      ...this.state,
      ...patch,
      settings: patch.settings ?? this.state.settings,
      stats: patch.stats ?? this.state.stats,
      participants: patch.participants ?? this.state.participants,
    };
    for (const listener of this.listeners) listener(this.state);
  }

  private snapshotStats(): VoiceState['stats'] {
    return {
      suppressedBytes: this.sender?.stats.suppressedBytes ?? 0,
      chunksSent: this.sender?.stats.chunksSent ?? 0,
      chunksSuppressed: this.sender?.stats.chunksSuppressed ?? 0,
      packetsDroppedByLoss: this.sender?.stats.packetsDroppedByLoss ?? 0,
      packetsReceived: this.receiver?.stats.packetsReceived ?? 0,
    };
  }

  getSettings(): VoiceSettings {
    return { ...this.state.settings };
  }

  updateSettings(patch: Partial<VoiceSettings>): void {
    const settings = { ...this.state.settings, ...patch };
    this.state = { ...this.state, settings };
    this.sender?.setDtx(settings.dtx);
    this.setLossRateEverywhere(settings.lossRate);
    this.update({});
  }

  setPttHeld(held: boolean): void {
    this.pttHeld = held;
  }

  private pttHeld = false;

  /** Joins the voice room for `room`, reusing the text connection for the token handoff. */
  async join(textConnection: SfuConnection, chatRoom: string, name: string): Promise<void> {
    if (this.voiceConnection) return;
    this.update({ status: 'connecting', error: '' });
    this.textConnection = textConnection;

    try {
      const token = await this.requestToken(textConnection, `vc:${chatRoom}`);
      const proto = location.protocol === 'https:' ? 'wss' : 'ws';
      const url = `${proto}://${location.host}/ws`;
      const connection = new SfuConnection({ url, room: `vc:${chatRoom}`, name, token });
      await connection.connect();
      this.voiceConnection = connection;

      // Participant state from the backfill + live events.
      this.unsubscribeEvents = connection.events.add((ev) => this.onEvent(ev, name));

      this.ctx = new AudioContext({ sampleRate: 48000 });
      await this.ctx.resume();
      this.master = this.ctx.createGain();
      this.master.connect(this.ctx.destination);
      this.receiver = new VoiceReceiver(connection, this.ctx, this.master);
      this.videoReceiver = new VideoReceiver(connection);
      // Dev/debug hook: lets a console or driver inspect live stream state.
      (window as unknown as { __qordSession?: VoiceSession }).__qordSession = this;

      // Publisher-chosen sid (handoff §2); the room may already hold our
      // pick, so retry on ERR until a free one is allocated.
      this.mySid = await this.publishMedia('audio');

      this.mic = await openMic();
      this.sender = new VoiceSender(connection, {
        sid: this.mySid,
        dtx: this.state.settings.dtx,
        mode: this.state.settings.mode,
        lossRate: this.state.settings.lossRate,
        pttHeld: () => this.pttHeld,
        onError: (message) => this.update({ status: 'error', error: message }),
      });
      this.sender.attach(this.mic);

      this.update({ status: 'joined', participants: this.sortedParticipants() });
    } catch (e) {
      this.update({ status: 'error', error: e instanceof Error ? e.message : String(e) });
      await this.leave();
    }
  }

  async leave(): Promise<void> {
    this.unsubscribeEvents?.();
    this.unsubscribeEvents = null;
    // Video teardown must happen while the socket is still open (unpublish)
    // and before the audio pipeline stops — otherwise the encode/report
    // intervals keep firing on a dead socket.
    await this.screenShareOff();
    await this.cameraOff();
    this.videoReceiver?.stop();
    this.videoReceiver = null;
    this.peerVideos.clear();
    await this.sender?.stop();
    await this.receiver?.stop();
    await this.mic?.stop();
    await this.voiceConnection?.close();
    this.voiceConnection = null;
    this.sender = null;
    this.receiver = null;
    this.mic = null;
    this.master?.disconnect();
    this.master = null;
    await this.ctx?.close();
    this.ctx = null;
    this.participants.clear();
    this.sidOwners.clear();
    this.videoSidOwners.clear();
    this.update({ status: 'idle', participants: [], screenViewers: 0, stats: { ...this.state.stats } });
  }

  /** Publishes the video rung sids (survival: low rung only — the native
   * sid is simply not published, honest PUBS), then starts capture+encode. */
  async cameraOn(): Promise<void> {
    if (this.videoSender || !this.voiceConnection) return;
    try {
      const survival = this.state.survival;
      const rung1 = survival ? 0 : await this.publishMedia('video', 1);
      const rung2 = await this.publishMedia('video', 2);
      this.videoSender = new VideoSender(this.voiceConnection, { sids: [rung1, rung2] });
      await this.videoSender.start();
      this.update({ cameraOn: true, error: '' });
    } catch (e) {
      this.update({ error: e instanceof Error ? e.message : String(e) });
      await this.cameraOff();
    }
  }

  async cameraOff(): Promise<void> {
    if (this.videoSender) {
      await this.videoSender.stop();
      this.videoSender = null;
    }
    for (const sid of this.publishedVideoSids.splice(0)) {
      this.voiceConnection?.send(Verbs.unpublish(sid));
    }
    this.update({ cameraOn: false });
  }

  private publishedVideoSids: number[] = [];
  private publishedScreenSids: number[] = [];

  /**
   * Publishes the two screen rung sids (kind=screen) and starts display
   * capture through the text preset. Independent of the camera: both can
   * run at once, and either can stop without touching the other.
   */
  async screenShareOn(): Promise<void> {
    if (this.screenSender || !this.voiceConnection) return;
    try {
      const survival = this.state.survival;
      const rung1 = survival ? 0 : await this.publishMedia('video', 1, 'screen');
      const rung2 = await this.publishMedia('video', 2, 'screen');
      this.screenSender = new ScreenSender(this.voiceConnection, {
        sids: [rung1, rung2],
        // Stop from the browser picker UI ("Stop sharing" bar) unpublishes.
        onEnded: () => void this.screenShareOff(),
        onError: (message) => this.update({ error: message }),
      });
      await this.screenSender.start();
      this.update({ screenOn: true, error: '' });
    } catch (e) {
      this.update({ error: e instanceof Error ? e.message : String(e) });
      await this.screenShareOff();
    }
  }

  /** Sharer-only teardown: viewers have no remote control over the share. */
  async screenShareOff(): Promise<void> {
    if (this.screenSender) {
      await this.screenSender.stop();
      this.screenSender = null;
    }
    for (const sid of this.publishedScreenSids.splice(0)) {
      this.voiceConnection?.send(Verbs.unpublish(sid));
    }
    this.update({ screenOn: false });
  }

  /**
   * Survival mode toggle (survival-mode_20260924): remembered, applied to
   * the receiver (re-subscribes tiles at the floor) and to any active
   * publish (live topology switch — the native rung sid is unpublished on
   * enable and re-published with a fresh CONFIG + forced keyframe on
   * disable). Enabling mid-publish unpublishes; disabling re-publishes.
   */
  setSurvival(on: boolean): void {
    const previous = this.state.survival;
    if (previous === on) return;
    localStorage.setItem('qord.survival', on ? '1' : '0');
    this.update({ survival: on });
    this.videoReceiver?.setSurvival(on);

    // Send-side live switch, camera and screen independently.
    if (this.videoSender) {
      if (on && this.publishedVideoSids.length > 0) {
        const native = this.publishedVideoSids[0]; // rung 1 was published first
        this.voiceConnection?.send(Verbs.unpublish(native));
        this.publishedVideoSids = this.publishedVideoSids.filter((s) => s !== native);
      }
      this.videoSender.setSurvival(on);
      if (!on) {
        void this.republishNative(this.videoSender);
      }
    }
    if (this.screenSender) {
      if (on && this.publishedScreenSids.length > 0) {
        const native = this.publishedScreenSids[0];
        this.voiceConnection?.send(Verbs.unpublish(native));
        this.publishedScreenSids = this.publishedScreenSids.slice(1);
      }
      this.screenSender.setSurvival(on);
      if (!on) {
        void this.republishNativeScreen(this.screenSender);
      }
    }
  }

  /** Re-publishes a native rung sid for a live sender after survival turns
   * off: fresh sid, fresh CONFIG, forced keyframe so subscribers resolve. */
  private async republishNative(sender: VideoSender): Promise<void> {
    const sid = await this.publishMedia('video', 1);
    sender.retargetNative(sid);
  }

  private async republishNativeScreen(sender: ScreenSender): Promise<void> {
    const sid = await this.publishMedia('video', 1, 'screen');
    sender.retargetNative(sid);
  }

  /** Local screen <video> element for the sharer's own preview tile. */
  getScreenPreview(): HTMLVideoElement | null {
    return this.screenSender?.previewElement ?? null;
  }

  /** Tile map key: name plus sharing kind (camera + screen independently). */
  private peerKey(name: string, kind: 'camera' | 'screen'): string {
    return `${name}:${kind}`;
  }

  /** Canvas for a peer's video tile (session-owned, rendered by receiver). */
  getPeerCanvas(key: string): HTMLCanvasElement | null {
    return this.peerVideos.get(key)?.canvas ?? null;
  }

  /** Local camera <video> element for the self-preview tile. */
  getLocalPreview(): HTMLVideoElement | null {
    return this.videoSender?.previewElement ?? null;
  }

  getVideoTiles(): VideoTileState[] {
    const tiles: VideoTileState[] = [];
    for (const [key, peer] of this.peerVideos) {
      if (peer.sids[1] === undefined && peer.sids[2] === undefined) continue;
      tiles.push({
        key,
        name: peer.name,
        kind: peer.kind,
        rung: peer.activeRung,
        kbps: peer.stats.kbps,
        lossPercent: peer.stats.lossPercent,
        framesRendered: peer.stats.framesRendered,
        fps: peer.stats.fps,
      });
    }
    return tiles;
  }

  /** Manual per-tile rung override (honest-adaptation_20260923): 'auto'
   * resumes the loss-driven adapter; 1|2 pins the tile. */
  setRungMode(key: string, mode: RungMode): void {
    const peer = this.peerVideos.get(key);
    if (!peer || !this.videoReceiver) return;
    this.videoReceiver.setRungMode(peer, mode, peer.canvas);
  }

  /** The tile's current override mode, for the picker's active state. */
  rungMode(key: string): RungMode {
    const peer = this.peerVideos.get(key);
    return (peer && this.videoReceiver) ? this.videoReceiver.modeFor(peer) : 'auto';
  }

  /** Honest badge text naming why a tile looks the way it does. */
  rungBadge(key: string): string {
    const peer = this.peerVideos.get(key);
    return (peer && this.videoReceiver) ? this.videoReceiver.badgeFor(peer) : '';
  }

  refreshTiles(): void {
    this.update({ videoTiles: this.getVideoTiles() });
  }

  setLossRateEverywhere(rate: number): void {
    this.sender?.setLossRate(rate);
    this.videoReceiver?.setLossSim(rate);
  }

  private trackPeerVideo(name: string, sid: number, rung: 1 | 2, kind: 'camera' | 'screen'): void {
    const key = this.peerKey(name, kind);
    let peer = this.peerVideos.get(key);
    if (!peer) {
      const canvas = document.createElement('canvas');
      peer = {
        name,
        kind,
        sids: {},
        activeRung: rung,
        canvas,
        stats: { rung, kbps: 0, lossPercent: 0, framesRendered: 0, fps: 0 },
      };
      this.peerVideos.set(key, peer);
    }
    peer.sids[rung] = sid;
    this.videoSidOwners.set(sid, { key, rung });
    if (this.videoReceiver && this.hasCanvasHook(key)) {
      this.videoReceiver.subscribe(peer, rung, this.canvases.get(key)!);
      this.refreshTiles();
    } else {
      this.refreshTiles();
    }
  }

  private canvases = new Map<string, HTMLCanvasElement>();
  private canvasHooks = new Set<string>();

  /** Panel binding: provides the visible canvas for a peer's video tile. */
  bindVideoCanvas(key: string, canvas: HTMLCanvasElement): void {
    this.canvases.set(key, canvas);
    this.canvasHooks.add(key);
    const peer = this.peerVideos.get(key);
    if (peer && this.videoReceiver) {
      for (const rung of [1, 2] as const) {
        if (peer.sids[rung] !== undefined) {
          this.videoReceiver.subscribe(peer, rung, canvas);
          break;
        }
      }
    }
    this.refreshTiles();
  }

  private hasCanvasHook(key: string): boolean {
    return this.canvasHooks.has(key);
  }

  /** Removes a peer video tile (publication ended or publisher left),
   * unsubscribing the active rung if it was live. */
  private dropPeerVideo(key: string): void {
    const peer = this.peerVideos.get(key);
    if (!peer) return;
    if (this.videoReceiver) {
      const rung = peer.activeRung;
      if (peer.sids[rung] !== undefined) this.videoReceiver.unsubscribe(peer, rung);
    }
    for (const [sid, owner] of this.videoSidOwners) {
      if (owner.key === key) this.videoSidOwners.delete(sid);
    }
    this.peerVideos.delete(key);
    // Drop the canvas binding too: the tile element is gone from the DOM,
    // and a stale hook would subscribe the next share to the detached
    // canvas — viewers would see a black tile after every stop/re-share.
    this.canvases.delete(key);
    this.canvasHooks.delete(key);
    this.refreshTiles();
  }

  private async publishMedia(media: 'audio' | 'video', rung?: 1 | 2, kind?: 'screen'): Promise<number> {
    const connection = this.voiceConnection;
    if (!connection) throw new Error('not connected');
    for (let attempt = 0; attempt < 8; attempt++) {
      const sid = 1 + Math.floor(Math.random() * 250);
      const reply = new Promise<ServerEvent>((resolve) => {
        const off = connection.events.add((ev) => {
          if (ev.kind !== 'ok' && ev.kind !== 'err') return;
          off();
          resolve(ev);
        });
      });
      connection.send(Verbs.publish(sid, media, rung, kind));
      if ((await reply).kind === 'ok') {
        if (kind === 'screen') this.publishedScreenSids.push(sid);
        else if (media === 'video') this.publishedVideoSids.push(sid);
        return sid;
      }
    }
    throw new Error('could not allocate a free sid');
  }

  setMuted(muted: boolean): void {
    this.voiceConnection?.send(Verbs.presence(muted, this.myDeafened));
    this.textConnection?.send(Verbs.presence(muted, this.myDeafened));
  }

  setDeafened(deafened: boolean): void {
    if (this.master) this.master.gain.value = deafened ? 0 : 1;
    this.voiceConnection?.send(Verbs.presence(this.myMuted, deafened));
    this.textConnection?.send(Verbs.presence(this.myMuted, deafened));
  }

  private myMuted = false;
  private myDeafened = false;
  private mySid = 1;

  /** TOKEN handoff over the authenticated text connection. */
  private requestToken(connection: SfuConnection, room: string): Promise<string> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        off();
        reject(new Error('timed out waiting for voice token'));
      }, 5000);
      const off = connection.events.add((ev: ServerEvent) => {
        if (ev.kind !== 'token') return;
        clearTimeout(timer);
        off();
        resolve(ev.token);
      });
      connection.send(Verbs.token(room));
    });
  }

  private onEvent(ev: ServerEvent, me: string): void {
    let participantsChanged = false;
    switch (ev.kind) {
      case 'members':
        this.participants.clear();
        for (const name of ev.names) {
          this.participants.set(name, {
            name,
            muted: false,
            deafened: false,
            speaking: false,
            self: name === me,
          });
        }
        participantsChanged = true;
        break;
      case 'joined':
        if (!this.participants.has(ev.name)) {
          this.participants.set(ev.name, {
            name: ev.name,
            muted: false,
            deafened: false,
            speaking: false,
            self: ev.name === me,
            bot: ev.bot,
          });
        }
        participantsChanged = true;
        break;
      case 'left':
        this.participants.delete(ev.name);
        for (const [sid, owner] of this.sidOwners) {
          if (owner === ev.name) {
            this.receiver?.unsubscribeFrom(sid);
            this.sidOwners.delete(sid);
          }
        }
        // Their video tiles (camera AND screen) go away with them.
        for (const key of [...this.peerVideos.keys()]) {
          if (key.startsWith(`${ev.name}:`)) this.dropPeerVideo(key);
        }
        participantsChanged = true;
        break;
      case 'presence': {
        const participant = this.participants.get(ev.name);
        if (participant) {
          participant.muted = ev.muted;
          participant.deafened = ev.deafened;
          if (ev.name === me) {
            this.myMuted = ev.muted;
            this.myDeafened = ev.deafened;
          }
          participantsChanged = true;
        }
        break;
      }
      case 'speaking': {
        const participant = this.participants.get(ev.name);
        if (participant) {
          participant.speaking = ev.speaking;
          participantsChanged = true;
        }
        break;
      }
      case 'published':
        // Everyone else's audio: subscribe by their announced sid.
        if (ev.media === 'audio' && ev.name !== me) {
          this.sidOwners.set(ev.sid, ev.name);
          this.receiver?.subscribe(ev.sid);
        }
        if (ev.media === 'video' && ev.name !== me && ev.rung !== null) {
          const kind = ev.pubKind === 'screen' ? 'screen' : 'camera';
          this.trackPeerVideo(ev.name, ev.sid, ev.rung, kind);
        }
        break;
      case 'pubs':
        // Backfill of publications that predate our join (PUBLISHED covers
        // only the live ones).
        for (const entry of ev.entries) {
          if (entry.media === 'audio') {
            if (entry.name === me) continue;
            this.sidOwners.set(entry.sid, entry.name);
            this.receiver?.subscribe(entry.sid);
          } else if (entry.name !== me && entry.rung !== null) {
            const kind = entry.kind === 'screen' ? 'screen' : 'camera';
            this.trackPeerVideo(entry.name, entry.sid, entry.rung, kind);
          }
        }
        break;
      case 'keyframe':
        this.videoReceiver?.handleKeyframe(ev.sid, ev.frameId);
        break;
      case 'config':
        this.videoReceiver?.handleConfig(ev.sid, ev.base64);
        break;
      case 'unpublished': {
        this.receiver?.unsubscribeFrom(ev.sid);
        this.sidOwners.delete(ev.sid);
        // The tile for an ended publication goes away only when the
        // publisher's OTHER rung is gone too — a survival toggle unpublishes
        // one rung of a still-live stream, and the receiver falls back to
        // the survivor instead of blanking the viewer.
        const owner = this.videoSidOwners.get(ev.sid);
        const outcome = this.videoReceiver?.handlePublicationEnded(ev.sid);
        if (owner) {
          this.videoSidOwners.delete(ev.sid);
          const otherAlive = [...this.videoSidOwners.values()].some((v) => v.key === owner.key);
          if (!otherAlive && outcome !== 'fell-back') this.dropPeerVideo(owner.key);
        }
        break;
      }
      case 'viewers':
        // Only the sharer receives VIEWERS lines (SFU relays to the
        // publisher); the screen tile badge shows 👁 N.
        this.update({ screenViewers: ev.count });
        break;
      default:
        break;
    }

    const patch: Partial<VoiceState> = { stats: this.snapshotStats() };
    if (participantsChanged) patch.participants = this.sortedParticipants();
    this.update(patch);
  }

  private sortedParticipants(): VoiceParticipant[] {
    return [...this.participants.values()].sort((a, b) =>
      a.name.localeCompare(b.name),
    );
  }
}
