<script lang="ts">
  // Per-member moderation menu (moderation-core_20260929 phase 4): shown
  // for account-level moderators and up. Kick/ban/mute target claimed
  // members by account id, anonymous members by room name (the wire's
  // kick-only name path). The owner additionally gets ROLE_SET on claimed
  // members — owner-only, never on self. The server re-checks every verb;
  // a refused action lands in the error line.
  import { GRANTABLE_ROLES, Verbs, canSetRole, moderationTarget, type SfuConnection } from '@qord/protocol';

  let {
    connection,
    room,
    member,
    myId,
    myRole,
    isOwner,
  }: {
    connection: SfuConnection;
    room: string;
    member: { key: string; name: string; bot?: boolean; user?: number };
    myId: number | undefined;
    myRole: string;
    isOwner: boolean;
  } = $props();

  let open = $state(false);
  let note = $state('');
  let settingRole = $state(false);

  const target = $derived(moderationTarget(member.user, member.name));

  function act(kind: 'kick' | 'ban' | 'mute') {
    note = '';
    if (kind === 'kick') connection.send(Verbs.kick(room, target));
    else if (kind === 'ban') connection.send(Verbs.ban(room, target));
    else connection.send(Verbs.mute(room, target));
    open = false;
  }

  function purge() {
    connection.send(Verbs.purge(room, { user: member.user ?? undefined }));
    open = false;
  }

  function disable() {
    if (member.user === undefined) return;
    connection.send(Verbs.accountDisable(member.user));
    open = false;
  }

  function enable() {
    if (member.user === undefined) return;
    connection.send(Verbs.accountEnable(member.user));
    open = false;
  }

  function setRole(role: string) {
    if (member.user === undefined || !canSetRole(myRole, member.user, myId ?? -1)) return;
    connection.send(Verbs.roleSet(member.user, role));
    settingRole = false;
    open = false;
  }
</script>

<span class="member-actions">
  <button
    type="button"
    class="toggle"
    title="moderate {member.name}"
    onclick={() => (open = !open)}
  >⋯</button>
  {#if open}
    <span class="menu">
      <button type="button" onclick={() => act('kick')}>kick</button>
      <button type="button" onclick={() => act('ban')}>ban</button>
      <button type="button" onclick={() => act('mute')}>mute</button>
      {#if member.user !== undefined}
        <button type="button" title="delete this member's recent messages in this channel" onclick={purge}>purge</button>
      {/if}
      {#if (isOwner || myRole === 'admin') && member.user !== undefined && member.bot !== true && member.user !== myId}
        <button type="button" class="role" title="disable account server-wide" onclick={disable}>disable</button>
        <button type="button" class="role" title="re-enable account" onclick={enable}>enable</button>
      {/if}
      {#if isOwner && member.user !== undefined && member.bot !== true}
        <button type="button" class="role" onclick={() => (settingRole = !settingRole)}>role…</button>
      {/if}
      {#if settingRole && member.user !== undefined}
        <span class="roles">
          {#each GRANTABLE_ROLES as role (role)}
            <button type="button" onclick={() => setRole(role)}>{role}</button>
          {/each}
        </span>
      {/if}
    </span>
  {/if}
</span>

<style>
  .member-actions {
    display: inline-flex;
    gap: 4px;
    align-items: center;
    flex-wrap: wrap;
  }
  .toggle {
    background: none;
    border: none;
    color: var(--fg-1);
    cursor: pointer;
    padding: 0 2px;
    font-size: 11px;
  }
  .toggle:hover {
    color: var(--fg-0);
  }
  .menu {
    display: inline-flex;
    gap: 3px;
    align-items: center;
    flex-wrap: wrap;
  }
  .menu button {
    font-size: 10px;
    padding: 1px 6px;
  }
  .menu .role {
    color: var(--fg-1);
  }
  .roles {
    display: inline-flex;
    gap: 3px;
  }
</style>
