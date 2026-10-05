# Spec: Settings Screen + Quick Switcher (`settings-screen_20261005`)

## Overview

Handoff §4 promised a Settings screen (devices, keybinds, theme, network,
about); the controls exist scattered (inline device pickers in the voice
panel, the survival toggle at the panel top, hardcoded mute/deafen chords).
This track consolidates them into one calm surface and adds the Ctrl+K
quick switcher — the other half of the keyboard-first promise. Client-only:
no wire change, no server change.

Scope confirmed by owner 2026-10-05 (v1 polish batch). Design details
proposed.

## Functional Requirements

### Settings surface (apps/web modal, Esc-closable, handoff "calm" styling)

- **Voice & video:** mic / camera / output pickers (relocate the existing
  pickers — one source of truth, the voice panel keeps its quick toggle);
  input mode VAD vs push-to-talk + hold-key display; DTX suppressed-bytes
  counter link (the machinery panel stays where it is — the honest-machinery
  surface is the brand, not a settings page).
- **Keybinds:** display + local rebind of mute / deafen / toggle survival;
  stored in the active origin's scoped store (federation rule). Collisions
  flagged, never silently accepted. Global PTT hotkey stays native-only —
  labeled as such (Electron capability).
- **Network:** survival mode toggle (mirrors/moves the panel control —
  ONE state, two surfaces); default rung pin applied to NEW tiles (rides
  the existing RungOverride seam — honest-adaptation track machinery);
  "loss simulator" links to the tools/ loss simulator docs (no in-app
  loss injection v1 — honest scope note).
- **About:** server origin + manifest identity (name/icon/description from
  `/.well-known/qord.json`), client version, your identity
  (`name#discrim` @ origin), logout, leave current room.
- **Theme:** dark is the only theme in v1 (handoff: "dark theme default");
  no light theme, no theme switcher — an explicit non-feature.

### Quick switcher (Ctrl+K)

- Overlay (Ctrl+K anywhere in the app; also a sidebar affordance for
  discoverability): fuzzy filter over the CHANNELS list (archived excluded,
  discoverable-only when unauthenticated is out of scope — the switcher
  lives inside the app), categories as group headers, ↑↓ navigation,
  Enter switches via the EXISTING channel-switch path (fresh SfuConnection
  per channel — full history + presence semantics preserved), Esc closes.
- `fuzzyMatch(query, target)` framework-free in @qord/protocol
  (subsequence match + simple score: contiguous > gapped, earlier > later;
  node-tested).

## Non-Functional Requirements

- Zero protocol change; the golden fixture is untouched.
- Keybind handling must not fight text inputs (the existing
  Chat.svelte guard pattern — chords ignored while composing).
- All settings reads go through scoped stores (federation rule).
- Svelte renders via the version-counter pattern where reducer state is
  plain TS (reactions precedent).

## Acceptance Criteria

1. Node suite: fuzzyMatch ordering + tie-breaks; keybind store round trip
   (injected fake store); collision detection.
2. Browser gate (CDP): open settings, rebind mute to a new chord, verify
   the chord works and the old one is gone; Ctrl+K → type a channel
   fragment → Enter lands in that channel with fresh history; Esc closes
   both surfaces; zero console errors.
3. Survival toggle state stays consistent between panel and settings (one
   store key, both surfaces re-render).
4. Full battery green (`npm run selftest`, `dotnet test server/Qord.slnx`,
   `pnpm -r build`).

## Out of Scope

Light theme / theming API; notification settings (the notifications track's
bell toggle may relocate here later); in-app loss injection; per-device
test meters; server-side preferences (all settings are local v1); keybinds
for editor surfaces.
