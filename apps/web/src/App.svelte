<script lang="ts">
  import Chat from './lib/Chat.svelte';
  import Login from './lib/Login.svelte';
  import type { SfuConnection, Identity } from '@qord/protocol';

  type View =
    | { mode: 'login' }
    | { mode: 'chat'; connection: SfuConnection; identity: Identity | null; room: string };

  let view: View = $state({ mode: 'login' });

  function handleStart(connection: SfuConnection, identity: Identity | null, room: string) {
    view = { mode: 'chat', connection, identity, room };
  }

  function handleLeave() {
    if (view.mode === 'chat') void view.connection.close();
    view = { mode: 'login' };
  }
</script>

{#if view.mode === 'login'}
  <Login onStart={handleStart} />
{:else}
  <Chat connection={view.connection} identity={view.identity} room={view.room} onLeave={handleLeave} />
{/if}
