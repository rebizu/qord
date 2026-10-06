---
name: qord
description: Calm dark engineering-drawing system — monochrome grounds, one accent, honest badges, ruled seams
colors:
  ground: "#0b0d10"
  raised-1: "#111418"
  raised-2: "#171b21"
  raised-3: "#1f252d"
  ink-high: "#e6e9ed"
  ink-body: "#9aa3ad"
  ink-faint: "#85909b"
  accent: "#4f8cff"
  accent-hover: "#6a9dff"
  accent-ink: "#08101f"
  seam: "#232a33"
  seam-soft: "#1a2027"
  test-green: "#3fae4e"
  test-green-deep: "#2f8f3e"
  danger: "#ff5f56"
  chip-ink: "#cfd6cf"
  chip-scrim: "rgba(5, 8, 6, 0.55)"
  who-ink: "#eef1ee"
  scrim-border: "rgba(255, 255, 255, 0.14)"
  hot-ink: "#b8d2ff"
  term-comment: "#7a8692"
  success: "#7dd487"
  lms-ink: "#9dd4a4"
  ts-ink: "rgba(6, 26, 10, 0.85)"
typography:
  display:
    fontFamily: "'Segoe UI', system-ui, -apple-system, sans-serif"
    fontSize: "clamp(2.6rem, 5.6vw, 4.5rem)"
    fontWeight: 800
    lineHeight: 1.02
    letterSpacing: "-0.035em"
  headline:
    fontFamily: "'Segoe UI', system-ui, -apple-system, sans-serif"
    fontSize: "clamp(1.9rem, 3.4vw, 2.7rem)"
    fontWeight: 750
    lineHeight: 1.12
    letterSpacing: "-0.025em"
  lede:
    fontFamily: "'Segoe UI', system-ui, -apple-system, sans-serif"
    fontSize: "clamp(1.0625rem, 1.4vw, 1.1875rem)"
    fontWeight: 400
    lineHeight: 1.65
  body:
    fontFamily: "'Segoe UI', system-ui, -apple-system, sans-serif"
    fontSize: "1.0625rem"
    fontWeight: 400
    lineHeight: 1.65
  brand:
    fontFamily: "'Segoe UI', system-ui, -apple-system, sans-serif"
    fontSize: "1.125rem"
    fontWeight: 650
    lineHeight: 1.2
  control:
    fontFamily: "'Segoe UI', system-ui, -apple-system, sans-serif"
    fontSize: "0.9375rem"
    fontWeight: 600
    lineHeight: 1.4
  body-sm:
    fontFamily: "'Segoe UI', system-ui, -apple-system, sans-serif"
    fontSize: "0.9688rem"
    fontWeight: 400
    lineHeight: 1.65
  name:
    fontFamily: "'Segoe UI', system-ui, -apple-system, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 400
    lineHeight: 1.5
  foot:
    fontFamily: "'Segoe UI', system-ui, -apple-system, sans-serif"
    fontSize: "0.9063rem"
    fontWeight: 400
    lineHeight: 1.6
  btn-lg:
    fontFamily: "'Segoe UI', system-ui, -apple-system, sans-serif"
    fontSize: "1rem"
    fontWeight: 650
    lineHeight: 1.4
  label:
    fontFamily: "ui-monospace, 'Cascadia Mono', 'SF Mono', Menlo, Consolas, monospace"
    fontSize: "0.8125rem"
    fontWeight: 400
    lineHeight: 1.6
    letterSpacing: "0.01em"
  caption:
    fontFamily: "ui-monospace, 'Cascadia Mono', 'SF Mono', Menlo, Consolas, monospace"
    fontSize: "0.75rem"
    fontWeight: 400
    lineHeight: 1.6
  micro:
    fontFamily: "ui-monospace, 'Cascadia Mono', 'SF Mono', Menlo, Consolas, monospace"
    fontSize: "0.6875rem"
    fontWeight: 400
    lineHeight: 1
rounded:
  chip: "3px"
  sm: "4px"
  control-sm: "5px"
  md: "6px"
  lg: "8px"
  xl: "10px"
  pill: "999px"
