<script lang="ts">
  import { Verbs, type ChannelListState, type SfuConnection } from '@qord/protocol';

  /** Channel sidebar (channel-lifecycle_20260929): the grouped channel
   * list fed by CHANNELS + CHANNEL broadcasts (the reducer lives in
   * @qord/protocol; the version counter makes Svelte re-render). Admins
   * get inline management: create, rename, archive, categories. Switching
   * a channel reconnects into it (App-level) — full history + presence
   * backfill per click. */
  let {
    connection,
    channels,
    unread,
    activeRoom,
    isAdmin,
    onSwitch,
    onOpenSwitcher,
  }: {
    connection: SfuConnection;
    channels: ChannelListState;
    unread?: (channel: string) => { unread: number; mentions: number };
    activeRoom: string;
    isAdmin: boolean;
    onSwitch: (room: string) => void;
    /** Ctrl+K quick switcher affordance (settings-screen_20261005). */
    onOpenSwitcher?: () => void;
  } = $props();

  let showAdmin = $state(false);
  let newChannel = $state('');
  let newKind = $state<'text' | 'voice'>('text');
  let newCategory = $state('');
  let newCategoryName = $state('');

  function refresh() {
    connection.send(Verbs.channels());
  }

  function create(event: SubmitEvent) {
    event.preventDefault();
    const name = newChannel.trim();
    if (name.length === 0) return;
    const category = newCategory.trim();
    connection.send(Verbs.channelCreate(name, newKind, {
      topic: undefined,
      category: category.length > 0 ? category : undefined,
    }));
    newChannel = '';
    refresh();
  }

  function createCategory(event: SubmitEvent) {
    event.preventDefault();
    const name = newCategoryName.trim();
    if (name.length === 0) return;
    connection.send(Verbs.categoryCreate(name));
    newCategoryName = '';
    refresh();
  }

  function archive(name: string) {
    if (!confirm(`archive #${name}? (history is kept; an admin can unarchive)`)) return;
    connection.send(Verbs.channelArchive(name));
    refresh();
  }

  function rename(name: string) {
    const next = prompt(`rename #${name} to:`, name);
    if (next === null || next.trim().length === 0 || next === name) return;
    connection.send(Verbs.channelUpdate(name, { newName: next.trim() }));
    refresh();
  }

  // The PARENT keys this subtree on its bump counter (channelsVersion) and
  // re-creates it per bump — a plain-class reducer is invisible to Svelte's
  // dependency tracking, so these are plain one-shot values per instance
  // (chat-notifications_20261005). Do not turn these into $derived with the
  // counter read inside: that form loops the production effect scheduler.
  const groups = channels.active();
  const archived = channels.all().flatMap((g) => g.channels).filter((c) => c.archived);
</script>

