<script lang="ts">
  import type { VoiceSession, VoiceState } from './voice/voiceSession';

  let {
    session,
    state,
    onLeave,
  }: {
    session: VoiceSession;
    state: VoiceState;
    onLeave: () => void;
  } = $props();

  function toggleMute() {
    const me = state.participants.find((p) => p.self);
    session.setMuted(!(me?.muted ?? false));
  }

  function toggleDeafen() {
    const me = state.participants.find((p) => p.self);
    session.setDeafened(!(me?.deafened ?? false));
  }

  const kb = (n: number): string => `${(n / 1024).toFixed(1)} KiB`;
</script>

<aside class="voice" data-status={state.status}>
  <header>
    <h2>voice — general</h2>
    <button type="button" onclick={onLeave}>leave</button>
  </header>

  {#if state.status === 'error'}
    <p class="error" role="alert">{state.error}</p>
  {/if}

  <ul class="participants">
    {#each state.participants as p (p.name)}
      <li class:speaking={p.speaking} class:muted={p.muted} class:deafened={p.deafened}>
        <span class="ring" aria-hidden="true"></span>
        <span class="name">{p.name}{p.self ? ' (you)' : ''}</span>
        <span class="flags">
          {#if p.muted}🔇{/if}
          {#if p.deafened}🔇🔊{/if}
        </span>
      </li>
    {/each}
  </ul>

  <div class="controls">
    <button type="button" onclick={toggleMute}>
      {state.participants.find((p) => p.self)?.muted ? 'unmute' : 'mute'}
      <span class="kbd">Ctrl+Shift+M</span>
    </button>
    <button type="button" onclick={toggleDeafen}>
      {state.participants.find((p) => p.self)?.deafened ? 'undeafen' : 'deafen'}
      <span class="kbd">Ctrl+Shift+D</span>
    </button>
  </div>

  <details class="machinery">
    <summary>settings & machinery</summary>

    <label class="row">
      <input
        type="checkbox"
        checked={state.settings.dtx}
        onchange={(e) => session.updateSettings({ dtx: e.currentTarget.checked })}
      />
      don't transmit silence (DTX)
    </label>

    <label class="row">
      mode
      <select
        value={state.settings.mode}
        onchange={(e) => session.updateSettings({ mode: e.currentTarget.value as 'vad' | 'ptt' })}
      >
        <option value="vad">voice activity</option>
        <option value="ptt">push-to-talk (hold {state.settings.pttKey})</option>
      </select>
    </label>

    <label class="row">
      loss sim
      <input
        type="range"
        min="0"
        max="60"
        value={state.settings.lossRate * 100}
        oninput={(e) => session.updateSettings({ lossRate: e.currentTarget.valueAsNumber / 100 })}
      />
      {Math.round(state.settings.lossRate * 100)}%
    </label>

    <dl class="counters">
      <dt>suppressed silence</dt>
      <dd>{kb(state.stats.suppressedBytes)} ({state.stats.chunksSuppressed} chunks)</dd>
      <dt>chunks sent</dt>
      <dd>{state.stats.chunksSent}</dd>
      <dt>chunks suppressed</dt>
      <dd>{state.stats.chunksSuppressed}</dd>
      <dt>packets dropped (loss sim)</dt>
      <dd>{state.stats.packetsDroppedByLoss}</dd>
      <dt>packets received</dt>
      <dd>{state.stats.packetsReceived}</dd>
    </dl>
  </details>
</aside>

<style>
  .voice {
    background: var(--bg-1);
    border: 1px solid var(--line);
    border-radius: 10px;
    padding: 14px;
    display: flex;
    flex-direction: column;
    gap: 12px;
    min-width: 0;
  }
  header {
    display: flex;
    justify-content: space-between;
    align-items: center;
  }
  h2 {
    margin: 0;
    font-size: 14px;
  }
  .error {
    color: var(--danger);
    font-size: 13px;
    margin: 0;
  }
  .participants {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .participants li {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 13px;
  }
  .ring {
    width: 9px;
    height: 9px;
    border-radius: 50%;
    border: 2px solid var(--fg-2);
  }
  li.speaking .ring {
    border-color: var(--accent);
    background: var(--accent);
  }
  li.muted .name,
  li.deafened .name {
    color: var(--fg-2);
  }
  .flags {
    margin-left: auto;
    font-size: 11px;
  }
  .controls {
    display: flex;
    gap: 8px;
  }
  .controls button {
    flex: 1;
    font-size: 13px;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 2px;
  }
  .kbd {
    font-size: 10px;
    color: var(--fg-2);
  }
  .machinery summary {
    cursor: pointer;
    font-size: 12px;
    color: var(--fg-1);
  }
  .row {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 12px;
    margin-top: 8px;
    color: var(--fg-1);
  }
  .row input[type='range'] {
    flex: 1;
  }
  .counters {
    display: grid;
    grid-template-columns: auto 1fr;
    gap: 2px 12px;
    font-size: 12px;
    margin: 10px 0 0;
  }
  .counters dt {
    color: var(--fg-2);
  }
  .counters dd {
    margin: 0;
    color: var(--fg-0);
  }
</style>