spacing:
  band: "clamp(72px, 11vh, 128px)"
  gutter: "clamp(20px, 4vw, 48px)"
  column-gap: "clamp(32px, 5vw, 72px)"
components:
  button-primary:
    backgroundColor: "{colors.accent}"
    textColor: "{colors.accent-ink}"
    rounded: "{rounded.md}"
    padding: "9px 18px"
  button-primary-hover:
    backgroundColor: "{colors.accent-hover}"
  button-quiet:
    backgroundColor: "transparent"
    textColor: "{colors.ink-high}"
    rounded: "{rounded.md}"
    padding: "9px 18px"
  badge-chip:
    backgroundColor: "rgba(5, 8, 6, 0.55)"
    textColor: "#cfd6cf"
    rounded: "{rounded.sm}"
    padding: "3px 5px"
---

# Design System: qord

## Overview

**Creative North Star: "The machinery panel, opened to page scale."**

qord's visual system is the product's own HUD turned outward: a calm dark
world where quality is printed, not implied. Monochrome grounds step in
tone for depth, one blue accent marks the single live or actionable thing
on any surface, and `ui-monospace` carries every number, badge, and
command. Structure is drawn with 1px ruled seams — the language of an
engineering drawing, not of layered cards. Media appears only as the
product's green test-pattern tiles wearing their real badge vocabulary.

**Key Characteristics:**
- Dark-only, monochrome + one accent (`#4f8cff`); accent share stays low per surface
- 1px ruled seams and ledger rows instead of card grids and shadows
- Mono for data (badges, offsets, commands, depth markers), system sans for voice
- Honest badges: rung / kbps / loss figures exactly as the product prints them
- Simulated data is always labeled ("simulated tiles…", "simulated demonstration")
- No decorative animation; one authored motion moment per surface, 240ms ease-out

## Colors

Calm dark tonal grounds with a single saturated accent; one foreign hue
(test green) exists only inside media tiles.

