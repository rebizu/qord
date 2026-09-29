# qord native shell (apps/native)

Electron wrapper around the same `apps/web` build — "one codebase, two
shells". The main process provides what browsers can't: reliable display
capture (`setDisplayMediaRequestHandler` + `desktopCapturer`), a global
PTT hotkey (`globalShortcut`), and a tray with join / switch server /
quit.

## Install (packaged)

```bash
pnpm --filter @qord/native dist     # Linux: dist/qord-0.2.0.AppImage + qord_0.2.0_amd64.deb
pnpm --filter @qord/native dist:mac # macOS: dist/qord-0.2.0.dmg
pnpm --filter @qord/native dist:win # Windows: dist/qord Setup 0.2.0.exe
```

First run shows a **connect** page: enter the server address
(`http://` is added automatically; the address is probed against the
server's always-present `/auth/methods` before it is saved). The saved
server lives in `qord-shell.json` under the app's `userData` directory
and survives upgrades. The packaged app does not bundle the web client —
it loads the server-hosted build.

GA verification (incl. the owner-run macOS/Windows checklists):
[GA-CHECKLIST.md](./GA-CHECKLIST.md).

## Run (dev)

```bash
pnpm install                     # once (downloads the Electron binary)
pnpm --filter @qord/native build # tsc → out/
pnpm --filter @qord/native test  # serverConfig unit suite (node harness)
cd server/Qord.Sfu && dotnet run # SFU + web dist on 127.0.0.1:8080
pnpm --filter @qord/native start # opens the shell
```

- With no saved server the shell opens the connect page (prefilled with
  `http://127.0.0.1:8080`) — connect once and it sticks.
- `QORD_DEV_URL=http://localhost:5173` targets the Vite dev server
  (`pnpm --filter @qord/web dev`).
- `QORD_URL` points the shell at any other SFU host and **skips** the
  connect screen (M3 dev behavior).
- `QORD_PTT_KEY` overrides the global PTT accelerator
  (default `CommandOrControl+Shift+Space`).

## Live gate

`tools/gate` → `pnpm run native [sfu_url] [--appimage apps/native/dist/qord-0.2.0.AppImage]`
(paths resolve from the repo root)
drives the real shell over the DevTools protocol: first-run connect
page, form connect (probe → save → load), relaunch resume, dead-server
fallback, env-override precedence. The dev tree and the packaged
AppImage both run the same suite.

## PTT semantics

- **In-window** (any browser too): holding the configured PTT key
  (default `Space`) holds the mic open — true keydown/keyup hold. Guarded
  so typing in chat inputs never keys the mic.
- **Global** (shell only): the accelerator toggles the mic state from
  anywhere. `globalShortcut` cannot deliver key-up, so the global hotkey is
  push-to-toggle by design; the panel combines both sources. Note: a held
  global toggle transmits regardless of the selected mode (it forces the
  mic open in VAD mode too) — that is the intended override semantics.

## Display capture

The renderer's `getDisplayMedia` is answered in the main process
(`src/displayCapture.ts`): sources are enumerated via `desktopCapturer`
and the **primary display's entire screen** is shared. Window sources are
enumerated for a future renderer-side picker.

## Platform notes

### Linux (dev box — verified)

- [x] Shell opens the web build (login → voice channel).
- [x] `getDisplayMedia` captures the primary display (no browser picker —
      the main-process handler serves it directly).
- [x] PTT hotkey: in-window `Space` hold + global
      `Ctrl+Shift+Space` toggle.
- [x] Tray present with join / switch server / quit.
- [x] AppImage + deb artifacts launch and pass the connect-flow gate.
- [x] `qord://join/<token>` protocol handler (federation-client_20260928):
      registered via `app.setAsDefaultProtocolClient` at startup and
      declared in electron-builder `protocols` (lands in the .desktop
      `MimeType=x-scheme-handler/qord` for deb/AppImage, the NSIS registry
      on Windows and Info.plist on macOS). Single-instance lock: a second
      launch (the OS handing over a `qord://` link) forwards the URL to the
      running window. A link that names a server
      (`https://host/join/<token>`) opens the connect screen prefilled; a
      bare token or `qord://join/<token>` loads the pointed-at server with
      `?join=` so the web client's own join flow takes over.
- X11 required for whole-screen capture; the shell drops the Wayland
  session markers (`WAYLAND_DISPLAY`, `XDG_SESSION_TYPE`) at startup
  because Chromium's portal capture route dead-ends under XWayland —
  `desktopCapturer.getSources()` hangs forever (verified: 38 ms with a
  clean X11 env vs. infinite hang with Wayland markers present, and the
  same hang with `--ozone-platform=wayland` on this setup).
  **Known limitation:** the X11 capture path only enumerates X11/XWayland
  windows — an app running as a *native Wayland* window (e.g. current
  Chrome) is not in the picker and its pixels are not on the XWayland
  root. Workaround: run that app under XWayland
  (`chrome --ozone-platform=x11`) or share the browser instead of the
  shell until a portal-based picker lands (Electron 36 `useSystemPicker`
  / PipeWire path).

### Windows / macOS

Dev-verified only until the owner runs [GA-CHECKLIST.md](./GA-CHECKLIST.md)
on real hardware (screen-share permissions, global-hotkey grants,
installer flow, upgrade-over).

Protocol-handler stretch (federation-client_20260928): the `qord://`
registration ships via electron-builder (`protocols`) — NSIS writes the
registry keys, macOS gets the Info.plist entry — but clicking a
`qord://join/<token>` link end-to-end is owner-run on each OS (the
single-instance forward path is the same `second-instance` handler
verified on Linux).
