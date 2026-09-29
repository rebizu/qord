<script lang="ts">
  // Channel settings editor (channel-permissions_20260923 phase 3): visible
  // only to effective room admins (the SETTINGS `you=` field decides — a
  // per-room admin has account role 'member'), live from the settings/
  // roomRole broadcasts. Members render nothing.
  import { Verbs, type SfuConnection } from '@qord/protocol';

  let {
    connection,
    room,
    members,
  }: {
    connection: SfuConnection;
    room: string;
    members: { key: string; name: string }[];
  } = $props();

  type Threshold = 'member' | 'moderator' | 'admin';

  let postMin = $state<Threshold>('member');
  let voiceMin = $state<Threshold>('member');
  let slowmodeS = $state(0);
  let you = $state('member');
  let grants = $state<{ user: number; name: string; role: string }[]>([]);
  let error = $state('');
  let gotState = false;

  connection.events.add((ev) => {
    if (ev.kind === 'settings' && ev.room === room) {
      gotState = true;
      postMin = ev.postMin as Threshold;
      voiceMin = ev.voiceMin as Threshold;
      slowmodeS = ev.slowModeS;
      you = ev.you;
    } else if (ev.kind === 'roomRole' && ev.room === room) {
      refreshRoles();
    } else if (ev.kind === 'err') {
      error = ev.reason;
    }
  });

  // Re-fetch when the room changes — and retry: the component can mount
  // before the connection finishes JOIN/AUTH, and an early SETTINGS would
  // ERR "JOIN required" with no retry (surfaced in the live pass).
  $effect(() => {
    void room;
    gotState = false;
    let attempts = 0;
    const timer = setInterval(() => {
      if (gotState || attempts > 8) {
        clearInterval(timer);
        return;
      }
      attempts++;
      connection.send(Verbs.settings(room));
      connection.send(Verbs.roomRoles(room));
    }, 700);
    return () => clearInterval(timer);
  });

  function refreshRoles() {
    connection.send(Verbs.roomRoles(room));
  }

  function save() {
    error = '';
    connection.send(Verbs.settingsSet(room, postMin, voiceMin, slowmodeS));
  }

  function grant(user: number, role: string) {
    error = '';
    connection.send(Verbs.roomRole(room, user, role));
  }

  // Online claimed members with a user id (guests can't hold room roles).
  const roleTargets = $derived(
    members
      .map((m) => ({ key: m.key, name: m.name, user: m.key.startsWith('u:') ? Number(m.key.slice(2)) : 0 }))
      .filter((m) => m.user > 0),
  );
  const roleOf = (user: number): string =>
    grants.find((g) => g.user === user)?.role ?? 'member';
</script>

{#if you === 'admin'}
  <details class="channel-settings">
    <summary>channel settings</summary>

    <label class="row">
      posting
      <select bind:value={postMin} onchange={save}>
        <option value="member">everyone</option>
        <option value="moderator">moderators+</option>
        <option value="admin">admins only</option>
      </select>
    </label>
    <label class="row">
      voice
      <select bind:value={voiceMin} onchange={save}>
        <option value="member">everyone</option>
        <option value="moderator">moderators+</option>
        <option value="admin">admins only</option>
      </select>
    </label>
    <label class="row">
      slowmode (seconds between messages, 0 = off)
      <input
        type="number"
        min="0"
        max="3600"
        bind:value={slowmodeS}
        onchange={save}
      />
    </label>

    <div class="roles">
      <h4>roles</h4>
      {#each roleTargets as target (target.user)}
        <div class="role-row">
          <span class="name">{target.name}</span>
          <select
            value={roleOf(target.user)}
            onchange={(e) => grant(target.user, (e.currentTarget as HTMLSelectElement).value)}
          >
            <option value="member">member</option>
            <option value="moderator">moderator</option>
            <option value="admin">admin</option>
          </select>
        </div>
      {:else}
        <p class="empty">no claimed members online</p>
      {/each}
    </div>

    {#if error}<p class="error">{error}</p>{/if}
  </details>
{/if}

<style>
  .channel-settings {
    margin: 10px 14px 0;
    font-size: 13px;
  }
  .channel-settings summary {
    color: var(--fg-2);
    font-size: 11px;
    text-transform: uppercase;
    letter-spacing: 0.08em;
    cursor: pointer;
  }
  .row {
    display: flex;
    justify-content: space-between;
    align-items: center;
    margin: 8px 0;
    color: var(--fg-1);
  }
  .roles {
    margin-top: 10px;
    border-top: 1px solid var(--line);
    padding-top: 8px;
  }
  .roles h4 {
    margin: 0 0 6px;
    font-size: 11px;
    text-transform: uppercase;
    color: var(--fg-2);
  }
  .role-row {
    display: flex;
    justify-content: space-between;
    align-items: center;
    padding: 2px 0;
    color: var(--fg-1);
  }
  .empty {
    color: var(--fg-2);
    font-size: 12px;
  }
  .error {
    color: var(--danger);
    font-size: 12px;
  }
</style>
