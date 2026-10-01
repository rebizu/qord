/**
 * qord clip editor page (clip-editor_20260924, modularized in
 * editor-polish_20260925 phase 1): composition shell for the /edit/<id>
 * page. The shell (editor.html) is static; this entry loads the EDL from
 * the gated /edits API, opens the room WS for the source catalog, probes
 * sources (sources.ts), and wires transport/inspector/save — delegating to
 * the focused modules: state (shared context), timeline (DOM + editing),
 * preview (frame loop), players (SegmentPlayer implementations), export
 * (offline render).
 *
 * Build (repo root): npm run build:editor
 */
import {
  RecordingListCollector,
  SessionListCollector,
  SfuConnection,
  listClips,
} from '@qord/protocol';
import {
  EditPlaybackClock,
  EditPlaybackDirector,
  HistoryStack,
  overlayBounds,
  validateEdl,
  type EditDecisions,
} from '@qord/editor';
import { editor, commitHistory, syncHistoryButtons } from './state';
import { readSession, SourceMedia, durationsOf, sameSource, waitUntil } from './sources';
import { SegmentVideoPlayer, SegmentAudioPlayer } from './players';
import { renderTimeline, setZoom, splitSelected, deleteSelected, syncToolButtons } from './timeline';
import { startFrameLoop } from './preview';
import { buildExport, runExport } from './export';
import { wireOverlayUI } from './overlays';
import { wireOverlayHandles, selectedOverlayHandles } from './overlay-handles';
import { wireMeters } from './meters';
import { lastLink, wireShareButton } from './share';
import { measureText } from './overlays';

const $ = (id: string): HTMLElement => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`missing #${id}`);
  return el;
};

function status(text: string): void {
  $('status').textContent = text;
}

function undo(): void {
  if (!editor.history || !editor.edl) return;
  const prev = editor.history.undo();
  if (prev === null) return;
  editor.edl = JSON.parse(prev);
  editor.selected = null;
  editor.rebuild(true);
  syncHistoryButtons();
}

function redo(): void {
  if (!editor.history || !editor.edl) return;
  const next = editor.history.redo();
  if (next === null) return;
  editor.edl = JSON.parse(next);
  editor.selected = null;
  editor.rebuild(true);
  syncHistoryButtons();
}

