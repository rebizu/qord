# Plan: Fresh-install setup panel

Track: fresh-install-setup_20261001 · Spec: [spec.md](./spec.md)
Workflow: [conductor/workflow.md](../../../conductor/workflow.md) (TDD, phase
checkpoints, git notes). All paths repo-relative.

## Phase 1: Server — IsClaimable + hasOwner (TDD, xUnit-first) [checkpoint: bb95664]

- [x] Task: Write failing xUnit tests: /auth/methods on a fresh DB →
      hasOwner false; after a bootstrap redeem (or pre-bootstrap DB) →
      true; providers array unchanged; IsClaimable on SQLite
      `bb95664` (red = CS1061 missing IsClaimable)
- [x] Task: Implement IBootstrapStore.IsClaimable (SQLite + PG + MySQL,
      composed via StorageFamilies only) + the /auth/methods field in
      FederationEndpoints; tests green; parity asserts for IsClaimable
      (PG/MySQL env-gated) `bb95664` (19/19 filter run; provider-neutral
      COUNT(*) SQL; hasOwner = !IsClaimable() in OidcEndpoints)
- [x] Task: Phase Verification & Checkpoint (Refer to workflow.md) `bb95664`
      (384/384 xUnit, TS build + selftest green; report in the commit note;
      user-facing check delegated to the Phase 3 CDP pass)

## Phase 2: Protocol — parseAuthMethods hasOwner (TDD, node-first) [checkpoint: c861aed]

- [x] Task: Write failing node tests (oidc.test.ts): parseAuthMethods
      surfaces hasOwner; legacy payload without the field defaults true
      (red = FAIL fresh-install payload surfaces hasOwner false)
- [x] Task: Implement in packages/protocol/src/oidc.ts; tests green;
      commit `c861aed` ({ providers, hasOwner } shape; explicit-false-only
      fresh signal; consumers adapted; 10 new node checks)
- [x] Task: Phase Verification & Checkpoint (Refer to workflow.md) `c861aed`
      (protocol suites green; svelte edits are wiring-only, CDP pass in
      Phase 3 covers the rendered card)

## Phase 3: Client — Login setup card (CDP-verified) [checkpoint: d577be4]

- [x] Task: Implement the setup card in Login.svelte (hasOwner false →
      name+token+claim via AuthFlow into general, log-grep command with
      copy button, inline ERR on refusal; hasOwner true/unknown → UI
      byte-identical) `d577be4` (claimOwner rides AuthFlow.claim;
      fallback link restores the classic form)
- [x] Task: CDP live pass vs the packaged container: fresh boot → card
      renders → claim → chat as owner → second visit normal login →
      wrong token inline ERR; screenshots reviewed; full battery;
      commit `d577be4` (new gate: pnpm --filter @qord/gate fresh-setup;
      15/15 vs qord:setup-live on a fresh volume; 4 screenshots
      reviewed; one style fix — command block clipped on first render)
- [x] Task: Phase Verification & Checkpoint (Refer to workflow.md) `d577be4`
      (CDP pass 15/15 vs the packaged image WAS the user-facing check;
      screenshots reviewed; full battery green; report in the commit note)

## Phase 4: Boot log labels + docs [checkpoint: 1a2a25b]

- [x] Task: First-boot print labels the two tokens (+ QORD_PUBLIC_URL
      setup line); README quickstart + CHECKLIST step 2 note the card;
      AGENTS.md notes `1a2a25b` (labels boot-verified live with
      unset/empty/public URL; battery green)
- [x] Task: Phase Verification & Checkpoint (Refer to workflow.md) `1a2a25b`
      (labels live-boot verified with unset/empty/public URL; battery
      green; report in the commit note)

## Phase: Review Fixes
- [x] Task: Apply review suggestions (review 2026-10-02: two Low findings —
      claimOwner shared-room-state mutation; NO_METHODS shared mutable constant)
      `fc41224` (both applied; gate hardened stateless + CDP error surfacing
      while re-verifying — flake killed, 3 consecutive green runs)
