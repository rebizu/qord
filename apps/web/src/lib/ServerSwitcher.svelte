<script lang="ts">
  /**
   * Server switcher (federation-client_20260928): the remembered
   * deployments, one live connection at a time. Selecting an entry boots
   * the app against that origin (its own scoped session when one is
   * stored, else the connect screen). "add server" takes a pasted join
   * link, bare token, or bare origin.
   */
  import { parseJoinLink, type ServerList } from '@qord/protocol';

  let {
    servers,
    activeOrigin,
    onSwitch,
  }: {
    servers: ServerList;
    activeOrigin: string;
    onSwitch: (origin: string) => void;
  } = $props();

  let open = $state(false);
  let adding = $state(false);
  let pasted = $state('');
  let error = $state('');

  $effect(() => {
    // Re-render when the underlying store changes (a foreign join added a
    // server while the list was open).
    void servers.list().length;
  });

  function submit(event: SubmitEvent) {
    event.preventDefault();
    const link = parseJoinLink(pasted);
    const origin = link?.origin ?? bareOrigin(pasted);
    if (origin === null) {
      error = 'that is not a server address or join link';
      return;
    }
    pasted = '';
    error = '';
    adding = false;
    onSwitch(origin);
  }

  /** A bare `host` / `host:port` / URL with junk path → its origin. */
  function bareOrigin(text: string): string | null {
    const candidate = /^[a-z]+:\/\//.test(text) ? text : `https://${text}`;
    try {
      const url = new URL(candidate);
      if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
      return url.origin;
    } catch {
      return null;
    }
  }
</script>

<section class="switcher">
  <button type="button" class="head" onclick={() => (open = !open)}>
    {open ? '▾' : '▸'} servers ({servers.list().length})
  </button>
  {#if open}
    <ul>
      {#each servers.list() as entry (entry.origin)}
        <li>
          <button
            type="button"
            class="pick"
            class:active={entry.origin === activeOrigin}
            onclick={() => onSwitch(entry.origin)}
          >
            {#if entry.icon}<img src={entry.icon} alt="" />{/if}
            <span class="name">{entry.name}</span>
            <span class="host">{new URL(entry.origin).host}</span>
            {#if entry.session}<span class="dot" title="signed in"></span>{/if}
          </button>
        </li>
      {/each}
    </ul>
    {#if adding}
      <form class="add" onsubmit={submit}>
        <input
          bind:value={pasted}
          placeholder="server address or join link"
          spellcheck="false"
          aria-label="server address or join link"
        />
        <button type="submit">add</button>
      </form>
      {#if error}<p class="error" role="alert">{error}</p>{/if}
    {:else}
      <button type="button" class="link" onclick={() => (adding = true)}>+ add server</button>
    {/if}
  {/if}
</section>

<style>
  .switcher {
    border-top: 1px solid var(--line);
    padding: 8px 14px;
    font-size: 12px;
  }
  .head {
    background: none;
    border: none;
    color: var(--fg-1);
    cursor: pointer;
    padding: 0;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    font-size: 11px;
  }
  ul {
    list-style: none;
    margin: 6px 0 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .pick {
    display: flex;
    gap: 6px;
    align-items: center;
    width: 100%;
    background: none;
    border: 1px solid transparent;
    border-radius: 6px;
    color: var(--fg-0);
    cursor: pointer;
    padding: 4px 6px;
    font-size: 12px;
    text-align: left;
  }
  .pick:hover {
    border-color: var(--line);
  }
  .pick.active {
    border-color: var(--accent);
  }
  .pick img {
    width: 16px;
    height: 16px;
    border-radius: 4px;
  }
  .name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .host {
    color: var(--fg-1);
    font-size: 10px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .dot {
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: var(--accent);
    flex: none;
    margin-left: auto;
  }
  .add {
    display: flex;
    gap: 4px;
    margin-top: 6px;
  }
  .add input {
    min-width: 0;
    flex: 1;
  }
  .error {
    margin: 4px 0 0;
    color: var(--danger);
    font-size: 11px;
  }
  .link {
    background: none;
    border: none;
    color: var(--fg-1);
    font-size: 11px;
    cursor: pointer;
    padding: 4px 0 0;
  }
  .link:hover {
    color: var(--fg-0);
  }
</style>
