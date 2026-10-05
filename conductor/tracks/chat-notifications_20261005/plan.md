# Plan: Chat Notifications

Track: `chat-notifications_20261005` · Spec: [spec.md](./spec.md)
Workflow: [conductor/workflow.md](../../../conductor/workflow.md) (TDD, phase
checkpoints, git notes). All paths repo-relative. Zero wire change — nothing
here touches the golden fixture.

## Phase 1: Core — mentions + unread tracker (TDD, @qord/protocol) [checkpoint: c6112d5]

- [x] Task: Write failing node tests — extractMentions (token boundaries,
  case-insensitive, unicode names, no @everyone); unread tracker reducer
  (live-line bump only when channel inactive; mention flag; backfill and
  HISTORY pages never count; own lines never count; clear on activate; clear
  on window focus while active; injected fake-store persistence round trip;
  per-origin keying) (78c5d29)
- [x] Task: Implement `notifications.ts` (mentions + tracker + store
  adapter) in @qord/protocol to green (90c50e4). Drive-by drift fix the
  phase surfaced: UserRole gained 'moderator' (pre-existing `pnpm -r build`
  break at HEAD, connection.test TS2367) (c6112d5)
- [x] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase 2: Client — badges, title, desktop notifications

- [ ] Task: Chat.svelte feeds live MSG lines + activation/focus events into
  the tracker; ChannelSidebar renders unread + mention-accent badges;
  document.title prefix; bell toggle (permission ask on enable, denied =
  silent badge-only); notification dispatcher (hidden-only mentions, click
  focuses/switches)
- [ ] Task: Live visual pass (owner-run where a real mic/notification surface
  is needed; CDP-verifiable halves scripted): badges converge across two
  members, no phantom unread after reload
- [ ] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase 3: Gate + battery + close

- [ ] Task: Live gate `pnpm --filter @qord/gate notifications` — two real
  members over one SFU: badge delta on plain + mention, accent on mention,
  clear-on-activate, notification fires in a hidden tab (wait on the
  notification event, NOT intervals — hidden-tab timers throttle,
  editor-qol lesson); full battery: `npm run selftest`,
  `dotnet test server/Qord.slnx`, `pnpm -r build` green
- [ ] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase: Review Fixes
- [ ] Task: Apply review suggestions
