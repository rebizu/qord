<script lang="ts">
  // Audit panel (moderation-completion_20260930): the admin-action trail
  // for owner/admin — AUDIT [actor=] [room=] [action=] → AUDIT count +
  // AUDIT_ROW entries, newest first. Standalone, BanList precedent.
  import { SfuConnection, Verbs, type ServerEvent } from '@qord/protocol';

  let {
    connection,
  }: {
    connection: SfuConnection;
  } = $props();

  interface AuditEntry {
    id: number;
    actor: string | null;
    action: string;
    room: string | null;
    target: string | null;
    detail: string | null;
    ok: boolean;
    tsMs: number;
  }

  let open = $state(false);
  let rows = $state<AuditEntry[]>([]);
  let filterAction = $state('');
  let filterRoom = $state('');
  let error = $state('');

  let pending: number | null = null;
  let collected: AuditEntry[] = [];

  connection.events.add((ev: ServerEvent) => {
    if (ev.kind === 'audit') {
      pending = ev.count;
      collected = [];
    } else if (ev.kind === 'auditRow') {
      if (pending === null) return;
      collected.push(ev);
      if (collected.length >= pending) {
        rows = collected;
        pending = null;
      }
    }
  });

  function query() {
    error = '';
    const parts = [`limit=100`];
    if (filterAction.trim()) parts.push(`action=${encodeURIComponent(filterAction.trim())}`);
    if (filterRoom.trim()) parts.push(`room=${encodeURIComponent(filterRoom.trim())}`);
    connection.send(`${Verbs.audit()} ${parts.join(' ')}`);
  }

  function toggle() {
    open = !open;
    if (open) query();
  }

  function clockTime(tsMs: number): string {
    const d = new Date(tsMs);
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  }
</script>

<span class="audit">
  <button type="button" class="toggle" onclick={toggle}>audit trail</button>
  {#if open}
    <div class="panel">
      <div class="filters">
        <input placeholder="action (KICK…)" bind:value={filterAction} />
        <input placeholder="room" bind:value={filterRoom} />
        <button type="button" onclick={query}>query</button>
      </div>
      {#if error}<p class="err">{error}</p>{/if}
      <ul>
        {#each rows as row (row.id)}
          <li>
            <span class="ts">{clockTime(row.tsMs)}</span>
            <span class="actor">{row.actor ?? '—'}</span>
            <span class="action" class:failed={!row.ok}>{row.action}{row.ok ? '' : ' ✗'}</span>
            {#if row.room}<span class="room">{row.room}</span>{/if}
            {#if row.target}<span class="target">→ {row.target}</span>{/if}
            {#if row.detail}<span class="detail">{row.detail}</span>{/if}
          </li>
        {/each}
      </ul>
    </div>
  {/if}
</span>

<style>
  .audit {
    display: block;
  }
  .toggle {
    background: none;
    border: none;
    color: var(--fg-1);
    cursor: pointer;
    font-size: 11px;
    padding: 2px 0;
  }
  .toggle:hover {
    color: var(--fg-0);
  }
  .panel {
    margin-top: 6px;
    max-height: 260px;
    overflow-y: auto;
    background: rgba(0, 0, 0, 0.25);
    border-radius: 6px;
    padding: 6px;
  }
  .filters {
    display: flex;
    gap: 4px;
    margin-bottom: 6px;
  }
  .filters input {
    flex: 1;
    min-width: 0;
    background: rgba(255, 255, 255, 0.07);
    border: none;
    border-radius: 4px;
    color: inherit;
    font-size: 11px;
    padding: 2px 5px;
  }
  .filters button {
    font-size: 11px;
    padding: 2px 8px;
  }
  .err {
    color: #f88;
    font-size: 11px;
  }
  ul {
    list-style: none;
    margin: 0;
    padding: 0;
  }
  li {
    display: flex;
    gap: 6px;
    font-size: 11px;
    padding: 2px 0;
    border-bottom: 1px solid rgba(255, 255, 255, 0.04);
    flex-wrap: wrap;
  }
  .ts {
    opacity: 0.5;
  }
  .actor {
    color: var(--fg-0);
  }
  .action.failed {
    color: #f88;
  }
  .room,
  .target {
    opacity: 0.7;
  }
  .detail {
    opacity: 0.55;
    overflow-wrap: anywhere;
  }
</style>
