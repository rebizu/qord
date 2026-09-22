/**
 * qord Electron shell (M3): one codebase, two shells — this main process
 * loads the same apps/web build the SFU serves (tech-stack: Electron chosen
 * over Tauri for reliable getDisplayMedia via the main-process
 * setDisplayMediaRequestHandler, see displayCapture.ts). Per-OS default
 * menu here; the global PTT hotkey and tray live in shortcuts.ts.
 */
import { app, BrowserWindow, Menu, session, shell } from 'electron';
import { setupDisplayCapture } from './displayCapture';
import { setupShortcutsAndTray } from './shortcuts';
import { join } from 'node:path';

const DEV_URL = process.env.QORD_DEV_URL;
/** Default: the SFU's own hosting of the web dist (same build, working
 * location.host for the WebSocket URL — file:// would break both). */
const DEFAULT_URL = process.env.QORD_URL ?? 'http://127.0.0.1:8080';

// Wayland session markers leak into the shell on Wayland desktops; Chromium
// then routes desktop-capture enumeration through the XDG portal, whose
// session never completes under XWayland — desktopCapturer.getSources()
// hangs forever (observed: 38 ms with a clean X11 env vs. infinite hang).
// The shell always runs under X11/XWayland, so drop the markers before any
// Chromium service spawns.
delete process.env.WAYLAND_DISPLAY;
process.env.XDG_SESSION_TYPE = 'x11';

let mainWindow: BrowserWindow | null = null;

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 720,
    minHeight: 480,
    title: 'qord',
    backgroundColor: '#0b0d11',
    autoHideMenuBar: false,
    webPreferences: {
      preload: join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  // Open external links in the system browser, never in the shell.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    void shell.openExternal(url);
    return { action: 'deny' };
  });

  void mainWindow.loadURL(DEV_URL ?? DEFAULT_URL);

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

/** Media capture is the shell's reason to exist: grant mic + media requests
 * unconditionally (they still go through the renderer's own UI gates). */
function setupPermissions(): void {
  session.defaultSession.setPermissionRequestHandler((_wc, permission, callback) => {
    callback(permission === 'media' || permission === 'clipboard-read' || permission === 'fullscreen');
  });
}

/** Per-OS default menu (spec: per-OS default menu). macOS gets the app
 * menu; Win/Linux get the standard roles. */
function buildMenu(): void {
  const template: Electron.MenuItemConstructorOptions[] =
    process.platform === 'darwin'
      ? [
          { role: 'appMenu' },
          { role: 'fileMenu' },
          { role: 'editMenu' },
          { role: 'viewMenu' },
          { role: 'windowMenu' },
        ]
      : [
          { role: 'fileMenu' },
          { role: 'editMenu' },
          { role: 'viewMenu' },
          { role: 'windowMenu' },
        ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

void app.whenReady().then(() => {
  buildMenu();
  setupPermissions();
  setupDisplayCapture();
  setupShortcutsAndTray(() => {
    if (!mainWindow) {
      createWindow();
      return;
    }
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  });
  createWindow();

  app.on('activate', () => {
    // macOS: re-create the window on dock click.
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  // Tray semantics: closing the window keeps qord alive in the tray
  // (join re-opens it); quit lives in the tray menu.
});
