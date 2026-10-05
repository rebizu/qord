/**
 * Typing indicators client path (typing-indicators_20261005): the
 * send-side throttle (at most one TYPING per 2s while the keystroke
 * stream runs — the server buckets anyway, but politeness halves the
 * chatter) and the receive-side reducer (add/refresh with a 4-second
 * expiry, clear-on-MSG, self-ignore). Framework-free plain TS — the
 * composer indicator renders `label()` through a version counter.
 * Fake-clock node-tested.
 */

export const TYPING_SEND_WINDOW_MS = 2000;
export const TYPING_EXPIRY_MS = 4000;

export interface TypingAnnouncement {
  name: string;
  user?: number;
}

/** Send-side throttle: due() answers whether a keystroke at `now` may
 * announce; mark() records the send. One instance per composer. */
export class TypingThrottle {
  private last = -Infinity;

  due(now: number): boolean {
    return now - this.last >= TYPING_SEND_WINDOW_MS;
  }

  mark(now: number): void {
    this.last = now;
  }
}

/** Receive-side reducer, keyed by display name (the relay's own key —
 * MSG clears by the same name). Expiry is lazy: reads at `now` retire
 * stale entries. */
export class TypingState {
  private readonly byName = new Map<string, TypingAnnouncement & { until: number }>();

  /** A TYPING relay: adds or refreshes the typer's 4-second window. */
  apply(t: TypingAnnouncement, now: number): void {
    this.byName.set(t.name, { ...t, until: now + TYPING_EXPIRY_MS });
  }

  /** Who is typing right now (insertion order), optionally hiding one
   * account — the sender ignores her own relay copy by user id. */
  names(now: number, selfUser?: number): string[] {
    const out: string[] = [];
    for (const [name, entry] of this.byName) {
      if (entry.until <= now) {
        this.byName.delete(name);
        continue;
      }
      if (selfUser !== undefined && entry.user !== undefined && entry.user === selfUser)
        continue;
      out.push(name);
    }
    return out;
  }

  /** That user's MSG landed — the indicator clears immediately. */
  clearBy(name: string): void {
    this.byName.delete(name);
  }

  clearAll(): void {
    this.byName.clear();
  }

  /** The composer line: "A is typing…", "A and B are typing…", or the
   * ≥3 aggregate. Empty string when nobody is. */
  label(now: number, selfUser?: number): string {
    const names = this.names(now, selfUser);
    if (names.length === 0) return '';
    if (names.length === 1) return `${names[0]} is typing…`;
    if (names.length === 2) return `${names[0]} and ${names[1]} are typing…`;
    return 'several people are typing';
  }
}
