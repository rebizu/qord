<script lang="ts">
  // Channel browser (moderation-completion_20260930): the login screen's
  // browse-before-sign-in path. A throwaway connection asks CHANNELS as an
  // unauthenticated visitor — the server answers with discoverable channels
  // only. Picking one fills the join form (the join itself then follows the
  // normal flow: name-only where allow_anonymous, invite/session where not).
  import { onDestroy } from 'svelte';
  import { SfuConnection, Verbs, type ChannelEntry } from '@qord/protocol';
  import { wsUrlFor } from './servers';

  let {
    origin,
    onPick,
  }: {
    origin: string;
    onPick: (room: string) => void;
  } = $props();

  let open = $state(false);
  let channels = $state<ChannelEntry[]>([]);
  let error = $state('');
  let connection: SfuConnection | null = null;

  function toggle() {
    open = !open;
    if (open) void browse();
    else connection?.close();
  }

  async function browse() {
    error = '';
    channels = [];
    connection?.close();
    connection = new SfuConnection({
      url: wsUrlFor(origin),
      room: '',
      name: 'visitor',
      token: '',
    });
    const conn = connection;
    conn.events.add((ev) => {
      if (ev.kind === 'channels') {
        // Header first; the CHANNEL_ROW events that follow rebuild the list.
      } else if (ev.kind === 'channelRow') {
        if (ev.disc && !ev.archived) {
          channels = [...channels, {
            name: ev.name, kind: ev.chanKind, topic: ev.topic, pos: ev.pos,
            category: ev.category, catPos: ev.catPos, anon: ev.anon, disc: ev.disc,
            archived: ev.archived,
          }];
        }
      } else if (ev.kind === 'err') {
        error = ev.reason;
      }
    });
    try {
      await conn.connect();
      conn.send(Verbs.channels());
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    }
  }

  function pick(name: string) {
    connection?.close();
    connection = null;
    onPick(name);
    open = false;
  }

  onDestroy(() => connection?.close());
</script>

<span class="browser">
  <button type="button" class="toggle" onclick={toggle}>
    {open ? '▾ channels' : '▸ browse channels'}
  </button>
  {#if open}
    {#if error}<p class="err">{error}</p>{/if}
    {#if channels.length === 0 && !error}<p class="hint">no public channels</p>{/if}
    <ul>
      {#each channels as channel (channel.name)}
        <li>
          <button
            type="button"
            title={channel.topic ?? channel.name}
            onclick={() => pick(channel.name)}
          >{channel.kind === 'voice' ? '🔊' : '#'} {channel.name}</button>
        </li>
      {/each}
    </ul>
  {/if}
</span>

<style>
  .browser {
    display: block;
    margin-top: 8px;
  }
  .toggle {
    background: none;
    border: none;
    color: var(--fg-1);
    cursor: pointer;
    font-size: 12px;
    padding: 2px 0;
  }
  .toggle:hover {
    color: var(--fg-0);
  }
  .err,
  .hint {
    font-size: 11px;
    opacity: 0.6;
  }
  .err {
    color: #f88;
  }
  ul {
    list-style: none;
    margin: 4px 0 0;
    padding: 0;
  }
  li button {
    background: none;
    border: none;
    color: var(--fg-0);
    cursor: pointer;
    font-size: 13px;
    padding: 3px 4px;
  }
  li button:hover {
    text-decoration: underline;
  }
</style>
