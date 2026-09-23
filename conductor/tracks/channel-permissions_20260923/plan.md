# Plan: Per-Channel Permissions — Room Roles + Post/Voice Thresholds

Track: channel-permissions_20260923 · Spec: [spec.md](./spec.md)
Workflow: [conductor/workflow.md](../../../conductor/workflow.md) (TDD, phase
checkpoints, git notes). All paths repo-relative.

## Phase 1: Store — room settings, room roles, effective role (C#, TDD) [checkpoint: 8938efc]

- [x] Task: Write failing xUnit tests — `room_settings` defaults on first
  touch; settings set round-trip; `room_roles` set/list/delete; effective
  role folds account role over per-room role
- [x] Task: Implement tables + `SqliteRoomAccessStore` to green
- [x] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase 2: Verbs, enforcement, protocol (dual contract, one commit) [checkpoint: cb8eb5f]

- [x] Task: Write failing xUnit loopback tests — SETTINGS read (member-
  visible), SETTINGS_SET/ROOM_ROLE gating, MSG post-threshold ERR/OK,
  audio PUBLISH voice-threshold ERR/OK, broadcasts on change
- [x] Task: Implement verbs + enforcement + broadcasts in
  SfuVerbs/WebSocketSession; extend @qord/protocol + golden fixture —
  TS tests green in the SAME commit (drift gate)
- [x] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase 3: UI — channel settings editor [checkpoint: gate]

- [x] Task: Sidebar editor for effective room admins: post/voice selects
  + member role list (promote/demote), live from broadcasts; hidden for
  members
- [x] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase 4: Gate [checkpoint: gate]

- [x] Task: Gate verification — acceptance criteria 1–4 from spec.md:
  store defaults/resolution, loopback enforcement matrix + golden dual
  contract, editor gating/live updates, full battery (selftest, dotnet,
  protocol, `pnpm -r build`) + live browser pass (gate post → member ERR,
  admin OK, promote → member succeeds)
- [x] Task: Phase Verification & Checkpoint — gate, stop for review

## Phase: Review Fixes
- [x] Task: Apply review suggestions (8662ab3)
  - Medium: anonymous sessions bypassed the gates (User-null early-return)
    — they now sit at the member floor and meet thresholds; loopback-pinned
  - Low recorded: FK pragmas off → orphan grant rows possible; self-role
    display for account-fold admins in the editor
