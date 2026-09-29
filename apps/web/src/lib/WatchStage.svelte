<script lang="ts">
  // Watch stage (watch-together_20260924): synchronized playback of a room
  // recording, presenter-locked with handover. The stage sits above chat;
  // control lines ride the room (WATCH/WATCH_TS/WATCH_STOP/WATCH_TAKE),
  // video bytes stream member-gated over the HTTP range endpoint. Followers
  // follow the presenter through watchSync drift correction; late joiners
  // see the live position and load bytes only on click.
  import {
    HttpRangeDataSource,
    watchSync,
    type SfuConnection,
    type Identity,
    type WatchRelayState,
  } from '@qord/protocol';
  import { QovStreamingDecoder, QoaDecoder, QOV_CHUNK_AUDIO } from '@qord/qov';
  import { activeSessionToken } from './servers';

  /** QOV audio codec flags (spec §5.3): 0 native QOA, 1 Opus passthrough. */
  const AUDIO_FLAG_OPUS = 0x01;

  let {
    connection,
    identity,
    watch,
    onLeave,
  }: {
    connection: SfuConnection;
    identity: Identity | null;
    watch: WatchRelayState | null;
    onLeave: () => void;
  } = $props();

  let loaded = $state(false);
  let loadError = $state('');
  let durationMs = $state(0);
  let cursorMs = $state(0);
  let playing = $state(false);
  let canvas: HTMLCanvasElement | undefined = $state();
  let decoder: QovStreamingDecoder | null = null;
  let frameStamps: number[] = []; // µs timestamp per frame index
  let ticker: ReturnType<typeof setInterval> | null = null;
  let lastPainted = -1;
  let lastHeartbeat = -1e9;
  let loadedRec = -1;

  // Mixed-file audio (mixed-recordings_20260925): the plan holds every
  // AUDIO chunk (both codecs) with its file timestamp; while playing, the
  // follow ticker fires entries the playhead crossed into WebAudio. Pause,
  // seek, and drift snaps drop everything scheduled and re-arm the cursor.
  interface WatchAudioChunk {
    tsUs: number;
    flags: number;
    data: Uint8Array;
  }
  let audioPlan: WatchAudioChunk[] = [];
  let audioIdx = 0;
  let audioCursorMs = 0;
  let audioCtx: AudioContext | null = null;
  let audioScheduled: AudioBufferSourceNode[] = [];
  let watchOpus: AudioDecoder | null = null;
  let watchQoa: QoaDecoder | null = null;

  async function buildWatchAudioPlan(source: HttpRangeDataSource): Promise<void> {
    audioPlan = [];
    const stats = decoder?.getFileStats();
    const header = decoder?.getHeader();
    if (!stats || !header || header.audioChannels <= 0) return;
    for (const chunk of stats.chunks) {
      if (chunk.type !== QOV_CHUNK_AUDIO) continue;
      try {
        const head = await source.read(chunk.offset, 10);
        const payload = await source.read(chunk.offset + 10, chunk.size - 10);
        if (!head || head.length < 10 || !payload) continue;
        audioPlan.push({ tsUs: chunk.timestamp, flags: head[1] ?? 0, data: new Uint8Array(payload) });
      } catch {
        // unreadable chunk — skip honestly
      }
    }
  }

  function dropScheduledAudio(): void {
    for (const node of audioScheduled.splice(0)) {
      try {
        node.stop();
      } catch {
        // already finished
      }
    }
  }

  function resetAudioAt(ms: number): void {
    dropScheduledAudio();
    audioCursorMs = ms;
    audioIdx = audioPlan.findIndex((e) => e.tsUs / 1000 >= ms);
    if (audioIdx < 0) audioIdx = audioPlan.length;
  }

  /** Fires plan entries in (audioCursorMs, cursorMs] — the sink decodes
   * QOA inline; Opus rides WebCodecs when present. */
  function fireAudio(ms: number): void {
    if (audioPlan.length === 0) return;
    if (ms < audioCursorMs) {
      resetAudioAt(ms); // seek/drift snap backwards
      return;
    }
    if (audioCtx === null) audioCtx = new AudioContext();
    void audioCtx.resume();
    let fired = false;
    while (audioIdx < audioPlan.length && audioPlan[audioIdx]!.tsUs / 1000 <= ms) {
      const entry = audioPlan[audioIdx]!;
      audioIdx++;
      fired = true;
      // Schedule against the chunk's own timestamp: several chunks can
      // cross in one 250 ms ticker window, and starting them all "now"
      // overlaps them into garble (review fix).
      const dueSec = entry.tsUs / 1e6;
      const schedule = (samples: Float32Array<ArrayBuffer>, rate: number): void => {
        const buffer = audioCtx!.createBuffer(1, samples.length, rate);
        buffer.copyToChannel(samples, 0);
        const node = audioCtx!.createBufferSource();
        node.buffer = buffer;
        node.connect(audioCtx!.destination);
        node.start(audioCtx!.currentTime + Math.max(0.01, dueSec - ms / 1000));
        audioScheduled.push(node);
      };
      if (entry.flags === AUDIO_FLAG_OPUS) {
        if (typeof AudioDecoder === 'undefined') continue;
        watchOpus ??= new AudioDecoder({
          output: (audio) => {
            const copy = new Float32Array(audio.numberOfFrames) as Float32Array<ArrayBuffer>;
            audio.copyTo(copy, { planeIndex: 0, format: 'f32-planar' });
            schedule(copy, audio.sampleRate);
            audio.close();
          },
          error: () => {},
        });
        if (watchOpus.state === 'unconfigured') {
          watchOpus.configure({ codec: 'opus', sampleRate: 48000, numberOfChannels: 1 });
        }
        try {
          watchOpus.decode(new EncodedAudioChunk({ type: 'key', timestamp: entry.tsUs, data: entry.data }));
        } catch {
          // undecodable — skip honestly
        }
        continue;
      }
      watchQoa ??= new QoaDecoder();
      const frame = watchQoa.decodeFrame(entry.data);
      if (frame && frame.samples.length > 0) {
        schedule(
          new Float32Array(frame.samples) as Float32Array<ArrayBuffer>,
          frame.header.samplerate || 16_000,
        );
      }
    }
    if (fired || ms - audioCursorMs > 500) audioCursorMs = ms;
  }

  function stopAllAudio(): void {
    dropScheduledAudio();
    resetAudioAt(cursorMs);
  }

  const isPresenter = $derived(
    identity !== null && watch !== null && watch.by === `${identity.name}#${identity.discrim}`,
  );

  function fmtMs(ms: number): string {
    const s = Math.floor(ms / 1000);
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  }

  async function load(): Promise<void> {
    if (!watch || loaded) return;
    loadedRec = watch.rec;
    loadError = '';
    const token = activeSessionToken() ?? '';
    const source = new HttpRangeDataSource({ url: `/recordings/${watch.rec}?token=${token}` });
    if (!(await source.init())) {
      loadError = 'recording unavailable';
      return;
    }
    decoder = new QovStreamingDecoder(source);
    await decoder.parseHeader();
    await decoder.buildIndex(false);
    const stats = decoder.getFileStats();
    frameStamps = (stats?.chunks ?? [])
      .filter((c) => c.type === 1 || c.type === 2 || c.type === 3)
      .map((c) => c.timestamp);
    durationMs = Math.round((stats?.duration ?? 0) / 1000);
    await buildWatchAudioPlan(source);
    loaded = true;
    cursorMs = watchSync.expected(watch, Date.now());
    await paintAt(cursorMs);
  }

  async function paintAt(ms: number): Promise<void> {
    if (!decoder || !canvas) return;
    // Frame walk: the last frame whose timestamp (µs) is at/below the cursor.
    let index = lastPainted < 0 ? 0 : lastPainted;
    while (index + 1 < frameStamps.length && frameStamps[index + 1] <= ms * 1000) index++;
    while (index > 0 && frameStamps[index] > ms * 1000) index--;
    if (index === lastPainted) return;
    lastPainted = index;
    const frame = await decoder.decodeFrame(index);
    const header = decoder.getHeader();
    if (!frame || !header) return;
    if (canvas.width !== header.width) canvas.width = header.width;
    if (canvas.height !== header.height) canvas.height = header.height;
    canvas.getContext('2d')!.putImageData(new ImageData(frame.pixels, header.width, header.height), 0, 0);
  }

  function stopTicker(): void {
    if (ticker !== null) {
      clearInterval(ticker);
      ticker = null;
    }
  }

  /** Follower ticker: extrapolate from the last relay, snap on drift. */
  function startFollow(): void {
    stopTicker();
    if (!watch?.playing) return;
    ticker = setInterval(() => {
      if (!watch) return;
      cursorMs = watchSync.expected(watch, Date.now());
      if (cursorMs > durationMs) cursorMs = durationMs;
      void paintAt(cursorMs);
      if (playing) fireAudio(cursorMs);
    }, 250);
  }

  /** React to every room WATCH relay (including our own echoes). */
  $effect(() => {
    if (!watch) return;
    // A fresh session for a different recording invalidates a loaded player.
    if (loaded && loadedRec !== watch.rec) {
      stopTicker();
      loaded = false;
      loadedRec = -1;
      decoder = null;
      lastPainted = -1;
      playing = false;
      stopAllAudio();
      audioPlan = [];
    }
    if (!loaded) {
      cursorMs = watchSync.expected(watch, Date.now());
      return;
    }
    const expected = watchSync.expected(watch, Date.now());
    const drifted = Math.abs(cursorMs - expected) > 1500;
    if (watch.playing) {
      if (drifted) cursorMs = expected;
      startFollow();
      playing = true;
    } else {
      stopTicker();
      if (watchSync.needsCorrection({ local: cursorMs, relayed: watch.posMs, playing: false }, 1500)) {
        cursorMs = watch.posMs;
      }
      playing = false;
      stopAllAudio();
      void paintAt(cursorMs);
    }
  });

  function localPlay(): void {
    if (!isPresenter) return;
    playing = true;
    startFollow();
    connection.send(Verbs.watchTs(Math.round(cursorMs), true));
    lastHeartbeat = Date.now();
  }

  function localPause(): void {
    if (!isPresenter) return;
    playing = false;
    stopTicker();
    connection.send(Verbs.watchTs(Math.round(cursorMs), false));
  }

  function localSeek(event: Event): void {
    if (!isPresenter) return;
    cursorMs = Number((event.target as HTMLInputElement).value);
    lastPainted = -1;
    stopAllAudio();
    void paintAt(cursorMs);
    connection.send(Verbs.watchTs(Math.round(cursorMs), playing));
  }

  // Presenter heartbeat: re-announce position at most every 5s while
  // playing. Lives in an effect so the interval is cleared on unmount —
  // a ghost interval would keep announcing after the stage is gone.
  $effect(() => {
    const timer = setInterval(() => {
      if (playing && isPresenter && watch && watchSync.heartbeatDue(Date.now(), lastHeartbeat)) {
        connection.send(Verbs.watchTs(Math.round(cursorMs), true));
        lastHeartbeat = Date.now();
      }
    }, 1000);
    return () => clearInterval(timer);
  });

  function leave(): void {
    if (isPresenter && watch) connection.send(Verbs.watchStop());
    onLeave();
  }

  function handover(event: Event): void {
    const name = (event.target as HTMLInputElement).value.trim();
    if (name === '') return;
    connection.send(Verbs.watchTake(encodeURIComponent(name)));
    (event.target as HTMLInputElement).value = '';
  }
