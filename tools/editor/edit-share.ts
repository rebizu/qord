/**
 * qord edit-share replay page (editor-share-mix_20261001): composition
 * shell for /e/<share>. Membership is the gate — the page resolves the
 * share through the gated API with the viewer's session, probes ONLY the
 * sources the EDL references (member-gated range endpoints; clip sources
 * via the sessionless /clips/<share>/bytes), and replays the timeline
 * through the SAME playback pair and draw path the editor uses —
 * read-only: play/pause, seek, lane meters. No timeline editing, no
 * catalog UI, no WS connection (the viewer needs nothing the listings
 * would tell it).
 *
 * Build (repo root): npm run build:edit-share
 */
import { EditPlaybackClock, EditPlaybackDirector, crossfadeAlpha, fadeAlpha, paintRects, validateEdl, type EditDecisions } from '@qord/editor';
import { parseEditShareLink, resolveEditShare } from '@qord/protocol';
import { drawOverlays } from './overlays';
import { drawMeters } from './meters';
import { wireMeters } from './meters';
import { readSession, sameSource, SourceMedia, type CatalogSource } from './sources';
import { SegmentAudioPlayer, SegmentVideoPlayer } from './players';

const $ = (id: string): HTMLElement => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`missing #${id}`);
  return el;
};

interface ShareState {
  edl: EditDecisions | null;
  catalog: CatalogSource[];
  clock: EditPlaybackClock | null;
  director: EditPlaybackDirector | null;
  ctx: CanvasRenderingContext2D | null;
  audioCtx: AudioContext | null;
  pump: ReturnType<typeof setInterval> | null;
  resolved: 'pending' | 'ok' | 'gone' | 'forbidden' | 'anonymous';
}

const share: ShareState = {
  edl: null,
  catalog: [],
  clock: null,
  director: null,
  ctx: null,
  audioCtx: null,
  pump: null,
  resolved: 'pending',
};

function status(text: string): void {
  $('status').textContent = text;
}

function fail(kind: 'gone' | 'forbidden' | 'anonymous', detail: string): void {
  share.resolved = kind;
  const box = $('gate');
  box.className = `gate ${kind}`;
  box.textContent = detail;
  box.hidden = false;
  // `hidden` loses to the shell's display:contents — hide inline.
  ($('transport') as HTMLElement).style.display = 'none';
}

async function main(): Promise<void> {
  const parsed = parseEditShareLink(window.location.pathname);
  if (!parsed) return fail('gone', 'this link is not a qord edit share');
  let token: string;
  try {
    token = readSession();
  } catch {
    return fail('anonymous', 'sign in to qord (open the app, sign in, then reopen this link) — membership is the gate');
  }

  const resolved = await resolveEditShare({ baseUrl: '', share: parsed.share, token });
  if (!resolved.ok) {
    if (resolved.status === 404) return fail('gone', "this edit doesn't exist (or was deleted)");
    if (resolved.status === 403) return fail('forbidden', "you're not a member of this edit's room — ask for an invite");
    return fail('gone', `share resolve failed: HTTP ${resolved.status}`);
  }
  share.resolved = 'ok';
  const edl: EditDecisions = JSON.parse(resolved.edl);
  share.edl = edl;
  $('edit-title').textContent = `${resolved.name} · ${resolved.room}`;

  // Probe only the referenced sources — a viewer decodes the edit, not the
  // room's whole recording history.
  const refs = new Map<string, EditDecisions['segments'][number]['source']>();
  for (const seg of edl.segments) {
    const key = seg.source.kind === 'recording' ? `recording:${seg.source.id}` : `clip:${seg.source.kind === 'clip' ? seg.source.shareId : ''}`;
    if (!refs.has(key)) refs.set(key, seg.source);
  }
  status('probing sources…');
  for (const [key, source] of refs) {
    const path = source.kind === 'recording' ? `/recordings/${source.id}` : `/clips/${source.kind === 'clip' ? source.shareId : ''}/bytes`;
    try {
      const media = await SourceMedia.open(path, token);
      share.catalog.push({
        source,
        label: key,
        media,
        mediaKind: media.mediaKind,
        durationUs: media.durationUs,
      });
    } catch {
      status(`skipped ${key} (unreachable or not a member of its room)`);
    }
  }

  // Trim bounds auto-heal to the probed durations (the editor's rule) —
  // EDLs written against live-grown sources can overhang.
  const durations: Record<string, number> = {};
  for (const entry of share.catalog) {
    durations[entry.source.kind === 'recording' ? `recording:${entry.source.id}` : `clip:${entry.source.kind === 'clip' ? entry.source.shareId : ''}`] =
      entry.durationUs;
  }
  for (const seg of edl.segments) {
    const key = seg.source.kind === 'recording' ? `recording:${seg.source.id}` : `clip:${seg.source.kind === 'clip' ? seg.source.shareId : ''}`;
    const duration = durations[key];
    if (duration !== undefined && seg.toUs > duration) seg.toUs = Math.max(1, duration);
  }
  const problems = validateEdl(edl, durations);
  if (problems.length > 0) status(`EDL warnings: ${problems.join('; ')}`);

  share.audioCtx = new AudioContext({ sampleRate: 48000 });
  const audioBus = share.audioCtx.createGain();
  audioBus.connect(share.audioCtx.destination);
  share.ctx = ($('stage') as HTMLCanvasElement).getContext('2d');
  share.director = new EditPlaybackDirector(edl, (segment) => {
    const catalogSource = share.catalog.find((c) => sameSource(c.source, segment.source));
    if (!catalogSource) return null;
    if (segment.lane.kind === 'audio') {
      if (!catalogSource.media.audio) return null;
      return new SegmentAudioPlayer(segment, catalogSource.media.audio, share.audioCtx!, audioBus);
    }
    return new SegmentVideoPlayer(segment, catalogSource.media);
  });
  share.clock = new EditPlaybackClock(edl);

  wireMeters();
  wireTransport();
  startLoop();
  status(share.catalog.length === 0 ? 'no sources could be loaded' : 'ready — press play');
}

