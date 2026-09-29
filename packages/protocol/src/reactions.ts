/**
 * Message-reaction client state (reactions_20260929): per-message emoji
 * aggregates keyed by wire msg id, fed by the REACTIONS history rows and
 * the live REACTED/UNREACTED relays. Framework-free — the Svelte chat only
 * renders what chips() produces; node tests pin the reducer.
 */

/** One rendered chip: the emoji, the honest count (names are capped
 * server-side at ten, the count never is), the ≤10 reactor names, and
 * whether the local user holds this reaction. */
export interface ReactionChip {
  emoji: string;
  count: number;
  names: string[];
  mine: boolean;
}

interface ReactionGroup {
  count: number;
  names: string[];
}

export class ReactionState {
  /** msg id → emoji → aggregate, in first-seen emoji order. */
  private readonly groups = new Map<number, Map<string, ReactionGroup>>();
  /** msg id → emojis the local user CONFIRMED holds via user id match on
   * a live line (the reload path matches by name instead — names are not
   * unique, an accepted v1 approximation). */
  private readonly liveMine = new Map<number, Set<string>>();
  private myUserId: number | null;
  private myName: string | null;

  constructor(myUserId: number | null = null, myName: string | null = null) {
    this.myUserId = myUserId;
    this.myName = myName;
  }

  /** Identity can resolve after construction (awaitIdent) — late-bind it. */
  setMe(userId: number | null, name: string | null): void {
    this.myUserId = userId;
    this.myName = name;
  }

  /** REACTIONS history row — authoritative for the replayed window:
   * replaces any prior aggregate for the (message, emoji) pair. */
  backfill(msg: number, emoji: string, count: number, names: string[]): void {
    this.group(msg).set(emoji, { count, names: [...names] });
  }

  /** REACTED live relay: upsert the aggregate from the wire count, add the
   * reactor's name when new. */
  reacted(msg: number, user: number, name: string, emoji: string, count: number): void {
    const group = this.group(msg);
    const existing = group.get(emoji);
    const names = existing ? [...existing.names] : [];
    if (!names.includes(name)) names.push(name);
    group.set(emoji, { count, names });
    if (this.myUserId !== null && user === this.myUserId) {
      const mine = this.liveMine.get(msg) ?? new Set<string>();
      mine.add(emoji);
      this.liveMine.set(msg, mine);
    }
  }

  /** UNREACTED live relay: reconcile to the wire count; a chip at zero is
   * gone. The relay names the actor — drop that name locally for ANY
   * actor, not just me: the names list rides backfills only, so without
   * this a withdrawn reactor would linger in everyone's tooltip until the
   * next reload. */
  unreacted(msg: number, user: number, name: string, emoji: string, count: number): void {
    const group = this.groups.get(msg);
    if (!group) return;
    const mine = this.myUserId !== null && user === this.myUserId;
    if (count <= 0) {
      group.delete(emoji);
    } else {
      const existing = group.get(emoji);
      if (existing) {
        const names = name.length > 0 ? existing.names.filter((n) => n !== name) : existing.names;
        group.set(emoji, { count, names });
      }
    }
    if (mine) {
      this.liveMine.get(msg)?.delete(emoji);
    }
  }

  /** MSGDEL: the server cascades the rows away — drop everything. */
  clear(msg: number): void {
    this.groups.delete(msg);
    this.liveMine.delete(msg);
  }

  /** The rendered chips for a message: first-seen emoji order, `mine` from
   * a live user-id match or (reload path) the local name among the names. */
  chips(msg: number): ReactionChip[] {
    const group = this.groups.get(msg);
    if (!group || group.size === 0) return [];
    const mine = this.liveMine.get(msg) ?? new Set<string>();
    return [...group.entries()].map(([emoji, g]) => ({
      emoji,
      count: g.count,
      names: g.names,
      mine: mine.has(emoji) || (this.myName !== null && g.names.includes(this.myName)),
    }));
  }

  private group(msg: number): Map<string, ReactionGroup> {
    let g = this.groups.get(msg);
    if (!g) {
      g = new Map();
      this.groups.set(msg, g);
    }
    return g;
  }
}
