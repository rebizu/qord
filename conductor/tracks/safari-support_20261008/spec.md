# Spec: Safari / WebKit Support Pass (`safari-support_20261008`)

## Overview

Safari has been explicitly deferred since M1 ("Safari WebCodecs quirks
deferred" — qov-sp conformance came first). This track is a **best-effort
audit-and-fix pass** (owner decision 2026-10-08: no hard gate — Safari
cannot be verified from this Linux box, and the owner declined an
owner-run-checklist gate). "Done" = the audit list exhausted with each item
either fixed, feature-detected with a graceful fallback, or explicitly
documented as unsupported in the GUIDE.

## Functional Requirements

### Audit list (each item: investigate → fix or feature-detect → document)

- **WebCodecs surface**: AudioEncoder/AudioDecoder (Opus) availability and
  config quirks on Safari 16.4+; VideoDecoder for QOV-adjacent paths;
  `AudioContext.setSinkId` (Safari: absent → output picker degrades
  gracefully, device list stays read-only).
- **getUserMedia**: constraint handling for the v1.1 capture modes (48 kHz,
  stereo) — Safari's exacting-constraint behavior needs `ideal` not `exact`
  where the code assumes Chrome semantics.
- **PWA/manifest**: iOS install surface (manifest is served since
  landing-site_20261006); theme-color/standalone quirks documented.
- **Playback paths**: QOA decode (pure-TS — should be portable), Opus via
  WebCodecs (Safari's Opus support matrix), AudioContext scheduling with
  stereo buffers, range-served recording replay (fetch ranges behavior).
- **The editor** (heaviest audio surface): pre-decode path, OfflineAudioContext
  mixdown, WebAudio pan — audited for webkit-prefixed APIs.

### Rules of engagement

- Every fix must not regress Chromium (the reference browser: full battery
  + live gates stay the regression proof).
- Feature-detect, don't UA-sniff.
- What cannot be fixed cheaply lands in the GUIDE's browser-support section
  as a documented limitation (honest-adaptation voice: say what happened and
  what to do).
- Findings that need a Mac (performance, device dialogs) go into a
  `conductor/tracks/<id>/notes/safari-findings.md` list for the owner —
  explicitly out of scope for this track's completion.

## Acceptance Criteria

1. The audit list above is exhausted: every item has a fix, a fallback, or
   a documented limitation in the GUIDE (browser-support section created).
2. No Chromium regression: full battery + served-client boot gate green.
3. `safari-findings.md` exists with the owner-run items (if any).
4. GUIDE documents the supported browser matrix honestly.

## Out of Scope

Owning/verifying actual Safari behavior (owner-run, findings list only);
WebKit-specific performance work; iOS PWA push notifications (needs mobile).
