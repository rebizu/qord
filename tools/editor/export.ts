/**
 * Editor export (editor-polish_20260925 phase 1, extracted verbatim from
 * page.ts): the offline render pass — composite every plan frame on an
 * offscreen canvas, encode QOV video, mix pre-decoded audio PCM and encode
 * QOA, then download header + chunks + END as one .qov.
 */
import {
  crossfadeAlpha,
  segmentAudioParams,
  renderPlan,
  QOV_END_MARKER,
  paintRects,
  type EditDecisions,
  type EditSourceRef,
} from '@qord/editor';

import { QovEncoder } from '@qord/qov';
import { type CatalogSource, sameSource, sourceKeyOf } from './sources';
import { editor } from './state';
import { drawOverlays } from './overlays';

const $ = (id: string): HTMLElement => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`missing #${id}`);
  return el;
};

function status(text: string): void {
  $('status').textContent = text;
}

function editIdVal(): number {
  return Number(window.location.pathname.split('/')[2]);
}

/** Export render (editor-export_20260924 phase 2): offline pass over the
 * render plan — composite every frame on an offscreen canvas and encode
 * through QovEncoder (video), mix the pre-decoded audio PCM and encode QOA
 * (audio) — then download header + chunks + END as one .qov. Split into
 * buildExport (bytes) + runExport (download) so the debug hook and gates
 * can render without a download (editor-share-mix_20261001 phase 4). */