async function main(): Promise<void> {
  const token = readSession();
  const editId = Number(window.location.pathname.split('/')[2]);
  if (!Number.isInteger(editId)) throw new Error('bad edit id');

  const response = await fetch(`/edits/${editId}?token=${encodeURIComponent(token)}`);
  if (!response.ok) throw new Error(`edit load failed: HTTP ${response.status}`);
  const edit = (await response.json()) as { id: number; room: string; title: string; edl: string };
  const edl: EditDecisions = JSON.parse(edit.edl);
  $('edit-title').textContent = `${edit.title} · ${edit.room}`;

  // WS: source catalog for the room (listings are WS verbs).
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  const connection = new SfuConnection({ url: `${proto}://${location.host}/ws`, room: edit.room, name: '', token });
  await connection.connect();
  const recordings = new RecordingListCollector();
  const sessions = new SessionListCollector();
  connection.events.add((ev) => { recordings.push(ev); sessions.push(ev); });
  connection.send(`RECORDINGS room=${encodeURIComponent(edit.room)}`);
  connection.send(`SESSIONS room=${encodeURIComponent(edit.room)}`);
  await waitUntil(() => recordings.done() && sessions.done(), 5000);

  editor.history = new HistoryStack(JSON.stringify(edl));
  syncHistoryButtons();

  // Timeline state. Seeded trims (the panel's per-row "edit" writes a 10-min
  // upper bound) auto-heal to the probed source duration.
  const catalog = editor.catalog;
  const clampToProbed = (): void => {
    const durations = durationsOf(catalog);
    for (const seg of edl.segments) {
      const key = seg.source.kind === 'recording'
        ? `recording:${seg.source.id}`
        : `clip:${seg.source.kind === 'clip' ? seg.source.shareId : ''}`;
      const duration = durations[key];
      if (duration !== undefined && seg.toUs > duration) seg.toUs = Math.max(1, duration);
    }
    const problems = validateEdl(edl, durations);
    if (problems.length > 0) status(`EDL warnings: ${problems.join('; ')}`);
  };
  clampToProbed();

  const clock = new EditPlaybackClock(edl);
  const stage = $('stage') as HTMLCanvasElement;
  const ctx = stage.getContext('2d')!;
  const audioCtx = new AudioContext({ sampleRate: 48000 });
  const audioBus = audioCtx.createGain();
  audioBus.connect(audioCtx.destination);

  const director = new EditPlaybackDirector(edl, (segment) => {
    const catalogSource = catalog.find((c) => sameSource(c.source, segment.source));
    if (!catalogSource) return null;
    if (segment.lane.kind === 'audio') {
      if (!catalogSource.media.audio) return null;
      return new SegmentAudioPlayer(segment, catalogSource.media.audio, audioCtx, audioBus);
    }
    return new SegmentVideoPlayer(segment, catalogSource.media);
  });

  // Transport + timeline render BEFORE probing so the page is immediately
  // usable; sources and the refreshed timeline land when probes finish.
  renderTimeline(edl, catalog, clock, director, ctx, audioCtx);
  wireTransport();
  wireOverlayUI();
  wireOverlayHandles();
  wireMeters();
  wireSave(edl, token, editId);
  wireShareButton(editId, token);

  status('probing sources…');
  for (const row of recordings.rows()) {
    if (row.state !== 'completed') continue;
    try {
      const media = await SourceMedia.open(`/recordings/${row.rec}`, token);
      catalog.push({
        source: { kind: 'recording', id: row.rec },
        label: `${row.publisher} · rec ${row.rec}`,
        media,
        mediaKind: media.mediaKind,
        durationUs: media.durationUs,
      });
    } catch {
      status(`skipped rec ${row.rec} (probe failed)`);
    }
  }
  // Clips ride along as sources (spec debt: sources = everything). Decode
  // goes through the sessionless /clips/<share>/bytes endpoint.
  for (const row of recordings.rows()) {
    if (row.state !== 'completed') continue;
    const listed = await listClips({ baseUrl: '', recordingId: row.rec, token });
    if (!listed.ok) continue;
    for (const clip of listed.clips) {
      try {
        const media = await SourceMedia.open(`/clips/${clip.shareId}/bytes`, token);
        catalog.push({
          source: { kind: 'clip', shareId: clip.shareId },
          label: `clip · ${clip.uploader ?? 'unknown'}`,
          media,
          mediaKind: media.mediaKind,
          durationUs: media.durationUs,
        });
      } catch {
        status(`skipped clip ${clip.shareId} (probe failed)`);
      }
    }
  }
  renderSources(catalog);
  clampToProbed();
  editor.rebuild(true);
  status(catalog.length === 0 ? 'no completed sources in this room yet' : 'ready');
}

function renderSources(catalog: import('./sources').CatalogSource[]): void {
  const list = $('source-list');
  list.textContent = '';
  if (catalog.length === 0) {
    const li = document.createElement('li');
    li.textContent = 'no completed sources yet';
    list.appendChild(li);
    return;
  }
  for (const entry of catalog) {
    const li = document.createElement('li');
    li.tabIndex = 0;
    const name = document.createElement('span');
    name.className = 'name';
    name.textContent = entry.label;
    const meta = document.createElement('span');
    meta.className = 'meta';
    const chip = document.createElement('span');
    chip.className = `chip${entry.mediaKind === 'audio' ? ' audio' : ''}${entry.mediaKind === 'mixed' ? ' mixed' : ''}`;
    chip.textContent = entry.mediaKind;
    const dur = document.createElement('span');
    dur.textContent = `${(entry.durationUs / 1e6).toFixed(1)} s`;
    meta.append(chip, dur);
    const hint = document.createElement('span');
    hint.className = 'hint';
    hint.textContent = 'click to add to the timeline';
    li.append(name, meta, hint);
    const add = (): void => {
      window.dispatchEvent(new CustomEvent('editor-add-source', { detail: entry }));
    };
    li.onclick = add;
    li.onkeydown = (ev) => { if (ev.key === 'Enter' || ev.key === ' ') add(); };
    list.appendChild(li);
  }
}

/** Rebuilds the playback director + clock from the current EDL (after any
 * mutation) and re-renders the timeline. */
function rebuildPlayback(redrawOnly = false): void {
  if (!editor.edl || !editor.catalog || !editor.ctx || !editor.audioCtx || !editor.clock) return;
  const wasPlaying = editor.clock.playing;
  const position = editor.clock.position;
  editor.director?.dispose();
  const director = new EditPlaybackDirector(editor.edl, (segment) => {
    const catalogSource = editor.catalog!.find((c) => sameSource(c.source, segment.source));
    if (!catalogSource) return null;
    if (segment.lane.kind === 'audio') {
      if (!catalogSource.media.audio) return null;
      return new SegmentAudioPlayer(segment, catalogSource.media.audio, editor.audioCtx!, editor.audioCtx!.destination);
    }
    return new SegmentVideoPlayer(segment, catalogSource.media);
  });
  editor.director = director;
  const clock = new EditPlaybackClock(editor.edl);
  clock.seek(Math.min(position, clock.duration));
  if (wasPlaying && !redrawOnly) clock.play();
  editor.clock = clock;
  renderTimeline(editor.edl, editor.catalog, clock, director, editor.ctx, editor.audioCtx);
}
editor.rebuild = rebuildPlayback;
editor.commit = commitHistory;

