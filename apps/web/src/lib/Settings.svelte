<script lang="ts">
  /**
   * Settings (settings-screen_20261005): one calm surface for the controls
   * that used to live scattered — devices, keybinds, network, about. Esc
   * closes (Chat owns the global Esc; a rebind capture stops propagation
   * so Esc cancels the capture instead). All reads/writes ride the active
   * origin's scoped store (federation rule).
   */
  import {
    fetchManifest,
    chordFromEvent,
    chordLabel,
    DEFAULT_KEYBINDS,
    type Identity,
    type KeybindAction,
    type KeybindStore,
    KEYBIND_ACTIONS,
    parseManifest,
  } from '@qord/protocol';
  import type { VoiceSession, VoiceState } from './voice/voiceSession';
  import { trapFocus } from './focus';
  import {
    devicePref,
    setDevicePref,
    setDefaultRungPref,
    defaultRungPref,
    type DefaultRungPref,
    captureModePref,
    setCaptureModePref,
    type CaptureModePref,
    type DeviceKind,
  } from './prefs';

  let {
    voice,
    session,
    identity,
    origin,
    keybinds,
    bellOn,
    onToggleBell,
    onLogout,
    onLeave,
    onClose,
    onRebind,
  }: {
    voice: VoiceState;
    session: VoiceSession;
    identity: Identity | null;
    origin: string;
    keybinds: KeybindStore;
    /** The notification toggle's live state — ONE store key, two surfaces
     * (the header bell renders the same flag; survival precedent). */
    bellOn: boolean;
    onToggleBell: () => void;
    onLogout: () => void;
    onLeave: () => void;
    onClose: () => void;
    /** Tells Chat a chord changed (its handler snapshot refreshes). */
    onRebind: () => void;
  } = $props();

  // --- Keybinds ------------------------------------------------------------
  let binds = $state(keybinds.all());
  let capturing = $state<KeybindAction | null>(null);
  let bindError = $state('');

  const ACTION_LABELS: Record<KeybindAction, string> = {
    mute: 'mute',
    deafen: 'deafen',
    survival: 'toggle survival mode',
  };

  function startCapture(action: KeybindAction) {
    capturing = action;
    bindError = '';
  }

  function cancelCapture() {
    capturing = null;
    bindError = '';
  }

  function resetBind(action: KeybindAction) {
    keybinds.reset(action);
    binds = keybinds.all();
    cancelCapture();
    onRebind();
  }

  /** Capture-phase listener: runs before Chat's bubble handler, so a
   * captured key never toggles anything behind the modal. */
  function captureKey(event: KeyboardEvent) {
    if (capturing === null) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.key === 'Escape') {
      cancelCapture();
      return;
    }
    const chord = chordFromEvent(event);
    if (chord === null) return; // bare modifier — keep waiting for the combo
    const action = capturing;
    const res = keybinds.set(action, chord);
    if (res.ok) {
      capturing = null;
      bindError = '';
    } else {
      bindError = res.error; // flagged, never silently accepted
    }
    binds = keybinds.all();
    onRebind();
  }

  // --- Devices -------------------------------------------------------------
  let mics = $state<MediaDeviceInfo[]>([]);
  let cams = $state<MediaDeviceInfo[]>([]);
  let outputs = $state<MediaDeviceInfo[]>([]);

  async function refreshDevices() {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    const list = await navigator.mediaDevices.enumerateDevices();
    mics = list.filter((d) => d.kind === 'audioinput');
    cams = list.filter((d) => d.kind === 'videoinput');
    outputs = list.filter((d) => d.kind === 'audiooutput');
  }

  $effect(() => {
    void refreshDevices();
    const onChange = () => void refreshDevices();
    navigator.mediaDevices?.addEventListener?.('devicechange', onChange);
    return () => navigator.mediaDevices?.removeEventListener?.('devicechange', onChange);
  });

  function label(d: MediaDeviceInfo, index: number): string {
    return d.label.length > 0 ? d.label : `${d.kind} ${index + 1}`; // labels need mic permission
  }

  function pickDevice(kind: DeviceKind, id: string) {
    setDevicePref(kind, id);
    if (kind === 'output') session.setOutputDevice(id); // live; mic/camera at next open
  }

  // --- Network -------------------------------------------------------------
  const rungOptions: { value: DefaultRungPref; label: string }[] = [
    { value: 'auto', label: 'auto (adapt to loss)' },
    { value: 'high', label: '640×480' },
    { value: 'native', label: 'native' },
    { value: 'low', label: '160×120' },
  ];
  let defaultRung = $state<DefaultRungPref>(defaultRungPref());

  function pickRung(v: DefaultRungPref) {
    defaultRung = v;
    setDefaultRungPref(v);
    session.setDefaultRung(
      v === 'native' ? 1 : v === 'low' ? 2 : v === 'high' ? 3 : 'auto',
    );
  }

  // --- Video capture (wasm-encoder_20261008) ------------------------------
  const captureOptions: { value: CaptureModePref; label: string }[] = [
    { value: '240p15', label: '320×240 @ 15 fps (default)' },
    { value: '240p30', label: '320×240 @ 30 fps' },
    { value: '480p15', label: '640×480 @ 15 fps' },
    { value: 'adaptive', label: 'adaptive (by encode time)' },
  ];
  let capture = $state<CaptureModePref>(captureModePref());

  function pickCapture(v: CaptureModePref) {
    capture = v;
    session.setCaptureMode(v);
  }

  // --- About ---------------------------------------------------------------
  let manifest = $state<ReturnType<typeof parseManifest>>(null);
  $effect(() => {
    void (async () => {
      try {
        manifest = await fetchManifest(fetch, origin);
      } catch {
        manifest = null;
      }
    })();
  });

  function onKeydown(event: KeyboardEvent) {
    if (event.key === 'Escape' && capturing === null) onClose();
  }
