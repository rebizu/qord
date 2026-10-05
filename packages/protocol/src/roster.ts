/**
 * RosterState (presence-status_20261005): the server-wide account roster —
 * ROSTER listing hydration + live ROSTER_ROW transitions (state=offline
 * removes). Framework-free; the sidebar renders what entries() produces;
 * node tests pin the reducer.
 */

export interface RosterEntry {
  user: number;
  name: string;
  state: 'online' | 'away';
  bot?: boolean;
}

export interface RosterRowInput {
  user: number;
  name: string;
  state: 'online' | 'away' | 'offline';
  bot?: boolean;
}

export class RosterState {
  private readonly byUser = new Map<number, RosterEntry>();

  /** ROSTER listing hydration — replaces the whole roster. */
  replace(rows: RosterEntry[]): void {
    this.byUser.clear();
    for (const row of rows) this.upsert(row);
  }

  /** One ROSTER_ROW: listing row or live transition (offline removes). */
  apply(row: RosterRowInput): void {
    if (row.user === 0) return; // unattributed never enters the roster
    if (row.state === 'offline') {
      this.byUser.delete(row.user);
      return;
    }
    const existing = this.byUser.get(row.user);
    this.byUser.set(row.user, {
      user: row.user,
      name: row.name,
      state: row.state === 'away' ? 'away' : 'online',
      bot: row.bot ?? existing?.bot,
    });
  }

  private upsert(entry: RosterEntry): void {
    this.byUser.set(entry.user, { ...entry });
  }

  /** Name-sorted for stable rendering. */
  entries(): RosterEntry[] {
    return [...this.byUser.values()].sort((a, b) => a.name.localeCompare(b.name));
  }
}
