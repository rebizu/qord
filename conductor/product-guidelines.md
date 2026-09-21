# Qord — Product Guidelines

Derived from handoff §4 (UI/UX principles). These govern every client-facing
surface.

## Brand

- Name: **qord** (lowercase in product UI; "Qord" at sentence start).
- Personality: honest, calm, engineered. The quality HUD is the brand — adaptation
  is **visible, never hidden**.
- Dark theme default; monochrome + one accent color; no decorative animation.
- Respect `prefers-reduced-motion` everywhere.

## Voice & tone

- Honest about trade-offs, including in-product: connection chips name the carrier
  ("WS relay now; datagram later"); DTX is a user-visible setting with a
  suppressed-bytes counter, marketed as a feature ("keeps video alive at 64 kbps"),
  not a hidden optimization.
- No marketing fluff in error states; say what happened and what to do.
- Developer-facing docs may be dry and precise; user-facing copy stays plain.

## UX principles

1. **Discord-shaped.** Server rail / channel list / main pane / user panel. Zero
   learning cost; the differentiator is under the hood, not in navigation.
2. **Honest quality.** Per-tile badge (`rung 2 · 197 kbps · 1.2% loss`) plus an
   expandable per-stream "machinery panel" (ladder events, NACK/FEC counters, RTT,
   DTX). Collapsed by default; one keystroke to reveal.
3. **Calm.** See brand above — the product reads as a tool, not a toy.
4. **Keyboard-first.** Ctrl+Shift+M mute, Ctrl+Shift+D deafen, Ctrl+K quick
   switcher, hold-key push-to-talk (configurable; global hotkey in native).

## UX details that are product decisions

- Click a voice channel → instant join; camera OFF by default, one click to enable.
- Leaving voice ≠ leaving the community; leaving with a live stream asks to confirm.
- Tile context menu: pin / force rung / stats panel.
- Speaker-spotlight beyond 4 tiles; speaking ring on tiles.
