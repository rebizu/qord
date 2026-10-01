/**
 * Editor level meters (editor-polish_20260925 phase 5): per-audio-lane RMS
 * bars during playback, computed from the decoded PCM at the playhead
 * (rmsWindow) — not from the audio graph, so they work with the
 * pre-scheduled buffer players.
 */
import { rmsWindow, segmentsActiveAt, type EditDecisions } from '@qord/editor';
import { sameSource, type CatalogSource } from './sources';
import { editor } from './state';

let meterCanvas: HTMLCanvasElement | null = null;

/** Injects the meter canvas next to the transport readout. Idempotent. */
export function wireMeters(): void {
  if (meterCanvas) return;
  const pos = document.getElementById('pos');
  if (!pos) return;
  const canvas = document.createElement('canvas');
  canvas.id = 'level-meters';
  canvas.width = 60;
  canvas.height = 18;
  canvas.style.cssText = 'vertical-align:middle;margin-left:8px;';
  pos.after(canvas);
  meterCanvas = canvas;
}

/** Draws one RMS bar per audio lane (0 = -inf dB, right = loud). Shared by
 * the editor frame loop and the /e/<share> replay page (editor-share-mix
 * _20261001, which passes its own EDL + catalog) — one implementation. */
export function drawMeters(
  us: number,
  state: { edl: EditDecisions | null; catalog: CatalogSource[] } = editor,
): void {
  const canvas = meterCanvas;
  const edl = state.edl;
  if (!canvas || !edl) return;
  const ctx = canvas.getContext('2d')!;
  const laneCount = Math.max(1, edl.lanes.audio);
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  for (let lane = 0; lane < laneCount; lane++) {
    let rms = 0;
    for (const seg of segmentsActiveAt(edl, us)) {
      if (seg.lane.kind !== 'audio' || seg.lane.index !== lane) continue;
      const entry = state.catalog.find((c) => sameSource(c.source, seg.source));
      const track = entry?.media.audio;
      if (!track) continue;
      const usInSeg = us - seg.startUs + seg.fromUs;
      const center = Math.floor((usInSeg / 1e6) * track.rate);
      const win = Math.floor(track.rate * 0.05); // 50 ms window
      const env = rmsWindow(track.samples, center - win / 2, center + win / 2);
      // fades + base gain shape what the listener hears — apply both to
      // the meter (EDL v4: the pan half doesn't change loudness)
      const rel = us - seg.startUs;
      const span = seg.toUs - seg.fromUs;
      let gain = seg.gain ?? 1;
      if (seg.fadeInUs) gain *= Math.min(1, Math.max(0, rel / seg.fadeInUs));
      if (seg.fadeOutUs) gain *= Math.min(1, Math.max(0, (span - rel) / seg.fadeOutUs));
      rms = Math.max(rms, env * gain);
    }
    const y = lane * (canvas.height / laneCount);
    const barH = canvas.height / laneCount - 2;
    ctx.fillStyle = '#22252b';
    ctx.fillRect(0, y + 1, canvas.width, barH);
    const w = Math.min(1, rms * 2.5) * canvas.width; // perceptual stretch
    ctx.fillStyle = w > canvas.width * 0.85 ? '#e05555' : '#4da3ff';
    ctx.fillRect(0, y + 1, w, barH);
  }
}
