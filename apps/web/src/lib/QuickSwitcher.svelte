<script lang="ts">
  /**
   * Ctrl+K quick switcher (settings-screen_20261005): fuzzy filter over
   * the active channel list (archived excluded — ChannelListState.active
   * already drops them), categories as group headers, ↑↓ to move, Enter
   * to switch through the EXISTING per-channel fresh-connection path
   * (full history + presence backfill preserved), Esc to close.
   */
  import { fuzzyFilter, type ChannelEntry, type ChannelListState } from '@qord/protocol';
  import { trapFocus } from './focus';

  let {
    channels,
    activeRoom,
    onSwitch,
    onClose,
  }: {
    channels: ChannelListState;
    activeRoom: string;
    onSwitch: (room: string) => void;
    onClose: () => void;
  } = $props();

  // Snapshot at open — the switcher is short-lived; live CHANNEL broadcasts
  // land in the sidebar underneath and the next open picks them up.
  const flat: ChannelEntry[] = channels
    .active()
    .flatMap((g) => g.channels);

  let query = $state('');
  let selected = $state(0);
  let listEl: HTMLUListElement | null = null;

  // A derived reading only `query` (and the mount-time snapshot) — never a
  // channel-state mutation — so it cannot loop the effect scheduler.
  let matches = $derived(fuzzyFilter(query.trim(), flat, (c) => c.name));

  function pick(i: number) {
    const entry = matches[i];
    if (!entry) return;
    if (entry.name === activeRoom) {
      onClose();
      return;
    }
    onSwitch(entry.name);
  }

  function onInputKeydown(event: KeyboardEvent) {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      selected = Math.min(selected + 1, matches.length - 1);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      selected = Math.max(selected - 1, 0);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      pick(selected);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      onClose();
    }
  }

  // Keep the query resetting selection inside bounds (and at the top when
  // the query changes — typing re-ranks, the old cursor position lies).
  $effect(() => {
    void query;
    if (selected >= matches.length) selected = Math.max(0, matches.length - 1);
    if (listEl) listEl.querySelector('.selected')?.scrollIntoView({ block: 'nearest' });
  });
</script>

<div class="backdrop" role="presentation" onclick={onClose}>
  <div
    class="switcher"
    role="dialog"
    aria-modal="true"
    aria-label="quick switcher"
    use:trapFocus
    onclick={(e) => e.stopPropagation()}
  >
    <input
      bind:value={query}
      onkeydown={onInputKeydown}
      placeholder="jump to a channel…"
      aria-label="channel filter"
      autofocus
    />
    <!-- bind:this below plus the selected-row scroll keep long lists usable -->
    <ul bind:this={listEl}>
      {#each matches as c, i (c.name)}
        {#if i === 0 || matches[i - 1].category !== c.category}
          <li class="cat" role="presentation">{c.category ?? 'channels'}</li>
        {/if}
        <li
          class:selected={i === selected}
          role="button"
          tabindex="-1"
          onclick={() => pick(i)}
          onmouseenter={() => (selected = i)}
        >
          <span class="glyph">{c.kind === 'voice' ? '🔊' : '#'}</span>
          {c.name}
          {#if c.name === activeRoom}<span class="here">you're here</span>{/if}
        </li>
      {:else}
        <li class="empty">no channels match</li>
      {/each}
    </ul>
    <footer>↑↓ move · enter switch · esc close</footer>
  </div>
</div>

<style>
  .backdrop {
    position: fixed;
    inset: 0;
    background: rgba(4, 6, 8, 0.6);
    display: grid;
    place-items: start center;
    padding-top: 12vh;
    z-index: 70;
  }
  .switcher {
    background: var(--bg-1);
    border: 1px solid var(--line);
    border-radius: 10px;
    width: min(420px, calc(100vw - 32px));
    padding: 10px;
  }
  input {
    width: 100%;
    background: var(--bg-2);
    border: 1px solid var(--line);
    border-radius: 6px;
    color: var(--fg-0);
    padding: 7px 10px;
    font-size: 14px;
    box-sizing: border-box;
  }
  input:focus {
    outline: none;
    border-color: var(--accent);
  }
  ul {
    list-style: none;
    margin: 8px 0 0;
    padding: 0;
    max-height: 50vh;
    overflow-y: auto;
  }
  li {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 5px 8px;
    border-radius: 6px;
    font-size: 13px;
    cursor: pointer;
  }
  li.selected {
    background: rgba(255, 255, 255, 0.12);
  }
  li.cat {
    cursor: default;
    font-size: 0.66rem;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    opacity: 0.5;
    padding-top: 8px;
  }
  li.empty {
    cursor: default;
    color: var(--fg-2);
  }
  .glyph {
    width: 14px;
    flex: none;
    text-align: center;
    opacity: 0.7;
  }
  .here {
    margin-left: auto;
    font-size: 0.66rem;
    color: var(--fg-2);
  }
  footer {
    margin-top: 8px;
    font-size: 0.66rem;
    color: var(--fg-2);
    text-align: center;
  }
</style>
