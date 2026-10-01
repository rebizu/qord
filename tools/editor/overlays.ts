/**
 * Editor text overlays (editor-polish_20260925 phase 3): the ONE overlay
 * draw path (preview frame loop AND export compositing both call
 * drawOverlays → overlayLayout for identical output) plus the form UI to
 * add/edit/remove overlays.
 */
import { moveOverlay, overlayBounds, overlayLayout, OVERLAY_LINE_HEIGHT, type TextMeasurer, type TextOverlay } from '@qord/editor';
import { editor, commitHistory } from './state';

const $ = (id: string): HTMLElement => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`missing #${id}`);
  return el;
};

/** Browser text measurer over the shared draw context — the injected
 * measurer @qord/editor's geometry math takes (the handles module and
 * hit-testing share it). */
export const measureText: TextMeasurer = (line, fontPx, fontFamily) => {
  // A detached offscreen context is enough for measureText.
  const ctx = measureCtx ??= new OffscreenCanvas(0, 0).getContext('2d')!;
  ctx.font = `${fontPx}px ${fontFamily}`;
  return ctx.measureText(line).width;
};
let measureCtx: OffscreenCanvasRenderingContext2D | null = null;

/** Draws every active overlay at `us` over the composite. Shared by the
 * preview frame loop, the export renderer AND the /e/<share> replay page
 * (editor-share-mix_20261001, which passes its own EDL's overlays) — one
 * path, identical output. Multi-line (editor-followups_20260928): lines
 * stack at OVERLAY_LINE_HEIGHT around the anchor via overlayBounds'
 * per-line layout — the same math the hit-test and handles consume. */
export function drawOverlays(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  width: number,
  height: number,
  us: number,
  overlays: readonly TextOverlay[] = editor.edl?.overlays ?? [],
): void {
  for (const ov of overlays) {
    const lay = overlayLayout(ov, width, height, us);
    if (lay === null) continue;
    const b = overlayBounds(ov, width, height, us, measureText);
    if (b === null) continue;
    drawOne(ctx, lay, b, ov.opacity ?? 1);
  }
}

function drawOne(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  lay: NonNullable<ReturnType<typeof overlayLayout>>,
  b: NonNullable<ReturnType<typeof overlayBounds>>,
  opacity: number,
): void {
  ctx.save();
  // EDL v5 (editor-qol_20261001): per-overlay opacity — inside save/
  // restore, so the composite's own alpha is untouched.
  ctx.globalAlpha = opacity;
  ctx.translate(lay.x, lay.y);
  if (lay.rotation !== 0) ctx.rotate((lay.rotation * Math.PI) / 180);
  ctx.font = `${lay.fontPx}px ${lay.fontFamily}`;
  ctx.textBaseline = 'middle';
  ctx.fillStyle = lay.color;
  for (const line of b.lines) {
    // Per-line align in TEXT space: x offset from the anchor to where this
    // line's align edge sits (bounds are computed in the same space).
    const x = lay.align === 'left' ? 0 : lay.align === 'right' ? -line.width : -line.width / 2;
    ctx.textAlign = 'left';
    ctx.fillText(line.text, x, line.centerY - b.height / 2);
  }
  ctx.restore();
}

/** Injects the "text" toolbar button + overlay editor panel. Idempotent. */
export function wireOverlayUI(): void {
  if (document.getElementById('btn-overlay')) return;
  const btn = document.createElement('button');
  btn.id = 'btn-overlay';
  btn.textContent = 'text';
  btn.title = 'add a text overlay at the playhead';
  const split = document.getElementById('btn-split');
  split?.before(btn);

  const panel = document.createElement('div');
  panel.id = 'overlay-panel';
  panel.className = 'overlay-panel';
  panel.hidden = true;
  // The static shell has no stylesheet entry for the panel — pin it so it
  // floats over the media rail instead of pushing the timeline down.
  panel.style.cssText =
    'position:fixed;left:8px;bottom:8px;z-index:20;background:#16181d;' +
    'border:1px solid #2a2e37;border-radius:8px;padding:8px;display:flex;' +
    'flex-direction:column;gap:6px;max-width:640px;color:#e8e8e8;' +
    "font-family:inherit;font-size:13px;";
  document.body.appendChild(panel);
  // Row styling (rows are built dynamically; a one-time style node keeps
  // the shell untouched).
  if (!document.getElementById('overlay-panel-style')) {
    const style = document.createElement('style');
    style.id = 'overlay-panel-style';
    style.textContent =
      '.overlay-row{display:flex;gap:6px;align-items:center;padding:3px 6px;border-radius:6px;cursor:pointer;}'
      + '.overlay-row.selected{background:#1c2a3f;outline:1px solid #4da3ff;}'
      + '.overlay-row input[type=text]{flex:1;}';
    document.head.appendChild(style);
  }
  btn.onclick = () => {
    panel.hidden = !panel.hidden;
    renderPanel();
  };
  // Canvas selection (overlay-handles) highlights + scrolls to the row;
  // a drag END re-renders so the number fields show the new values.
  window.addEventListener('editor-overlay-selected', () => {
    if (!panel.hidden) renderPanel();
    syncPanelSelection();
  });
}

