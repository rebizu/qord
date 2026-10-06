---
version: 1
slug: "landing-index-html"
primary_target: "landing/index.html"
related_targets: []
---

# Surface brief — landing/index.html (qord product landing page)

## Scope & visitor mode

Persuade. One self-contained static page at `landing/` (inline CSS/JS, system
fonts, no external requests; repo-relative screenshot/doc links). Deployed
with the repo.

## Audience / job / action / proof

Confirmed "all of the above" (2026-10-05): self-hosters (primary action: run
your own), community owners (understand the experience fast), developers (read
the engineering). Proof on hand: 30 real screenshots in `docs/guide/img/`,
real protocol facts (QOVP 20-byte header field layout, 160×120 floor rung,
64 kbps survival, Opus+DTX, envelope-only SFU), the real `deploy/` compose
flow. No testimonials, prices, benchmarks, or public repo URLs exist — none
may be fabricated; CTAs stay self-contained or repo-relative.

## Direction contract

THESIS: The page is qord's machinery panel opened to page scale — an
engineering elevation of the product, from the video floor you see down to the
rack you own. It refuses the category default (hero screenshot in a browser
frame + three feature cards) by making the under-the-hood differentiator the
literal page structure: scrolling descends the stack.

OWN-WORLD: the app's calm dark system — grounds #0b0d10→#1f252d, lines
#232a33, fg #e6e9ed/#9aa3ad, one accent #4f8cff; system font stack with heavy
tight display; ui-monospace for every badge, number, and command; 1px ruled
seams like an engineering drawing; band annotations in mono smallcaps marking
stack depth (the sequence carries the architecture); the product's green
test-pattern tile as the one foreign saturated moment. Component language:
ruled ledger rows, product-exact badge chips, command blocks, annotated
diagrams.

STORY: in one viewport the visitor knows what qord is (Discord-shaped
community chat), why it matters (stays alive on bad internet, honestly), and
what to do (run your own). Believes it because every claim is demonstrated —
real badges, real header layout, real first-boot output. Developers keep
descending to the format and server bands; shoppers get the breadth ledger;
the self-host band is the foundation the page ends on.

FIRST VIEWPORT (1440×900): slim nav — q glyph + lowercase qord; right: how it
works · self-host · docs + accent "run your own" button. Left 7 columns:
display headline "Community chat for bad internet." + two-sentence support
(self-hostable, adapts honestly, v1.0) + CTA row (accent "run your own",
quiet "watch it adapt ↓"). Right 5 columns: the live floor — three authored
test-pattern tiles with product-exact badges that tick (the page's one
authored motion moment). Bottom seam: the stack ruler hinting the descent.
No eyebrow/kicker; the headline carries its own weight.

FORM: "The Stack" — dealt index 5, led the deal (seed efff55b9, hand 5-7-1).
The two table companions fold in: the field-test's instrument becomes the
machinery band's connection dial; the club-board's warmth becomes the
ledger's human copy. Both declined as structures.

FINISH: unreviewed and undocumented is unfinished; this build ends with the
finish review, the verdict, DESIGN.md, and every shipping raster carrying its
provenance.

## Memorable moment

The machinery dial: drag the connection from fiber to hotel wifi and the tile
strip re-rungs live — native 320×240 → 160×120 → survival 64 kbps — with
honest badges recounting and the DTX suppressed counter ticking. Labeled
simulated; the real badges come from live stream stats.

## Unresolved decisions

None blocking. Deployment assumption: page ships with the repo (repo-relative
links to docs/ and screenshots resolve; noted for the operator).

## Finish review record (2026-10-06)

Verdict: **ship** (fresh-context reviewer, five-section return). Two minor
fixes applied post-verdict: first-boot terminal labels now match the binary
byte-for-byte (`token (room invite):` / `bootstrap (claim the owner account,
one-shot):`), and the QOVP bytefield widths are byte-true (4B=20%, 1B=5%,
2B=10%). Recorded intentional adaptation: first-viewport nav links read "the
machinery · the format · the server · docs" instead of the contract's "how it
works · self-host · docs" — nav, ruler and band names share one vocabulary;
do not revert. Detector ignores (file-scoped, reasons in
.impeccable/config.json): gray-on-color, low-contrast, layout-transition,
cramped-padding — all verified false positives or deliberate motion.

## Three-page extension (2026-10-06, user request: "more interactive; design and product pages too")

