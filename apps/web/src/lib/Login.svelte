<script lang="ts">
  import {
    AuthFlow,
    SfuConnection,
    AuthError,
    awaitIdent,
    browserStore,
    fetchAuthMethods,
    parseJoinLink,
    scopedStore,
    webSocketFactory,
    type AuthMethod,
    type Identity,
    type ServerList,
  } from '@qord/protocol';
  import { wsUrlFor } from './servers';
  import ChannelBrowser from './ChannelBrowser.svelte';
  import ForeignJoin from './ForeignJoin.svelte';
  import ServerSwitcher from './ServerSwitcher.svelte';

  let {
    origin,
    servers,
    onStart,
    onSwitch,
  }: {
    origin: string;
    servers: ServerList;
    onStart: (connection: SfuConnection, identity: Identity | null, room: string) => void;
    onSwitch: (origin: string) => void;
  } = $props();

  // Everything this screen persists is scoped under the origin it belongs
  // to — a session for X is only ever read back when talking to X.
  const scoped = scopedStore(browserStore, origin);
  const authFlow = new AuthFlow(scoped, webSocketFactory, wsUrlFor(origin));

  type Mode = 'login' | 'claiming' | 'connecting' | 'invite-needed';
  let mode = $state<Mode>('login');
  let name = $state(authFlow.storedName() ?? '');
  let token = $state('');
  let discrim = $state('');
  let room = $state(scoped.get('qord.room') ?? 'general');
  let error = $state('');
  let foreign = $state<{ origin: string; token: string } | null>(null);
  // Fresh-install setup card (fresh-install-setup_20261001): hasOwner false
  // means the bootstrap token is still claimable. The card leads until the
  // owner claims or explicitly falls back to the classic invite form.
  let setupDismissed = $state(false);
  let copied = $state(false);

  // Advertised sign-in providers; empty (and the UI unchanged) when the
  // server runs with Auth:Oidc disabled — the default. hasOwner false marks
  // a fresh install awaiting its owner (fresh-install-setup_20261001).
  let methods = $state<AuthMethod[]>([]);
  let hasOwner = $state(true);
  $effect(() => {
    void fetchAuthMethods(fetch, origin).then((found) => {
      methods = found.providers;
      hasOwner = found.hasOwner;
    });
  });

  // The setup card leads on a fresh install; a methods-fetch failure (or an
  // old server without the field) defaults to the classic login.
  let showSetup = $derived(!hasOwner && !setupDismissed && mode !== 'invite-needed');

  // A /join/<token> handoff (or ?join= paste): a foreign origin opens the
  // foreign-join dialog; same-origin links just prefill the invite field.
  $effect(() => {
    const raw = new URLSearchParams(location.search).get('join');
    if (raw === null) return;
    history.replaceState(null, '', location.pathname);
    const link = parseJoinLink(raw);
    if (link === null) return;
    if (link.origin !== null && link.origin !== origin) foreign = { origin: link.origin, token: link.token };
    else token = link.token;
  });

  // Auto-resume: a stored session connects straight into the stored room.
  $effect(() => {
    if (foreign === null && mode === 'login' && authFlow.storedSession()) void resume();
  });

  function persistRoom(roomName = room.trim() || 'general') {
    scoped.set('qord.room', roomName);
  }

  /** Stored-session path: JOIN + AUTH ses. "not a member of this room" keeps
   * the connection open so an invite can grant membership without losing the
   * identity; anything else (dead session) falls back to the login form. */
  async function resume() {
    mode = 'connecting';
    error = '';
    const stored = authFlow.storedSession()!;
    const connection = new SfuConnection({
      url: wsUrlFor(origin),
      room: room.trim() || 'general',
      name: authFlow.storedName() ?? 'me',
      token: stored,
    });
    const identityPromise = awaitIdent(connection);
    try {
      await connection.connect();
      persistRoom();
      onStart(connection, await identityPromise, room.trim() || 'general');
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      if (message.includes('not a member')) {
        mode = 'invite-needed';
        token = '';
        return;
      }
      authFlow.logout();
      mode = 'login';
      error = message.includes('invalid token') ? 'your session expired — sign in with an invite' : message;
    }
  }

  /** Membership retry on the still-open resume connection. */
  async function joinWithInvite(event: SubmitEvent) {
    event.preventDefault();
    if (!token.trim()) {
      error = 'an invite token is required';
      return;
    }
    mode = 'connecting';
    error = '';
    // The connection is surfaced through the resume attempt; rebuild here to
    // keep the component stateless about sockets.
    const connection = new SfuConnection({
      url: wsUrlFor(origin),
      room: room.trim() || 'general',
      name: authFlow.storedName() ?? 'me',
      token: authFlow.storedSession() ?? 'ses_none',
    });
    const identityPromise = awaitIdent(connection);
    try {
      await connection.connect();
      mode = 'invite-needed'; // unreachable; connect throws on the same ERR
    } catch {
      // expected: membership missing on the fresh socket
    }
    try {
      await connection.authWithToken(token.trim());
      persistRoom();
      onStart(connection, await identityPromise, room.trim() || 'general');
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
      mode = 'invite-needed';
    }
  }

  /** Invite → inline signup → session → straight into the room. */
  async function claimAndJoin(event: SubmitEvent) {
    event.preventDefault();
    if (!name.trim() || !token.trim()) {
      error = 'display name and invite token are required';
      return;
    }
    mode = 'claiming';
    error = '';
    try {
      const identity = await authFlow.claim(
        token.trim(),
        name.trim(),
        room.trim() || 'general',
        discrim.trim() || undefined,
      );
      const connection = new SfuConnection({
        url: wsUrlFor(origin),
        room: room.trim() || 'general',
        name: identity.name,
        token: identity.session,
      });
      const identityPromise = awaitIdent(connection);
      await connection.connect();
      persistRoom();
      onStart(connection, (await identityPromise) ?? identity, room.trim() || 'general');
    } catch (e) {
      error = e instanceof AuthError ? e.message : e instanceof Error ? e.message : String(e);
      mode = 'login';
    }
  }

  function reroll() {
    discrim = String(1 + Math.floor(Math.random() * 9999)).padStart(4, '0');
  }

  /** The one command a self-hoster needs to find the owner token — printed
   * once on first boot (fresh-install-setup_20261001). */
  const SETUP_LOG_COMMAND = 'docker compose logs qord | grep bootstrap';

  async function copyLogCommand() {
    try {
      await navigator.clipboard.writeText(SETUP_LOG_COMMAND);
      copied = true;
      setTimeout(() => (copied = false), 1500);
    } catch {
      // Clipboard unavailable (permissions/http) — the command sits in the
      // card as text; nothing to recover.
    }
  }

  /** Setup card: the boot_ token from the server log claims the OWNER
   * account straight into #general. This is the existing CLAIM flow — wire
   * and storage untouched; a refusal (wrong/burned token) shows the
   * server's ERR inline and keeps the card up. */
  async function claimOwner(event: SubmitEvent) {
    event.preventDefault();
    if (!name.trim() || !token.trim()) {
      error = 'display name and the boot_ token are required';
      return;
    }
    mode = 'claiming';
    error = '';
    try {
      const identity = await authFlow.claim(token.trim(), name.trim(), 'general');
      const connection = new SfuConnection({
        url: wsUrlFor(origin),
        room: 'general',
        name: identity.name,
        token: identity.session,
      });
      const identityPromise = awaitIdent(connection);
      await connection.connect();
      // Override, not state: a refused claim must leave the visitor's stored
      // room preference exactly as it was.
      persistRoom('general');
      onStart(connection, (await identityPromise) ?? identity, 'general');
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
      mode = 'login';
    }
  }
