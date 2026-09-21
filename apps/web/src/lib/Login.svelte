<script lang="ts">
  import { SfuConnection } from '@qord/protocol';

  let {
    onStart,
  }: {
    onStart: (connection: SfuConnection, name: string, room: string) => void;
  } = $props();

  let name = $state(localStorage.getItem('qord.name') ?? '');
  let token = $state(localStorage.getItem('qord.token') ?? '');
  let room = $state(localStorage.getItem('qord.room') ?? 'general');
  let error = $state('');
  let connecting = $state(false);

  async function join(event: SubmitEvent) {
    event.preventDefault();
    if (!name.trim() || !token.trim()) {
      error = 'name and token are required';
      return;
    }
    connecting = true;
    error = '';
    // ws(s):// same origin; Vite dev proxies /ws to the SFU.
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const url = `${proto}://${location.host}/ws`;
    const connection = new SfuConnection({
      url,
      room: room.trim() || 'general',
      name: name.trim(),
      token: token.trim(),
    });
    try {
      await connection.connect();
      localStorage.setItem('qord.name', name.trim());
      localStorage.setItem('qord.token', token.trim());
      localStorage.setItem('qord.room', room.trim() || 'general');
      onStart(connection, name.trim(), room.trim() || 'general');
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    } finally {
      connecting = false;
    }
  }
</script>

<div class="login">
  <form onsubmit={join}>
    <h1><span class="mark">qord</span></h1>
    <p class="hint">paste your invite token to enter</p>

    <label>
      display name
      <input bind:value={name} placeholder="alice" maxlength="32" />
    </label>

    <label>
      invite token
      <input bind:value={token} placeholder="tok_…" spellcheck="false" />
    </label>

    <label>
      room
      <input bind:value={room} placeholder="general" spellcheck="false" />
    </label>

    {#if error}
      <p class="error" role="alert">{error}</p>
    {/if}

    <button class="primary" type="submit" disabled={connecting}>
      {connecting ? 'connecting…' : 'join'}
    </button>
  </form>
</div>

<style>
  .login {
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
  .error {
    margin: 0;
    color: var(--danger);
    font-size: 13px;
  }
</style>