export async function buildExport(onStatus?: (text: string) => void): Promise<Uint8Array> {
  if (!editor.edl || !editor.catalog) throw new Error('nothing to export');
  const edl: EditDecisions = editor.edl;
  const catalog: CatalogSource[] = editor.catalog;
  const fps = 30;
  const width = 640;
  const height = 360;
  const plan = renderPlan(edl, fps);
    const mediaOf = (source: EditSourceRef) => {
      const entry = catalog.find((c) => sameSource(c.source, source));
      return entry ? entry.media : null;
    };

    // Per-source frame decode state (sources decode forward monotonically).
    const decodeCache = new Map<string, {
      off: OffscreenCanvas;
      octx: OffscreenCanvasRenderingContext2D;
      decodedIndex: number;
    }>();
    const layer = async (source: EditSourceRef, sourceUs: number): Promise<boolean> => {
      const media = mediaOf(source);
      if (!media) return false;
      let cache = decodeCache.get(sourceKeyOf(source));
      if (!cache) {
        const header = media.decoder.getHeader();
        const off = new OffscreenCanvas(header?.width ?? 160, header?.height ?? 120);
        cache = {
          off,
          octx: off.getContext('2d') as OffscreenCanvasRenderingContext2D,
          decodedIndex: -1,
        };
        decodeCache.set(sourceKeyOf(source), cache);
      }
      const stats = media.decoder.getFileStats();
      if (!stats) return false;
      // Binary search the chunk whose timestamp is the newest ≤ sourceUs.
      let lo = 0;
      let hi = stats.chunks.length - 1;
      let best = 0;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (stats.chunks[mid]!.timestamp <= sourceUs) {
          best = mid;
          lo = mid + 1;
        } else {
          hi = mid - 1;
        }
      }
      if (cache.decodedIndex === best) return true;
      const frame = await media.decoder.decodeFrame(best);
      if (!frame) return false;
      cache.octx.putImageData(new ImageData(new Uint8ClampedArray(frame.pixels), cache.off.width, cache.off.height), 0, 0);
      cache.decodedIndex = best;
      return true;
    };

    const rects = paintRects(edl, width, height);
    const comp = new OffscreenCanvas(width, height);
    const cctx = comp.getContext('2d') as OffscreenCanvasRenderingContext2D;
    // compressionEnabled must be TRUE: encodePFrame silently emits nothing
    // from a compression-less encoder (m4 publisher configuration).
    const enc = new QovEncoder(width, height, fps, 1, 0x04, 0x10, true, 60, undefined, 1, 48_000, false, false);
    enc.writeHeader();
    const header = enc.headerBytes();
    const chunks: Uint8Array[] = [];
    enc.onChunk = (chunk) => chunks.push(chunk.slice());

    for (let i = 0; i < plan.length; i++) {
      const frame = plan[i]!;
      cctx.fillStyle = '#000';
      cctx.fillRect(0, 0, width, height);
      for (const layerDef of frame.layers) {
        if (await layer(layerDef.segment.source, layerDef.sourceUs)) {
          const cache = decodeCache.get(sourceKeyOf(layerDef.segment.source))!;
          const rect = rects[layerDef.segment.lane.index]!;
          cctx.globalAlpha = layerDef.alpha;
          cctx.drawImage(cache.off as unknown as CanvasImageSource, rect.x, rect.y, rect.width, rect.height);
          cctx.globalAlpha = 1;
        }
      }
      drawOverlays(cctx, width, height, frame.us);
      const pixels = cctx.getImageData(0, 0, width, height).data;
      const px = new Uint8ClampedArray(pixels);
      if (i % 30 === 0) enc.encodeKeyframe(px, frame.us);
      else enc.encodePFrame(px, frame.us);
      if (i % 15 === 0) {
        onStatus?.(`rendering ${i}/${plan.length} frames…`);
        await new Promise((r) => setTimeout(r, 0)); // yield so the UI breathes
      }
    }

    // Audio mixdown: place every audio segment's PCM on one 48 kHz timeline
    // with its fade/crossfade envelope, then encode QOA windows.
    const rate = 48_000;
    const durationUs = edl.segments.reduce(
      (max, seg) => Math.max(max, seg.startUs + (seg.toUs - seg.fromUs)), 0);
    const totalSamples = Math.ceil((durationUs / 1e6) * rate);
    if (totalSamples > 0) {
      const mix = new Float32Array(totalSamples);
      for (const seg of edl.segments) {
        if (seg.lane.kind !== 'audio') continue;
        const media = mediaOf(seg.source);
        if (!media?.audio) continue;
        const src = media.audio;
        for (let out = Math.round((seg.startUs / 1e6) * rate);
          out < Math.round(((seg.startUs + (seg.toUs - seg.fromUs)) / 1e6) * rate); out++) {
          const us = seg.startUs + ((out - Math.round((seg.startUs / 1e6) * rate)) / rate) * 1e6;
          const srcRel = (us - seg.startUs + seg.fromUs) / 1e6 * src.rate;
          const idx = Math.floor(srcRel);
          if (idx < 0 || idx + 1 >= src.samples.length) continue;
          const frac = srcRel - idx;
          const sample = src.samples[idx]! * (1 - frac) + src.samples[idx + 1]! * frac;
          if (out >= 0 && out < mix.length) {
            // EDL v4: the ONE derivation — base gain × fades (crossfade
            // still composes on top). Pan is preview-only in v1: the .qov
            // audio track is mono QOA (documented deviation).
            mix[out] += sample * segmentAudioParams(seg, us).gain * crossfadeAlpha(seg, us);
          }
        }
      }
      const windowSamples = 8192;
      for (let off = 0; off < mix.length; off += windowSamples) {
        enc.encodeAudio(mix.subarray(off, Math.min(off + windowSamples, mix.length)), Math.round((off / rate) * 1e6));
      }
    }

    // Assemble header + chunks + END.
    const total = header.length + chunks.reduce((n, c) => n + c.length, 0) + QOV_END_MARKER.length;
    const file = new Uint8Array(total);
    file.set(header, 0);
    let at = header.length;
    for (const chunk of chunks) {
      file.set(chunk, at);
      at += chunk.length;
    }
    file.set(QOV_END_MARKER, at);
    return file;
}

/** Downloads the rendered .qov (the button path). */
export async function runExport(): Promise<void> {
  const btn = document.getElementById('btn-export') as HTMLButtonElement | null;
  if (btn) btn.disabled = true;
  try {
    const file = await buildExport((text) => status(text));
    const blob = new Blob([file as unknown as BlobPart], { type: 'application/octet-stream' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `edit-${editIdVal()}.qov`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    status(`exported ${(file.length / 1024).toFixed(0)} kB`);
  } catch (e) {
    status(`export failed: ${e instanceof Error ? e.message : String(e)}`);
  } finally {
    if (btn) btn.disabled = false;
  }
}
