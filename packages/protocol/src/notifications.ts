/**
 * Mentions + unread tracking (chat-notifications_20261005): the
 * framework-free core behind the sidebar badges, the title prefix and the
 * desktop notifications. Node-tested; apps/web only feeds it MSG lines and
 * renders what entry()/totals() produce. State persists as ONE JSON blob
 * through the injected AuthStore — pass the ACTIVE ORIGIN's scoped store
 * so counters never leak across servers (federation rule).
 */

import type { AuthStore } from './auth';

const STORE_KEY = 'qord.unread.v1';

/** Token-boundary `@name` match: the handle must not be glued to word
 * characters on either side (`a@rene` is an email, `@reneb` is another
 * handle), case-insensitively, unicode-aware. Names with spaces match
 * across the space; regex-special characters are literal. */
export function extractMentions(text: string, name: string): boolean {
  if (name.length === 0) return false;
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`(^|[^\\p{L}\\p{N}_])@${escaped}(?![\\p{L}\\p{N}_])`, 'iu');
  return re.test(text);
}

export interface UnreadEntry {
  unread: number;
  mentions: number;
  /** The newest wire msg id this account has seen on the channel — the
   * cursor survives clears and never regresses (replays carry old ids). */
  lastSeenMsgId: number;
}

export interface LiveMessage {
  from: string;
  text: string;
  wireId?: number;
  /** The channel is the active one AND the window is visible — the caller
   * owns both facts. A seen line still reports mentions (a hidden window
   * with the channel open cannot show the highlight) but never counts. */
  seen?: boolean;
  /** History replay (AUTH backfill / HISTORY pages) — the past; it flags
   * mentions for symmetry but never counts. */
  replay?: boolean;
  /** Server-decided mention flag (the ACTIVITY relay's per-recipient
   * scan). When present it OVERRIDES the local text scan — the line
   * carries no text to scan. */
  mentioned?: boolean;
}

export class UnreadTracker {
  private readonly map = new Map<string, UnreadEntry>();
  private myName: string | null;

  constructor(
    private readonly store: AuthStore,
    myName: string | null = null,
  ) {
    this.myName = myName;
    try {
      const raw = store.get(STORE_KEY);
      if (raw !== null) {
        const parsed = JSON.parse(raw) as Record<string, UnreadEntry>;
        for (const [channel, entry] of Object.entries(parsed)) {
          if (entry && typeof entry.unread === 'number' && typeof entry.mentions === 'number') {
            this.map.set(channel, {
              unread: entry.unread,
              mentions: entry.mentions,
              lastSeenMsgId: typeof entry.lastSeenMsgId === 'number' ? entry.lastSeenMsgId : 0,
            });
          }
        }
      }
    } catch {
      // Corrupt state degrades to zeroed counters, never a crash.
      this.map.clear();
    }
  }

  /** Identity can resolve after construction — late-bind it (ReactionState
   * setMe precedent). */
  setMe(name: string | null): void {
    this.myName = name;
  }

  /** Feed one live MSG line. Returns whether it mentions the local user —
   * the notification dispatcher's cue — even when the line is not counted. */
  onLiveMessage(channel: string, msg: LiveMessage): { mentioned: boolean } {
    const mentioned = msg.mentioned ??
      (this.myName !== null && extractMentions(msg.text, this.myName));
    if (this.myName === null || msg.from === this.myName) return { mentioned };
    if (msg.wireId !== undefined) {
      const entry = this.entry(channel);
      if (msg.wireId > entry.lastSeenMsgId) {
        entry.lastSeenMsgId = msg.wireId;
        this.map.set(channel, entry);
        this.persist();
      }
    }
    if (msg.seen === true || msg.replay === true) return { mentioned };
    const entry = this.entry(channel);
    entry.unread += 1;
    if (mentioned) entry.mentions += 1;
    this.map.set(channel, entry);
    this.persist();
    return { mentioned };
  }

  /** The channel was looked at (activated, or focused while active). */
  markSeen(channel: string): void {
    const entry = this.map.get(channel);
    if (!entry || (entry.unread === 0 && entry.mentions === 0)) return;
    entry.unread = 0;
    entry.mentions = 0;
    this.persist();
  }

  entry(channel: string): UnreadEntry {
    const entry = this.map.get(channel);
    return entry ? { ...entry } : { unread: 0, mentions: 0, lastSeenMsgId: 0 };
  }

  channels(): string[] {
    return [...this.map.keys()];
  }

  /** The title badge: total unread, and how many channels carry mentions. */
  totals(): { unread: number; mentionChannels: number } {
    let unread = 0;
    let mentionChannels = 0;
    for (const entry of this.map.values()) {
      unread += entry.unread;
      if (entry.mentions > 0) mentionChannels += 1;
    }
    return { unread, mentionChannels };
  }

  private persist(): void {
    const obj: Record<string, UnreadEntry> = {};
    for (const [channel, entry] of this.map) obj[channel] = entry;
    this.store.set(STORE_KEY, JSON.stringify(obj));
  }
}