<div class="channel-groups">
  {#if onOpenSwitcher}
    <button class="quick-find" onclick={onOpenSwitcher} title="find a channel (Ctrl+K)">
      🔍 find channel
    </button>
  {/if}
  {#each groups as group (group.category ?? '')}
    {#if group.category !== null}
      <h4>{group.category}</h4>
    {/if}
    <ul>
      {#each group.channels as channel (channel.name)}
        <li
          role="button"
          tabindex="0"
          class:active={channel.name === activeRoom}
          onclick={() => channel.name !== activeRoom && onSwitch(channel.name)}
          onkeydown={(e) => e.key === 'Enter' && channel.name !== activeRoom && onSwitch(channel.name)}
          title={channel.topic ?? channel.name}
        >
          {channel.kind === 'voice' ? '🔊' : '#'}
          {channel.name}
          {#if unread && channel.name !== activeRoom}
            {@const counts = unread(channel.name)}
            {#if counts.unread > 0}
              <span class="badge" class:mention={counts.mentions > 0}>
                {counts.mentions > 0 ? counts.mentions : counts.unread}
              </span>
            {/if}
          {/if}
          {#if isAdmin}
            <button
              class="chan-edit"
              title="rename"
              onclick={(e) => { e.stopPropagation(); rename(channel.name); }}>✎</button>
            <button
              class="chan-edit"
              title="archive"
              onclick={(e) => { e.stopPropagation(); archive(channel.name); }}>🗄</button>
          {/if}
        </li>
      {/each}
    </ul>
  {/each}

  {#if isAdmin}
    <button class="chan-admin-toggle" onclick={() => (showAdmin = !showAdmin)}>
      {showAdmin ? '▾ channels' : '▸ manage channels'}
    </button>
    {#if showAdmin}
      <form class="chan-form" onsubmit={create}>
        <input
          placeholder="new channel"
          bind:value={newChannel}
          aria-label="channel name"
        />
        <select bind:value={newKind} aria-label="channel kind">
          <option value="text">text</option>
          <option value="voice">voice</option>
        </select>
        <input placeholder="category (optional)" bind:value={newCategory} aria-label="category" />
        <button>create</button>
      </form>
      <form class="chan-form" onsubmit={createCategory}>
        <input placeholder="new category" bind:value={newCategoryName} aria-label="category name" />
        <button>add</button>
      </form>
      {#if archived.length > 0}
        <h4>archived</h4>
        <ul>
          {#each archived as channel (channel.name)}
            <li class="archived-row">
              # {channel.name}
              <button
                class="chan-edit"
                onclick={() => { connection.send(Verbs.channelUnarchive(channel.name)); refresh(); }}>unarchive</button>
            </li>
          {/each}
        </ul>
      {/if}
    {/if}
  {/if}
</div>

<style>
  .channel-groups {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
  }
  .quick-find {
    margin: 0 0.4rem 0.4rem;
    width: calc(100% - 0.8rem);
    background: rgba(255, 255, 255, 0.07);
    border: none;
    border-radius: 6px;
    color: inherit;
    font-size: 0.75rem;
    padding: 4px 8px;
    text-align: left;
    cursor: pointer;
    opacity: 0.75;
  }
  .quick-find:hover {
    background: rgba(255, 255, 255, 0.12);
    opacity: 1;
  }
  .channel-groups h4 {
    margin: 0.6rem 0 0.2rem;
    font-size: 0.68rem;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    opacity: 0.55;
  }
  .channel-groups ul {
    list-style: none;
    margin: 0;
    padding: 0;
  }
  .channel-groups li {
    display: flex;
    align-items: center;
    gap: 0.3rem;
    padding: 0.22rem 0.4rem;
    border-radius: 6px;
    cursor: pointer;
    opacity: 0.85;
  }
  .channel-groups li:hover {
    background: rgba(255, 255, 255, 0.06);
  }
  .channel-groups li.active {
    background: rgba(255, 255, 255, 0.12);
    opacity: 1;
  }
  .badge {
    margin-left: auto;
    background: rgba(255, 255, 255, 0.14);
    border-radius: 9px;
    font-size: 0.66rem;
    padding: 0 0.38rem;
    line-height: 1.3;
  }
  .badge.mention {
    background: var(--accent);
    font-weight: 600;
  }
  .chan-edit {
    margin-left: auto;
    background: none;
    border: none;
    cursor: pointer;
    opacity: 0;
    padding: 0 0.15rem;
  }
  .channel-groups li:hover .chan-edit {
    opacity: 0.7;
  }
  .chan-admin-toggle {
    margin-top: 0.6rem;
    background: none;
    border: none;
    color: inherit;
    opacity: 0.6;
    cursor: pointer;
    font-size: 0.75rem;
    padding: 0.2rem 0;
  }
  .chan-form {
    display: flex;
    flex-direction: column;
    gap: 0.25rem;
    margin: 0.3rem 0;
  }
  .chan-form input,
  .chan-form select {
    background: rgba(255, 255, 255, 0.07);
    border: none;
    border-radius: 5px;
    color: inherit;
    padding: 0.22rem 0.4rem;
    font-size: 0.78rem;
  }
  .chan-form button {
    background: rgba(255, 255, 255, 0.12);
    border: none;
    border-radius: 5px;
    color: inherit;
    padding: 0.2rem;
    cursor: pointer;
  }
  .archived-row {
    opacity: 0.45;
  }
</style>
