# qord roadmap

Themes, not dates. Versions here are **direction**, the changelog is
**fact**: milestones are cut-lines (features slide, quality gates don't),
and everything listed below is a deferral already recorded somewhere in the
repo — handoff.md, conductor/product.md, CHANGELOG "explicitly later"
notes, or a release cut's known-open decisions. Nothing on this page is
invented; items marked **owner decision** can't move without you.

## v1.1 — media quality

The differentiator is "usable on bad internet", so the next cut goes at the
encoder ceiling:

- **Video encoder headroom.** The pure-TS QOV encoder caps camera capture at
  320×240 @ ~15 fps (30 fps dual-rung crashes tabs). A WASM-SIMD encoder is
  the documented path to 640×480 and/or 30 fps without leaving the
  royalty-free QOV format. Decides whether a **third rung** gets added
  (**owner decision** — two rungs were sized for v1 on demand only).
- **Audio quality.** Voice is Opus 16 kHz mono and the clip editor exports
  mono QOA with monitor-only pan. Wideband/fullband voice (48 kHz) and a
  stereo QOA export close both documented limitations (pan preview-only
  note, editor-share-mix notes).
- **Safari/WebCodecs.** Deferred since M1 (`qov-sp` conformance first);
  make the browser matrix honest.

## v1.2 — distribution completion

Largely ops, so it rides whichever cut is ready; listed as a theme so it
doesn't get lost:

- **Public release channel**: repo/releases live (the landing links are
  already cut for it), signed Windows installer, `electron-updater` against
  GitHub Releases for the desktop shell (v1 deliberately shipped
  `publish: never`), CI for mac/win client builds instead of owner-run.
- **The v1.0 known-open decision**: channel switching is membership-gated —
  auto-grant membership when a channel is open (**owner decision**).
- **The anonymous-evasion limit**: name-only visitors re-enter with an
  invite after a ban; default-new-channels-to-invite-only is the documented
  candidate (**owner decision**).

## v2.0 — the three documented promises

- **Datagram carrier.** v1 ships a WebSocket relay only; the datagram leg is
  specced (QOV-S §3, 1200-byte packets, NACK/FEC already wire-level) behind
  the same control protocol as a Go sidecar. This is what handoff.md has
  called "v2" since the start, and the real "Discord for bad internet"
  headline: loss recovery without TCP head-of-line blocking.
- **MLS E2EE DMs.** Explicitly deferred with federation phase 1.
- **Server-side federation.** Phase 1 made the *client* hold N servers;
  phase 2 is cross-server rooms and server-to-server media.
- **Mobile** (stretch): PWA-first is shipped; the native-wrapper decision
  waits for v2 carriers (**owner decision**).

## Non-goals (standing)

Game-streaming-grade motion is not the target — screen share is QOV's best
case and the product leads with it. Server-side media mixing stays *never*:
the SFU is envelope-only by design. Dark stays the only theme, on purpose.
