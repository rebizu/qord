# Plan: Bot API — Bot Accounts, bot_ Tokens, Voice Publish

Track: bot-api_20260924 · Spec: [spec.md](./spec.md)
Workflow: [conductor/workflow.md](../../../conductor/workflow.md) (TDD, phase
checkpoints, git notes). All paths repo-relative.

## Phase 1: Store + identity (C#, TDD) [checkpoint: 59c7eae]

- [x] Task: Write failing xUnit tests — BotStore mint (unique
  name/discrim, hashed bot_ token, membership row), list, revoke;
  AUTH bot_ token attaches the bot identity; revoked refuses
- [x] Task: Implement bots table + BotStore + UserRoles.Bot + AUTH bot_
  path in IdentityStores/WebSocketSession to green
- [x] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase 2: Verbs, enforcement, HTTP, protocol (dual contract, one commit) [checkpoint: f49fb04]

- [x] Task: Write failing tests — non-admin BOT_MINT ERR; mint reply
  carries the token once; bot AUTH → IDENT role=bot → JOIN; second audio
  PUBLISH / video PUBLISH / MSG ERR (voice-only); chat receive works;
  HTTP POST/GET/DELETE /bots admin-gated (token once, 403 non-admin)
- [x] Task: Implement BOT_MINT/LIST/REVOKE verbs + MapBots HTTP +
  voice-only enforcement in the verb dispatch + @qord/protocol verbs/
  parse + golden fixture — TS tests green in the SAME commit
- [x] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase 3: Example bot + docs + gate [checkpoint: 0581fc0]

- [x] Task: Example node bot (tools/bots: bot_ AUTH → JOIN → one audio
  sid → synthesized audio via the voice-path encoder) + README/AGENTS
  docs
- [x] Task: Gate verification — acceptance criteria 1–4: store unit
  suite, wire/HTTP tests, live pass (example bot streams; browser shows
  `name [bot]` participant with audio arriving), full battery (selftest,
  dotnet, protocol, `pnpm -r build`)
- [x] Task: Phase Verification & Checkpoint — gate, stop for review
