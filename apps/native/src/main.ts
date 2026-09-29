/**
 * qord Electron shell (M3 + native-GA): one codebase, two shells — this main
 * process loads the same apps/web build the SFU serves (tech-stack: Electron
 * chosen over Tauri for reliable getDisplayMedia via the main-process
 * setDisplayMediaRequestHandler, see displayCapture.ts). Per-OS default
 * menu here; the global PTT hotkey and tray live in shortcuts.ts.
 *
 * GA: without an env override the shell points at a saved server
 * (userData/qord-shell.json) or, on first run / when the saved server is
 * unreachable, at the built-in connect page — see serverConfig.ts.
 */
import { app, BrowserWindow, Menu, session, shell, ipcMain } from 'electron';
import { setupDisplayCapture } from './displayCapture';
import { setupShortcutsAndTray } from './shortcuts';
import { join } from 'node:path';
import * as fs from 'node:fs';
import { FileConfigStore, normalizeServerUrl, probeServer, joinUrlFromArgv, listServers, routeJoinInput } from './serverConfig';

const DEV_URL = process.env.QORD_DEV_URL;
/** Dev/owner override: pin the server and skip the connect screen entirely. */
const ENV_URL = DEV_URL ?? process.env.QORD_URL ?? null;
/** Connect-page prefill for the common self-host-on-this-box case. */
const DEFAULT_PREFILL = 'http://127.0.0.1:8080';

// Wayland session markers leak into the shell on Wayland desktops; Chromium
// then routes desktop-capture enumeration through the XDG portal, whose
// session never completes under XWayland — desktopCapturer.getSources()
// hangs forever (observed: 38 ms with a clean X11 env vs. infinite hang).
// The shell always runs under X11/XWayland, so drop the markers before any
// Chromium service spawns.
delete process.env.WAYLAND_DISPLAY;
process.env.XDG_SESSION_TYPE = 'x11';

let mainWindow: BrowserWindow | null = null;
let config: FileConfigStore | null = null;
/** Last reason the connect page was shown (null = plain first run / switch). */
let connectError: string | null = null;
/** A join handed in via qord:// or a link (federation-client_20260928):
 * `url` null = token without a server — the next successful connect carries
 * it; with a url the connect screen prefills and the token rides along. */
let pendingJoin: { url: string | null; token: string } | null = null;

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

  // Saved server unreachable (startup or a later reload): back to the
  // connect page with the reason. Env-override mode keeps M3 behavior —
  // a dev targeting the Vite server wants the error, not a redirect.
  // ERR_ABORTED (-3) means a newer navigation won; not a failure.
  mainWindow.webContents.on(
    'did-fail-load',
    (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
      console.error(`[qord] load failed: ${validatedURL} code=${errorCode} ${errorDescription} main=${isMainFrame}`);
      if (!isMainFrame || ENV_URL || errorCode === -3) return;
      void showConnect(`could not reach ${validatedURL} (${errorDescription})`);
    },
  );

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  void navigate();
}

/** Decide where the shell points: env override, saved server, connect page. */
async function navigate(): Promise<void> {
  if (ENV_URL) {
    await loadServer(ENV_URL);
    return;
  }
  const saved = config?.read();
  if (saved) {
    await loadServer(saved.serverUrl);
    return;
  }
  await showConnect(null);
}

async function loadServer(url: string): Promise<void> {
  if (!mainWindow) return;
  try {
    await mainWindow.loadURL(url);
  } catch {
    // did-fail-load owns the failure UX; a rejected loadURL here is the
    // same event (or a racing navigation) — nothing else to do.
  }
}

async function showConnect(error: string | null): Promise<void> {
  connectError = error;
  if (!mainWindow) return;
  try {
    await mainWindow.loadFile('connect.html');
  } catch {
    // Connect page is local; a failure here has no better fallback.
  }
}

/** The connect IPC belongs to the built-in connect page only. The
 * server-hosted web build shares the same preload bridge, and a hostile
 * server must not be able to steer the saved server config or use the
 * probe as a LAN oracle. */
function isConnectPageFrame(event: Electron.IpcMainInvokeEvent): boolean {
  return (event.senderFrame?.url ?? '').endsWith('/connect.html');
}