/** Toggles the selected class on existing rows (cheap, no rebuild). */
function syncPanelSelection(): void {
  const overlays = editor.edl?.overlays ?? [];
  for (const row of document.querySelectorAll<HTMLElement>('#overlay-panel .overlay-row')) {
    const at = Number(row.dataset.overlayIndex);
    const selected = at >= 0 && overlays[at] !== undefined && overlays[at] === editor.selectedOverlay;
    row.classList.toggle('selected', selected);
    if (selected) row.scrollIntoView({ block: 'nearest' });
  }
}

function defaultOverlay(): { text: string; startUs: number; endUs: number } {
  const startUs = Math.round(editor.clock?.position ?? 0);
  return { text: 'text', startUs, endUs: startUs + 3_000_000 };
}

function renderPanel(): void {
  const panel = $('overlay-panel') as HTMLElement;
  const overlays = editor.edl?.overlays ?? [];
  panel.textContent = '';
  const title = document.createElement('strong');
  title.textContent = 'text overlays';
  panel.appendChild(title);

  const add = document.createElement('button');
  add.textContent = '+ add';
  add.onclick = () => {
    if (!editor.edl) return;
    editor.edl.overlays = [...(editor.edl.overlays ?? []), defaultOverlay()];
    editor.commit();
    renderPanel();
  };
  panel.appendChild(add);

  overlays.forEach((ov, i) => {
    const row = document.createElement('div');
    row.className = 'overlay-row';
    row.dataset.overlayIndex = String(i);
    // Row click selects on canvas too (symmetric with canvas → panel).
    row.onclick = (ev) => {
      const tag = (ev.target as HTMLElement).tagName;
      // TEXTAREA included: clicking into the multi-line editor must not
      // re-select + rebuild the panel (focus/caret would be destroyed).
      if (tag === 'INPUT' || tag === 'BUTTON' || tag === 'SELECT' || tag === 'TEXTAREA') return;
      editor.selectedOverlay = ov;
      window.dispatchEvent(new CustomEvent('editor-overlay-selected'));
    };
    // Multi-line (editor-followups_20260928 phase 3): a textarea — \n in
    // ov.text is a plain string, so EDL v3 stays additive-compatible; the
    // shared draw path stacks the lines.
    const label = document.createElement('textarea');
    label.value = ov.text;
    label.title = 'overlay text (newline = line break)';
    label.rows = Math.min(4, Math.max(1, ov.text.split('\n').length));
    label.onchange = () => {
      ov.text = label.value.replace(/\n+$/, '') || 'text';
      label.rows = Math.min(4, Math.max(1, ov.text.split('\n').length));
      editor.commit();
    };
    const remove = document.createElement('button');
    remove.textContent = '×';
    remove.title = 'remove overlay';
    remove.onclick = () => {
      editor.edl?.overlays?.splice(i, 1);
      if (editor.selectedOverlay === ov) editor.selectedOverlay = null;
      editor.commit();
      renderPanel();
    };
    // Z-order (editor-qol_20261001 phase 3): array order IS z — bring
    // forward = +1, send backward = −1, through moveOverlay (clamped,
    // non-mutating) + history.
    const zBtn = (label: string, title: string, delta: number): HTMLButtonElement => {
      const btn = document.createElement('button');
      btn.textContent = label;
      btn.title = title;
      btn.onclick = () => {
        if (!editor.edl?.overlays) return;
        editor.edl.overlays = moveOverlay(editor.edl.overlays, i, delta);
        editor.commit();
        renderPanel();
      };
      return btn;
    };
    row.append(label, zBtn('▲', 'bring forward (draw on top)', 1), zBtn('▼', 'send backward', -1), remove);
    panel.appendChild(row);

    const grid = document.createElement('div');
    grid.className = 'overlay-grid';
    const num = (name: string, value: number, step: string, apply: (v: number) => void): HTMLInputElement => {
      const input = document.createElement('input');
      input.type = 'number';
      input.step = step;
      input.value = String(value);
      input.title = name;
      input.onchange = () => {
        const v = Number(input.value);
        if (Number.isFinite(v)) {
          apply(v);
          editor.commit();
        }
      };
      grid.append(input);
      return input;
    };
    num('start s', ov.startUs / 1e6, '0.1', (v) => { ov.startUs = Math.max(0, Math.round(v * 1e6)); });
    num('end s', ov.endUs / 1e6, '0.1', (v) => { ov.endUs = Math.max(ov.startUs + 1000, Math.round(v * 1e6)); });
    num('x', ov.x ?? 0.5, '0.05', (v) => { ov.x = clamp01(v); });
    num('y', ov.y ?? 0.9, '0.05', (v) => { ov.y = clamp01(v); });
    num('size', ov.fontSize ?? 24, '1', (v) => { ov.fontSize = Math.max(1, v); });
    num('rot', ov.rotation ?? 0, '1', (v) => { ov.rotation = v; });
    num('alpha', ov.opacity ?? 1, '0.05', (v) => { ov.opacity = clamp01(v); });

    const color = document.createElement('input');
    color.type = 'color';
    color.value = toHex(ov.color ?? '#ffffff');
    color.onchange = () => { ov.color = color.value; editor.commit(); };
    grid.appendChild(color);

    const align = document.createElement('select');
    for (const a of ['left', 'center', 'right']) {
      const opt = document.createElement('option');
      opt.value = a;
      opt.textContent = a;
      align.appendChild(opt);
    }
    align.value = ov.align ?? 'center';
    align.onchange = () => { ov.align = align.value as 'left' | 'center' | 'right'; editor.commit(); };
    grid.appendChild(align);

    // EDL v5 (editor-qol_20261001 phase 5): font palette + auto-wrap.
    const font = document.createElement('select');
    for (const key of ['sans', 'serif', 'mono'] as const) {
      const opt = document.createElement('option');
      opt.value = key;
      opt.textContent = key;
      font.appendChild(opt);
    }
    font.value = ov.font ?? 'sans';
    font.title = 'font family';
    font.onchange = () => {
      ov.font = font.value as 'sans' | 'serif' | 'mono';
      editor.rebuild(true);
      editor.commit();
    };
    grid.appendChild(font);

    const wrap = document.createElement('input');
    wrap.type = 'checkbox';
    wrap.checked = ov.maxWidth !== undefined;
    wrap.title = 'wrap text at the width below (viewport fraction)';
    wrap.onchange = () => {
      ov.maxWidth = wrap.checked ? Math.max(0.05, Math.min(1, Number(widthInput?.value ?? 0.5) || 0.5)) : undefined;
      editor.rebuild(true);
      editor.commit();
      renderPanel();
    };
    grid.appendChild(wrap);

    let widthInput: HTMLInputElement | null = null;
    widthInput = document.createElement('input');
    widthInput.type = 'number';
    widthInput.step = '0.05';
    widthInput.value = String(ov.maxWidth ?? 0.5);
    widthInput.title = 'wrap width (viewport fraction 0.05–1)';
    widthInput.style.width = '56px';
    widthInput.onchange = () => {
      const v = Number(widthInput!.value);
      if (Number.isFinite(v) && wrap.checked) {
        ov.maxWidth = Math.max(0.05, Math.min(1, v));
        editor.rebuild(true);
        editor.commit();
      }
    };
    grid.appendChild(widthInput);
    panel.appendChild(grid);
  });
}

function clamp01(n: number): number {
  return Math.max(0, Math.min(1, n));
}

function toHex(color: string): string {
  if (/^#[0-9a-f]{6}$/i.test(color)) return color;
  if (/^#[0-9a-f]{3}$/i.test(color)) {
    return `#${color[1]}${color[1]}${color[2]}${color[2]}${color[3]}${color[3]}`;
  }
  return '#ffffff';
}
