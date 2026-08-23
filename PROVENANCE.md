# Numeric provenance — `src/`

Every numeric literal in `src/` is classified below. The classes, from the refactor
brief that produced this file:

- **Spec** — dictated by OpenType/Unicode: table formats, lookup types, flag bits,
  class ids, sentinels. Kept verbatim, named after the spec term.
- **Measured** — read from the font binary at runtime. If the font were swapped,
  these values change automatically because they are never written by hand.
- **Derived** — computed from Measured values by a rule stated at the definition
  site, with any free multiplier named and justified.
- **Aesthetic** — taste with no geometric claim (colors, timing, chrome), quarantined
  into labeled groups so it cannot be mistaken for measurement.
- **Structural** — loop/array bookkeeping: `0`/`±1` indices, `-1` "not found"
  sentinels, `length - 1` arithmetic, epsilon comparisons on cache keys. These count
  positions in our own data structures, never distances in ink; they are listed once
  here rather than per occurrence.

**Law 2 note:** the tween layer (`MOTION`) animates *transient* states only; every
tween converges to the rigid shaped frame, so no settled glyph is ever moved
relative to another in its run. The tripwire for violations is
`tests/ink-collision.test.ts`, which also demonstrates it can detect the historical
0.12-em pen-lift bug (0.5 px² tangency → 41.5 px² stroke crossing).

## `src/otl/` — layout engine

| Literal(s) | Where | Class |
| --- | --- | --- |
| `SFNT_VERSION_TRUETYPE = 0x00010000`, `SFNT_VERSION_OTTO = 0x4f54544f` | `reader.ts` | Spec |
| `VF_*` ValueFormat bits `0x0001–0x0080` | `reader.ts` | Spec |
| Coverage/ClassDef/Anchor format discriminators (`1`, `2`, `3`) | `reader.ts` | Spec |
| SFNT header offsets (`12`, entry stride via reads), tag length `4` | `reader.ts` | Spec |
| `LOOKUP_FLAG_*` bits (`0x0002–0x0010`), attachment-type shift `8` | `gdef.ts` (exported to `gpos.ts`) | Spec |
| `GLYPH_CLASS_BASE/LIGATURE/MARK = 1/2/3` | `gdef.ts` | Spec |
| GDEF minor-version gate (`minor >= 2` for mark glyph sets) | `gdef.ts` | Spec |
| GPOS lookup types (`case 1…9`), subtable formats, extension resolution | `gpos.ts` | Spec |
| `LOOKUP_FLAG_RIGHT_TO_LEFT = 0x0001` | `gpos-apply.ts` | Spec |
| `GID_MASK = 0xffff` (delta arithmetic modulo 2^16) | `gsub-apply.ts` | Spec |
| GSUB subtable formats (`substFormat 1/2/3`), lookup type gates | `gsub-apply.ts` | Spec |
| `ATTACH_NONE/MARK/CURSIVE = 0/1/2` | `buffer.ts` | Spec (mirrors HarfBuzz attach types) |
| Anchors, advances, value records, coverage contents | all appliers | Measured (parsed from the font; the oracle suite pins them to HarfBuzz) |
| Index walks, `-1` misses, `+1` advances | all files | Structural |

Read-only measurement surfaces (`shaper.ts`): `spaceAdvanceUnits()` (vs HarfBuzz in
Arabic context), `cursiveEntry(gid)`/`cursiveExit(gid)` (vs an independent GPOS
table walk), and `isMark(gid)` (vs a full-font GDEF walk plus a cross-check that
every GPOS mark-coverage glyph classifies as a mark) — all Measured, all asserted
in `tests/measured-surfaces.test.ts`.

## `src/ime/` — FST

No numeric literals beyond Structural indices. Joining classes are letter tables
(Unicode ArabicShaping data), tested against the shaping oracle.

## `src/render/` — presentation

| Literal(s) | Where | Class |
| --- | --- | --- |
| `scale`, `ascentPx`, `descentPx`, `emSpanPx`, `spaceAdvancePx` | `metrics.ts` | Measured |
| `firstBaseline`, `lineHeight`, `caretHeightPx` | `metrics.ts` | Derived (rules at definition site) |
| `RISE_BUDGET = 0.25` | `metrics.ts` | Derived multiplier — a *display budget* for cascade rise, justified at the definition: rise is unbounded by any font datum, so no measurement can replace it; overflow clips rather than moving ink |
| `PALETTE` (colors, glow blur) | `canvas.ts` | Aesthetic |
| `MOTION` (durations, entrance drop, epsilon, easing overshoot, pulse) | `canvas.ts` | Aesthetic — transient animation only (Law 2 note above) |
| `CHROME` (`fontPx`, margins, min canvas, cache cap, caret width, tick geometry, dash, hint sizes) | `canvas.ts` | Aesthetic. `fontPx` is the display size choice every Measured px value scales by; `minCanvasPx` mirrors the stylesheet |
| Caret pen point | `canvas.ts` `drawWord` | Measured — newest base glyph's cursive exit anchor composed with its draw position; fallback to the advance edge only for closed forms, which carry no exit anchor by construction |
| `growCanvas` `> 1` px re-layout threshold, `Math.max(1, …)` backing floor, `\|\| 1` dpr fallback, `/ 2` caret centering | `canvas.ts` | Structural |
| `mulberry`-free pure flow math | `layout.ts`, `compose.ts` | Structural |

## `src/ui/`, `src/font/`, `src/main.ts`, `src/style.css`

No numeric literals beyond Structural in the TypeScript; keyboard tables are
character data. `style.css` is Aesthetic with one carve-out: `.eager-paper` renders
real Aref Ruqaa ink, so its line advance is not taste — `main.ts` sets its
`line-height` from the same derived rule as the canvas (em span × (1 +
`RISE_BUDGET`)), and the stylesheet holds no hand-written value for it. The
`.eager-paper` font sizes (52px/42px) are Aesthetic display-size choices, the same
class as `CHROME.fontPx`.

## Open problems (honest gaps)

- **Cascade rise headroom** (`RISE_BUDGET`) cannot be a measurement: a Ruqaa chain's
  rise grows per joining letter without bound, and the font states no maximum. The
  budget is declared Aesthetic-adjacent Derived; content that exceeds it clips
  against the line above. A future fix could measure each *line's* actual shaped
  extents and re-flow line boxes, at the cost of baseline stability while typing.
- **Contextual cursive entries** (measured census, pinned by
  `tests/measured-surfaces.test.ts` so a font swap invalidates it loudly): GPOS
  cursive lookup 1 re-covers 50 gids from lookup 0, defining 26 entry and 28 exit
  anchors there. Every exit it defines is bit-identical to the general record, so
  the caret's `cursiveExit(gid)` is unambiguous. Exactly 3 gids (144, 147, 315)
  carry an entry that differs from the general record — the only cases a
  context-free `cursiveEntry(gid)` cannot resolve.
