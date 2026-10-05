<script lang="ts">
  import Chat from './lib/Chat.svelte';
  import Login from './lib/Login.svelte';
  import { activeSessionToken, bootServers, setActiveOrigin, wsUrlFor } from './lib/servers';
  import { bindNotifications } from './lib/notifications';
  import { bindPrefs } from './lib/prefs';
  import { SfuConnection, type Identity, type ServerList } from '@qord/protocol';

  // Multi-server runtime (federation-client_20260928): one live connection
  // at a time; activeOrigin decides which origin every socket, fetch and
  // storage key talks to. Re-keying Login on the origin re-runs its
  // auto-resume against the freshly scoped session.
  const { servers, origin: bootOrigin }: { servers: ServerList; origin: string } = bootServers();
  setActiveOrigin(bootOrigin);
  // Unread counters + the bell flag live under the active origin's scoped
  // store — rebound on every switch (chat-notifications_20261005). The
  // settings prefs (survival/devices/keybind surfaces read their own
  // stores, but the legacy survival key migrates here) follow the same
  // lifecycle (settings-screen_20261005).
  bindNotifications(bootOrigin);
  bindPrefs(bootOrigin);

  let activeOrigin = $state(bootOrigin);

  type View =
    | { mode: 'login' }
    | { mode: 'chat'; connection: SfuConnection; identity: Identity | null; room: string };

  let view: View = $state({ mode: 'login' });

  function handleStart(connection: SfuConnection, identity: Identity | null, room: string) {
    remember(activeOrigin);
    view = { mode: 'chat', connection, identity, room };
  }

  /** Channel switching (channel-lifecycle_20260929): a fresh connection
   * into the new channel — full history + presence backfill per click.
   * The old socket closes only after the new one is up (no logged-out
   * flash on a refused switch). */
  async function handleSwitchRoom(room: string) {
    if (view.mode !== 'chat') return;
    const previous = view.connection;
    const connection = new SfuConnection({
      url: wsUrlFor(activeOrigin),
      room,
      name: view.identity?.name ?? 'me',
      token: activeSessionToken() ?? '',
    });
    try {
      await connection.connect();
    } catch {
      void connection.close();
      return; // refused (dead session?) — the old view stays
    }
    void previous.close();
    view = { mode: 'chat', connection, identity: view.identity, room };
  }

  function handleLeave() {
    if (view.mode === 'chat') void view.connection.close();
    view = { mode: 'login' };
  }

  /** Point the app at another server: tear down any live connection and
   * let the keyed Login re-boot against that origin's scoped state. */
  function handleSwitch(origin: string) {
    if (view.mode === 'chat') void view.connection.close();
    view = { mode: 'login' };
    activeOrigin = origin;
    setActiveOrigin(origin);
    bindNotifications(origin);
    bindPrefs(origin);
  }

  /** The switcher lists every server the client holds a session for; the
   * serving origin appears even before anything is stored. */
  function remember(origin: string) {
    if (servers.get(origin) === null) servers.upsert({ origin, name: new URL(origin).host });
    servers.setActiveOrigin(origin);
  }
</script>

{#if view.mode === 'login'}
  {#key activeOrigin}
    <Login origin={activeOrigin} {servers} onStart={handleStart} onSwitch={handleSwitch} />
  {/key}
{:else}
  <Chat connection={view.connection} identity={view.identity} room={view.room} onLeave={handleLeave} onSwitchRoom={handleSwitchRoom} />
{/if}
