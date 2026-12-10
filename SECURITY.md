# Security policy

## Reporting a vulnerability

Preferred: **GitHub's private vulnerability reporting** — the repo's
*Security* tab → *Report a vulnerability* (if the button is missing, contact
the maintainer [@rebizu](https://github.com/rebizu) directly). Either way it
stays private and you'll hear back, best effort within a few days.

Please don't open public issues for suspected vulnerabilities. Include
reproduction steps and, if possible, the commit you tested against.

## Scope

**In scope:**

- the SFU server (`server/`) — auth or moderation bypass, path traversal
  or privilege escape on the HTTP surface (uploads, clips, recordings,
  edits, bots), denial of service, storage-provider SQL injection
- the web client (`apps/web/`, `packages/`) — XSS in the markdown-lite
  renderer (the only HTML path in the client), token leaks across server
  origins, clip/share-page escalation
- the desktop shell (`apps/native/`) — the `qord://` protocol handler,
  session storage
- the deploy kit (`deploy/`) — compose defaults, the wildcard-CORS surface

**Out of scope:**

- "the server can see my media" — the SFU is envelope-only by design: it
  never parses media payloads, it routes and records opaque bytes. That is
  a design property, not a bug.
- self-host misconfiguration — exposed admin tokens, no TLS on public
  hosts, shared databases with wrong grants. See
  [docs/OPERATIONS.md](docs/OPERATIONS.md) for hardening guidance.
- scanner noise without a concrete, demonstrable path.

## Supported versions

| version | supported |
|---|---|
| latest release (1.x) | yes |
| older releases | no — upgrade |