function startLoop(): void {
  const frame = (): void => {
    if (!share.clock || !share.director || !share.ctx || !share.edl) return;
    const us = share.clock.tick(performance.now());
    share.ctx.fillStyle = '#000';
    share.ctx.fillRect(0, 0, share.ctx.canvas.width, share.ctx.canvas.height);
    const rects = paintRects(share.edl, 640, 360);
    for (const player of share.director.tick(us)) {
      const laneIndex = player.segment.lane.kind === 'video' ? player.segment.lane.index : -1;
      if (laneIndex >= 0 && rects[laneIndex]) {
        player.paint(share.ctx, rects[laneIndex]!, fadeAlpha(player.segment, us) * crossfadeAlpha(player.segment, us));
      }
    }
    // Same draw path as the editor's preview: overlays over the composite.
    drawOverlays(share.ctx, share.ctx.canvas.width, share.ctx.canvas.height, us, share.edl.overlays ?? []);
    drawMeters(us, { edl: share.edl, catalog: share.catalog });
    $('pos').textContent = `${(us / 1e6).toFixed(1)} / ${(share.clock.duration / 1e6).toFixed(1)} s`;
    const bar = $('bar-fill');
    if (bar) bar.style.width = `${(us / Math.max(1, share.clock.duration)) * 100}%`;
  };
  share.pump = setInterval(frame, 33);
}

function wireTransport(): void {
  const audio = share.audioCtx;
  $('btn-play').onclick = () => {
    if (!share.clock) return;
    if (share.clock.playing) {
      share.clock.pause();
      $('btn-play').textContent = 'play';
    } else {
      void audio?.resume();
      share.clock.play();
      $('btn-play').textContent = 'pause';
    }
  };
  $('btn-stop').onclick = () => {
    share.clock?.pause();
    share.clock?.seek(share.clock.position);
    $('btn-play').textContent = 'play';
  };
  // Click-seek on the progress bar.
  const bar = $('seekbar');
  bar.onpointerdown = (ev) => {
    if (!share.clock) return;
    const rect = bar.getBoundingClientRect();
    const frac = Math.min(1, Math.max(0, (ev.clientX - rect.left) / rect.width));
    share.clock.seek(Math.round(frac * share.clock.duration));
  };
  window.addEventListener('keydown', (ev) => {
    if (!share.clock) return;
    if (ev.key === ' ') {
      ev.preventDefault();
      $('btn-play').click();
    } else if (ev.key === 'ArrowLeft') {
      ev.preventDefault();
      share.clock.seek(Math.max(0, share.clock.position - 33_000));
    } else if (ev.key === 'ArrowRight') {
      ev.preventDefault();
      share.clock.seek(Math.min(share.clock.duration, share.clock.position + 33_000));
    }
  });
}

// Dev/debug hook (page.ts precedent): lets a console or CDP driver assert
// on the replay deterministically.
(window as unknown as { __qordEditShare?: unknown }).__qordEditShare = {
  get edl() { return share.edl; },
  get clock() { return share.clock; },
  get catalog() { return share.catalog; },
  get director() { return share.director; },
  get resolved() { return share.resolved; },
};

main().catch((e: unknown) => {
  const box = document.createElement('div');
  box.className = 'error';
  box.textContent = `share replay failed: ${e instanceof Error ? e.message : String(e)}`;
  document.body.appendChild(box);
});
