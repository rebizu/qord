<script lang="ts">
  import type { VoiceSession, VoiceState } from './voice/voiceSession';
  import { chordLabel, type KeybindAction } from '@qord/protocol';

  let {
    session,
    voice,
    keybinds,
    onLeave,
  }: {
    session: VoiceSession;
    voice: VoiceState;
    /** The Chat component's rebind snapshot (chord per action) — the
     * button labels stay honest with the settings screen. */
    keybinds: Record<KeybindAction, string>;
    onLeave: () => void;
  } = $props();

  function toggleMute() {
    const me = voice.participants.find((p) => p.self);
    session.setMuted(!(me?.muted ?? false));
  }

  function toggleDeafen() {
    const me = voice.participants.find((p) => p.self);
    session.setDeafened(!(me?.deafened ?? false));
  }

  // The honest-quality badge must track reality: re-snapshot tile stats at
  // the receiver's report cadence while any tile (or the local preview) is up.
  $effect(() => {
    if (voice.videoTiles.length === 0 && !voice.cameraOn) return;
    const timer = setInterval(() => session.refreshTiles(), 500);
    return () => clearInterval(timer);
  });

  const kb = (n: number): string => `${(n / 1024).toFixed(1)} KiB`;

  /** DTX completion (honest-adaptation_20260923): of all voice windows,
   * the share silence held back — the feature marketed as "keeps video
   * alive at 64 kbps", stated as a number. */
  function suppressionRatio(stats: VoiceState['stats']): string {
    const total = stats.chunksSent + stats.chunksSuppressed;
    return total === 0 ? '0' : ((stats.chunksSuppressed / total) * 100).toFixed(0);
  }

  function mountSelfPreview(node: HTMLDivElement) {
    const el = session.getLocalPreview();
    if (el) {
      el.style.width = '100%';
      node.replaceChildren(el);
      // Playback was requested on the detached element; re-request now that
      // it is in the document (muted → always autoplay-allowed).
      el.play().catch(() => {});
    }
    return { destroy() { /* video element ownership stays with the sender */ } };
  }

  function mountScreenPreview(node: HTMLDivElement) {
    const el = session.getScreenPreview();
    if (el) {
      el.style.width = '100%';
      node.replaceChildren(el);
      el.play().catch(() => {});
    }
    return { destroy() { /* video element ownership stays with the sender */ } };
  }

  function mountPeerCanvas(node: HTMLDivElement, key: string) {
    const canvas = session.getPeerCanvas(key);
    if (canvas) {
      // Runtime-inserted elements never match Svelte's scoped selectors,
      // so sizing must be inline (the <style> block uses :global too).
      canvas.style.width = '100%';
      canvas.style.height = 'auto';
      canvas.style.display = 'block';
      node.replaceChildren(canvas);
      // The session canvas doubles as the render target; binding triggers
      // the subscription (and the keyframe-gated decode) for this peer tile.
      session.bindVideoCanvas(key, canvas);
    }
    return { destroy() { /* canvas ownership stays with the session */ } };
  }

  function toggleCamera() {
    if (voice.cameraOn) void session.cameraOff();
    else void session.cameraOn();
  }

  function toggleScreen() {
    if (voice.screenOn) void session.screenShareOff();
    else void session.screenShareOn();
  }

  // PTT hold has two sources that combine: the in-window key (keydown/
  // keyup, works in any browser) and the shell's global hotkey over the
  // preload bridge (toggle: global key-up is not deliverable). The sender
  // only samples pttHeld in ptt mode; typing in inputs never triggers it.
  let keyHeld = $state(false);
  let shellHeld = $state(false);
  $effect(() => {
    session.setPttHeld(keyHeld || shellHeld);
  });
  $effect(() => {
    const onKey = (down: boolean, event: KeyboardEvent) => {
      if (event.code !== voice.settings.pttKey) return;
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) return;
      if (voice.settings.mode !== 'ptt') return;
      event.preventDefault();
      keyHeld = down;
    };
    const down = (e: KeyboardEvent) => onKey(true, e);
    const up = (e: KeyboardEvent) => onKey(false, e);
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    // Resync with the shell's global toggle state (survives reloads there).
    void window.qord?.pttState?.().then((held) => {
      shellHeld = held;
    });
    const offPtt = window.qord?.onPtt((held) => {
      shellHeld = held;
    });
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      offPtt?.();
      keyHeld = false;
      shellHeld = false;
      session.setPttHeld(false);
    };
  });
