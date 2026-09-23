/**
 * Global PTT hotkey + tray (M3 spec req 6): a global accelerator is held
 * open (push = transmitting, press again = stop — global key-up is not
 * deliverable via globalShortcut) and forwarded to the renderer over IPC,
 * where the preload bridge maps it to the voice session's PTT hold. The
 * tray carries join (show/focus the window) and quit.
 */
import { app, BrowserWindow, globalShortcut, ipcMain, nativeImage, Tray, Menu } from 'electron';

/** 16×16 qord tile (generated; see tools history) — Linux needs a real
 * image for the tray to show at all. */
const TRAY_PNG =
  'iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAAK0lEQVR4nGPg5hX8TwlmGIYG1MT8x4tHDSDTAIpjgb4GYMMkhcHAJ2VSMQA2OIl8fKXbiwAAAABJRU5ErkJggg==';

export function setupShortcutsAndTray(showWindow: () => void, switchServer: () => void): void {
  const accelerator = process.env.QORD_PTT_KEY ?? 'CommandOrControl+Shift+Space';
  let pttHeld = false;

  globalShortcut.register(accelerator, () => {
    pttHeld = !pttHeld;
    for (const window of BrowserWindow.getAllWindows()) {
      window.webContents.send('qord:ptt', pttHeld);
    }
  });
  // Renderer can also ask for the current state (e.g. after a reload).
  ipcMain.handle('qord:ptt-state', () => pttHeld);

  const icon = nativeImage.createFromDataURL(`data:image/png;base64,${TRAY_PNG}`);
  const tray = new Tray(icon);
  tray.setToolTip('qord');
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: 'join qord', click: showWindow },
      { label: 'switch server…', click: switchServer },
      { type: 'separator' },
      {
        label: 'quit',
        click: () => {
          globalShortcut.unregisterAll();
          app.quit();
        },
      },
    ]),
  );

  app.on('will-quit', () => {
    globalShortcut.unregisterAll();
  });
}
