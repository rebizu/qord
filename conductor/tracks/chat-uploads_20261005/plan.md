# Plan: Chat Uploads

Track: `chat-uploads_20261005` · Spec: [spec.md](./spec.md)
Workflow: [conductor/workflow.md](../../../conductor/workflow.md) (TDD, phase
checkpoints, git notes). Zero WS/wire change — HTTP + client only.

## Phase 1: Storage — uploads table + store (C#, TDD, provider parity)

- [x] Task: Write failing xUnit tests — uploads table migrates idempotently;
  Insert resolves a Crockford share id with mint-retry on
  StorageConflictException; Get by share; Delete; list-by-room for the
  sweep; absolute-path rule pinned at the store seam
- [x] Task: Implement schema + provider-neutral store (SQLite first) to
  green; register in StorageFamilies.Compose (the ONLY place that names
  provider families — the composition trap has fired FOUR times)
- [x] Task: Mirror on Postgres + MySQL; extend the env-gated parity suites
- [x] Task: Phase Verification & Checkpoint (Refer to workflow.md)

Phase notes: share-id minting itself lives in the MANAGER (the store only
rejects conflicts); absolute-path verification lands with the manager tests
in Phase 2. dotnet 402/402 incl. 5 store facts + parity blocks.

## Phase 2: HTTP surface (C#, TDD) [checkpoint: 0c731e4]

- [x] Task: Write failing endpoint tests — POST gates (membership 403,
  cap 413 one-past-the-byte, sanitized filename), GET no-session + range
  206 + verbatim content-type + unknown 404, DELETE gates (uploader /
  admin / other-member 403 / unknown 404), CORS headers on the new paths,
  Upload:RetentionDays sweep (Program.cs-only timer — never in tests)
- [x] Task: Implement UploadEndpoints + UploadManager (bytes under
  QORD_UPLOADS, absolute paths at insert) to green; compose env gains
  QORD_UPLOADS + UPLOAD_* caps; routes on /uploads/* + /u/* with the
  static-asset exclusion documented. Findings: ASP.NET keeps %2F encoded
  in query values (explicit Uri.UnescapeDataString, verb semantics)
- [x] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase 3: Client — attach, embed, render (TS TDD + Svelte) [checkpoint: 8954027]

- [x] Task: parseUploadLinks in @qord/protocol (node-tested: grammar,
  order, dedup, non-links untouched) + upload helper (active-origin session,
  injected fetch/store). Links are ESCAPED by the poster — parse never
  re-encodes (double-encoding caught by the spaced-name test)
- [x] Task: Chat.svelte — attach/paste/drop → POST → auto-MSG with the link;
  inline image card for images, file row otherwise; raw text stays visible
- [x] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase 4: Gate + battery + close [checkpoint: 7a7c3b4]

- [x] Task: Live gate `pnpm --filter @qord/gate uploads` (two real Chrome
  members: upload through the client's OWN attach path → inline image on
  both, byte-identical download, admin DELETE → 404); compose + Dockerfile
  gained QORD_UPLOADS=/data/uploads; full battery: `npm run selftest`,
  `dotnet test server/Qord.slnx` 408/408, protocol 14/14, `pnpm -r build`
  green (7a7c3b4)
- [x] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase: Review Fixes
- [ ] Task: Apply review suggestions