</script>

{#if foreign}
  <ForeignJoin
    origin={foreign.origin}
    token={foreign.token}
    {servers}
    activeOrigin={origin}
    onJoined={(joined) => {
      foreign = null;
      onSwitch(joined);
    }}
    onCancel={() => (foreign = null)}
  />
{:else}
  <div class="login">
    <form onsubmit={mode === 'invite-needed' ? joinWithInvite : showSetup ? claimOwner : claimAndJoin}>
      {#if mode === 'invite-needed'}
        <h1><span class="mark">qord</span></h1>
        <p class="hint">welcome back, {authFlow.storedName() ?? 'friend'} — you need an invite for #{room}</p>

        <label>
          invite token for #{room}
          <input bind:value={token} placeholder="inv_…" spellcheck="false" />
        </label>

        {#if error}
          <p class="error" role="alert">{error}</p>
        {/if}

        <button class="primary" type="submit" disabled={mode === 'connecting'}>
          {mode === 'connecting' ? 'connecting…' : 'join with invite'}
        </button>
        <button class="link" type="button" onclick={() => { authFlow.logout(); mode = 'login'; token = ''; }}>
          sign in as someone else
        </button>
      {:else if showSetup}
        <h1><span class="mark">qord</span></h1>
        <p class="hint">fresh install — claim the owner account</p>
        <p class="hint">
          this server has no owner yet. the first claim with its bootstrap
          token becomes the owner, so the token only lives in the server log.
        </p>

        <label>
          display name
          <input bind:value={name} placeholder="alice" maxlength="32" />
        </label>

        <label>
          bootstrap token (from the server log)
          <input bind:value={token} placeholder="boot_…" spellcheck="false" />
        </label>

        <div class="loghint">
          <code>{SETUP_LOG_COMMAND}</code>
          <button type="button" onclick={copyLogCommand}>{copied ? 'copied' : 'copy'}</button>
        </div>
        <p class="hint">not on docker? run the server and read its output — the token prints once, on the first boot.</p>

        {#if error}
          <p class="error" role="alert">{error}</p>
        {/if}

        <button class="primary" type="submit" disabled={mode === 'claiming'}>
          {mode === 'claiming' ? 'claiming…' : 'claim owner account'}
        </button>
        <button class="link" type="button" onclick={() => { setupDismissed = true; error = ''; }}>
          claim a regular invite instead
        </button>
      {:else}
        <h1><span class="mark">qord</span></h1>
        <p class="hint">paste your invite token to create your account</p>

        <label>
          display name
          <input bind:value={name} placeholder="alice" maxlength="32" />
        </label>

        <label>
          invite token
          <input bind:value={token} placeholder="tok_… / inv_…" spellcheck="false" />
        </label>

        <label>
          room
          <input bind:value={room} placeholder="general" spellcheck="false" />
        </label>

        <details>
          <summary>choose your own discriminator (optional)</summary>
          <div class="discrim">
            <span>#</span>
            <input bind:value={discrim} placeholder="auto" inputmode="numeric" maxlength="4" />
            <button type="button" onclick={reroll}>reroll</button>
          </div>
        </details>

        {#if error}
          <p class="error" role="alert">{error}</p>
        {/if}

        <button class="primary" type="submit" disabled={mode === 'claiming'}>
          {mode === 'claiming' ? 'creating account…' : 'claim invite & join'}
        </button>

        {#each methods as method (method.id)}
          <a class="oidc" href={method.url}>sign in with {method.label}</a>
        {/each}
      {/if}
    </form>
    <p class="about"><a href="/welcome/" target="_blank" rel="noopener">what is qord?</a></p>
  <ChannelBrowser origin={origin} onPick={(picked) => { room = picked; }} />
    <ServerSwitcher {servers} {origin} onSwitch={onSwitch} />
  </div>
{/if}

<style>
  .login {
    height: 100%;
    display: flex;
    flex-direction: column;
    justify-content: center;
  }
  .about { margin: 14px 0 0; font-size: 0.875rem; }
  .about a { color: var(--fg-1); text-decoration: none; }
  .about a:hover { color: var(--fg-0); text-decoration: underline; }
  form {
    width: min(340px, 90vw);
    align-self: center;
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
    font-size: 28px;
    letter-spacing: 0.02em;
  }
  .mark {
    color: var(--accent);
  }
  .hint {
    margin: 0;
    color: var(--fg-1);
    font-size: 13px;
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
  details {
    font-size: 12px;
    color: var(--fg-1);
  }
  summary {
    cursor: pointer;
    letter-spacing: 0.06em;
    text-transform: uppercase;
  }
  .discrim {
    display: flex;
    gap: 6px;
    align-items: center;
    margin-top: 6px;
  }
  .discrim input {
    width: 70px;
  }
  .discrim button {
    flex: none;
  }
  .loghint {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .loghint code {
    display: block;
    font-size: 12px;
    line-height: 1.5;
    color: var(--fg-1);
    background: var(--bg-2);
    border: 1px solid var(--line);
    border-radius: 6px;
    padding: 7px 9px;
    white-space: normal;
    overflow-wrap: break-word;
  }
  .loghint button {
    align-self: flex-end;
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
    color: var(--fg-0);
    font-size: 13px;
    text-decoration: none;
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
