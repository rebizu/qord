<script lang="ts">
  // Recordings panel + replay player (m4-vod-selfhost_20260922). Lists the
  // room's recordings (RECORDINGS count + RECORDING_ROW lines via the
  // collector), replays a chosen file through QovStreamingDecoder over the
  // HTTP range source, and cuts keyframe-aligned .qov clips browser-side —
  // clip bytes = file header + [clipByteRange] slice, downloaded locally.
  import {
    RecordingListCollector,
    HttpRangeDataSource,
    clipByteRange,
    Verbs,
    type SfuConnection,
    type Identity,
    type RecordingRowView,
  } from '@qord/protocol';
  import { QovStreamingDecoder } from '@qord/qov';

  let {
    connection,
    identity,
    room,
    recordingSids,
  }: {
    connection: SfuConnection;
    identity: Identity | null;
    room: string;
    recordingSids: number[];
  } = $props();

  const isAdmin = identity !== null && (identity.role === 'owner' || identity.role === 'admin');

  let rows = $state<RecordingRowView[]>([]);
  let error = $state('');
  let recordSid = $state(3);

  // --- listing: RECORDINGS count=N + rows, refreshed on lifecycle events.
  let collector = new RecordingListCollector();
  let pendingRefresh = false;
  connection.events.add((ev) => {
    if (ev.kind === 'recordingRow' || ev.kind === 'recordings') {
      collector.push(ev);
      if (collector.done()) rows = collector.rows();
    } else if (ev.kind === 'recording' && !pendingRefresh) {
      // Lifecycle changed: ask for a fresh listing once things settle.
      pendingRefresh = true;
      setTimeout(() => {
        pendingRefresh = false;
        refresh();
      }, 250);
    } else if (ev.kind === 'err') {
      error = ev.reason;
    }
  });

  // Review fix: leave/close can race the deferred refresh or an in-flight
  // open — sending on a closed WebSocket would throw unhandled.
  let disposed = false;
  $effect(() => () => (disposed = true));

  function refresh() {
    if (disposed) return;
    collector = new RecordingListCollector();
    rows = [];
    connection.send(Verbs.recordings(room));
  }

  $effect(() => {
    // Re-request when the room changes; the collector fills on the replies.
    void room;
    if (!disposed) connection.send(Verbs.recordings(room));
  });

  // --- admin controls: record a published sid (start/stop).
  function startRecording() {
    if (!disposed) connection.send(Verbs.recordStart(recordSid));
  }
  function stopRecording() {
    if (!disposed) connection.send(Verbs.recordStop(recordSid));
  }

  // --- replay player.
  let openRow = $state<RecordingRowView | null>(null);
  let canvas: HTMLCanvasElement | undefined = $state();
  let decoder: QovStreamingDecoder | null = null;
  let stats: { duration: number; chunks: Array<{ offset: number; size: number; timestamp: number; type: number }> } | null = null;
  let frameIndex = $state(0);
  let frameCount = $state(0);
  let playing = $state(false);
  let clipStartMs = $state(0);
  let clipEndMs = $state(0);
  let clipMessage = $state('');

  async function open(row: RecordingRowView) {
    error = '';
    clipMessage = '';
    openRow = row;
    playing = false;
    const token = localStorage.getItem('qord.session') ?? '';
    const source = new HttpRangeDataSource({ url: `/recordings/${row.rec}?token=${token}` });
    if (!(await source.init())) {
      error = `recording unavailable (probe ${JSON.stringify(source.lastProbe)})`;
      openRow = null;
      return;
    }
    decoder = new QovStreamingDecoder(source);
    await decoder.parseHeader();
    await decoder.buildIndex(false);
    const fileStats = decoder.getFileStats();
    stats = fileStats
      ? { duration: fileStats.duration, chunks: fileStats.chunks.map((c) => ({ offset: c.offset, size: c.size, timestamp: c.timestamp, type: c.type })) }
      : null;
    frameCount = decoder.frameCount;
    frameIndex = 0;
    clipStartMs = 0;
    clipEndMs = Math.floor((stats?.duration ?? 0) / 1000);
    await paint(0);
  }

  async function paint(index: number) {
    if (!decoder || !canvas || index < 0 || index >= frameCount) return;
    const frame = await decoder.decodeFrame(index);
    if (!frame) return;
    const header = decoder.getHeader();
    if (!header) return;
    if (canvas.width !== header.width || canvas.height !== header.height) {
      canvas.width = header.width;
      canvas.height = header.height;
    }
    canvas.getContext('2d')!.putImageData(new ImageData(frame.pixels, header.width, header.height), 0, 0);
  }

  async function seek(event: Event) {
    playing = false;
    frameIndex = Number((event.target as HTMLInputElement).value);
    await paint(frameIndex);
  }

  async function togglePlay() {
    if (!decoder) return;
    playing = !playing;
    const localDecoder = decoder;
    while (playing && decoder === localDecoder && frameIndex < frameCount - 1) {
      frameIndex++;
      await paint(frameIndex);
      // Pace by the frame's timestamp delta (µs), floored for slow decoders.
      await new Promise((r) => setTimeout(r, 33));
    }
    playing = false;
  }

  // --- clip cutting: header + keyframe-aligned slice, downloaded locally.
  async function cutClip() {
    if (!decoder || !stats || !openRow) return;
    const range = clipByteRange(stats.chunks, clipStartMs * 1000, clipEndMs * 1000);
    if (range === null) {
      clipMessage = 'nothing to cut in that range';
      return;
    }
    const token = localStorage.getItem('qord.session') ?? '';
    const source = new HttpRangeDataSource({ url: `/recordings/${openRow.rec}?token=${token}` });
    await source.init();
    const header = await source.read(0, range.headerSize);
    const body = await source.read(range.from, range.to - range.from);
    const blob = new Blob([header, body], { type: 'application/octet-stream' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = `qord-clip-${openRow.rec}.qov`;
    link.click();
    URL.revokeObjectURL(link.href);
    clipMessage = `clip cut: ${range.headerSize + (range.to - range.from)} bytes, keyframe-aligned`;
  }

  function close() {
    playing = false;
    decoder = null;
    openRow = null;
  }

  function fmtDuration(row: RecordingRowView): string {
    const ms = Math.max(0, row.endedMs - row.startedMs);
    const s = Math.round(ms / 1000);
    return s >= 60 ? `${Math.floor(s / 60)}m ${s % 60}s` : `${s}s`;
  }
  function fmtDate(ms: number): string {
    return new Date(ms).toLocaleString();
  }
</script>

<div class="recordings">
  <h3>recordings</h3>
  {#if recordingSids.length > 0}
    <p class="live-badge">● recording sid {recordingSids.join(', ')}</p>
  {/if}

  {#if isAdmin}
    <div class="record-controls">
      <input type="number" min="1" max="255" bind:value={recordSid} aria-label="sid to record" />
      <button type="button" onclick={startRecording}>rec</button>
      <button type="button" onclick={stopRecording}>stop</button>
    </div>
  {/if}

  {#if error}
    <p class="error">{error}</p>
  {/if}

  <ul>
    {#each rows as row (row.rec)}
      <li>
        <button type="button" class="row" onclick={() => open(row)}>
          <span class="who">{row.publisher}</span>
          <span class="meta">{fmtDate(row.startedMs)} · {fmtDuration(row)} · {Math.round(row.sizeBytes / 1024)} kB</span>
        </button>
      </li>
    {:else}
      <li class="empty">no recordings yet</li>
    {/each}
  </ul>

  {#if openRow}
    <div class="player">
      <h4>replay — {openRow.publisher}</h4>
      <canvas bind:this={canvas}></canvas>
      <div class="controls">
        <button type="button" onclick={togglePlay}>{playing ? 'pause' : 'play'}</button>
        <input type="range" min="0" max={Math.max(0, frameCount - 1)} value={frameIndex} oninput={seek} />
        <span>{frameIndex + 1}/{frameCount}</span>
      </div>
      <details>
        <summary>cut clip</summary>
        <div class="clip">
          <label>start ms <input type="number" bind:value={clipStartMs} min="0" /></label>
          <label>end ms <input type="number" bind:value={clipEndMs} min="0" /></label>
          <button type="button" onclick={cutClip}>cut &amp; download .qov</button>
          {#if clipMessage}<span>{clipMessage}</span>{/if}
        </div>
      </details>
      <button type="button" class="close" onclick={close}>close replay</button>
    </div>
  {/if}
</div>

<style>
  .recordings {
    margin-top: 14px;
    font-size: 12px;
  }
  h3 {
    margin: 0 0 6px;
    font-size: 12px;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    color: var(--fg-1);
  }
  h4 {
    margin: 0 0 8px;
    font-size: 13px;
  }
  .live-badge {
    margin: 0 0 6px;
    color: var(--danger);
  }
  .record-controls {
    display: flex;
    gap: 4px;
    margin-bottom: 8px;
  }
  .record-controls input {
    width: 52px;
  }
  ul {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .empty {
    color: var(--fg-1);
  }
  .row {
    background: none;
    border: 1px solid var(--line);
    border-radius: 6px;
    padding: 6px 8px;
    width: 100%;
    text-align: left;
    cursor: pointer;
    display: flex;
    flex-direction: column;
    gap: 2px;
    color: var(--fg-0);
  }
  .row:hover {
    border-color: var(--accent);
  }
  .meta {
    color: var(--fg-1);
    font-size: 11px;
  }
  .error {
    color: var(--danger);
    margin: 4px 0;
  }
  .player {
    margin-top: 10px;
    border: 1px solid var(--line);
    border-radius: 8px;
    padding: 10px;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  canvas {
    width: 100%;
    background: #000;
  }
  .controls {
    display: flex;
    gap: 6px;
    align-items: center;
  }
  .controls input {
    flex: 1;
  }
  .clip {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    align-items: center;
    margin-top: 6px;
  }
  .clip label {
    display: flex;
    gap: 4px;
    align-items: center;
  }
  .clip input {
    width: 76px;
  }
  .close {
    align-self: flex-start;
  }
</style>
