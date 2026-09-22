# qord native shell (apps/native)

Electron wrapper around the same `apps/web` build — "one codebase, two
shells". The main process provides what browsers can't: reliable display
capture (`setDisplayMediaRequestHandler` + `desktopCapturer`), a global
PTT hotkey (`globalShortcut`), and a tray with join/quit.

## Run (dev)

```bash
pnpm install                     # once (downloads the Electron binary)
pnpm --filter @qord/native build # tsc → out/
cd server/Qord.Sfu && dotnet run # SFU + web dist on 127.0.0.1:8080
pnpm --filter @qord/native start # opens the shell
```

- Default URL: `http://127.0.0.1:8080` (the SFU's hosting of the web dist).
- `QORD_DEV_URL=http://localhost:5173` targets the Vite dev server
  (`pnpm --filter @qord/web dev`).
- `QORD_URL` points the shell at any other SFU host.
- `QORD_PTT_KEY` overrides the global PTT accelerator
  (default `CommandOrControl+Shift+Space`).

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

## Platform checklist

### Linux (verified gate — see conductor track m3-screenshare-native)

- [x] Shell opens the web build (login → voice channel).
- [x] `getDisplayMedia` captures the primary display (no browser picker —
      the main-process handler serves it directly).
- [x] PTT hotkey: in-window `Space` hold + global
      `Ctrl+Shift+Space` toggle.
- [x] Tray present with join/quit.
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

### Windows (manual checklist — not exercised by the gate)

1. `pnpm --filter @qord/native start` — shell loads the SFU build.
2. Screen share → captures the primary display; window enumeration works
   under DWM (DPI: sources carry physical pixels; fine at 100–150%).
3. Global PTT `Ctrl+Shift+Space` toggles from any app; tray shows with the
   qord tile; quit exits fully.
4. Loopback audio capture (share audio) is Electron ≥
   26-capable but out of M3 scope.

### macOS (manual checklist — not exercised by the gate)

1. First screen share: grant **Screen Recording** permission when prompted
   (System Settings → Privacy & Security). Without it, capture requests
   are denied with the shell's permission message — by design (empty
   source enumeration), not a hang.
2. Re-start the shell after granting; share captures the primary display.
3. Global PTT: macOS may require **Accessibility/Input Monitoring
   permission** for global shortcuts; grant on first prompt.
4. Tray shows in the menu bar; `Cmd+Q` and tray quit both exit.
5. App-menu role set (qord menu) — window uses the standard traffic lights.
