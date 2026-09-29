<script lang="ts">
  // Session player (recording-mixing_20260924): synced multi-track playback
  // of a room recording session. Every track is still its own envelope-only
  // file (the SFU never mixed anything) — mixing happens HERE, in the
  // browser: one timeline spanning the session (origin = earliest track
  // start), one canvas per video track, and every audio track decoded to
  // PCM (QOA) and summed through WebAudio gain nodes. Scrubbing seeks all
  // decoders and reschedules audio from the new position.
  import { HttpRangeDataSource, type RecordingRowView, type SessionRowView } from '@qord/protocol';
  import { QovStreamingDecoder, QoaDecoder, QOV_CHUNK_AUDIO, type QovStreamingDecoder as Decoder } from '@qord/qov';
  import { activeSessionToken } from './servers';

  /** QOV audio chunk codec flags (spec §5.3): 0 = native QOA, 1 = Opus
   * passthrough (the browser mic path). */
  const AUDIO_FLAG_OPUS = 0x01;

  let { session, tracks }: { session: SessionRowView; tracks: RecordingRowView[] } = $props();

  interface VideoTrack {
    row: RecordingRowView;
    decoder: Decoder;
    width: number;
    height: number;
    frameCount: number;
    offsetMs: number;
    canvas: HTMLCanvasElement | undefined;
    frameIndex: number;
    lastPainted: number;
  }
  interface AudioChunk {
    startSec: number;
    samples: Float32Array;
    /** Real sample rate of `samples` — the header rate for QOA chunks,
     * 48 kHz for WebCodecs Opus output (mixed-recordings review fix: the
     * two differ, and scheduling at the header rate slowed Opus 3×). */
    rate: number;
  }
  interface AudioTrack {
    row: RecordingRowView;
    rate: number;
    channels: number;
    chunks: AudioChunk[];
    offsetMs: number;
    gain: number;
  }

  let open = $state(false);
  let loadError = $state('');
  let videoTracks = $state<VideoTrack[]>([]);
  let audioTracks = $state<AudioTrack[]>([]);
  let durationMs = $state(0);
  let positionMs = $state(0);
  let playing = $state(false);

  let audioCtx: AudioContext | null = null;
  let scheduled: AudioBufferSourceNode[] = [];
  let gains: Map<number, GainNode> = new Map();
  let playTicker: ReturnType<typeof setInterval> | null = null;
  let wallStart = 0;
  let posAtStart = 0;

  const token = () => activeSessionToken() ?? '';

  // Auto-load when mounted (the panel renders this conditionally); a prop
  // identity change reloads.
  $effect(() => {
    void session;
    void tracks;
    void load();
  });

  async function load(): Promise<void> {
    open = true;
    loadError = '';
    videoTracks = [];
    audioTracks = [];
    playing = false;
    positionMs = 0;
    durationMs = 0;
    let origin = Number.MAX_SAFE_INTEGER;
    for (const row of tracks) origin = Math.min(origin, row.startedMs);
    if (origin === Number.MAX_SAFE_INTEGER) {
      loadError = 'session has no tracks';
      return;
    }
    try {
      for (const row of tracks) {
        const source = new HttpRangeDataSource({ url: `/recordings/${row.rec}?token=${token()}` });
        if (!(await source.init())) {
          loadError = `track ${row.rec} unavailable`;
          continue;
        }
        const decoder = new QovStreamingDecoder(source);
        await decoder.parseHeader();
        await decoder.buildIndex(false);
        const header = decoder.getHeader();
        if (!header) continue;
        const offsetMs = row.startedMs - origin;
        // Content-classified (mixed-recordings_20260925): the header lies,
        // the index doesn't. A mixed track (video frames AND audio chunks
        // in one file) becomes BOTH a canvas track and a mixer track.
        const stats = decoder.getFileStats();
        const types = (stats?.chunks ?? []).map((c) => c.type);
        const hasVideo = decoder.frameCount > 0;
        const hasAudio = types.includes(QOV_CHUNK_AUDIO) || (types.length === 0 && header.audioChannels > 0);
        if (hasVideo) {
          videoTracks = [
            ...videoTracks,
            {
              row,
              decoder,
              width: header.width,
              height: header.height,
              frameCount: decoder.frameCount,
              offsetMs,
              canvas: undefined,
              frameIndex: 0,
              lastPainted: -1,
            },
          ];
        }
        if (hasAudio) {
          audioTracks = [
            ...audioTracks,
            { row, rate: header.audioRate, channels: header.audioChannels, chunks: [], offsetMs, gain: 1 },
          ];
        }
        if (!hasVideo && !hasAudio) continue;
        // Live tracks (endedMs 0) estimate their end from wall clock so an
        // in-progress session plays the tracks that exist so far; the
        // ticker keeps growing the duration until the session is stopped.
        const end =
          offsetMs +
          (row.endedMs > 0 ? row.endedMs - row.startedMs : Math.max(0, Date.now() - row.startedMs));
        durationMs = Math.max(durationMs, end);
      }
      if (videoTracks.length === 0 && audioTracks.length === 0) {
        loadError = loadError || 'session tracks are not decodable';
      }
      await paintAll();
    } catch (e) {
      loadError = e instanceof Error ? e.message : String(e);
    }
  }

  // --- audio: decode indexed audio chunks to PCM with their chunk
  // timestamps, schedule through per-track gains at session-relative time.
  // Both codecs the wire carries (mixed-recordings_20260925): QOA decodes
  // with the pure-TS decoder; Opus passthrough (the browser mic path) via
  // WebCodecs. Undecodable chunks are skipped honestly.
  async function buildAudioPlan(track: AudioTrack): Promise<void> {
    if (track.chunks.length > 0) return;
    const source = new HttpRangeDataSource({ url: `/recordings/${track.row.rec}?token=${token()}` });
    if (!(await source.init())) return;
    const decoder = new QovStreamingDecoder(source);
    await decoder.parseHeader();
    await decoder.buildIndex(false);
    const stats = decoder.getFileStats();
    if (!stats) return;
    const qoa = new QoaDecoder();
    let opus: AudioDecoder | null = null;
    const opusDone: Array<() => void> = [];
    const chunks: AudioChunk[] = [];
    const decodeOpus = async (packet: Uint8Array, timestampUs: number): Promise<void> => {
      if (!opus) {
        opus = new AudioDecoder({
          output: (audio) => {
            const copy = new Float32Array(audio.numberOfFrames);
            audio.copyTo(copy, { planeIndex: 0, format: 'f32-planar' });
            const at = audio.timestamp > 0 ? audio.timestamp : 0;
            chunks.push({ startSec: track.offsetMs / 1000 + at / 1e6, samples: copy, rate: audio.sampleRate });
            audio.close();
            opusDone.shift()?.();
          },
          error: () => opusDone.shift()?.(),
        });
        opus.configure({ codec: 'opus', sampleRate: 48000, numberOfChannels: 1 });
      }
      try {
        opus.decode(new EncodedAudioChunk({ type: 'key', timestamp: timestampUs, data: packet }));
      } catch {
        return;
      }
      await new Promise<void>((resolve) => opusDone.push(resolve));
    };
    for (const chunk of stats.chunks) {
      if (chunk.type !== QOV_CHUNK_AUDIO) continue;
      const data = await source.read(chunk.offset + 10, chunk.size - 10);
      const flags = new Uint8Array(await source.read(chunk.offset + 1, 1))[0] ?? 0;
      if (flags === AUDIO_FLAG_OPUS) {
        await decodeOpus(new Uint8Array(data), chunk.timestamp);
        continue;
      }
      const frame = qoa.decodeFrame(new Uint8Array(data));
      if (frame) {
        chunks.push({
          startSec: track.offsetMs / 1000 + chunk.timestamp / 1e6,
          samples: frame.samples,
          rate: frame.header.samplerate || track.rate,
        });
      }
    }
    try { opus?.close(); } catch { /* already closed */ }
    chunks.sort((a, b) => a.startSec - b.startSec);
    track.chunks = chunks;
  }

  function ensureCtx(): AudioContext {
    if (!audioCtx) audioCtx = new AudioContext();
    for (const track of audioTracks) {
      if (!gains.has(track.row.rec)) {
        const gain = audioCtx.createGain();
        gain.gain.value = track.gain;
        gain.connect(audioCtx.destination);
        gains.set(track.row.rec, gain);
      }
    }
    return audioCtx;
  }

  function stopScheduled(): void {
    for (const node of scheduled) {
      try {
        node.stop();
      } catch {
        // already finished
      }
    }
    scheduled = [];
  }

  async function scheduleAudio(fromSec: number): Promise<void> {
    const ctx = ensureCtx();
    await ctx.resume();
    stopScheduled();
    for (const track of audioTracks) {
      await buildAudioPlan(track);
      const gain = gains.get(track.row.rec)!;
      for (const chunk of track.chunks) {
        const endSec = chunk.startSec + chunk.samples.length / track.rate;
        if (endSec <= fromSec) continue;
        const buffer = ctx.createBuffer(1, chunk.samples.length, chunk.rate);
        buffer.copyToChannel(chunk.samples, 0);
        const node = ctx.createBufferSource();
        node.buffer = buffer;
        node.connect(gain);
        const at = ctx.currentTime + Math.max(0, chunk.startSec - fromSec);
        const offset = Math.max(0, fromSec - chunk.startSec);
        node.start(at, offset, Math.max(0.01, endSec - Math.max(chunk.startSec, fromSec)));
        scheduled.push(node);
      }
    }
  }

  // --- video: one canvas per track; the ticker paints each decoder's frame
  // for the current session position (its own timeline offset by when the
  // publisher joined the session).
  async function paintTrack(track: VideoTrack, sessionMs: number): Promise<void> {
    const localMs = sessionMs - track.offsetMs;
    let index = track.frameIndex;
    while (index + 1 < track.frameCount && track.decoder.frameTimestamp(index + 1) <= localMs * 1000) {
      index++;
    }
    if (index < 0 || index >= track.frameCount) return;
    if (index === track.lastPainted) return; // already on screen — no re-decode
    track.frameIndex = index;
    const frame = await track.decoder.decodeFrame(index);
    if (!frame || !track.canvas) return;
    track.lastPainted = index;
    if (track.canvas.width !== track.width) track.canvas.width = track.width;
    if (track.canvas.height !== track.height) track.canvas.height = track.height;
    track.canvas.getContext('2d')!.putImageData(new ImageData(frame.pixels, track.width, track.height), 0, 0);
  }

  async function paintAll(): Promise<void> {
    for (const track of videoTracks) await paintTrack(track, positionMs);
  }

  function togglePlay(): void {
    if (playing) {
      pause();
    } else {
      playing = true;
      wallStart = Date.now();
      posAtStart = positionMs;
      void scheduleAudio(positionMs / 1000);
      playTicker = setInterval(() => {
        positionMs = posAtStart + (Date.now() - wallStart);
        if (positionMs > durationMs) durationMs = positionMs; // live session grows
        if (positionMs >= durationMs) {
          positionMs = durationMs;
          pause();
          return;
        }
        void paintAll();
      }, 40);
    }
  }

  function pause(): void {
    playing = false;
    if (playTicker !== null) {
      clearInterval(playTicker);
      playTicker = null;
    }
    stopScheduled();
  }

  async function seek(event: Event): Promise<void> {
    positionMs = Number((event.target as HTMLInputElement).value);
    if (playing) {
      wallStart = Date.now();
      posAtStart = positionMs;
      await scheduleAudio(positionMs / 1000);
    }
    for (const track of videoTracks) {
      track.frameIndex = 0;
      track.lastPainted = -1;
    }
    await paintAll();
  }

  function toggleMute(track: AudioTrack): void {
    track.gain = track.gain > 0 ? 0 : 1;
    const gain = gains.get(track.row.rec);
    if (gain) gain.gain.value = track.gain;
  }

  export function closeSession(): void {
    pause();
    if (audioCtx) {
      void audioCtx.close();
      audioCtx = null;
    }
    gains = new Map();
    videoTracks = [];
    audioTracks = [];
    open = false;
  }

  function fmtMs(ms: number): string {
    const s = Math.floor(ms / 1000);
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  }
</script>