</script>

<div class="watchstage">
  <div class="watchhead">
    <h3>watch together — rec #{watch?.rec}</h3>
    <span class="controller">controlled by {watch?.by ?? '—'}</span>
    {#if isPresenter}
      <span class="you-are">you hold control</span>
    {/if}
    <button type="button" class="leave" onclick={leave}>{isPresenter ? 'end watch' : 'leave watch'}</button>
  </div>

  {#if loadError}
    <p class="error">{loadError}</p>
  {/if}

  {#if !loaded}
    <button type="button" class="load" onclick={load}>
      ▶ load &amp; watch at {fmtMs(watchSync.expected(watch ?? { rec: 0, posMs: 0, playing: false, atMs: 0 }, Date.now()))}
      — {durationMs > 0 ? `full length ${fmtMs(durationMs)}` : 'loads over the member-gated endpoint'}
    </button>
    <p class="hint">
      {#if isPresenter}
        you are the presenter: load, then play/pause/seek — everyone follows
      {:else}
        loading is local; the presenter controls playback for the room
      {/if}
    </p>
  {:else}
    <canvas bind:this={canvas}></canvas>
    <div class="controls">
      {#if isPresenter}
        <button type="button" onclick={() => (playing ? localPause() : localPlay())}>
          {playing ? 'pause' : 'play'}
        </button>
        <input type="range" min="0" max={Math.max(1, durationMs)} value={Math.min(cursorMs, durationMs)} oninput={localSeek} />
      {:else}
        <span class="follow">following — {playing ? 'playing' : 'paused'}</span>
        <input type="range" min="0" max={Math.max(1, durationMs)} value={Math.min(cursorMs, durationMs)} disabled />
      {/if}
      <span class="pos">{fmtMs(cursorMs)} / {fmtMs(durationMs)}</span>
    </div>
    {#if isPresenter}
      <div class="handover">
        <span>hand control to member:</span>
        <input type="text" placeholder="member name" onkeypress={(e) => {
          if (e.key === 'Enter') handover(e);
        }} />
      </div>
    {/if}
  {/if}
</div>

<style>
  .watchstage {
    border: 1px solid var(--accent);
    border-radius: 8px;
    padding: 8px 10px;
    margin-bottom: 10px;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .watchhead {
    display: flex;
    gap: 8px;
    align-items: center;
  }
  h3 {
    margin: 0;
    font-size: 12px;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    color: var(--fg-1);
  }
  .controller {
    font-size: 11px;
    color: var(--fg-1);
  }
  .you-are {
    font-size: 11px;
    color: var(--accent);
    font-weight: 600;
  }
  .leave {
    margin-left: auto;
    background: none;
    border: 1px solid var(--danger);
    color: var(--danger);
    border-radius: 6px;
    padding: 2px 8px;
    cursor: pointer;
    font-size: 11px;
  }
  canvas {
    width: 100%;
    background: #000;
    border-radius: 6px;
    display: block;
  }
  .load {
    background: none;
    border: 1px solid var(--accent);
    color: var(--accent);
    border-radius: 6px;
    padding: 6px 10px;
    cursor: pointer;
    font-size: 12px;
    text-align: left;
  }
  .hint {
    margin: 0;
    font-size: 11px;
    color: var(--fg-1);
  }
  .error {
    color: var(--danger);
    margin: 0;
    font-size: 12px;
  }
  .controls {
    display: flex;
    gap: 6px;
    align-items: center;
    font-size: 11px;
  }
  .controls input[type='range'] {
    flex: 1;
  }
  .follow {
    font-size: 11px;
    color: var(--fg-1);
  }
  .pos {
    color: var(--fg-1);
  }
  .handover {
    display: flex;
    gap: 6px;
    align-items: center;
    font-size: 11px;
    color: var(--fg-1);
  }
  .handover input {
    width: 160px;
    background: var(--bg);
    border: 1px solid var(--line);
    border-radius: 4px;
    color: var(--fg-0);
    padding: 3px 6px;
    font-size: 11px;
  }
</style>
