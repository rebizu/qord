# Spec: M3 — Screen Share + Native Shell

Track: m3-screenshare-native_20260921 · Type: Feature (milestone M3, handoff §5)
Status basis: owner-approved 2026-09-21.

## Overview

Screen share is the flagship feature (product §v0.1): share a monitor or
window into a voice channel as a QOV video stream tuned for text readability,
shown as its own tile with a live viewer count — while camera keeps working
alongside. The track also adds the Electron shell (`apps/native`) loading the
same `apps/web` build ("one codebase, two shells", handoff §1), with
main-process display-capture plumbing, a global push-to-talk hotkey, and a
tray.

## Functional requirements

1.  **Share flow** — "share screen" control in the voice panel →
    `getDisplayMedia` picker → publishes as a *screen* publication. Protocol:
    `PUBLISH sid video rung=N kind=screen` (PUBLISHED/PUBS carry `kind`), so
    clients can render a distinct screen tile. Camera publishes remain
    kind-less (backwards compatible).
2.  **Optimize-for-text preset** — dedicated sender path: rung 1 = capture
    resolution capped at 1920×1080, rung 2 = 50% linear scale, quality 80,
    sRGB direct mode, ~10 fps cap, 1 s keyframes (same SimulcastRouter
    machinery as camera).
3.  **Camera + screen simultaneously** — separate tiles; the screen tile is
    visually flagged.
4.  **Sharer-only stop** — the stop control lives only in the sharer's panel;
    viewers have no remote control over the share.
5.  **Viewer count** — SFU relays `VIEWERS sid=N count=M` to the sharer on
    subscribe/unsubscribe changes; the screen tile shows 👁 N.
6.  **Electron shell (`apps/native`, dev-run)** — loads `apps/web` dist (dev
    URL override); main-process `setDisplayMediaRequestHandler` →
    `desktopCapturer` (per-OS source enumeration); global PTT hotkey
    (`globalShortcut`, forwarded to the renderer via IPC); tray icon with
    join/quit; per-OS default menu.
7.  **3-OS code paths, Linux-verified** — Electron abstracts capture; macOS
    permission caveats documented; the gate is verified on Linux.

## Gate (acceptance criteria)

1.  Screen share publishes 2 rungs; a viewer decodes; **synthetic text
    pattern readable at rung 2 under 300 kbps loss sim** (wire gate).
2.  A second subscriber increments the sharer's viewer count.
3.  Camera + screen simultaneously produce two rendered tiles for a viewer.
4.  Electron (Linux): shell opens the web build, `getDisplayMedia` captures,
    PTT hotkey holds PTT, tray present.
5.  All existing suites stay green.

## Out of scope

Packaged installers (electron-builder) and auto-start; Win/macOS runtime
verification (manual checklist documented instead); 60 fps motion-grade
streaming; remote control; annotations; frame-internal OCR — readability is
judged on a synthetic text pattern.
