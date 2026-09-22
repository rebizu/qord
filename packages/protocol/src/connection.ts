/**
 * Browser WebSocket wrapper over the qord SFU protocol: text frames carry
 * control lines, binary frames carry media envelopes. One '\n'-terminated
 * line per text frame, mirroring the server session.
 */

import { parseServerLine, Verbs } from './line';
import type { ServerEvent } from './line';

export interface SfuConnectionOptions {
  url: string;
  room: string;
  name: string;
  token: string;
}

export class SfuConnection {
  private socket: WebSocket | null = null;
  private pendingLines: ServerEvent[] = [];
  private lineWaiters: Array<{ resolve: (ev: ServerEvent) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> }> = [];

  readonly events: SfuEvent<ServerEvent> = new SfuEvent();
  readonly media: SfuEvent<ArrayBuffer> = new SfuEvent();
  readonly status: SfuEvent<'connecting' | 'joined' | 'error' | 'closed'> = new SfuEvent();

  constructor(private readonly options: SfuConnectionOptions) {}

  async connect(): Promise<void> {
    this.status.emit('connecting');
    const socket = new WebSocket(this.options.url);
    socket.binaryType = 'arraybuffer';
    this.socket = socket;

    const opened = new Promise<void>((resolve, reject) => {
      socket.onopen = () => resolve();
      socket.onerror = () => reject(new Error('WebSocket connection failed'));
    });
    await opened;

    socket.onmessage = (ev) => {
      if (typeof ev.data !== 'string') {
        this.media.emit(ev.data as ArrayBuffer);
        return;
      }
      for (const line of ev.data.split('\n')) {
        if (line.length > 0) this.onLine(parseServerLine(line));
      }
    };
    socket.onclose = () => this.status.emit('closed');

    // JOIN then AUTH; history (MSG replay) arrives right after the AUTH OK.
    this.send(Verbs.join(this.options.room, this.options.name));
    const joinReply = await this.waitForLine();
    if (joinReply.kind !== 'ok') throw new Error(`JOIN refused: ${describe(joinReply)}`);

    await this.authWithToken(this.options.token);

    this.status.emit('joined');
  }

  /** Sends AUTH with a token on the open connection and resolves on OK.
   * Used by the resume flow: when the session AUTH is refused for missing
   * room membership, the client retries with an invite on the same socket
   * (the server keeps the resolved identity attached). */
  async authWithToken(token: string): Promise<void> {
    this.send(Verbs.auth(token));
    const authReply = await this.waitForLine();
    if (authReply.kind !== 'ok') throw new Error(`AUTH refused: ${describe(authReply)}`);
  }

  send(text: string): void {
    const socket = this.socket;
    if (!socket || socket.readyState !== WebSocket.OPEN)
      throw new Error('connection is not open');
    socket.send(text + '\n');
  }

  sendMessage(text: string): void {
    this.send(Verbs.msg(text));
  }

  sendMedia(envelope: ArrayBuffer): void {
    const socket = this.socket;
    if (!socket || socket.readyState !== WebSocket.OPEN)
      throw new Error('connection is not open');
    socket.send(envelope);
  }

  async close(): Promise<void> {
    const socket = this.socket;
    if (!socket || socket.readyState !== WebSocket.OPEN) return;
    try {
      this.send(Verbs.bye());
    } catch {
      // socket already closing
    }
    socket.close();
    this.socket = null;
  }

  private onLine(ev: ServerEvent): void {
    this.events.emit(ev);
    const waiter = this.lineWaiters.shift();
    if (waiter) {
      clearTimeout(waiter.timer);
      waiter.resolve(ev);
      return;
    }
    // Queue only exists for the handshake; bound it so long-lived sessions
    // without waitForLine callers can't accumulate memory line by line.
    if (this.pendingLines.length < 16) this.pendingLines.push(ev);
  }

  /** Resolves on the next server line (internal handshake helper). */
  private waitForLine(timeoutMs = 5000): Promise<ServerEvent> {
    const queued = this.pendingLines.shift();
    if (queued) return Promise.resolve(queued);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        const index = this.lineWaiters.findIndex((w) => w.resolve === resolve);
        if (index >= 0) this.lineWaiters.splice(index, 1);
        reject(new Error('timed out waiting for server reply'));
      }, timeoutMs);
      this.lineWaiters.push({ resolve, reject, timer });
    });
  }
}

function describe(ev: ServerEvent): string {
  return ev.kind === 'err' ? ev.reason : ev.kind;
}

/** Minimal add/remove/emit helper (no DOM dependency; browser + node safe). */
export class SfuEvent<T> {
  private handlers = new Set<(value: T) => void>();

  add(handler: (value: T) => void): () => void {
    this.handlers.add(handler);
    return () => this.handlers.delete(handler);
  }

  remove(handler: (value: T) => void): void {
    this.handlers.delete(handler);
  }

  emit(value: T): void {
    for (const handler of [...this.handlers]) handler(value);
  }
}
