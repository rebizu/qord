/**
 * Editor preview (editor-polish_20260925 phase 1, extracted from page.ts):
 * the timer-driven frame loop that composites the stage canvas and drives
 * the playhead/position readout. Interval, NEVER rAF — background tabs
 * suspend rAF and playback would silently freeze (M2 sender lesson).
 */
import { crossfadeAlpha, fadeAlpha, paintRects } from '@qord/editor';
import { editor } from './state';

const $ = (id: string): HTMLElement => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`missing #${id}`);
  return el;
};

/** Starts the 33 ms compositing loop (replaces any previous loop). */
export function startFrameLoop(): void {
  const frame = (): void => {
    if (editor.clock && editor.director && editor.ctx && editor.edl) {
      const us = editor.clock.tick(performance.now());
      const rects = paintRects(editor.edl, 640, 360);
      for (const player of editor.director.tick(us)) {
        const laneIndex = player.segment.lane.kind === 'video' ? player.segment.lane.index : -1;
        if (laneIndex >= 0 && rects[laneIndex]) {
          player.paint(editor.ctx, rects[laneIndex]!, fadeAlpha(player.segment, us) * crossfadeAlpha(player.segment, us));
        }
      }
      $('pos').textContent = `${(us / 1e6).toFixed(1)} / ${(editor.clock.duration / 1e6).toFixed(1)} s`;
      const playhead = document.getElementById('playhead');
      if (playhead) {
        playhead.style.left = `${(us / Math.max(1, editor.clock.duration)) * 100}%`;
      }
      const splitBtn = document.getElementById('btn-split') as HTMLButtonElement | null;
      if (splitBtn && editor.selected) {
        const endUs = editor.selected.startUs + (editor.selected.toUs - editor.selected.fromUs);
        splitBtn.disabled = !(us > editor.selected.startUs + 1000 && us < endUs - 1000);
      }
    }
  };
  if (editor.pump !== null) clearInterval(editor.pump);
  editor.pump = setInterval(frame, 33);
}
