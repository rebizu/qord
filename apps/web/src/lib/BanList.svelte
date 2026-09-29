<script lang="ts">
  // Ban list (moderation-core_20260929 phase 4): the room's active bans
  // for moderators and up — BANLIST room= → BANS count + BAN_ROW entries,
  // newest first, with one-click unban. Refreshes when a KICKED/BANLIST
  // window opens; expired rows are excluded server-side (lazy expiry).
  import { SfuConnection, Verbs, type ServerEvent } from '@qord/protocol';

  let {
    connection,
    room,
  }: {
    connection: SfuConnection;
    room: string;
  } = $props();

  interface BanRow {
    user: string;
    reason: string | null;
    expiresMs: number | null;
    createdBy: string | null;
  }

  let open = $state(false);
  let bans = $state<BanRow[]>([]);
  let error = $state('');

  // BANS precedes its BAN_ROW entries (INVITES/INVITE precedent); collect
  // across events. KICKED relays mean the world changed — refresh if open.
  let pending: number | null = null;
  let collected: BanRow[] = [];

  connection.events.add((ev: ServerEvent) => {
    if (ev.kind === 'bans') {
      pending = ev.count;
      collected = [];
    } else if (ev.kind === 'banRow') {
      if (pending === null) return;
      collected.push(ev);
      if (collected.length >= pending) {
        bans = collected;
        pending = null;
      }
    } else if (ev.kind === 'kicked' && ev.room === room && open) {
      refresh();
    } else if (ev.kind === 'err') {
      error = ev.reason;
    }
  });

  function refresh() {
    error = '';
    connection.send(Verbs.banList(room));
  }

  function unban(user: string) {
    connection.send(Verbs.unban(room, user));
    refresh();
  }

  function toggle() {
    open = !open;
    if (open) refresh();
  }

  function expiryLabel(expiresMs: number | null): string {
    if (expiresMs === null) return 'permanent';
    const minutes = Math.round((expiresMs - Date.now()) / 60_000);
    return minutes <= 0 ? 'expired' : `${minutes}m`;
  }
</script>

<section class="banlist">
  <button type="button" class="head" onclick={toggle}>
    {open ? '▾' : '▸'} bans (mod)
  </button>
  {#if open}
    {#if error}<p class="error">{error}</p>{/if}
    <ul>
      {#each bans as ban (ban.user)}
        <li>
          <code>user {ban.user}</code>
          {#if ban.reason}<span class="why" title={ban.reason}>{ban.reason}</span>{/if}
          <span class="expiry">{expiryLabel(ban.expiresMs)}</span>
          {#if ban.createdBy}<span class="by" title={ban.createdBy}>by {ban.createdBy}</span>{/if}
          <button type="button" onclick={() => unban(ban.user)}>unban</button>
        </li>
      {:else}
        <li class="empty">no active bans</li>
      {/each}
    </ul>
  {/if}
</section>

<style>
  .banlist {
    border-top: 1px solid var(--line);
    margin-top: 8px;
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
  .error {
    margin: 6px 0 0;
    color: var(--danger);
    font-size: 11px;
  }
  ul {
    list-style: none;
    margin: 6px 0 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  li {
    display: flex;
    gap: 6px;
    align-items: center;
    flex-wrap: wrap;
  }
  li.empty {
    color: var(--fg-1);
  }
  code {
    font-size: 11px;
  }
  .why {
    color: var(--fg-0);
    max-width: 140px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .expiry {
    color: var(--fg-1);
    font-size: 10px;
  }
  .by {
    color: var(--fg-1);
    font-size: 10px;
    max-width: 110px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  li button {
    font-size: 10px;
    padding: 1px 6px;
  }
</style>