{#if open}
  <div class="sessionplayer">
    <h4>session #{session.sess} — {tracks.length} track{tracks.length === 1 ? '' : 's'}</h4>
    {#if loadError}
      <p class="error">{loadError}</p>
    {/if}

    {#if videoTracks.length > 0}
      <div class="tiles" class:many={videoTracks.length > 1}>
        {#each videoTracks as track (track.row.rec)}
          <div class="tile">
            <canvas bind:this={track.canvas}></canvas>
            <span class="hud">{track.row.publisher}</span>
          </div>
        {/each}
      </div>
    {/if}

    <div class="controls">
      <button type="button" onclick={togglePlay}>{playing ? 'pause' : 'play'}</button>
      <input type="range" min="0" max={Math.max(1, durationMs)} value={positionMs} oninput={seek} />
      <span>{fmtMs(positionMs)} / {fmtMs(durationMs)}</span>
    </div>

    {#if audioTracks.length > 0}
      <div class="mixer">
        <span class="mixerlabel">audio</span>
        {#each audioTracks as track (track.row.rec)}
          <button
            type="button"
            class="voice"
            class:muted={track.gain === 0}
            onclick={() => toggleMute(track)}
          >
            {track.row.publisher} {track.gain > 0 ? '🔊' : '🔇'}
          </button>
        {/each}
      </div>
    {/if}

    <button type="button" class="close" onclick={closeSession}>close session</button>
  </div>
{/if}

<style>
  .sessionplayer {
    margin-top: 10px;
    border: 1px solid var(--accent);
    border-radius: 8px;
    padding: 10px;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  h4 {
    margin: 0;
    font-size: 13px;
  }
  .error {
    color: var(--danger);
    margin: 0;
  }
  .tiles {
    display: grid;
    gap: 6px;
  }
  .tiles.many {
    grid-template-columns: 1fr 1fr;
  }
  .tile {
    position: relative;
  }
  .tile canvas {
    width: 100%;
    background: #000;
    display: block;
    border-radius: 4px;
  }
  .hud {
    position: absolute;
    left: 4px;
    bottom: 4px;
    font-size: 10px;
    color: var(--fg-0);
    background: rgba(10, 12, 15, 0.72);
    border-radius: 4px;
    padding: 2px 5px;
  }
  .controls {
    display: flex;
    gap: 6px;
    align-items: center;
  }
  .controls input {
    flex: 1;
  }
  .mixer {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    align-items: center;
  }
  .mixerlabel {
    font-size: 10px;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    color: var(--fg-1);
  }
  .voice {
    background: none;
    border: 1px solid var(--line);
    border-radius: 4px;
    padding: 2px 6px;
    cursor: pointer;
    color: var(--fg-0);
    font-size: 11px;
  }
  .voice.muted {
    color: var(--fg-1);
  }
  .close {
    align-self: flex-start;
  }
</style>
