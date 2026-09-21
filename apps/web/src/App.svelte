<script lang="ts">
  import Chat from './lib/Chat.svelte';
  import { SfuConnection } from '@qord/protocol';

  type View =
    | { mode: 'login' }
    | { mode: 'chat'; connection: SfuConnection; name: string; room: string };

  // Minimal join state: the M0 gate is a live chat pipe, identity/auth
  // surfaces (tokens, communities) grow from here.
  let view: View = $state({ mode: 'login' });

  function handleStart(connection: SfuConnection, name: string, room: string) {
    view = { mode: 'chat', connection, name, room };
  }

  function handleLeave() {
    if (view.mode === 'chat') void view.connection.close();
    view = { mode: 'login' };
  }
</script>

{#if view.mode === 'login'}
  <Login on:start={handleStart} />
{:else}
  <Chat connection={view.connection} me={view.name} room={view.room} on:leave={handleLeave} />
{/if}
