# Spec: M4 Self-host + VOD — Recording, Replay, Clips, Self-host Kit

Track: `m4-vod-selfhost_20260922` · Type: Feature (milestone M4) · Depends on:
`m2-video_20260921` (PUBLISH/CONFIG/KEYFRAME verbs), `users-invites_20260922`
(roles), `m3-screenshare-native_20260921` · Status basis: owner-approved
2026-09-22

## Overview

Adds server-side **recording of any published stream** to scrubbable `.qov`
files, an in-client **recordings panel with a keyframe-scrub replay player**,
**browser-side clip cutting**, and the **self-host kit** (docker-compose +
Caddy TLS docs + config caps). The recording path stays compliant with the
SFU's envelope-only rule (handoff §2, AGENTS non-negotiable 3): payloads are
reassembled from QOVP packet headers and written byte-for-byte — never opened.

## Functional requirements

1. **Recording lifecycle (WS, dual-contract)** — `RECORD_START sid=` /
   `RECORD_STOP sid=` admin/owner-gated (members get ERR, never a session
   abort). The SFU tees the named sid's stream: `CONFIG` (file header,
   QOV-S §2.1) → reassembled chunk stream → synthesized END chunk on stop.
   Room broadcasts `RECORDING sid= state=started|stopped rec=<id>` (drives a
   recording badge). `RECORDINGS room=` (member-gated) lists a room's
   recordings (id, publisher `name#discrim`, start/end, duration µs, size).
   Recording follows the sid's lifecycle: publisher unpublish/disconnect →
   finalize (END) automatically.
2. **File format** — `[24-byte header from CONFIG][reassembled chunk
   stream][END]`. Reassembly uses only the 20-byte QOVP envelope
   (type/flags/fragment fields — the same class of parsing the client's
   `QovStreamReceiver` performs). Timestamps (µs) live in chunk headers;
   duration derives from the indexed chunks (decoder-side).
3. **Storage & serving** — flat files under `QORD_RECORDINGS` (default
   `./recordings`); SQLite `recordings` table (id, room, sid, publisher uid,
   file path, size, started_ms, ended_ms, status). `GET
   /recordings/{id}?token=ses_…` serves bytes with **HTTP range support**
   (206 on `Range: bytes=a-b`); requires a valid session belonging to a
   member of the recording's room.
4. **Replay & clips (client)** — recordings panel (per-room list from
   `RECORDINGS`); the player feeds an HTTP-range `StreamDataSource` into
   `QovStreamingDecoder` (`parseHeader` → index build/`extendIndex` → seek by
   chunk offset) with a keyframe-scrub timeline. Clip cutter: pick a range on
   the timeline → browser byte-copies `[keyframe at/before start, chunk
   before end]` + header + END into a downloaded `.qov` — no new server
   surface.
5. **Caps & retention (self-host)** — config `Recording:MaxConcurrent`
   (default 2), `Recording:MaxFileBytes` (default 1 GiB),
   `Recording:RetentionDays` (default 0 = keep forever). Hitting a cap →
   `ERR` on RECORD_START (or stop + finalize mid-write on size cap);
   background sweeper deletes expired files + rows.
6. **Self-host kit** — `deploy/docker-compose.yml` (self-contained published
   SFU image, volumes for db + recordings, env passthrough incl.
   `Auth__Oidc__*`, healthcheck), Caddy TLS reverse-proxy variant documented
   (required for Google sign-in on public hosts), README self-host section.

## Non-functional requirements

- **Envelope-only preserved**: no payload parsing server-side; chunk
  reassembly consumes QOVP header fields only.
- Protocol contract lives twice: every new verb/broadcast lands in TS
  `@qord/protocol` + C# + golden fixture **in the same commit**.
- Caps defaults are safe for small disks; recording writes are streaming
  appends (no full-file buffering); replay works from any range-capable HTTP
  server.
- Missing/malformed args → ERR, never session abort (M2 precedent).

## Gate (acceptance criteria)

1. Loopback end-to-end: a real QOV-S stream (TS-encoded) recorded via
   `RECORD_START`, stopped → the stored file decodes in the TS
   `QovStreamingDecoder`; frame count and duration match the source;
   **seeking mid-file via the keyframe index renders the correct frame**.
2. Admin gating: member RECORD_* → ERR; RECORDINGS lists only the room's
   recordings; non-member session denied at the HTTP endpoint.
3. Caps: MaxConcurrent and MaxFileBytes enforced (ERR / finalize);
   retention sweeper removes expired files+rows.
4. Clip: browser-cut `.qov` decodes standalone and contains exactly the
   selected keyframe-aligned range.
5. Self-host: fresh-eyes `docker compose up` serving the client, invite
   login, recording + replay working — <10 min from clone, README-only.
6. Suites green: `dotnet test server/Qord.slnx`, `npm run selftest`,
   `pnpm -r build`, protocol node suites.

## Out of scope

Live-tail replay of in-progress recordings; recording mixing (multiple sids
into one file / audio+video mux); server-side clip cutting or shareable clip
URLs; per-user quotas; `RECORD_DELETE` verb (retention covers cleanup); cloud
storage backends; VAD-annotated recordings; audio-only room recording
(voice channels record per-participant sids only if explicitly started).
