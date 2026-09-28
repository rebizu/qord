<script lang="ts">
  // Inline clip card (inline-clips_20260924 phase 2): a chat message
  // containing a clip link renders one of these per link. Collapsed, it
  // shows only public /meta data — no clip bytes load until the user
  // clicks play (bad-internet positioning: fast-scrolling chat must stay
  // cheap). Click loads the ranged bytes, decodes frame 0, and plays;
  // pause/seek inline. Decode machinery comes from the shared
  // @qord/clip-player core (same one as the /c/<id> page); errors stay on
  // the card and never block the message list.
  import { ClipPlayerController, createClipAudioSink, fetchClipMeta, type ClipMeta } from '@qord/clip-player';

  let { shareId }: { shareId: string } = $props();

  let meta = $state<ClipMeta | null>(null);
  let failed = $state(false);
  let expanded = $state(false);
  let playing = $state(false);
  let frameIndex = $state(0);
  let frameCount = $state(0);
  let canvas: HTMLCanvasElement | undefined = $state();
  let controller: ClipPlayerController | null = null;
  let started = false;
  let starting = false;

  $effect(() => {
    let cancelled = false;
    void fetchClipMeta((input: RequestInfo | URL) => fetch(input), shareId).then((m) => {
      if (!cancelled) {
        meta = m;
        // A link whose clip is gone (deleted/revoked) must show the dead
        // state immediately, not spin as "loading" forever.
        if (!m) failed = true;
      }
    });
    return () => {
      cancelled = true;
      controller?.dispose();
      controller = null;
    };
  });

  function toggle(): void {
    if (starting) return; // a load is already in flight — no second controller
    if (playing) {
      controller?.pause();
      playing = false;
      return;
    }
    void (async () => {
      if (!controller) {
        starting = true;
        // Mixed clips (mixed-recordings_20260925): audio chunks the playhead
        // crosses go through the sink; every paused/seeked state resets it.
        const audioSink = createClipAudioSink();
        controller = new ClipPlayerController({
          shareId,
          // Keep the button label honest when the core pauses itself at the
          // end of the stream.
          onState: (state) => {
            if (state !== 'playing') {
              playing = false;
              audioSink.reset();
            }
          },
          onAudio: (event) => audioSink.handle(event),
          onFrame: (frame, header, index) => {
            if (!canvas) return;
            if (canvas.width !== header.width) canvas.width = header.width;
            if (canvas.height !== header.height) canvas.height = header.height;
            canvas.getContext('2d')!.putImageData(new ImageData(frame.pixels, header.width, header.height), 0, 0);
            frameIndex = index;
          },
        });
        expanded = true;
        if (!(await controller.load())) {
          failed = true;
          expanded = false;
          starting = false;
          return;
        }
        frameCount = controller.frameCount;
      }
      starting = false;
      started = true;
      controller.play();
      playing = true;
    })();
  }

  function seek(event: Event): void {
    if (!controller) return;
    if (playing) {
      controller.pause();
      playing = false;
    }
    controller.seekFrame(Number((event.target as HTMLInputElement).value));
  }

  function fmtDuration(ms: number): string {
    return `${(ms / 1000).toFixed(1)}s`;
  }
  function fmtDate(ms: number): string {
    return new Date(ms).toLocaleString();
  }
</script>

<div class="clipcard">
  {#if failed}
    <span class="dead">clip unavailable (deleted or revoked)</span>
  {:else if !meta}
    <span class="dead">loading clip…</span>
  {:else}
    <button type="button" class="head" onclick={toggle}>
      <span class="mark">▶ clip</span>
      <span class="meta">
        {meta.room} · {fmtDate(meta.createdAt)} · {Math.round(meta.sizeBytes / 1024)} kB ·
        {fmtDuration(meta.durationMs)}
      </span>
    </button>
    {#if expanded}
      <canvas bind:this={canvas}></canvas>
      {#if started}
        <div class="controls">
          <button type="button" onclick={toggle}>{playing ? 'pause' : 'play'}</button>
          <input type="range" min="0" max={Math.max(0, frameCount - 1)} value={frameIndex} oninput={seek} />
          <span class="pos">{frameIndex + 1}/{frameCount}</span>
        </div>
      {/if}
    {/if}
  {/if}
</div>

<style>
  .clipcard {
    margin: 3px 0 0;
    border: 1px solid var(--line);
    border-radius: 6px;
    padding: 4px 6px;
    display: flex;
    flex-direction: column;
    gap: 4px;
    max-width: 420px;
  }
  .head {
    background: none;
    border: none;
    padding: 0;
    display: flex;
    gap: 6px;
    align-items: baseline;
    cursor: pointer;
    text-align: left;
    color: var(--fg-0);
    font: inherit;
    font-size: 12px;
  }
  .head:hover .mark {
    text-decoration: underline;
  }
  .mark {
    color: var(--accent);
    font-weight: 600;
    white-space: nowrap;
  }
  .meta {
    color: var(--fg-1);
    font-size: 11px;
  }
  .dead {
    color: var(--fg-1);
    font-size: 11px;
  }
  canvas {
    width: 100%;
    background: #000;
    border-radius: 4px;
    display: block;
  }
  .controls {
    display: flex;
    gap: 6px;
    align-items: center;
    font-size: 11px;
  }
  .controls input {
    flex: 1;
  }
  .pos {
    color: var(--fg-1);
  }
</style>