</script>

<svelte:window onkeydown={onKeydown} onkeydowncapture={captureKey} />

<div class="backdrop" role="presentation" onclick={onClose}>
  <div
    class="settings"
    role="dialog"
    aria-modal="true"
    aria-label="settings"
    use:trapFocus
    onclick={(e) => e.stopPropagation()}
  >
    <header>
      <h2>settings</h2>
      <button type="button" class="close" onclick={onClose} title="close (Esc)">✕</button>
    </header>

    <section>
      <h3>voice &amp; video</h3>
      <label class="row">
        <span>microphone</span>
        <select
          value={devicePref('mic') ?? ''}
          onchange={(e) => pickDevice('mic', e.currentTarget.value)}
        >
          <option value="">default</option>
          {#each mics as d, i (d.deviceId)}
            <option value={d.deviceId}>{label(d, i)}</option>
          {/each}
        </select>
      </label>
      <label class="row">
        <span>camera</span>
        <select
          value={devicePref('camera') ?? ''}
          onchange={(e) => pickDevice('camera', e.currentTarget.value)}
        >
          <option value="">default</option>
          {#each cams as d, i (d.deviceId)}
            <option value={d.deviceId}>{label(d, i)}</option>
          {/each}
        </select>
      </label>
      <label class="row">
        <span>output</span>
        <select
          value={devicePref('output') ?? ''}
          onchange={(e) => pickDevice('output', e.currentTarget.value)}
        >
          <option value="">default</option>
          {#each outputs as d, i (d.deviceId)}
            <option value={d.deviceId}>{label(d, i)}</option>
          {/each}
        </select>
      </label>
      <p class="hint">mic + camera apply at the next voice join / camera start; output applies live.</p>
      <label class="row">
        <span>input mode</span>
        <select
          value={voice.settings.mode}
          onchange={(e) => session.updateSettings({ mode: e.currentTarget.value as 'vad' | 'ptt' })}
        >
          <option value="vad">voice activity</option>
          <option value="ptt">push-to-talk (hold {voice.settings.pttKey})</option>
        </select>
      </label>
      <p class="hint">
        the global push-to-talk hotkey works only in the desktop app — the browser listens
        inside this window.
      </p>
      <p class="hint">
        silence/DTX stats and the dev loss slider live where the machinery is — the voice
        panel's "settings &amp; machinery" drawer.
      </p>
    </section>

    <section>
      <h3>keybinds</h3>
      {#each KEYBIND_ACTIONS as action (action)}
        <div class="row bind-row">
          <span>{ACTION_LABELS[action]}</span>
          {#if capturing === action}
            <span class="chord capturing">press keys… (Esc cancels)</span>
          {:else}
            <span class="chord">{chordLabel(binds[action])}</span>
          {/if}
          <button type="button" class="mini" onclick={() => startCapture(action)}>rebind</button>
          <button
            type="button"
            class="mini"
            disabled={binds[action] === DEFAULT_KEYBINDS[action]}
            onclick={() => resetBind(action)}
          >reset</button>
        </div>
      {/each}
      {#if bindError}
        <p class="error" role="alert">{bindError}</p>
      {/if}
      <p class="hint">chords are stored per server (they live in this server's profile).</p>
    </section>

    <section>
      <h3>notifications</h3>
      <div class="row">
        <span>mention pings while hidden</span>
        <button
          type="button"
          class="mini toggle"
          class:active={bellOn}
          aria-pressed={bellOn}
          onclick={onToggleBell}
        >{bellOn ? 'on' : 'off'}</button>
      </div>
      <p class="hint">the same switch as the 🔔 in the header — hidden windows get a desktop notification when someone mentions you.</p>
    </section>

    <section>
      <h3>network</h3>
      <div class="row survival-row">
        <span>survival mode</span>
        <button
          type="button"
          class="mini toggle"
          class:active={voice.survival}
          aria-pressed={voice.survival}
          onclick={() => session.setSurvival(!voice.survival)}
        >{voice.survival ? 'on' : 'off'}</button>
      </div>
      <p class="hint">keeps video alive at 64 kbps where other apps freeze — the same switch as the voice panel.</p>
      <label class="row">
        <span>default rung for new tiles</span>
        <select value={defaultRung} onchange={(e) => pickRung(e.currentTarget.value as DefaultRungPref)}>
          {#each rungOptions as opt (opt.value)}
            <option value={opt.value}>{opt.label}</option>
          {/each}
        </select>
      </label>
      <p class="hint">applies to tiles that appear after the change; per-tile picks still win.</p>
      <label class="row">
        <span>camera capture</span>
        <select value={capture} onchange={(e) => pickCapture(e.currentTarget.value as CaptureModePref)}>
          {#each captureOptions as opt (opt.value)}
            <option value={opt.value}>{opt.label}</option>
          {/each}
        </select>
      </label>
      <p class="hint">needs the WASM encoder (every modern browser); without it the camera stays at 320×240 @ 15. 'adaptive' picks by measured encode time — the voice panel badge says what is really running. Changing it restarts the camera.</p>
    </section>

    <section>
      <h3>about</h3>
      <dl class="about">
        <dt>server</dt>
        <dd>{manifest?.name ?? 'qord'} <span class="dim">— {origin}</span></dd>
        {#if manifest?.description}
          <dt>description</dt>
          <dd class="dim">{manifest.description}</dd>
        {/if}
        <dt>you</dt>
        <dd>{identity ? `${identity.name}#${identity.discrim}` : 'guest (anonymous)'} <span class="dim">— client {__QORD_VERSION__}</span></dd>
      </dl>
      <p class="hint">dark is the only theme — it is the product, not a setting.</p>
      <div class="row buttons">
        <button type="button" class="mini" onclick={onLeave}>leave server</button>
        {#if identity}
          <button type="button" class="mini danger" onclick={onLogout}>log out</button>
        {/if}
      </div>
    </section>
  </div>
</div>

<style>
  .backdrop {
    position: fixed;
    inset: 0;
    background: rgba(4, 6, 8, 0.6);
    display: grid;
    place-items: center;
    z-index: 60;
  }
  .settings {
    background: var(--bg-1);
    border: 1px solid var(--line);
    border-radius: 10px;
    width: min(560px, calc(100vw - 32px));
    max-height: calc(100vh - 64px);
    overflow-y: auto;
    padding: 14px 16px 18px;
  }
  header {
    display: flex;
    justify-content: space-between;
    align-items: center;
  }
  h2 {
    margin: 0;
    font-size: 15px;
  }
  .close {
    background: none;
    border: none;
    color: var(--fg-2);
    cursor: pointer;
    font-size: 14px;
  }
  section {
    border-top: 1px solid var(--line);
    margin-top: 12px;
    padding-top: 8px;
  }
  h3 {
    margin: 0 0 6px;
    font-size: 11px;
    text-transform: uppercase;
    letter-spacing: 0.07em;
    opacity: 0.55;
    font-weight: 600;
  }
  .row {
    display: flex;
    align-items: center;
    gap: 10px;
    font-size: 13px;
    margin: 6px 0;
  }
  .row > span:first-child {
    width: 170px;
    flex: none;
    color: var(--fg-1);
  }
  select {
    flex: 1;
    min-width: 0;
    background: var(--bg-2);
    border: 1px solid var(--line);
    border-radius: 5px;
    color: var(--fg-0);
    padding: 3px 6px;
    font-size: 12px;
  }
  .hint {
    margin: 2px 0 8px;
    font-size: 11px;
    color: var(--fg-2);
  }
  .bind-row .chord {
    font-family: var(--font-mono, ui-monospace, monospace);
    background: var(--bg-2);
    border: 1px solid var(--line);
    border-radius: 5px;
    padding: 2px 8px;
    font-size: 12px;
  }
  .bind-row .chord.capturing {
    color: var(--accent);
    border-color: var(--accent);
  }
  .mini {
    background: var(--bg-2);
    border: 1px solid var(--line);
    border-radius: 5px;
    color: var(--fg-1);
    font-size: 11px;
    padding: 2px 8px;
    cursor: pointer;
  }
  .mini:hover:not(:disabled) {
    border-color: var(--fg-2);
    color: var(--fg-0);
  }
  .mini:disabled {
    opacity: 0.45;
    cursor: default;
  }
  .mini.danger {
    color: var(--danger);
    border-color: var(--danger);
  }
  .mini.toggle.active {
    color: var(--danger);
    border-color: var(--danger);
    font-weight: 600;
  }
  .error {
    margin: 4px 0 0;
    color: var(--danger);
    font-size: 12px;
  }
  .about {
    display: grid;
    grid-template-columns: auto 1fr;
    gap: 3px 12px;
    margin: 4px 0 8px;
    font-size: 13px;
  }
  .about dt {
    color: var(--fg-2);
  }
  .about dd {
    margin: 0;
  }
  .dim {
    color: var(--fg-2);
    font-size: 12px;
  }
  .buttons {
    gap: 8px;
  }
</style>
