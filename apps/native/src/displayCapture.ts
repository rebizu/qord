/**
 * Display capture plumbing (M3 spec req 6+7): the renderer's
 * getDisplayMedia is served here, in the main process — Electron only
 * allows display capture with a setDisplayMediaRequestHandler, and owning
 * it is the reason Electron was chosen over Tauri (tech-stack decision).
 *
 * A picker window lists every screen and window with live thumbnails; the
 * chosen source is granted. Per-OS code paths:
 * - Linux/X11 + Windows: whole-screen and window sources enumerate
 *   directly (the shell clears Wayland markers so the XDG portal — which
 *   dead-ends under XWayland — is never involved).
 * - macOS: Screen Recording permission required; with empty enumeration
 *   the request is denied (the renderer shows its permission message)
 *   instead of hanging the getDisplayMedia promise.
 */
import { BrowserWindow, desktopCapturer, ipcMain, screen, session } from 'electron';
import type { DesktopCapturerSource } from 'electron';
import { join } from 'node:path';

export function setupDisplayCapture(): void {
  session.defaultSession.setDisplayMediaRequestHandler(
    (_request, callback) => {
      // The handler callback is one-shot: a second call throws. Guard so a
      // late failure can never double-invoke it (the throw would surface as
      // an unrelated unhandled rejection and mask the real error).
      let done = false;
      const once = (streams: Electron.Streams): void => {
        if (done) return;
        done = true;
        callback(streams);
      };

      showSourcePicker()
        .then((source) => once(source ? { video: source } : {}))
        .catch((error) => {
          console.error('[capture] source picker failed:', error);
          once({});
        });
    },
    { useSystemPicker: false },
  );
}

/** Thumbnail capture dimensions for the picker cards. */
const THUMB = { width: 320, height: 180 };

/** Shows the modal-ish picker and resolves with the chosen source, or null
 * when the picker is closed without a choice. */
async function showSourcePicker(): Promise<DesktopCapturerSource | null> {
  const sources = await desktopCapturer.getSources({
    types: ['screen', 'window'],
    thumbnailSize: THUMB,
  });
  // Screens first (the common case), windows after, in enumeration order.
  const ordered = [
    ...sources.filter((s) => s.id.startsWith('screen')),
    ...sources.filter((s) => s.id.startsWith('window')),
  ];
  if (ordered.length === 0) return null;

  return new Promise<DesktopCapturerSource | null>((resolve) => {
    const picker = new BrowserWindow({
      width: Math.min(860, 120 + ordered.length * 260),
      height: 420,
      maxHeight: 560,
      title: 'share a screen or window',
      backgroundColor: '#0b0d11',
      alwaysOnTop: true,
      webPreferences: {
        preload: join(__dirname, 'pickerPreload.js'),
        contextIsolation: true,
        nodeIntegration: false,
      },
    });

    let settled = false;
    const finish = (choice: DesktopCapturerSource | null): void => {
      if (settled) return;
      settled = true;
      ipcMain.removeListener('qord:pick', onPick);
      resolve(choice);
      picker.destroy();
    };
    const onPick = (_event: unknown, id: string): void => {
      finish(id ? ordered.find((s) => s.id === id) ?? null : null);
    };
    ipcMain.on('qord:pick', onPick);
    picker.on('closed', () => finish(null));

    const escape = (text: string): string =>
      text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
    const primaryId = primaryDisplayId();
    const cards = ordered
      .map(
        (source) => `
        <button data-id="${escape(source.id)}" class="${source.display_id === primaryId ? 'first' : ''}">
          <img src="${source.thumbnail.toDataURL()}" alt="" draggable="false">
          <span>${escape(source.name || source.id)}</span>
        </button>`,
      )
      .join('\n');
    const html = `<!doctype html><html><head><meta charset="utf-8"><style>
      body { margin: 0; padding: 14px; background: #0b0d11; color: #e8eaf0;
             font: 13px system-ui, sans-serif; max-height: 100vh;
             box-sizing: border-box; overflow-y: auto; }
      h1 { font-size: 14px; margin: 0 0 10px; color: #9aa3b2; font-weight: 500; }
      .grid { display: flex; flex-wrap: wrap; gap: 10px; }
      button { width: 240px; padding: 8px; cursor: pointer; text-align: left;
               background: #14171d; color: inherit; border: 1px solid #2a2f3a;
               border-radius: 8px; display: flex; flex-direction: column; gap: 6px; }
      button:hover, button.first { border-color: #7c5cff; }
      img { width: 100%; height: 122px; object-fit: contain; background: #000;
            border-radius: 4px; }
      span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    </style></head><body>
      <h1>share a screen or window</h1>
      <div class="grid">${cards}</div>
      <script>
        document.querySelectorAll('button').forEach((b) =>
          b.addEventListener('click', () => window.picker.choose(b.dataset.id)));
      </script>
    </body></html>`;

    void picker.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html));
  });
}

/** The primary display — used to mark the default choice in the picker. */
function primaryDisplayId(): string {
  try {
    return String(screen.getPrimaryDisplay().id);
  } catch {
    return '';
  }
}
