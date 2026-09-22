/**
 * Display capture plumbing (M3 spec req 6+7): the renderer's
 * getDisplayMedia is served here, in the main process — Electron only
 * allows display capture with a setDisplayMediaRequestHandler, and owning
 * it is the reason Electron was chosen over Tauri (tech-stack decision).
 *
 * Per-OS code paths:
 * - Linux/X11 + Windows: whole-screen and window sources enumerate
 *   directly; the handler picks the primary display's entire screen.
 * - macOS: Screen sources exist only while the app holds Screen Recording
 *   permission; without it enumeration comes back empty and the request is
 *   denied (the renderer surfaces its permission-denied message) instead
 *   of hanging the getDisplayMedia promise.
 */
import { desktopCapturer, screen, session, DesktopCapturerSource } from 'electron';

export function setupDisplayCapture(): void {
  session.defaultSession.setDisplayMediaRequestHandler(
    (_request, callback) => {
      void desktopCapturer
        .getSources({ types: ['screen', 'window'], thumbnailSize: { width: 0, height: 0 } })
        .then((sources) => {
          const source = pickPrimaryScreen(sources) ?? sources.find((s) => s.id.startsWith('screen'));
          if (source) {
            callback({ video: source });
          } else {
            // Nothing enumerable (macOS without Screen Recording permission,
            // or a headless session): deny so the renderer's promise rejects
            // with a mappable error instead of hanging.
            callback({});
          }
        })
        .catch(() => callback({}));
    },
    { useSystemPicker: false },
  );
}

/** The primary display's entire screen — the M3 default capture target.
 * Window sources are enumerated for the renderer-side picker later; on
 * every OS `screen` sources carry the display id to match against. */
function pickPrimaryScreen(sources: DesktopCapturerSource[]): DesktopCapturerSource | undefined {
  const primaryId = String(screen.getPrimaryDisplay().id);
  return sources.find((s) => s.id.startsWith('screen') && s.display_id === primaryId);
}