function wireTransport(): void {
  startFrameLoop();

  // Selection duration readout (next to the timeline duration).
  const dockDur = document.getElementById('dock-dur');
  if (dockDur && !document.getElementById('sel-dur')) {
    const selDur = document.createElement('span');
    selDur.id = 'sel-dur';
    selDur.style.cssText = 'margin-left:10px;color:#8a93a3;';
    dockDur.after(selDur);
  }

  $('btn-play').onclick = () => { void editor.audioCtx?.resume(); editor.clock?.play(); };
  $('btn-stop').onclick = () => { editor.clock?.pause(); editor.clock?.seek(editor.clock.position); };
  $('btn-split').onclick = () => splitSelected();
  $('btn-delete').onclick = () => deleteSelected();
  const snapBtn = $('btn-snap');
  snapBtn.onclick = () => {
    editor.snapEnabled = !editor.snapEnabled;
    snapBtn.classList.toggle('active', editor.snapEnabled);
  };
  syncToolButtons(editor.clock);

  // Scrub: pointer on the ruler/empty timeline seeks (blocks keep their own
  // drag handlers).
  const timelineEl = $('timeline');
  const scrubTo = (ev: PointerEvent): void => {
    if (!editor.clock || !editor.tracksInner) return;
    const rect = editor.tracksInner.getBoundingClientRect();
    const frac = Math.min(1, Math.max(0, (ev.clientX - rect.left) / rect.width));
    editor.clock.seek(Math.round(frac * editor.clock.duration));
  };
  timelineEl.onpointerdown = (ev) => {
    if ((ev.target as HTMLElement).closest('.block')) return;
    ev.preventDefault();
    try { timelineEl.setPointerCapture(ev.pointerId); } catch { /* synthetic/lost pointer */ }
    scrubTo(ev);
    const move = (e: PointerEvent): void => scrubTo(e);
    const up = () => {
      timelineEl.removeEventListener('pointermove', move);
      timelineEl.removeEventListener('pointerup', up);
    };
    timelineEl.addEventListener('pointermove', move);
    timelineEl.addEventListener('pointerup', up);
  };

  // Keyboard shortcuts (ignored while typing in inputs).
  window.addEventListener('keydown', (ev) => {
    const t = ev.target as HTMLElement | null;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
    if (!editor.clock) return;
    switch (ev.key) {
      case ' ':
        ev.preventDefault();
        if (editor.clock.playing) editor.clock.pause(); else editor.clock.play();
        break;
      case 's': case 'S': splitSelected(); break;
      case 'Delete': case 'Backspace': deleteSelected(); break;
      case 'ArrowLeft': ev.preventDefault(); editor.clock.seek(editor.clock.position - 33_000); break;
      case 'ArrowRight': ev.preventDefault(); editor.clock.seek(editor.clock.position + 33_000); break;
      case 'Home': editor.clock.seek(0); break;
      case 'z': case 'Z':
        if (ev.ctrlKey || ev.metaKey) { ev.preventDefault(); if (ev.shiftKey) redo(); else undo(); }
        break;
      case 'y': case 'Y':
        if (ev.ctrlKey || ev.metaKey) { ev.preventDefault(); redo(); }
        break;
    }
  });

  // Inspector: bind the selected segment's fade/crossfade fields (ms) and
  // the EDL v4 gain/pan fields.
  const insIn = document.getElementById('ins-fadein') as HTMLInputElement | null;
  const insOut = document.getElementById('ins-fadeout') as HTMLInputElement | null;
  const insX = document.getElementById('ins-xfade') as HTMLInputElement | null;
  const insGain = document.getElementById('ins-gain') as HTMLInputElement | null;
  const insPan = document.getElementById('ins-pan') as HTMLInputElement | null;
  const populate = (): void => {
    const sel = editor.selected;
    const set = (el: HTMLInputElement | null, us: number | undefined) => {
      if (el) el.value = us === undefined ? '' : String(Math.round(us / 1000));
    };
    set(insIn, sel?.fadeInUs);
    set(insOut, sel?.fadeOutUs);
    set(insX, sel?.transition?.us);
    if (insGain) insGain.value = sel?.gain === undefined ? '' : String(sel.gain);
    if (insPan) insPan.value = sel?.pan === undefined ? '' : String(sel.pan);
  };
  const bind = (el: HTMLInputElement | null, apply: (us: number) => void): void => {
    if (!el) return;
    el.addEventListener('change', () => {
      if (!editor.selected) { el.value = ''; return; }
      const ms = Number(el.value);
      if (!Number.isFinite(ms) || ms <= 0) { apply(0); } else { apply(Math.round(ms * 1000)); }
      editor.rebuild(true);
      commitHistory();
    });
  };
  bind(insIn, (us) => { if (editor.selected) editor.selected.fadeInUs = us || undefined; });
  bind(insOut, (us) => { if (editor.selected) editor.selected.fadeOutUs = us || undefined; });
  bind(insX, (us) => {
    if (!editor.selected) return;
    editor.selected.transition = us > 0 ? { kind: 'crossfade', us } : undefined;
  });
  // EDL v4 gain/pan: empty clears back to the defaults (unity/center);
  // out-of-range clamps to the validateEdl bounds.
  const bindScalar = (
    el: HTMLInputElement | null,
    lo: number,
    hi: number,
    apply: (v: number | undefined) => void,
  ): void => {
    if (!el) return;
    el.addEventListener('change', () => {
      if (!editor.selected) { el.value = ''; return; }
      const raw = el.value.trim();
      if (raw === '') { apply(undefined); }
      else {
        const v = Number(raw);
        apply(Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : undefined);
      }
      editor.rebuild(true);
      commitHistory();
    });
  };
  bindScalar(insGain, 0, 2, (v) => { if (editor.selected) editor.selected.gain = v; });
  bindScalar(insPan, -1, 1, (v) => { if (editor.selected) editor.selected.pan = v; });
  const inspectorTick = setInterval(populate, 250);

  $('btn-undo').onclick = () => undo();
  $('btn-redo').onclick = () => redo();
  $('btn-zoom-in').onclick = () => setZoom(editor.zoomIndex + 1);
  $('btn-zoom-out').onclick = () => setZoom(editor.zoomIndex - 1);
  $('btn-zoom-fit').onclick = () => setZoom(0);
  syncHistoryButtons();
  $('btn-export').onclick = () => void runExport();
}

