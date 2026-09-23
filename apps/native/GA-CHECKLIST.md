# qord desktop — GA checklist (v0.2.0)

GA bar: the Linux artifacts are **built and verified on the dev box** by
the track gate (native-ga_20260923); macOS and Windows are **owner-run**
on real hardware. Builds should happen on the target OS (cross-building
Windows needs wine, macOS needs Xcode CLTs — not worth it for v1).

## Build

```bash
pnpm install                        # at the repo root (downloads Electron)
pnpm --filter @qord/native build    # tsc → out/
pnpm --filter @qord/native dist     # Linux: dist/qord-0.2.0.AppImage + qord_0.2.0_amd64.deb
pnpm --filter @qord/native dist:mac # macOS: dist/qord-0.2.0.dmg
pnpm --filter @qord/native dist:win # Windows: dist/qord Setup 0.2.0.exe
```

Before a public release: set a real project `homepage` in
`apps/native/package.json` (the deb `Homepage:` field carries
`https://qord.example`, an RFC 2606 placeholder) and review
`maintainer`/`vendor` in `electron-builder.yml`.

## Linux — VERIFIED by the track gate (dev box, X11)

The gate (`tools/gate` → `pnpm run native -- --appimage
apps/native/dist/qord-0.2.0.AppImage`) already proved items 2, 3, 6 and
7 below against a live SFU; items 1, 4, 5, 8 were exercised by hand at
the M3 gate and the native-ga gate. Re-run after shell changes.

1. Install: run `./qord-0.2.0.AppImage`, or
   `sudo apt install ./qord_0.2.0_amd64.deb` (installs `/opt/qord`,
   `/usr/bin/qord`, menu entry + 512px icon). First run shows
   **connect to qord**.
2. Enter the server address (e.g. `http://host:8080`) → connect. A wrong
   address shows an inline error; `http://` is added if omitted.
3. Log in with an invite token (or resume a claimed session).
4. Voice: join a voice room, in-window PTT (`Space` hold) and the global
   `Ctrl+Shift+Space` toggle; tray icon present with join / switch
   server / quit.
5. Camera + screen share (X11/XWayland only — see the README's Wayland
   note; this is an M3 limitation, unchanged by GA).
6. Restart the app → lands directly on the saved server (no connect
   screen) and the session resumes.
7. Stop the server, restart the app → connect page returns with the
   load error; "switch server…" in the tray recovers without losing the
   saved config until a new one probes OK.
8. Upgrade-over: install the next version on top (deb reinstall /
   replace the AppImage) → saved server + session survive (`userData`
   is never touched by packaging).

Notes: AppImage needs FUSE2 to mount (or run with
`--appimage-extract-and-run`); in constrained environments add
`--no-sandbox` (setuid sandbox helper unavailable).

## macOS — owner-run (unsigned build)

1. Build on the Mac: `pnpm install && pnpm --filter @qord/native dist:mac`.
2. Open `dist/qord-0.2.0.dmg`, drag qord to Applications.
3. First launch: unsigned ⇒ right-click → **Open** (Gatekeeper), or
   allow in System Settings → Privacy & Security.
4. Connect screen → server address → connect → log in.
5. Voice join prompts for **Microphone** permission — allow.
6. Screen share: first share prompts for **Screen Recording**; grant,
   then restart the app (capture is denied until then).
7. Global PTT may need **Accessibility / Input Monitoring** permission —
   grant on first prompt.
8. Tray in the menu bar; `Cmd+Q` and tray quit both exit.
9. Restart → saved server + session resume; upgrade-over (new dmg over
   the old app) keeps both.

## Windows — owner-run (unsigned build)

1. Build on Windows: `pnpm install && pnpm --filter @qord/native dist:win`.
2. Run `qord Setup 0.2.0.exe`; unsigned ⇒ SmartScreen **More info → Run
   anyway**.
3. Connect screen → server address → connect → log in.
4. Screen share captures the primary display (DWM enumeration; fine at
   100–150% DPI).
5. Global PTT `Ctrl+Shift+Space` toggles from any app; tray lives in the
   notification area.
6. Restart → saved server + session resume; upgrade-over via the new
   installer keeps both.

## Release notes for v1

- `publish: never` — artifacts are distributed manually (attach to a
  release page). No auto-update server in v1; upgrading = install the
  newer artifact (see per-OS step "Upgrade-over").
- The packaged app intentionally does NOT bundle the web client; it
  loads the server-hosted build, so a packaged shell tracks server
  updates without re-install.
