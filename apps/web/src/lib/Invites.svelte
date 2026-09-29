<script lang="ts">
  import { SfuConnection, Verbs, type ServerEvent } from '@qord/protocol';

  interface InviteRow {
    token: string;
    room: string;
    maxUses: number;
    uses: number;
    expiresMs: number | null;
    revoked: boolean;
  }

  let {
    connection,
    room,
  }: {
    connection: SfuConnection;
    room: string;
  } = $props();

  let open = $state(false);
  let invites = $state<InviteRow[]>([]);
  let mintRoom = $state(room);
  let uses = $state(1);
  let expiryHours = $state('');
  let note = $state('');

  // INVITE_LIST replies with an INVITES header followed by that many INVITE
  // lines; collect them across events. An INVITE arriving OUTSIDE a list
  // window is a mint confirmation → refresh the list (event-driven, no
  // timers — timers raced the reply during the live check).
  let pending: number | null = null;
  let collected: InviteRow[] = [];

  connection.events.add((ev: ServerEvent) => {
    if (ev.kind === 'invites') {
      pending = ev.count;
      collected = [];
    } else if (ev.kind === 'invite') {
      if (pending === null) {
        refresh();
        return;
      }
      collected.push(ev);
      if (collected.length >= pending) {
        invites = collected;
        pending = null;
      }
    }
  });

  function refresh() {
    connection.send(Verbs.inviteList());
  }

  function mint(event: SubmitEvent) {
    event.preventDefault();
    const expiresMs = expiryHours.trim().length > 0
      ? Date.now() + Number(expiryHours) * 3_600_000
      : undefined;
    try {
      connection.send(Verbs.inviteMint(mintRoom.trim() || 'general', Math.max(1, uses), expiresMs));
      note = 'invite minted';
    } catch {
      note = 'connection closed';
    }
  }

  function revoke(token: string) {
    connection.send(Verbs.inviteRevoke(token));
    refresh();
  }

  function toggle() {
    open = !open;
    if (open) refresh();
  }

  function expiryLabel(expiresMs: number | null): string {
    if (expiresMs === null) return 'never';
    const hours = Math.round((expiresMs - Date.now()) / 3_600_000);
    return hours <= 0 ? 'expired' : `${hours}h`;
  }

  function usesLabel(row: InviteRow): string {
    return row.maxUses < 0 ? `${row.uses}/∞` : `${row.uses}/${row.maxUses}`;
  }

  /** The shareable join link (federation-client_20260928): origin + token,
   * pasteable anywhere — the /join page hands it into the app. Clipboard
   * needs a secure context; without one, show the link itself. */
  async function copyLink(token: string) {
    const link = `${location.origin}/join/${token}`;
    try {
      await navigator.clipboard.writeText(link);
      note = 'join link copied';
    } catch {
      note = link;
    }
  }
</script>

<section class="invites">
  <button type="button" class="head" onclick={toggle}>
    {open ? '▾' : '▸'} invites (admin)
  </button>
  {#if open}
    <form class="mint" onsubmit={mint}>
      <input bind:value={mintRoom} placeholder="room" aria-label="room" spellcheck="false" />
      <input type="number" bind:value={uses} min="1" placeholder="uses" aria-label="uses" />
      <input type="number" bind:value={expiryHours} min="1" placeholder="hours" aria-label="expiry hours" />
      <button type="submit">mint</button>
    </form>
    {#if note}<p class="note">{note}</p>{/if}
    <ul>
      {#each invites as invite (invite.token)}
        <li class:revoked={invite.revoked}>
          <code title={invite.token}>{invite.token.slice(0, 12)}…</code>
          <span>#{invite.room}</span>
          <span>{usesLabel(invite)}</span>
          <span>{expiryLabel(invite.expiresMs)}</span>
          {#if !invite.revoked}
            <button type="button" title={`copy ${location.origin}/join/${invite.token}`} onclick={() => copyLink(invite.token)}>copy link</button>
            <button type="button" onclick={() => revoke(invite.token)}>revoke</button>
          {/if}
        </li>
      {:else}
        <li class="empty">no invites yet</li>
      {/each}
    </ul>
  {/if}
</section>

<style>
  .invites {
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
  .mint {
    display: flex;
    gap: 4px;
    margin: 8px 0;
  }
  .mint input {
    min-width: 0;
    flex: 1;
  }
  .note {
    margin: 0 0 4px;
    color: var(--fg-1);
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
  li.revoked {
    opacity: 0.45;
  }
  li.empty {
    color: var(--fg-1);
  }
  code {
    font-size: 11px;
  }
  li button {
    font-size: 10px;
    padding: 1px 6px;
  }
</style>
