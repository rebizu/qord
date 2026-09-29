# Plan: Federation Phase 1 — Multi-Server Client + Federation Basics

Track: `federation-client_20260928` · Spec: [spec.md](./spec.md)
Workflow: [conductor/workflow.md](../../../conductor/workflow.md) (TDD, phase
checkpoints, git notes). All paths repo-relative. Depends on
`users-invites_20260922`, `oidc-signup_20260922`, `native-ga_20260923`.

## Phase 1: Server-side — manifest, /join page, wildcard CORS (C#) [checkpoint: adb0161]

- [x] Task: Write failing xUnit tests — `/.well-known/qord.json` always
  mapped (shape: server/name/description/icon); `/join/<token>` serves the
  deep-link page with the token embedded, no auth; CORS: token-bearing
  endpoints (`/auth/methods`, recordings, clips, edits, bots) carry
  `Access-Control-Allow-Origin: *` + OPTIONS preflight, static/other paths
  untouched [adb0161]
- [x] Task: Implement manifest endpoint, `/join/<token>` static page, CORS
  scoped to token-bearing APIs [ceb496f]
- [ ] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase 2: Protocol & client-core modules (@qord/protocol, node-tested) [checkpoint: 6919b59]

- [x] Task: Write failing node tests — `parseJoinLink` (absolute URL →
  origin+token, bare token, malformed); manifest fetcher (injected fetch:
  ok / 404 / invalid JSON); server-list store (add/update/list/remove,
  per-origin uniqueness, session-scoping helpers); origin migration (legacy
  `qord.session` → `qord.<origin>.*`, absent key = no-op); `HOME` line parse
  + `ServerConnection` relocation over a scripted socket (reconnect node URL
  → re-AUTH → re-JOIN) [f03fedf]
- [x] Task: Implement modules to green (framework-free, own files per the
  readability directive) [6919b59]
- [ ] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase 3: Web client — switcher, foreign-join flow, OIDC popup [checkpoint: 7599051]

- [x] Task: Write failing node tests — popup handoff validation
  (exact-origin match, consent-required, reject foreign or consentless
  messages); join-flow decision (active origin vs invite origin × advertised
  methods → claim vs OIDC) [e74885d]
- [x] Task: Implement switcher UI (one live connection), foreign-join dialog
  (manifest + methods in parallel, prefilled CLAIM), OIDC popup mode (login
  flag threading → complete.html consent page → postMessage with exact
  targetOrigin), "copy link" in the admin invite panel [7599051]
- [ ] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase 4: Native shell — multi-server config, paste + qord:// join [checkpoint: c3dd0a6]

- [x] Task: Write failing node tests — `qord-shell.json` server-list config
  (normalize/validate, single-entry → list migration); join-URL routing from
  protocol/second-instance events [9b4915d]
- [x] Task: Implement shell server list + switcher parity, paste-join in
  connect screen, `qord://` handler (`setAsDefaultProtocolClient`,
  single-instance lock, electron-builder `protocols` for AppImage/deb/nsis) [c3dd0a6]
- [ ] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase 5: Gates + docs + close [checkpoint: fc022f1]

- [x] Task: Two-server live gate (extends `tools/gate`): two SFU instances,
  fresh DBs — claim on A, mint invite on B, parse join URL, claim on B with
  prefilled name, sessions origin-scoped; CORS Origin/preflight checks
  in-gate [8c086e5]
- [x] Task: Native CDP paste-join gate (existing driver pattern); migration
  check (legacy `qord.session` moved losslessly) [c9adfe7]
- [x] Task: Docs — PROTOCOL.md (reserved `HOME`, manifest, `/join`, CORS
  posture); README "Linking two servers" walkthrough + wildcard-CORS
  operator note; protocol-handler per-OS doc (mac/win owner-run stretch) [fc022f1]
- [x] Task: Gate verification — criteria 1–6 from spec.md; hand off
  owner-run visual pass (switcher + foreign-join dialog screenshots) [fc022f1]
- [ ] Task: Phase Verification & Checkpoint — federation-client gate, stop
  for review