</script>

<aside class="voice" data-status={voice.status}>
  <header>
    <h2>voice — general</h2>
    <button type="button" onclick={onLeave}>leave</button>
  </header>

  {#if voice.error}
    <p class="error" role="alert">{voice.error}</p>
  {/if}

  <ul class="participants">
    {#each voice.participants as p (p.name)}
      <li class:speaking={p.speaking} class:muted={p.muted} class:deafened={p.deafened}>
        <span class="ring" aria-hidden="true"></span>
        <span class="name">{p.name}{p.bot ? ' [bot]' : ''}{p.self ? ' (you)' : ''}</span>
        <span class="flags">
          {#if p.muted}🔇{/if}
          {#if p.deafened}🔇🔊{/if}
        </span>
      </li>
    {/each}
  </ul>

  {#if voice.cameraOn}
    <div class="tiles">
      <div class="tile">
        <div class="canvas-anchor" use:mountSelfPreview></div>
        <span class="hud">you · local preview</span>
      </div>
    </div>
  {/if}

  {#if voice.screenOn}
    <div class="tiles">
      <div class="tile screen">
        <div class="canvas-anchor" use:mountScreenPreview></div>
        <span class="hud">🖥 you · screen · 👁 {voice.screenViewers}</span>
      </div>
    </div>
  {/if}

  {#if voice.videoTiles.length > 0}
    <div class="tiles">
      {#each voice.videoTiles as tile (tile.key)}
        <div class="tile" class:screen={tile.kind === 'screen'}>
          <div class="canvas-anchor" use:mountPeerCanvas={tile.key}></div>
          <span class="hud">
            {tile.kind === 'screen' ? '🖥' : '👤'} {tile.name} · rung {tile.rung} · {tile.kbps} kbps · {tile.fps} fps · {tile.lossPercent}% loss
            {#if session.rungBadge(tile.key)}<span class="cause">{session.rungBadge(tile.key)}</span>{/if}
          </span>
          <div class="rungs" role="group" aria-label="rung override for {tile.name}" class:held={voice.survival}>
            <button
              type="button"
              class:active={session.rungMode(tile.key) === 'auto'}
              onclick={() => session.setRungMode(tile.key, 'auto')}
            >auto</button>
            {#if tile.kind === 'screen'}
              <!-- Screen rungs are capture-capped high-scale and half-scale;
                   camera numbers here would be dishonest copy. -->
              <button
                type="button"
                class:active={session.rungMode(tile.key) === 1}
                onclick={() => session.setRungMode(tile.key, 1)}
              >high</button>
              <button
                type="button"
                class:active={session.rungMode(tile.key) === 2}
                onclick={() => session.setRungMode(tile.key, 2)}
              >low</button>
            {:else}
              <button
                type="button"
                class:active={session.rungMode(tile.key) === 1}
                onclick={() => session.setRungMode(tile.key, 1)}
              >native</button>
              <button
                type="button"
                class:active={session.rungMode(tile.key) === 2}
                onclick={() => session.setRungMode(tile.key, 2)}
              >160×120</button>
              <!-- Rung 3 only exists when the publisher ladders (640×480
                   capture); a pin without a sid holds harmlessly. -->
              <button
                type="button"
                class:active={session.rungMode(tile.key) === 3}
                onclick={() => session.setRungMode(tile.key, 3)}
              >640×480</button>
            {/if}
          </div>
        </div>
      {/each}
    </div>
  {/if}

  <div class="controls">
    <button type="button" onclick={toggleCamera}>
      {voice.cameraOn ? 'camera off' : 'camera on'}
    </button>
    <button type="button" onclick={toggleScreen}>
      {voice.screenOn ? 'stop sharing' : 'share screen'}
      <span class="kbd">sharer only</span>
    </button>
    <button type="button" onclick={toggleMute}>
      {voice.participants.find((p) => p.self)?.muted ? 'unmute' : 'mute'}
      <span class="kbd">{chordLabel(keybinds.mute)}</span>
    </button>
    <button type="button" onclick={toggleDeafen}>
      {voice.participants.find((p) => p.self)?.deafened ? 'undeafen' : 'deafen'}
      <span class="kbd">{chordLabel(keybinds.deafen)}</span>
    </button>
    <button
      type="button"
      class="survival"
      class:active={voice.survival}
      aria-pressed={voice.survival}
      onclick={() => session.setSurvival(!voice.survival)}
    >
      survival mode {voice.survival ? 'on' : ''}
      <span class="kbd">{chordLabel(keybinds.survival)}</span>
    </button>
  </div>
  {#if voice.survival}
    <p class="survival-tag">keeps video alive at 64 kbps where other apps freeze</p>
  {/if}

  <details class="machinery">
    <summary>settings & machinery</summary>

    <label class="row">
      <input
        type="checkbox"
        checked={voice.settings.dtx}
        onchange={(e) => session.updateSettings({ dtx: e.currentTarget.checked })}
      />
      don't transmit silence (DTX)
    </label>

    <label class="row">
      mode
      <select
        value={voice.settings.mode}
        onchange={(e) => session.updateSettings({ mode: e.currentTarget.value as 'vad' | 'ptt' })}
      >
        <option value="vad">voice activity</option>
        <option value="ptt">push-to-talk (hold {voice.settings.pttKey}{window.qord ? ' · global Ctrl+Shift+Space' : ''})</option>
      </select>
    </label>

    <label class="row">
      loss sim
      <input
        type="range"
        min="0"
        max="60"
        value={voice.settings.lossRate * 100}
        oninput={(e) => session.updateSettings({ lossRate: e.currentTarget.valueAsNumber / 100 })}
      />
      {Math.round(voice.settings.lossRate * 100)}%
    </label>

    <dl class="counters">
      <dt>suppressed silence</dt>
      <dd>{kb(voice.stats.suppressedBytes)} ({voice.stats.chunksSuppressed} chunks)</dd>
      <dt>chunks sent</dt>
      <dd>{voice.stats.chunksSent}</dd>
      <dt>chunks suppressed</dt>
      <dd>{voice.stats.chunksSuppressed}</dd>
      <dt>silence kept off the wire</dt>
      <dd>{suppressionRatio(voice.stats)}%</dd>
      <dt>packets dropped (loss sim)</dt>
      <dd>{voice.stats.packetsDroppedByLoss}</dd>
      <dt>packets received</dt>
      <dd>{voice.stats.packetsReceived}</dd>
      {#if voice.cameraOn}
        <dt>video capture</dt>
        <dd>{voice.videoStats.capture || '—'}</dd>
        <dt>video frames encoded</dt>
        <dd>{voice.videoStats.framesEncoded}</dd>
        <dt>video encode (last frame, full ladder)</dt>
        <dd>{voice.videoStats.lastEncodeMs} ms</dd>
      {/if}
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
  .tiles {
    display: flex;
    gap: 8px;
    flex-wrap: wrap;
  }
  .tile {
    position: relative;
    width: 160px;
    border: 1px solid var(--line);
    border-radius: 6px;
    overflow: hidden;
    background: var(--bg-2);
  }
  .tile.screen {
    width: 320px;
  }
  /* Canvas + video are inserted at runtime (replaceChildren) — scoped
   * selectors can't match them, hence :global. */
  .tile :global(canvas),
  .tile :global(video) {
    display: block;
    width: 100%;
    height: auto;
  }
  .survival {
    border-color: var(--fg-1);
  }
  .survival.active {
    border-color: var(--danger);
    color: var(--danger);
    font-weight: 600;
  }
  .survival-tag {
    margin: 4px 0 0;
    font-size: 11px;
    color: var(--danger);
  }
  .rungs.held {
    opacity: 0.45;
    pointer-events: none;
  }
  .tile .hud {
    position: absolute;
    left: 4px;
    bottom: 4px;
    font-size: 10px;
    color: var(--fg-0);
    background: rgba(10, 12, 15, 0.72);
    border-radius: 4px;
    padding: 2px 5px;
  }
  .tile .cause {
    color: var(--accent);
    margin-left: 6px;
    font-weight: 600;
  }
  .rungs {
    position: absolute;
    top: 4px;
    right: 4px;
    display: flex;
    gap: 2px;
  }
  .rungs button {
    font-size: 9px;
    padding: 2px 5px;
    background: rgba(10, 12, 15, 0.72);
    color: var(--fg-1);
    border: 1px solid transparent;
    border-radius: 4px;
    cursor: pointer;
  }
  .rungs button.active {
    color: var(--accent);
    border-color: var(--accent);
  }
</style>
