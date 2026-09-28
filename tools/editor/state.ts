/**
 * Editor shared state (editor-polish_20260925 phase 1, extracted from
 * page.ts): one mutable context the focused modules read and write —
 * replaces the monolith's module-level globals. `rebuild` and `commit` are
 * injected by page.ts (the composition shell) so modules never import each
 * other cyclically.
 */
import {
  snapTo,
  type EditDecisions,
  type EditPlaybackClock,
  type EditPlaybackDirector,
  type EditSegment,
  type HistoryStack,
  type TextOverlay,
} from '@qord/editor';
import type { CatalogSource } from './sources';

export const ZOOMS = [1, 2, 4, 8, 16];

export interface EditorState {
  edl: EditDecisions | null;
  catalog: CatalogSource[];
  clock: EditPlaybackClock | null;
  director: EditPlaybackDirector | null;
  ctx: CanvasRenderingContext2D | null;
  audioCtx: AudioContext | null;
  /** The 33 ms frame loop handle (timer-driven, never rAF). */
  pump: ReturnType<typeof setInterval> | null;
  selected: EditSegment | null;
  /** The selected text overlay (editor-followups_20260928): canvas
   * handles + the panel highlight follow it. */
  selectedOverlay: TextOverlay | null;
  snapEnabled: boolean;
  history: HistoryStack | null;
  tracksInner: HTMLElement | null;
  zoomIndex: number;
  /** Redraws the timeline + rebuilds playback (injected by page.ts). */
  rebuild: (redrawOnly?: boolean) => void;
  /** Snapshots the EDL into history after a completed mutation. */
  commit: () => void;
}

export const editor: EditorState = {
  edl: null,
  catalog: [],
  clock: null,
  director: null,
  ctx: null,
  audioCtx: null,
  pump: null,
  selected: null,
  selectedOverlay: null,
  snapEnabled: true,
  history: null,
  tracksInner: null,
  zoomIndex: 0,
  rebuild: () => {},
  commit: () => {},
};

/** Snapshot the current EDL after a completed mutation. */
export function commitHistory(): void {
  if (editor.history && editor.edl) editor.history.commit(JSON.stringify(editor.edl));
  syncHistoryButtons();
}

export function syncHistoryButtons(): void {
  const undoBtn = document.getElementById('btn-undo') as HTMLButtonElement | null;
  const redoBtn = document.getElementById('btn-redo') as HTMLButtonElement | null;
  if (undoBtn) undoBtn.disabled = !editor.history?.canUndo;
  if (redoBtn) redoBtn.disabled = !editor.history?.canRedo;
}

/** Snap with the magnet toggle applied (raw passthrough when off). */
export function magnet(rawUs: number, targets: number[], thresholdUs: number): number {
  return editor.snapEnabled ? snapTo(rawUs, targets, thresholdUs) : rawUs;
}
