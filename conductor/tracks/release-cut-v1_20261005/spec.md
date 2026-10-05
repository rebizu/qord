# Spec: Release-Cut v1.0.0 (`release-cut-v1_20261005`)

## Overview

The closing track of the v1.0 gap-closure batch, following the established
release-cut pattern (release-cut_20260925/28/29/30/20261001): container
re-verification of the self-host kit at HEAD against the packaged image,
full gate battery, docs re-audit, changelog catch-up, tag. This cut also
owns the changelog DEBT: the `v0.9.0` tag exists with NO CHANGELOG entry
(the changelog stops at 0.8.0), and the fresh-install setup panel + feature
guide shipped after that tag.

Type: chore (release). Depends on all eight batch tracks; those may land in
any order, this lands last.

## Functional Requirements

### Changelog catch-up

- Write the missing `[0.9.0]` entry (fresh-install setup card, feature
  guide + bot guide, post-tag fixes) from the track history and git log.
- Write the `[1.0.0]` entry covering this batch: chat notifications
  (mentions/unread/desktop), history pagination, chat uploads, markdown
  lite, presence (if not scoped out at its Phase 0), settings + quick
  switcher, message editing, typing indicators.

### Battery (vs the packaged image — compose build, fresh data cycle each)

- Full standing gate battery green, including the new gates from this
  batch (notifications / history pagination / uploads / editing / typing /
  presence / settings where each track landed one).
- Storage parity: Postgres + MySQL batteries for the touched stores
  (uploads, message edits); `dotnet test` default SQLite green.
- Served-client browser boot gate: real headless Chrome → login → claim →
  chat, ZERO console errors (the v0.8.0 release-gate rule).
- Gate-herding rules apply (external-SFU probes take QORD_WS + fresh
  tokens; fresh DB per boot-consuming gate; chrome process groups killed;
  provider containers WITHOUT --rm).

### Docs re-audit (same commit discipline as the tracks allow)

- README: feature list gains notifications/ uploads / markdown / editing /
  typing / presence / settings; new env caps (Upload:*) into the caps
  table; OPERATIONS.md gains the Upload:* env + retention semantics.
- GUIDE.md: tour sections + live-captured screenshots for the new surfaces
  (tour tool extended — nothing mocked).
- PROTOCOL.md: audited to match whatever wire landed (each wire track
  updates it in its own commit; this track re-audits the whole).

### Close

- Owner fresh-eyes pass (self-host from README in <10 min — the M4 gate,
  re-run); version bumps; tag `v1.0.0`.

## Acceptance Criteria

1. CHANGELOG has complete 0.9.0 + 1.0.0 entries consistent with the track
   history and tags.
2. Full battery + parity green against the packaged image at HEAD.
3. Docs re-audited: README / GUIDE / OPERATIONS / PROTOCOL consistent with
   the shipped surface; no stale claims.
4. `v1.0.0` tagged; deploy kit verified from the tag's fresh-eyes run.

## Out of Scope

New features of any kind (freeze at the batch's surface); native
dmg/nsis owner-run builds (documented separately); marketing/website work;
auto-update story (native GA documented "install newer artifact").
