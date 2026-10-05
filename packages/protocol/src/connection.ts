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
  /** Multi-token AUTH (users-invites design): tried in order on the same
   * socket; a refusal is tolerated while any later token succeeds. The
   * voice session passes [ses_, roomToken] — the session AUTH is refused
   * for missing vc membership but KEEPS the identity, so the following
   * room-token grant is attributed to the account (standing membership +
   * attributable publishes). */
  authTokens?: string[];
  /** Overridable for node tests; defaults to the global WebSocket. */
  socketFactory?: (url: string) => WebSocket;
}

export class SfuConnection {
  private socket: WebSocket | null = null;
  private options: SfuConnectionOptions;
  private pendingLines: ServerEvent[] = [];
  private lineWaiters: Array<{ resolve: (ev: ServerEvent) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> }> = [];
  private relocating = false;
  /** In-flight relocation, if a HOME arrived mid-handshake (clustering).
   * An interrupted connect() awaits this instead of racing the reconnect. */
  private relocation: Promise<void> = Promise.resolve();

  /** Direct replies only — handshake waits never match room broadcasts. */
  static readonly REPLY_KINDS = new Set(['ok', 'err', 'ident', 'claimed']);

  readonly events: SfuEvent<ServerEvent> = new SfuEvent(true);
  readonly media: SfuEvent<ArrayBuffer> = new SfuEvent();
  readonly status: SfuEvent<'connecting' | 'joined' | 'error' | 'closed'> = new SfuEvent();

  constructor(options: SfuConnectionOptions) {
    this.options = options;
  }

  async connect(): Promise<void> {
    this.status.emit('connecting');
    const socket = (this.options.socketFactory ?? ((url: string) => new WebSocket(url)))(this.options.url);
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
    if (joinReply.kind === 'home') {
      // Mid-handshake relocation (clustering): the reconnect this HOME
      // started owns the rest of the handshake — JOIN + AUTH on the new
      // node — and its 'joined' status is ours. The waiter got the HOME
      // line itself because relocation cancelled the stale queue.
      await this.relocation;
      return;
    }
    if (joinReply.kind !== 'ok') throw new Error(`JOIN refused: ${describe(joinReply)}`);

    const tokens = this.options.authTokens ?? [this.options.token];
    let authed = false;
    let lastRefusal: ServerEvent | null = null;
    for (const t of tokens) {
      this.send(Verbs.auth(t));
      const authReply = await this.waitForLine();
      if (authReply.kind === 'ok') {
        authed = true;
      } else {
        lastRefusal = authReply;
      }
    }
    if (!authed) throw new Error(`AUTH refused: ${describe(lastRefusal!)}`);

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

  sendMedia(envelope: Uint8Array | ArrayBuffer): void {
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
    // Clustering (clustering_20260930): the server hands this room to
    // another node — relocate the socket there. The cancelled waiters
    // resolve with the HOME line itself: replies arriving on the NEW
    // socket must never satisfy the OLD handshake in shifted order (the
    // cluster gate caught an AUTH consuming a stray IDENT).
    if (ev.kind === 'home') {
      for (const w of this.lineWaiters.splice(0)) {
        clearTimeout(w.timer);
        w.resolve(ev);
      }
      // Chain onto any in-flight relocation: a HOME arriving mid-relocation
      // (A→B→C — only in a misconfigured/partitioned cluster) must compose,
      // not resolve immediately and strand the interrupted connect unjoined.
      this.relocation = this.relocation.then(() => this.relocate(ev.node));
      return;
    }
    // A broadcast relayed mid-handshake (a live publisher's PUBLISHED while
    // the joiner's AUTH is in flight) must never satisfy waitForLine — the
    // handshake matches direct replies only (release-cut battery, 2026-09-25).
    if (!SfuConnection.REPLY_KINDS.has(ev.kind)) return;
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

  /** Reserved clustering seam (federation-client_20260928): a HOME line
   * relocates the live socket to another node — close, derive the node's
   * ws url, re-run the same JOIN + AUTH handshake with the same identity.
   * A malformed node url or a refused handshake is swallowed into an
   * 'error' status; the client never relocates on garbage. */
  private async relocate(node: string): Promise<void> {
    if (node.length === 0 || this.relocating) return;
    this.relocating = true;
    try {
      let url: string;
      try {
        url = nodeWsUrl(node);
      } catch {
        return;
      }
      const socket = this.socket;
      if (socket !== null) {
        socket.onclose = null;
        socket.close();
        this.socket = null;
      }
      this.options = { ...this.options, url };
      await this.connect();
    } catch {
      this.status.emit('error');
    } finally {
      this.relocating = false;
    }
  }

  /** Resolves on the next server line (internal handshake helper). */
  private waitForLine(timeoutMs = 5000): Promise<ServerEvent> {
    while (this.pendingLines.length > 0) {
      const queued = this.pendingLines.shift()!;
      if (SfuConnection.REPLY_KINDS.has(queued.kind)) return Promise.resolve(queued);
      // Stale broadcast queued before a waiter existed; already delivered
      // to events — skipped, never consumed as a reply.
    }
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

/** Derives the ws endpoint for a node url from a HOME line: http(s) maps to
 * ws(s), and /ws is appended unless the path already ends with it. */
function nodeWsUrl(node: string): string {
  const url = new URL(node);
  if (url.protocol === 'https:') url.protocol = 'wss:';
  else if (url.protocol === 'http:') url.protocol = 'ws:';
  const path = url.pathname.replace(/\/+$/, '');
  if (!path.endsWith('/ws')) url.pathname = `${path}/ws`;
  return url.toString();
}

/** Minimal add/remove/emit helper (no DOM dependency; browser + node safe).
 * With `replay`, events emitted while no handler is attached are replayed
 * to every new subscriber (capped): the server's post-AUTH backfill burst
 * (MEMBERS/PRESENCE/PUBS + history) shares the IDENT round-trip, and on a
 * fast transport it beats the UI's mount — without replay, a reload or
 * channel switch lost its own member list. Media streams opt out (frames
 * only matter from subscribe time). */
export class SfuEvent<T> {
  private handlers = new Set<(value: T) => void>();
  private buffer: T[] = [];

  constructor(private readonly replay = false) {}

  add(handler: (value: T) => void): () => void {
    this.handlers.add(handler);
    if (this.replay && this.buffer.length > 0) {
      // Deferred: handlers close over their own `const off = add(...)` — a
      // synchronous replay that matches (e.g. a buffered ok/err for
      // publishMedia's waiter) would touch `off` in its temporal dead zone.
      // Snapshot + microtask keeps replay-before-live ordering.
      const snapshot = this.buffer.slice();
      queueMicrotask(() => {
        if (this.handlers.has(handler)) for (const value of snapshot) handler(value);
      });
    }
    return () => this.handlers.delete(handler);
  }

  remove(handler: (value: T) => void): void {
    this.handlers.delete(handler);
  }

  emit(value: T): void {
    if (this.replay) {
      this.buffer.push(value);
      if (this.buffer.length > 1000) this.buffer.shift();
    }
    for (const handler of [...this.handlers]) handler(value);
  }

  /** Drops the replay buffer — "everything so far is seen". Gates and
   * callers that attach a waiter AFTER living traffic call this first, or
   * the replay hands them stale events (the moderation-gate lesson). */
  clearBuffer(): void {
    this.buffer.length = 0;
  }
}