function wireSave(edl: EditDecisions, token: string, editId: number): void {
  $('btn-save').onclick = async () => {
    status('saving…');
    try {
      const res = await fetch(`/edits/${editId}?token=${encodeURIComponent(token)}`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(edl),
      });
      status(res.ok ? 'saved' : `save failed: HTTP ${res.status}`);
    } catch (e) {
      status(`save failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  };
}

// Dev/debug hook (voiceSession precedent): lets a console or driver drive
// the editor deterministically without synthetic pointer gymnastics.
(window as unknown as { __qordEditor?: unknown }).__qordEditor = {
  get edl() { return editor.edl; },
  get clock() { return editor.clock; },
  get snapEnabled() { return editor.snapEnabled; },
  get selected() { return editor.selected; },
  get selectedOverlay() { return editor.selectedOverlay; },
  get shareLink() { return lastLink(); },
  overlayHandles() { return selectedOverlayHandles(); },
  rebuild(redrawOnly?: boolean) { editor.rebuild(redrawOnly); },
  // editor-share-mix_20261001 phase 4: live audio chains + in-place export
  // rendering (no download) for the audio-param pass and gates.
  audioChain() {
    return (editor.director?.active ?? [])
      .filter((p) => 'chain' in p)
      .map((p) => (p as unknown as { chain: { gain: number; pan: number } }).chain);
  },
  commit() { editor.commit(); },
  overlayBoundsOf(ov: EditDecisions['overlays'] extends (infer O)[] | undefined ? O : never) {
    if (!editor.ctx) return null;
    return overlayBounds(ov, editor.ctx.canvas.width, editor.ctx.canvas.height, editor.clock?.position ?? 0, measureText);
  },
  exportBytes() { return buildExport((text) => status(text)); },
  select(seg: EditDecisions['segments'][number] | null): void {
    editor.selected = seg;
    syncToolButtons(editor.clock);
  },
};

main().catch((e: unknown) => {
  const box = document.createElement('div');
  box.className = 'error';
  box.textContent = `editor failed: ${e instanceof Error ? e.message : String(e)}`;
  document.body.appendChild(box);
});
