/**
 * VoiceSession: orchestrates the voice-channel connection (vc:<room>) on top
 * of the M0 pieces — token handoff over the text connection, mic capture,
 * VoiceSender/VoiceReceiver, presence + speaking state. Framework-free; the
 * Svelte panel mirrors state through `subscribe`.
 */

import { Verbs } from '@qord/protocol';
import { SfuConnection, type ServerEvent } from '@qord/protocol';
import type { VoiceMode } from './sender';
import { VoiceSender } from './sender';
import { VoiceReceiver } from './receiver';
import { openMic, type MicCapture } from './capture';

export interface VoiceParticipant {
  name: string;
  muted: boolean;
  deafened: boolean;
  speaking: boolean;
  self: boolean;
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
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private participants = new Map<string, VoiceParticipant>();
  private sidOwners = new Map<number, string>(); // sid → publisher name (others)
  private listeners = new Set<(state: VoiceState) => void>();
  private unsubscribeEvents: (() => void) | null = null;

  private state: VoiceState = {
    status: 'idle',
    error: '',
    participants: [],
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
    this.sender?.setLossRate(settings.lossRate);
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

      // Publisher-chosen sid (handoff §2); the room may already hold our
      // pick, so retry on ERR until a free one is allocated.
      const sid = await this.publishAudio(connection);
      this.mySid = sid;

      this.mic = await openMic();
      this.sender = new VoiceSender(connection, {
        sid,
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
    this.update({ status: 'idle', participants: [], stats: { ...this.state.stats } });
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

  /** Sends PUBLISH with a random sid, retrying on collision ERR. Resolves
   * once the server accepts (first ok/err after our send is our reply —
   * the session processes commands serially). */
  private async publishAudio(connection: SfuConnection): Promise<number> {
    for (let attempt = 0; attempt < 8; attempt++) {
      const sid = 1 + Math.floor(Math.random() * 250);
      const reply = new Promise<ServerEvent>((resolve) => {
        const off = connection.events.add((ev) => {
          if (ev.kind !== 'ok' && ev.kind !== 'err') return;
          off();
          resolve(ev);
        });
      });
      connection.send(Verbs.publish(sid, 'audio'));
      if ((await reply).kind === 'ok') return sid;
    }
    throw new Error('could not allocate a free sid in the voice room');
  }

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
        break;
      case 'pubs':
        // Backfill of publications that predate our join (PUBLISHED covers
        // only the live ones).
        for (const entry of ev.entries) {
          if (entry.media !== 'audio' || entry.name === me) continue;
          this.sidOwners.set(entry.sid, entry.name);
          this.receiver?.subscribe(entry.sid);
        }
        break;
      case 'unpublished':
        this.receiver?.unsubscribeFrom(ev.sid);
        this.sidOwners.delete(ev.sid);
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
