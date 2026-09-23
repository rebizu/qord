/**
 * Public clip share player (vod-completion_20260923 phase 3). Standalone:
 * no app shell, no login — the /c/<share-id> link is the key. The page
 * fetches public metadata and the opaque clip bytes, then decodes + scrubs
 * with the same QovStreamingDecoder the in-app replay uses. Deliberately
 * identity-free: the server's /meta endpoint exposes room/date/size/
 * duration only.
 *
 * Bundled to apps/web/public/clips/player.js (IIFE, no build-time app deps):
 *   esbuild tools/clips-player/player.ts --bundle --format=iife \
 *     --outfile=apps/web/public/clips/player.js --log-level=warning
 * (npm run build:clips-player)
 */
import { HttpRangeDataSource } from '@qord/protocol';
import { QovStreamingDecoder } from '@qord/qov';

interface ClipMeta {
  room: string;
  createdAt: number;
  durationMs: number;
  sizeBytes: number;
}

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

  // Public metadata: room, date, size, duration. No identities exist here.
  let meta: ClipMeta | null = null;
  try {
    const response = await fetch(`/clips/${shareId}/meta`);
    if (!response.ok) throw new Error(`status ${response.status}`);
    meta = (await response.json()) as ClipMeta;
  } catch {
    return fail('this clip does not exist (or its link was revoked)');
  }
  metaLine.textContent =
    `room ${meta.room} · ${new Date(meta.createdAt).toLocaleString()} · ` +
    `${Math.round(meta.sizeBytes / 1024)} kB · ${(meta.durationMs / 1000).toFixed(1)}s`;

  // Range-served bytes into the replay decoder — identical machinery to the
  // in-app player, just pointed at the sessionless endpoint.
  const source = new HttpRangeDataSource({ url: `/clips/${shareId}/bytes` });
  if (!(await source.init())) return fail('clip bytes unavailable');
  const decoder = new QovStreamingDecoder(source);
  await decoder.parseHeader();
  await decoder.buildIndex(false);
  const count = decoder.frameCount;
  if (count < 1) return fail('clip has no decodable frames');
  slider.max = String(count - 1);

  async function paint(index: number): Promise<void> {
    const frame = await decoder.decodeFrame(index);
    const header = decoder.getHeader();
    if (!frame || !header) return;
    if (canvas.width !== header.width || canvas.height !== header.height) {
      canvas.width = header.width;
      canvas.height = header.height;
    }
    canvas.getContext('2d')!.putImageData(new ImageData(frame.pixels, header.width, header.height), 0, 0);
    counter.textContent = `${index + 1}/${count}`;
  }

  let index = 0;
  let playing = false;
  await paint(0);

  slider.addEventListener('input', () => {
    playing = false;
    index = Number(slider.value);
    void paint(index);
  });
  playButton.addEventListener('click', () => {
    playing = !playing;
    playButton.textContent = playing ? 'pause' : 'play';
    if (!playing) return;
    // Timer-driven, not rAF: background tabs pause rAF and would stall.
    void (async () => {
      while (playing && index < count - 1) {
        index++;
        slider.value = String(index);
        await paint(index);
        await new Promise((r) => setTimeout(r, 33));
      }
      playing = false;
      playButton.textContent = 'play';
    })();
  });
}

void main().catch((e) => {
  const errorLine = document.getElementById('error');
  if (errorLine) {
    errorLine.textContent = `player failed: ${e instanceof Error ? e.message : String(e)}`;
    errorLine.hidden = false;
  }
});