### Primary
- **qord Accent** (#4f8cff): the one action color — primary buttons, depth
  markers, live/speaking dots, active dial stop. Text set on it is
  **Ink-on-Accent** (#08101f, 7.9:1), never white; hover lifts to #6a9dff.

### Neutral
- **Ground** (#0b0d10): page ground.
- **Raised 1/2/3** (#111418 / #171b21 / #1f252d): panels, inputs, chips —
  depth by tone, never by shadow.
- **Ink High/Body/Faint** (#e6e9ed / #9aa3ad / #85909b): headings, body,
  annotations. All ≥4.5:1 on their grounds.
- **Seam / Seam Soft** (#232a33 / #1a2027): 1px rules; soft variant inside
  panels.

### Secondary
- **Success** (#7dd487): receipt states only (delivered packets, NACK
  confirmation, LMS-state annotation on the spec viewer). Never a surface
  color; never the accent's job.

### Named Rules
**The One Foreign Color Rule.** Test Green (#3fae4e / deep #2f8f3e) exists
only inside media tiles — it is the codec's test pattern, not a brand hue.
**The Dark-Only Rule.** There is no light theme, on purpose.

## Typography

**Display/Body Font:** system stack ("Segoe UI", system-ui, -apple-system)
**Label/Mono Font:** ui-monospace ("Cascadia Mono", "SF Mono", Menlo,
Consolas) with tabular numerals

**Character:** the system sans keeps the product's zero-cost, weak-hardware
ethos; mono is reserved for anything measured. No webfonts — the page must
load on bad internet.

### Hierarchy
- **Display** (800, clamp 2.6–4.5rem, 1.02, −0.035em): one per surface, ≤12ch.
- **Headline** (750, clamp 1.9–2.7rem, 1.12, −0.025em): band headings, ≤24ch.
- **Body** (400, 1.0625rem, 1.65): ledes capped ~60–62ch.
- **Label** (mono, 0.8125rem): badges, depth markers, commands.
- **Caption** (mono, 0.75rem) / **Micro** (mono, 0.6875rem): captions, chip
  text, byte-offset rulers — annotation tier.
- **Lede** (400, 1.0938rem, 1.65): band intros, ≤62ch.
- **Control** (600, 0.9375rem): buttons and nav links.

### Named Rules
**The Measured Type Rule.** If it carries a number, a byte, or a command,
it is mono with tabular numerals.

## Layout

One centered column, max 1180px, gutters clamp(20px, 4vw, 48px); two-column
grids (5/7 or 6/6) with clamp(32px, 5vw, 72px) gaps collapse below 980px.
Vertical rhythm is band-based: clamp(72px, 11vh, 128px) padding per band,
1px seam between bands, more space above a heading than below it. A mono
"depth marker" row (number + name + spec, accent number) opens each band;
on the landing surface the sequence itself carries the architecture
(stack descent), with a five-stop ruler under the hero.

## Elevation & Depth

Flat by tone. Depth is the bg-0→bg-3 step ladder plus 1px seams; no
ambient shadows. Two functional shadows exist, both state: the dial slider
thumb (`0 1px 6px rgba(0,0,0,.5)`) and the screenshot lightbox overlay
(`0 8px 40px rgba(0,0,0,.6)`, dialog separation only).

## Shapes

Small, disciplined radii: 4px chips, 6px controls, 8px tiles/screenshots,
10px panels. Every raised or inset surface carries a 1px seam border.
No large corner sweeps, no clips or masks; geometry comes from the ruled
grid and byte-scale diagrams.

## Components

### Buttons
- **Shape:** 6px radius, 1px border matching fill.
- **Primary:** accent bg (#4f8cff), Ink-on-Accent text (#08101f), 650 weight;
  hover lifts bg to #6a9dff.
- **Quiet:** transparent bg, ink-high text, seam border; hover gains bg-2 fill.
- **Focus:** 2px accent outline, offset 2px.

### Badge Chips (signature)
- **Style:** dark scrim (`rgba(5,8,6,.55)`) over media, #cfd6cf mono text
  0.6875rem, 3px 5px padding, 3px radius, faint `rgba(255,255,255,.14)`
  inner border; the rung chip takes the accent border and #a7c6ff ink.
- **State:** they are readouts — they never act as buttons.

### Ruled Ledger Rows
- **Style:** full-width rows separated by 1px seams (soft inside panels);
  mono name column (220px) + prose description + mono tag chip.
- **State:** optional embedded screenshot below the row, 1px seam, 8px radius.

### Command Terminal
- **Style:** near-black ground (#0a0c0f), 10px radius, seam border, title bar
  with copy button; mono 0.8125rem, 1.7 line-height. Accent `$` prompt, faint
  comments, ink-high tokens. Output lines quote the binary byte-for-byte.

### Bytefield Diagram (signature)
- **Style:** one row of field cells sized to true byte proportions, accent
  tint on the magic field, byte-offset ruler beneath; legend rows in the
  ledger idiom.

### Machinery Dial (signature)
- **Style:** panel (10px radius, raised-1) holding mono readouts, a hairline
  range slider with accent thumb, stop buttons (pressed = accent border +
  10% accent wash), and live media tiles whose width eases 240ms on re-rung.

## Do's and Don'ts

### Do:
- **Do** print quality honestly: badges carry rung, kbps and loss exactly as
  the product reports them.
- **Do** label every simulated figure ("simulated tiles…") and quote real
  output byte-for-byte when showing commands.
- **Do** use the ground ladder (#0b0d10→#1f252d) + 1px seams for all depth.
- **Do** respect `prefers-reduced-motion`: the authored moment still lands
  (end-state), transitions drop.

### Don't:
- **Don't** add a second saturated hue outside media tiles (One Foreign Color Rule).
- **Don't** set white text on the accent — Ink-on-Accent (#08101f) only.
- **Don't** use card grids with icon+heading+body as a page structure, or
  kickers/eyebrows above headings — headings carry their own weight.
- **Don't** animate layout outside the one authored moment, or ship webfonts.
