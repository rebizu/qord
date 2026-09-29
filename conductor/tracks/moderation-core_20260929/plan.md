# Plan: Moderation Core — Kick/Ban/Mute, Message Deletion, Slowmode, Moderator Role

Track: `moderation-core_20260929` · Spec: [spec.md](./spec.md)
Workflow: [conductor/workflow.md](../../../conductor/workflow.md) (TDD, phase
checkpoints, git notes). All paths repo-relative. Ordered after
`federation-client_20260928` (no code dependency).

## Phase 1: Foundation — moderator role, ROLE_SET, mod_actions store (C#) [checkpoint: 77935c2]

- [x] Task: Write failing xUnit tests — `moderator` role accepted on
  accounts; moderation-gate decision logic (owner/admin/moderator pass
  moderation verbs; member ERRs; moderator does NOT pass admin-only verbs
  like INVITE_MINT/SETTINGS_SET/RECORD_START); ROLE_SET owner-only
  (non-owner ERR, self-change ERR, unknown role ERR, replies
  `ROLE user= role=`); mod_actions store (add ban|voice_mute with nullable
  expires_ms, active-lookup with lazy expiry, list, remove) [e2bc779]
- [x] Task: Implement role semantics, ROLE_SET verb + reply, mod_actions
  store + schema to green [77935c2]
- [ ] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase 2: Room moderation verbs — KICK/BAN/UNBAN/MUTE/UNMUTE/BANLIST + relays [checkpoint: 4547a09]

- [x] Task: Write failing tests — golden transcript fixture extended with
  the new verbs/lines, executed by BOTH @qord/protocol and Qord.Sfu.Tests;
  loopback xUnit: KICK removes membership + closes the target's room session
  + KICKED relay (anonymous kickable by name); BAN blocks AUTH/JOIN/CLAIM
  incl. mint-then-claim; timed ban expires lazily; MUTE blocks audio PUBLISH
  + tears down a live publish; UNBAN/UNMUTE restore; BANLIST listing shape;
  every refusal is ERR, never a session abort; member/moderator gating per
  Phase 1 matrix [6da90a6 + 4547a09]
- [x] Task: Implement the verbs, relays, and enforcement seams
  (AUTH/JOIN/CLAIM + audio gates) to green — golden fixture + PROTOCOL.md
  same commit
- [ ] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase 3: Message deletion + FTS integrity + slowmode [checkpoint: d78eec0]

- [x] Task: Write failing tests — MSGDEL author-or-moderator (others ERR),
  tombstone relay + history placeholder, **FTS search no longer returns the
  deleted row** (external-content delete trigger), double-delete ERR;
  slowmode — SETTINGS_SET additive `slowmode_s=` + SETTINGS broadcast growth
  (fixture), per-session inter-message gap enforced with ERR, 0/off default
  leaves existing suites untouched [d78eec0]
- [x] Task: Implement MSGDEL + FTS delete trigger + slowmode enforcement to
  green [d78eec0]
- [ ] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase 4: Client — mod actions, tombstones, settings, ROLE_SET panel [checkpoint: 3f54f5b]

- [x] Task: Write failing node tests — framework-free grammar in
  @qord/protocol (builders/parsers for KICK/BAN/UNBAN/MUTE/UNMUTE/MSGDEL/
  BANLIST/ROLE_SET, KICKED/MSGDEL/BANS/BAN_ROW/ROLE lines); moderation
  decision helper (canModerate with account+room role folding, self-target
  rules); tombstone message state [3f54f5b]
- [x] Task: Implement member-list context actions (kick/ban/mute) for
  moderator+, self-delete on own messages, deleted-message placeholder,
  slowmode field in channel settings, BANLIST panel, ROLE_SET in an
  owner-facing panel [3f54f5b]
- [ ] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase 5: Gates + docs + close [checkpoint: 7ee7080]

- [x] Task: Live gate (extends `tools/gate`): moderator + target + bystander
  node clients — kick/ban/mute/MSGDEL round trip against a running SFU,
  verifying relays, re-entry refusal, and unmute/unban recovery [0f840e6]
- [x] Task: Docs — PROTOCOL.md (all new verbs/lines), README moderation
  section (roles + ROLE_SET, timed actions, documented anonymous limit and
  no-scan stance) [7ee7080]
- [x] Task: Gate verification — criteria 1–5 from spec.md; hand off
  owner-run visual pass (context menus, tombstones, slowmode field, BANLIST
  panel) [7ee7080]
- [ ] Task: Phase Verification & Checkpoint — moderation-core gate, stop for
  review

## Phase: Review Fixes
- [x] Task: Apply review suggestions [4159f98]
