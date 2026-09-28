/**
 * Public clip share player (vod-completion_20260923 phase 3; refactored in
 * inline-clips_20260924 onto the shared @qord/clip-player core). Standalone:
 * no app shell, no login — the /c/<share-id> link is the key. This page is
 * now only DOM wiring; the decode/play/seek state machine and the meta
 * fetch live in the shared core (the same one the chat inline cards use).
 * Deliberately identity-free: the server's /meta endpoint exposes room/
 * date/size/duration only.
 *
 * Bundled to apps/web/public/clips-player.js (IIFE, dist root — the
 * /clips/* route shadows that path; see AGENTS.md):
 *   npm run build:clips-player
 */
import { ClipPlayerController, createClipAudioSink } from '@qord/clip-player';

async function main(): Promise<void> {
  const shareId = location.pathname.split('/').filter(Boolean).pop() ?? '';
  const metaLine = document.getElementById('meta')!;
  const errorLine = document.getElementById('error')!;
  const canvas = document.getElementById('stage') as HTMLCanvasElement;
  const slider = document.getElementById('seek') as HTMLInputElement;
  const counter = document.getElementById('counter')!;
  const playButton = document.getElementById('play') as HTMLButtonElement;

  const fail = (message: string) => {
    errorLine.textContent = message;
    errorLine.hidden = false;
  };
  if (!shareId) return fail('no clip id in the URL');

  // Mixed clips (mixed-recordings_20260925): the sink decodes + plays the
  // AUDIO chunks as the controller's playhead crosses them; paused/seeked
  // states drop everything scheduled.
  const audioSink = createClipAudioSink();
  const controller = new ClipPlayerController({
    shareId,
    onAudio: (event) => audioSink.handle(event),
    onState: (state) => {
      if (state !== 'playing') audioSink.reset();
    },
    onFrame: (frame, header, index) => {
      if (canvas.width !== header.width) canvas.width = header.width;
      if (canvas.height !== header.height) canvas.height = header.height;
      canvas.getContext('2d')!.putImageData(new ImageData(frame.pixels, header.width, header.height), 0, 0);
      counter.textContent = `${index + 1}/${controller.frameCount}`;
    },
  });

  if (!(await controller.load())) {
    return fail(
      controller.state === 'missing'
        ? 'this clip does not exist (or its link was revoked)'
        : 'clip bytes unavailable',
    );
  }
  const meta = controller.meta!;
  metaLine.textContent =
    `room ${meta.room} · ${new Date(meta.createdAt).toLocaleString()} · ` +
    `${Math.round(meta.sizeBytes / 1024)} kB · ${(meta.durationMs / 1000).toFixed(1)}s`;
  slider.max = String(controller.frameCount - 1);

  let playing = false;
  slider.addEventListener('input', () => {
    if (playing) {
      playing = false;
      playButton.textContent = 'play';
    }
    controller.seekFrame(Number(slider.value));
  });
  playButton.addEventListener('click', () => {
    playing = !playing;
    playButton.textContent = playing ? 'pause' : 'play';
    if (playing) controller.play();
    else controller.pause();
  });
}

void main().catch((e) => {
  const errorLine = document.getElementById('error');
  if (errorLine) {
    errorLine.textContent = `player failed: ${e instanceof Error ? e.message : String(e)}`;
    errorLine.hidden = false;
  }
});
