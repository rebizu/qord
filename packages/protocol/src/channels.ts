/**
 * Channel-list client state (channel-lifecycle_20260929): explicit
 * channels fed by the CHANNELS listing and the live CHANNEL broadcast.
 * Framework-free — the Svelte sidebar renders what groups() produces;
 * node tests pin the reducer. Archived rows are kept (the admin panel
 * needs them) but excluded from the member-facing active list.
 */

export interface ChannelEntry {
  name: string;
  kind: 'text' | 'voice';
  topic: string | null;
  pos: number;
  category: string | null;
  catPos: number;
  /** Entry policy (moderation-completion_20260930): anon=true lets a
   * name-only connection join; disc=true lists the channel to
   * unauthenticated visitors (browse before sign-in). */
  anon: boolean;
  disc: boolean;
  archived: boolean;
}

export interface ChannelGroup {
  /** null = the uncategorized head section (sorts first). */
  category: string | null;
  channels: ChannelEntry[];
}

export interface CategoryEntry {
  name: string;
  pos: number;
}

export class ChannelListState {
  private readonly byName = new Map<string, ChannelEntry>();
  private readonly categories = new Map<string, CategoryEntry>();

  /** CHANNEL_ROW listing entry / CHANNEL broadcast — upsert by name. */
  upsert(entry: ChannelEntry): void {
    this.byName.set(entry.name, { ...entry });
  }

  /** The full listing replaces the map (rows the local map never saw —
   * e.g. channels archived before we connected — must not linger). */
  replace(entries: ChannelEntry[]): void {
    this.byName.clear();
    for (const entry of entries) this.upsert(entry);
  }

  /** CATEGORY_UPDATE / CATEGORY_CREATE carry category ordering so the
   * sidebar can place groups without re-listing. */
  setCategory(name: string, pos: number): void {
    this.categories.set(name, { name, pos });
  }

  /** CATEGORY_DELETE: its channels' catPos snapshots go stale — the next
   * CHANNELS listing heals; groups() keeps them under their name. */
  deleteCategory(name: string): void {
    this.categories.delete(name);
    for (const [key, entry] of this.byName) {
      if (entry.category === name) this.byName.set(key, { ...entry, category: null });
    }
  }

  /** Active channels grouped for the member sidebar: uncategorized first,
   * then categories by position, channels by position within. */
  active(): ChannelGroup[] {
    return this.groups([...this.byName.values()].filter((c) => !c.archived));
  }

  /** Everything, archived included (admin panel). */
  all(): ChannelGroup[] {
    return this.groups([...this.byName.values()]);
  }

  categoriesOrdered(): CategoryEntry[] {
    return [...this.categories.values()].sort((a, b) => a.pos - b.pos || a.name.localeCompare(b.name));
  }

  private groups(entries: ChannelEntry[]): ChannelGroup[] {
    const sorted = [...entries].sort(
      (a, b) => a.catPos - b.catPos || a.pos - b.pos || a.name.localeCompare(b.name),
    );
    const groups: ChannelGroup[] = [];
    const index = new Map<string, ChannelGroup>();
    for (const entry of sorted) {
      const key = entry.category ?? '';
      let group = index.get(key);
      if (!group) {
        group = { category: entry.category, channels: [] };
        index.set(key, group);
        groups.push(group);
      }
      group.channels.push(entry);
    }
    return groups;
  }
}