/** Renderer surface for connect.html: pull current state, submit a URL. */
function setupConnectIpc(): void {
  ipcMain.handle('qord:connect-state', (event) => {
    if (!isConnectPageFrame(event)) return { url: '', error: null, joinToken: null, servers: [] };
    const saved = config?.read() ?? null;
    return {
      url: pendingJoin?.url ?? saved?.serverUrl ?? DEFAULT_PREFILL,
      error: connectError,
      joinToken: pendingJoin?.token ?? null,
      servers: listServers(saved),
    };
  });
  ipcMain.handle('qord:connect', async (event, raw: unknown) => {
    if (!isConnectPageFrame(event)) return { ok: false, error: 'not available here' };
    if (typeof raw !== 'string') return { ok: false, error: 'bad request' };

    // Paste-join (federation-client_20260928): a join URL names the server;
    // a bare token / qord:// link joins the saved server — or, on the
    // connect screen, the address typed alongside it.
    const route = routeJoinInput(raw);
    let joinToken: string | null = null;
    let address = raw;
    if (route.kind === 'join') {
      joinToken = route.token;
      if (route.url !== null) address = route.url;
      else {
        const saved = config?.read()?.serverUrl ?? ENV_URL ?? null;
        if (saved === null) return { ok: false, error: 'the token needs a server — enter the address too' };
        address = saved;
      }
    }

    const url = normalizeServerUrl(address);
    if (url === null) return { ok: false, error: 'enter an http(s) server address' };
    const probe = await probeServer(globalThis.fetch, url);
    if (!probe.ok) return probe;
    const saved = config?.read();
    const servers = saved?.servers ?? [];
    const writeError = config?.write({
      serverUrl: url,
      servers: servers.some((entry) => entry.url === url) ? servers : [...servers, { url }],
    });
    if (writeError) return { ok: false, error: `could not save the server: ${writeError}` };
    connectError = null;
    const token = joinToken ?? pendingJoin?.token ?? null;
    pendingJoin = null;
    void loadServer(token === null ? url : `${url}/?join=${encodeURIComponent(token)}`);
    return { ok: true };
  });
}

/** The qord:// protocol entry (federation-client_20260928): first launch
 * carries it in argv; later ones arrive via second-instance. A link that
 * names a server opens the connect screen prefilled; a bare token joins
 * the server the shell already points at by loading the web app's own
 * ?join= flow. */
function handleJoinUrl(raw: string): void {
  const route = routeJoinInput(raw);
  if (route.kind !== 'join') return;
  const base = ENV_URL ?? config?.read()?.serverUrl ?? null;
  if (route.url === null && base !== null) {
    pendingJoin = null;
    void loadServer(`${base}/?join=${encodeURIComponent(route.token)}`);
    return;
  }
  pendingJoin = { url: route.url, token: route.token };
  void showConnect(null);
}

function routeArgv(argv: string[]): void {
  const url = joinUrlFromArgv(argv);
  if (url !== null) handleJoinUrl(url);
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

// Single instance (federation-client_20260928): a second launch — e.g. the
// OS handing over a qord:// link — must forward its argv to the running
// shell, not start a competing one.
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', (_event, argv) => routeArgv(argv));
}

void app.whenReady().then(() => {
  config = new FileConfigStore(fs, join(app.getPath('userData'), 'qord-shell.json'));
  // OS protocol handler (federation-client_20260928): qord://join/<token>
  // opens the shell and routes through the same join path as second-instance.
  app.setAsDefaultProtocolClient('qord');
  setupConnectIpc();
  buildMenu();
  setupPermissions();
  setupDisplayCapture();
  setupShortcutsAndTray(
    () => {
      if (!mainWindow) {
        createWindow();
        return;
      }
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    },
    () => {
      // Non-destructive: the saved server stays until a new one probes ok.
      void showConnect(null);
    },
  );
  createWindow();

  // First-launch protocol handoff: only meaningful once the window exists.
  routeArgv(process.argv);

  app.on('activate', () => {
    // macOS: re-create the window on dock click.
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  // Tray semantics: closing the window keeps qord alive in the tray
  // (join re-opens it); quit lives in the tray menu.
});