The site is now landing/ as three pages sharing site.css + site.js:
index.html (the Stack, kept), product.html (screenshot tour: floor / chat /
vod / community / under the hood / straight talk + lightbox), design.html
(live design-system page: swatches with click-to-copy, type ramp, ladder +
radii demos, live components, do/don't). New landing interactivity: ruler
scroll-spy, rung-pin cycling on hero tiles (the client's real override
vocabulary), bytefield-hover legend sync (index + product + design),
idempotent reactions demo in the chat row. Both new surfaces are extensions
of the locked world (no new direction round); DESIGN.md was updated
build-wins (chip/control-sm/pill radii, caption/micro/lede/control type
tiers, badge-chip ink family, dialog shadow) and .impeccable/design.json
synced. Verified: 6 full-page captures (3 pages x 2 widths) +
interaction probes (pin cycle, reaction toggle); detector clean (0
findings after disclosed file-scoped ignores, reasons in
.impeccable/config.json). One overflow bug found and fixed at 390px
(design page radii demo). DESIGN.md refresh was done inline by the main
agent (degraded documenter substitution, disclosed).

## Spec viewer (2026-10-06, user request: "media stack should show the qov and qoa specs interactively")

spec.html joins the site: an interactive viewer for QOV-S packets and the QOA
frame. All example bytes are fixtures generated by the REAL packages/qov
machinery (esbuild-bundled one-off, tools/selftest pattern; generator kept at
/tmp/qov-fixtures/gen.ts): three genuine QovStreamSender fragments of a
2,738-byte AUDIO chunk wrapping a QoaEncoder frame (440 Hz tone, 16 kHz mono,
128 bytes), decoded PCM for WebAudio playback, and writePacketHeader-verified
presets. Interactive: packet builder (page JS port verified byte-identical to
the real fragment header by probe), reassembly sandbox (in order / out of
order / drop-then-NACK), QOA frame anatomy with slice unpacker (scale factor +
20 3-bit codes), tone playback. The probe caught two fixture bugs (truncated
frag0, chunk ts at wrong offset) fixed at the generator; detector 0 findings
(spec ignores disclosed); success green token added to DESIGN.md. Copy fix:
255 samples @ 16 kHz is ~16 ms, not "one second".

## Interactive format spec in the landing band (2026-10-06, user request)

The spec components moved into site.js/site.css (guarded by element
existence; spec.html slims to markup only) and the landing's "the format"
band now embeds them directly: the packet builder (bytefield map + field
controls + real presets + live hex) and the QOA frame anatomy (slice
unpacker + play the decoded tone). The reassembly sandbox stays spec-page
only, linked. Probe-verified on the landing: builder output byte-identical
to the real fragment-0 and audio-batch preset headers, 15 anatomy regions,
play click, dial/scroll-spy unaffected. DESIGN.md frontmatter now carries
the full honest ramp (build-wins: chip/control-sm/pill radii,
micro/caption/label/name/body-sm/control/btn-lg/brand/lede tiers, chip-scrim
ink family, success/lms-ink/ts-ink) — an earlier batch of these edits had
silently failed on string mismatch; detector 0 findings across all four
pages + site.css. Lesson re-learned twice this session: persistent chrome
profiles cache site.css/site.js across capture runs — the capture script now
wipes profiles per run.

## Op stream format (2026-10-06, user request: "shouldn't it also show the op stream format?")

The QOV frame band gained "the op vocabulary": an opcode-range map
(index/diff/luma/run/rgb/rgba as a bytefield row) whose hover lights up every
op of that class in the frame hex, a legend carrying each range's byte layout
with live counts, and a census panel (bars + counts over the frame's 168
ops: 84 index / 77 run = 96%, the flat-talk-floor story, plus the lossy DCT
pointer). decodeOp classifies ops; census sums verified = 168 by probe.
Detector 0 findings; captures refreshed.

## Hover layout-jump fix (2026-10-06, user report: "when hovering the whole page jumps around")

Root cause: hover/input-driven note swappers (#q-slice, #qv-op, #sb-note,
#b-note) changed height with their text, and the builder's hex dump (#b-hex)
shrank on the keepalive preset (no payload preview) — every text swap
reflowed the page. Fix: reserved worst-case heights (.slice-out min-height
118px, #sb-note/#b-note 48px, #b-hex 49px). Verified by a CDP probe that
fires every hover/click swapper and snapshots band offsets: spec page
byte-stable, index page stable except a 1px sub-pixel rounding artifact.
Detector 0 findings; captures refreshed.
