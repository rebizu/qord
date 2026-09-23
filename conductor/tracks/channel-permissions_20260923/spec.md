# Spec: Per-Channel Permissions — Room Roles + Post/Voice Thresholds

Track: `channel-permissions_20260923` · Type: Feature (v0.2 tier, track 4 of
6) · Depends on: `users-invites_20260922` (account roles, membership),
`m0-foundation_20260921` (chat/control protocol), `m1-voice_20260921`
(voice join path) · Status basis: owner-approved 2026-09-23

## Overview

Adds per-channel (per-room) permissions with **per-room roles**: rooms can
gate who may **post** and who may **join voice** by minimum effective role
(member → moderator → admin), and trusted members can be promoted to
**moderator/room-admin** per room. Account-level admins/owners remain
room admins everywhere. Defaults are fully open — no room changes
behavior until an admin gates it.

## Functional requirements

1. **Per-room roles** — `room_roles(room, user_id, role)` with role ∈
   {member (implicit default), moderator, admin}. **Effective room role**
   = the higher of the account-derived role (account owner/admin ⇒ room
   admin in every room) and the per-room role. Roles are set with
   `ROOM_ROLE room= user= role=` (gated: effective room admin) and listed
   with `ROOM_ROLES room=` → `ROOM_ROLES count=N` + N `ROOM_ROLE_ROW
   user= name= role=`. Role changes broadcast `ROOM_ROLE room= user=
   role=` to the room.
2. **ACL thresholds** — `room_settings(room, post_min, voice_min)`, each a
   minimum role ∈ {member, moderator, admin}, defaults `member`. Read
   with `SETTINGS room=` → `SETTINGS room= post_min= voice_min=`
   (member-visible); changed with `SETTINGS_SET room= post= voice=`
   (gated: effective room admin); changes broadcast `SETTINGS room=
   post_min= voice_min=` to the room.
3. **Enforcement** — `MSG` requires effective role ≥ `post_min`; joining
   voice requires ≥ `voice_min` (enforced at audio `PUBLISH` and at
   `SUBSCRIBE` of an audio-media sid). Violations `ERR` ("not allowed
   here"), never a session abort. Membership itself is unchanged —
   invites still gate who can be in the room at all.
4. **UI** — admins/room-admins get a channel-settings editor in the
   sidebar admin area: post/voice threshold selects plus the member role
   list (promote/demote). Panels re-render live from the broadcasts.

## Non-functional requirements

- Standard verb semantics: missing/malformed args → `ERR`, never a
  session abort; storage conflicts → `ERR`.
- Dual contract: every new verb/reply/broadcast lands TS + C# + golden
  fixture in one commit.
- Zero new dependencies; SQLite via the existing QordDb schema.

## Gate (acceptance criteria)

1. Store: settings defaults on first touch; role set/list round-trips;
   effective-role resolution folds account roles over per-room roles.
2. Wire: member-visible SETTINGS read; gated SETTINGS_SET/ROOM_ROLE
   (member → ERR); MSG/audio-PUBLISH enforcement matrix over the
   thresholds (loopback); golden fixture pins all new lines both sides in
   one commit.
3. UI: the editor renders for effective room admins only, applies changes
   live (broadcast), and hides for members.
4. Full battery green (selftest, dotnet, protocol suites, `pnpm -r
   build`) + a live browser pass: gate post to admins in a room, verify a
   member's MSG ERRs while an admin posts fine, promote the member, watch
   their post succeed.

## Out of scope

View/join ACLs (invites remain the door) · per-user ACL entries ·
channel hierarchy/communities · account-role management UI ·
mute/kick/ban actions.
