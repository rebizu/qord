<script lang="ts">
  // Recordings panel + replay player (m4-vod-selfhost_20260922). Lists the
  // room's recordings (RECORDINGS count + RECORDING_ROW lines via the
  // collector), replays a chosen file through QovStreamingDecoder over the
  // HTTP range source, and cuts keyframe-aligned .qov clips browser-side.
  // Clips (vod-completion_20260923): uploads the cut to the server for a
  // public share link, lists/deletes a recording's clips, and watch-live
  // overlays a recording in progress via ~1s re-probe + extendIndex().
  import {
    RecordingListCollector,
    SessionListCollector,
    HttpRangeDataSource,
    clipByteRange,
    clipShareUrl,
    listClips,
    uploadClip,
    deleteClip,
    Verbs,
    type SfuConnection,
    type Identity,
    type RecordingRowView,
    type SessionRowView,
    type ClipView,
  } from '@qord/protocol';
  import { QovStreamingDecoder } from '@qord/qov';
  import SessionPlayer from './SessionPlayer.svelte';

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
  let sessionRows = $state<SessionRowView[]>([]);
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
      // A watched live recording just finalized: flip the status and stop
      // polling, picking up the complete index once.
      if (ev.state === 'stopped' && liveRow && ev.rec === liveRow.rec) {
        const finished = liveRow;
        liveActive = false;
        liveStatus = 'recording finalized — full replay available';
        setTimeout(() => void refreshLiveIndex(finished), 250);
      }
      } else if (ev.kind === 'sessionRow' || ev.kind === 'sessions') {
      sessionCollector.push(ev);
      if (sessionCollector.done()) sessionRows = sessionCollector.rows();
    } else if (ev.kind === 'session' || ev.kind === 'sessionStarted' || ev.kind === 'sessionStopped') {
      // Session lifecycle changed (broadcast or own reply): refresh both
      // listings once things settle — tracks gained/lost a session too.
      pendingRefresh = true;
      pendingSessionRefresh = true;
      setTimeout(() => {
        pendingRefresh = false;
        pendingSessionRefresh = false;
        refresh();
        refreshSessions();
      }, 250);
    } else if (ev.kind === 'clip') {
      // Minted/deleted (HTTP-side): refresh the open clip listing.
      const target = openRow?.rec === ev.rec ? openRow : liveRow?.rec === ev.rec ? liveRow : null;
      if (target) void refreshClips(target);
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

  // --- sessions (recording-mixing_20260924): listing + admin controls.
  let sessionCollector = new SessionListCollector();
  let pendingSessionRefresh = false;

  function refreshSessions() {
    if (disposed) return;
    sessionCollector = new SessionListCollector();
    sessionRows = [];
    connection.send(Verbs.sessions(room));
  }

  function startSession() {
    if (!disposed) connection.send(Verbs.sessionStart(room));
  }
  function stopSession() {
    if (!disposed) connection.send(Verbs.sessionStop(room));
  }

  let openSessionRow = $state<SessionRowView | null>(null);
  let sessionTracks = $state<RecordingRowView[]>([]);

  function openSession(sess: SessionRowView) {
    openSessionRow = sess;
    sessionTracks = rows.filter((r) => r.sess === sess.sess);
  }
  function closeSession() {
    openSessionRow = null;
    sessionTracks = [];
  }

  $effect(() => {
    // Re-request when the room changes; the collector fills on the replies.
    void room;
    if (!disposed) {
      connection.send(Verbs.recordings(room));
      connection.send(Verbs.sessions(room));
    }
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
    shareLink = '';
    clips = [];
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
    void refreshClips(row);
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

  // --- clip cutting: header + keyframe-aligned slice, downloadable or
  // uploadable for a public share link (server stores the bytes opaquely).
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

  // --- server-side clips: listing, cut-and-upload, copy link, delete.
  let clips = $state<ClipView[]>([]);
  let clipBusy = $state(false);
  let shareLink = $state('');

  async function refreshClips(row: RecordingRowView) {
    const token = localStorage.getItem('qord.session') ?? '';
    const result = await listClips({ baseUrl: '', token, recordingId: row.rec });
    if (result.ok) clips = result.clips;
  }

  async function cutAndUploadClip() {
    if (!decoder || !stats || !openRow || clipBusy) return;
    const range = clipByteRange(stats.chunks, clipStartMs * 1000, clipEndMs * 1000);
    if (range === null) {
      clipMessage = 'nothing to cut in that range';
      return;
    }
    clipBusy = true;
    shareLink = '';
    clipMessage = 'uploading…';
    try {
      const token = localStorage.getItem('qord.session') ?? '';
      const source = new HttpRangeDataSource({ url: `/recordings/${openRow.rec}?token=${token}` });
      await source.init();
      const header = await source.read(0, range.headerSize);
      const body = await source.read(range.from, range.to - range.from);
      const bytes = new Uint8Array(header.length + body.length);
      bytes.set(header, 0);
      bytes.set(body, header.length);
      const result = await uploadClip({
        baseUrl: '',
        token,
        recordingId: openRow.rec,
        bytes,
        durationMs: Math.max(0, clipEndMs - clipStartMs),
      });
      if (result.ok) {
        shareLink = `${location.origin}${clipShareUrl('', result.shareId)}`;
        clipMessage = `clip shared (${bytes.length} bytes)`;
      } else if (result.status === 413) {
        clipMessage = 'clip too large for the server cap';
      } else {
        clipMessage = `upload failed (${result.status})`;
      }
    } catch (e) {
      clipMessage = `upload failed: ${e instanceof Error ? e.message : String(e)}`;
    } finally {
      clipBusy = false;
    }
  }

  function copyShareLink(clip: ClipView) {
    void navigator.clipboard.writeText(`${location.origin}${clipShareUrl('', clip.shareId)}`);
    clipMessage = 'link copied';
  }

  async function removeClip(clip: ClipView) {
    const token = localStorage.getItem('qord.session') ?? '';
    const result = await deleteClip({ baseUrl: '', token, clipId: clip.id });
    clipMessage = result.ok ? 'clip deleted' : `delete failed (${result.status})`;
  }

  function canDelete(clip: ClipView): boolean {
    if (isAdmin) return true;
    if (!identity || !clip.uploader) return false;
    return clip.uploader === `${identity.name}#${identity.discrim}`;
  }

  function fmtClipMs(ms: number): string {
    return `${(ms / 1000).toFixed(1)}s`;
  }

  function close() {
    playing = false;
    decoder = null;
    openRow = null;
    clips = [];
    shareLink = '';
  }

  // --- watch-live overlay: a recording in progress, re-probed ~1s and
  // extended into the decoder index as chunks land (live-tail replay).
  let liveRow = $state<RecordingRowView | null>(null);
  let liveRecId = -1;
  let liveActive = false;
  let liveCanvas: HTMLCanvasElement | undefined = $state();
  let liveDecoder: QovStreamingDecoder | null = null;
  let liveSource: HttpRangeDataSource | null = null;
  let liveFrameIndex = $state(0);
  let liveFrameCount = $state(0);
  let livePlaying = $state(false);
  let liveStatus = $state('');

  async function watchLive(row: RecordingRowView) {
    if (liveRow) closeLive();
    error = '';
    liveStatus = 'opening…';
    liveRow = row;
    liveRecId = row.rec;
    liveActive = row.state === 'recording';
    try {
      const token = localStorage.getItem('qord.session') ?? '';
      liveSource = new HttpRangeDataSource({ url: `/recordings/${row.rec}?token=${token}` });
      if (!(await liveSource.init())) {
        liveStatus = 'recording unavailable';
        return;
      }
      liveDecoder = new QovStreamingDecoder(liveSource);
      await liveDecoder.parseHeader();
      await liveDecoder.buildIndex(false);
    } catch {
      // A not-yet-readable file (e.g. header not flushed yet) must not
      // wedge the overlay as an unhandled rejection.
      liveStatus = 'recording not readable yet — reopening…';
      void pollLive(row);
      return;
    }
    liveFrameCount = liveDecoder.frameCount;
    liveFrameIndex = 0;
    liveStatus = liveDecoder.frameCount > 0 ? 'live — growing as chunks land' : 'waiting for frames…';
    if (liveDecoder.frameCount > 0) await paintLive(0);
    void pollLive(row);
  }

  async function pollLive(row: RecordingRowView) {
    // Re-probe the file length on a ~1s cadence; the decoder extends its
    // index over the newly landed, complete chunks. A torn mid-write tail
    // or a not-yet-flushed header must not kill the watch — reset and retry
    // from a fresh open on the next tick. `liveActive` (not the captured
    // row object) carries the stop signal: the stopped broadcast arrives as
    // a fresh listing, so the captured row's state never updates.
    while (liveRow === row && liveActive && !disposed) {
      await new Promise((r) => setTimeout(r, 1000));
      if (liveRow !== row || !liveActive || disposed) return;
      try {
        if (!liveSource || !liveDecoder) {
          const token = localStorage.getItem('qord.session') ?? '';
          liveSource = new HttpRangeDataSource({ url: `/recordings/${row.rec}?token=${token}` });
          if (!(await liveSource.init())) continue;
          liveDecoder = new QovStreamingDecoder(liveSource);
          await liveDecoder.parseHeader();
          await liveDecoder.buildIndex(false);
        } else {
          if (!(await liveSource.init())) continue;
          await liveDecoder.extendIndex();
        }
        const grown = liveDecoder.frameCount;
        if (grown !== liveFrameCount) {
          liveFrameCount = grown;
          liveStatus = 'live — growing as chunks land';
          if (livePlaying) await advanceLive();
          if (liveFrameIndex === 0) await paintLive(0);
        }
      } catch {
        liveSource = null;
        liveDecoder = null;
        liveStatus = 'reopening…';
      }
    }
    if (liveRow === row) liveStatus = 'recording finalized — full replay available';
  }

  // Final index refresh when the RECORDING stopped broadcast lands.
  async function refreshLiveIndex(row: RecordingRowView) {
    if (liveRow !== row || !liveSource || !liveDecoder) return;
    try {
      if (await liveSource.init()) {
        await liveDecoder.extendIndex();
        liveFrameCount = liveDecoder.frameCount;
      }
    } catch {
      // The regular replay player handles it from here if this fails.
    }
  }

  async function paintLive(index: number) {
    if (!liveDecoder || !liveCanvas || index < 0 || index >= liveFrameCount) return;
    const frame = await liveDecoder.decodeFrame(index);
    const header = liveDecoder.getHeader();
    if (!frame || !header) return;
    if (liveCanvas.width !== header.width || liveCanvas.height !== header.height) {
      liveCanvas.width = header.width;
      liveCanvas.height = header.height;
    }
    liveCanvas.getContext('2d')!.putImageData(new ImageData(frame.pixels, header.width, header.height), 0, 0);
  }

  async function advanceLive() {
    if (liveFrameIndex < liveFrameCount - 1) {
      liveFrameIndex++;
      await paintLive(liveFrameIndex);
    }
  }

  async function seekLive(event: Event) {
    livePlaying = false;
    liveFrameIndex = Number((event.target as HTMLInputElement).value);
    await paintLive(liveFrameIndex);
  }

  async function toggleLivePlay() {
    if (!liveDecoder) return;
    livePlaying = !livePlaying;
    while (livePlaying && liveFrameIndex < liveFrameCount - 1) {
      await advanceLive();
      await new Promise((r) => setTimeout(r, 33));
    }
    livePlaying = false;
  }

  function closeLive() {
    livePlaying = false;
    liveActive = false;
    liveDecoder = null;
    liveSource = null;
    liveRow = null;
    liveStatus = '';
  }

  function fmtDuration(row: RecordingRowView): string {
    const ms = Math.max(0, row.endedMs - row.startedMs);
    const s = Math.round(ms / 1000);
    return s >= 60 ? `${Math.floor(s / 60)}m ${s % 60}s` : `${s}s`;
  }
  function fmtDate(ms: number): string {
    return new Date(ms).toLocaleString();
  }

  // Clip editor (clip-editor_20260924): create an edit seeded with (or
  // referencing) this room's recordings, then open the full-page editor.
  async function newEdit(rec?: number): Promise<void> {
    const token = localStorage.getItem('qord.session') ?? '';
    const edl = rec === undefined
      ? { lanes: { video: 1, audio: 1 }, segments: [] }
      : {
          lanes: { video: 1, audio: 1 },
          segments: [{ lane: { kind: 'video', index: 0 }, source: { kind: 'recording', id: rec }, fromUs: 0, toUs: 600_000_000, startUs: 0 }],
        };
    const res = await fetch(
      `/edits?token=${encodeURIComponent(token)}&room=${encodeURIComponent(room)}&title=${encodeURIComponent(rec === undefined ? 'untitled edit' : `edit · rec ${rec}`)}`,
      { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(edl) },
    );
    if (!res.ok) {
      error = `edit create failed: HTTP ${res.status}`;
      return;
    }
    const minted = (await res.json()) as { id: number };
    window.open(`/edit/${minted.id}`, '_blank');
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
      <button type="button" class="sessionbtn" onclick={startSession}>rec session</button>
      <button type="button" class="sessionbtn" onclick={stopSession}>stop session</button>
    </div>
  {/if}

  <button type="button" class="newedit" onclick={() => void newEdit()}>new edit</button>

  {#if error}
    <p class="error">{error}</p>
  {/if}

  {#each sessionRows as sessRow (sessRow.sess)}
    <div class="sessiongroup">
      <button type="button" class="row session" onclick={() => openSession(sessRow)}>
        <span class="who">
          session #{sessRow.sess}
          {#if sessRow.state === 'recording'}<span class="rec-dot">● REC</span>{/if}
        </span>
        <span class="meta">{fmtDate(sessRow.startedMs)} · {sessRow.recordings} track{sessRow.recordings === 1 ? '' : 's'} · {sessRow.state}</span>
      </button>
      {#each rows.filter((r) => r.sess === sessRow.sess) as row (row.rec)}
        <div class="trackrow">
          <span class="who">{row.publisher}</span>
          <span class="meta">{fmtDuration(row)} · {Math.round(row.sizeBytes / 1024)} kB</span>
          {#if row.state === 'recording'}
            <button type="button" class="watch" onclick={() => watchLive(row)}>watch live</button>
          {/if}
        </div>
      {/each}
    </div>
  {/each}

  <ul>
    {#each rows.filter((r) => r.sess === 0) as row (row.rec)}
      <li>
        <button type="button" class="row" onclick={() => open(row)}>
          <span class="who">
            {row.publisher}
            {#if row.state === 'recording'}<span class="rec-dot">● REC</span>{/if}
          </span>
          <span class="meta">{fmtDate(row.startedMs)} · {fmtDuration(row)} · {Math.round(row.sizeBytes / 1024)} kB</span>
        </button>
        {#if row.state === 'recording'}
          <button type="button" class="watch" onclick={() => watchLive(row)}>watch live</button>
        {:else}
          <button type="button" class="watch" onclick={() => connection.send(Verbs.watchStart(row.rec))}>watch together</button>
          <button type="button" class="watch" onclick={() => void newEdit(row.rec)}>edit</button>
        {/if}
      </li>
    {:else}
      {#if sessionRows.length === 0}
        <li class="empty">no recordings yet</li>
      {/if}
    {/each}
  </ul>

  {#if openSessionRow}
    <SessionPlayer session={openSessionRow} tracks={sessionTracks} />
    <button type="button" class="close" onclick={closeSession}>close session panel</button>
  {/if}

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
          <button type="button" onclick={cutAndUploadClip} disabled={clipBusy}>cut &amp; share</button>
          {#if clipMessage}<span>{clipMessage}</span>{/if}
          {#if shareLink}
            <a class="share" href={shareLink}>{shareLink}</a>
          {/if}
        </div>
        <div class="cliplist">
          <h5>clips ({clips.length})</h5>
          {#each clips as clip (clip.id)}
            <div class="cliprow">
              <span class="who">{clip.uploader ?? 'unknown'}</span>
              <span class="meta">{fmtClipMs(clip.durationMs)} · {Math.round(clip.sizeBytes / 1024)} kB · {fmtDate(clip.createdMs)}</span>
              <button type="button" onclick={() => copyShareLink(clip)}>copy link</button>
              <a class="share" href={`${location.origin}${clipShareUrl('', clip.shareId)}`} target="_blank" rel="noreferrer">open</a>
              {#if canDelete(clip)}
                <button type="button" class="danger" onclick={() => removeClip(clip)}>delete</button>
              {/if}
            </div>
          {:else}
            <p class="empty">no clips yet</p>
          {/each}
        </div>
      </details>
      <button type="button" class="close" onclick={close}>close replay</button>
    </div>
  {/if}

  {#if liveRow}
    <div class="player live">
      <h4>watch live — {liveRow.publisher} <span class="rec-dot">● REC</span></h4>
      <canvas bind:this={liveCanvas}></canvas>
      <div class="controls">
        <button type="button" onclick={toggleLivePlay}>{livePlaying ? 'pause' : 'play'}</button>
        <input type="range" min="0" max={Math.max(0, liveFrameCount - 1)} value={liveFrameIndex} oninput={seekLive} />
        <span>{liveFrameIndex + 1}/{liveFrameCount}</span>
      </div>
      <p class="livestatus">{liveStatus}</p>
      <button type="button" class="close" onclick={closeLive}>close live view</button>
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
    flex-wrap: wrap;
    gap: 4px;
    margin-bottom: 8px;
  }
  /* The sidebar is narrow: track controls share one row, the two session
   * buttons wrap onto the next and split the width. */
  .record-controls input {
    width: 46px;
  }
  .record-controls button {
    flex: 1 1 auto;
    white-space: nowrap;
    background: none;
    border: 1px solid var(--line);
    border-radius: 6px;
    padding: 3px 8px;
    color: var(--fg-0);
    cursor: pointer;
    font-size: 11px;
  }
  .record-controls button:hover {
    border-color: var(--accent);
  }
  .sessionbtn {
    border-color: var(--accent);
    color: var(--accent);
  }
  .sessiongroup {
    border: 1px solid var(--line);
    border-radius: 6px;
    padding: 4px;
    margin-bottom: 4px;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .sessiongroup .row.session {
    border: none;
    padding: 4px 6px;
  }
  .trackrow {
    display: flex;
    gap: 6px;
    align-items: center;
    padding: 2px 8px;
    font-size: 11px;
  }
  .trackrow .who {
    font-weight: 600;
  }
  .trackrow .meta {
    color: var(--fg-1);
    flex: 1;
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
  .rec-dot {
    color: var(--danger);
    margin-left: 6px;
  }
  .watch {
    margin-top: 4px;
    width: 100%;
    border: 1px solid var(--danger);
    color: var(--danger);
    background: none;
    border-radius: 6px;
    padding: 4px 8px;
    cursor: pointer;
  }
  .live {
    border-color: var(--danger);
  }
  .livestatus {
    margin: 0;
    color: var(--fg-1);
  }
  .cliplist {
    margin-top: 8px;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .cliplist h5 {
    margin: 0 0 2px;
    font-size: 11px;
    text-transform: uppercase;
    color: var(--fg-1);
  }
  .cliprow {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    align-items: center;
    border: 1px solid var(--line);
    border-radius: 6px;
    padding: 4px 8px;
  }
  .cliprow .who {
    font-weight: 600;
  }
  .cliprow .meta {
    color: var(--fg-1);
    font-size: 11px;
    flex: 1;
  }
  .cliprow button {
    background: none;
    border: 1px solid var(--line);
    border-radius: 4px;
    padding: 2px 6px;
    cursor: pointer;
    color: var(--fg-0);
  }
  .cliprow .danger {
    color: var(--danger);
    border-color: var(--danger);
  }
  .share {
    color: var(--accent);
    word-break: break-all;
  }
</style>
