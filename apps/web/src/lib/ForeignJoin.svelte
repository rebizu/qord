<script lang="ts">
  /**
   * Foreign-join dialog (federation-client_20260928): a join link pointed
   * at another server. Fetches that server's manifest + advertised sign-in
   * methods in parallel, shows its identity, and offers the two join paths
   * — a prefilled CLAIM, or the OIDC popup when the target advertises a
   * provider. The popup's session returns via postMessage from the exact
   * origin only; nothing is stored without the returning handoff or a
   * claim round-trip.
   */
  import {
    AuthFlow,
    ServerList,
    acceptPopupMessage,
    browserStore,
    decideJoin,
    fetchAuthMethods,
    fetchManifest,
    scopedStore,
    webSocketFactory,
    type AuthMethod,
    type ServerManifest,
  } from '@qord/protocol';
  import { wsUrlFor } from './servers';

  let {
    origin,
    token,
    servers,
    activeOrigin,
    onJoined,
    onCancel,
  }: {
    origin: string;
    token: string;
    servers: ServerList;
    activeOrigin: string;
    onJoined: (origin: string) => void;
    onCancel: () => void;
  } = $props();

  let manifest = $state<ServerManifest | null>(null);
  let methods = $state<AuthMethod[]>([]);
  let probing = $state(true);
  let mode = $state<'decide' | 'claiming' | 'popup'>('decide');
  let name = $state('');
  let room = $state('general');
  let error = $state('');

  const decision = $derived(decideJoin({
    inviteOrigin: origin,
    currentOrigin: activeOrigin,
    methods,
    displayName: null,
  }));

  $effect(() => {
    void (async () => {
      const [foundManifest, foundMethods] = await Promise.all([
        fetchManifest(fetch, origin),
        fetchAuthMethods(fetch, origin),
      ]);
      manifest = foundManifest;
      methods = foundMethods.providers;
      probing = false;
      name = scopedStore(browserStore, activeOrigin).get('qord.name') ?? '';
    })();
  });

  /** Claim path: CLAIM on the target's ws, session stored under the target
   * origin, then the app re-boots pointed at it. */
  async function claim(event: SubmitEvent) {
    event.preventDefault();
    if (!name.trim()) {
      error = 'a display name is required';
      return;
    }
    mode = 'claiming';
    error = '';
    try {
      const flow = new AuthFlow(scopedStore(browserStore, origin), webSocketFactory, wsUrlFor(origin));
      const identity = await flow.claim(token, name.trim(), room.trim() || 'general');
      scopedStore(browserStore, origin).set('qord.name', identity.name);
      remember();
      onJoined(origin);
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
      mode = 'decide';
    }
  }

  /** OIDC popup path: open the target's login carrying this page's origin,
   * then wait for the exact-origin postMessage handoff. */
  function popup(method: AuthMethod) {
    mode = 'popup';
    error = '';
    const scoped = scopedStore(browserStore, origin);
    const handler = (event: MessageEvent) => {
      const session = acceptPopupMessage({ origin: event.origin, data: event.data }, origin);
      if (session === null) return;
      window.removeEventListener('message', handler);
      scoped.set('qord.session', session);
      remember();
      onJoined(origin);
    };
    window.addEventListener('message', handler);
    window.open(
      `${origin}${method.url}?opener=${encodeURIComponent(location.origin)}`,
      'qord-signin',
      'width=460,height=640',
    );
  }

  /** The switcher remembers the server under its manifest identity. */
  function remember() {
    servers.upsert({
      origin,
      name: manifest?.name ?? new URL(origin).host,
      icon: manifest?.icon,
    });
  }
</script>

<div class="foreign">
  <form onsubmit={claim}>
    <h1>
      {#if manifest?.icon}<img src={manifest.icon} alt="" />{/if}
      <span class="mark">qord</span> · {probing ? '…' : (manifest?.name ?? new URL(origin).host)}
    </h1>
    {#if manifest?.description}<p class="hint">{manifest.description}</p>{/if}
    <p class="hint">join <code>{new URL(origin).host}</code></p>

    {#if probing}
      <p class="hint">asking the server who it is…</p>
    {:else}
      <label>
        display name
        <input bind:value={name} placeholder="alice" maxlength="32" />
      </label>

      <label>
        room
        <input bind:value={room} spellcheck="false" />
      </label>

      {#if error}<p class="error" role="alert">{error}</p>{/if}

      <button class="primary" type="submit" disabled={mode !== 'decide'}>
        {mode === 'claiming' ? 'creating account…' : 'join with invite'}
      </button>

      {#if decision.oidc && mode !== 'claiming'}
        <button class="oidc" type="button" onclick={() => popup(decision.oidc!)}>
          {mode === 'popup' ? 'waiting for the sign-in window…' : `sign in with ${decision.oidc.label}`}
        </button>
      {/if}
    {/if}

    <button class="link" type="button" onclick={onCancel}>cancel</button>
  </form>
</div>

<style>
  .foreign {
    height: 100%;
    display: grid;
    place-items: center;
  }
  form {
    width: min(340px, 90vw);
    display: flex;
    flex-direction: column;
    gap: 14px;
    background: var(--bg-1);
    border: 1px solid var(--line);
    border-radius: 10px;
    padding: 28px;
  }
  h1 {
    margin: 0;
    font-size: 20px;
    display: flex;
    align-items: center;
    gap: 8px;
    word-break: break-all;
  }
  h1 img {
    width: 28px;
    height: 28px;
    border-radius: 6px;
  }
  .mark {
    color: var(--accent);
  }
  .hint {
    margin: 0;
    color: var(--fg-1);
    font-size: 13px;
  }
  code {
    font-size: 12px;
  }
  label {
    display: flex;
    flex-direction: column;
    gap: 5px;
    font-size: 12px;
    color: var(--fg-1);
    text-transform: uppercase;
    letter-spacing: 0.06em;
  }
  .error {
    margin: 0;
    color: var(--danger);
    font-size: 13px;
  }
  .oidc {
    display: block;
    text-align: center;
    padding: 9px 12px;
    border: 1px solid var(--line);
    border-radius: 6px;
    background: none;
    color: var(--fg-0);
    font-size: 13px;
    cursor: pointer;
  }
  .oidc:hover {
    border-color: var(--accent);
    color: var(--accent);
  }
  .link {
    background: none;
    border: none;
    color: var(--fg-1);
    font-size: 12px;
    cursor: pointer;
    padding: 0;
  }
  .link:hover {
    color: var(--fg-0);
  }
</style>
