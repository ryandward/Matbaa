# Lazy-Evaluated Calligraphic Arabic IME — Design

Date: 2026-08-23
Status: Implemented. The user's request was a complete design; this doc records it plus the
corrections and discoveries made against the real font binary. The session ran autonomously,
so implementation proceeded directly after this doc (TDD throughout; 101 tests, engine output
bit-exact vs HarfBuzz 14.3.0 on corpus + 600 seeded fuzz cases, committed and lazy).

## Problem

Standard text engines shape Arabic eagerly: every keystroke re-resolves the whole word, so the
tail letter snaps closed (final form) on each keypress and — in a vertically cascading style
like Aref Ruqaa — the entire word re-anchors and jumps. We build a lazy-evaluated engine:
while a word is uncommitted, the tail refuses to close (stays initial/medial, "expectant").
Commit happens on Space/Enter or intrinsically when a non-left-connecting letter arrives.

## Discoveries from probing ArefRuqaa-Regular.ttf (drives the whole architecture)

1. `init/medi/fina/isol` are **GSUB type 2 (Multiple)** substitutions, not type 1 singles.
   A naive "feature tag → single-sub map" cannot shape this font.
2. `ccmp` decomposes most letters into **skeleton base + dot/hamza mark glyphs** (GDEF class 3):
   ب(13) → [69, 124]. Form features then substitute the skeletons (ب/ت/ي share tooth glyphs).
3. A large `calt` (29 chained-context lookups, formats 1/2/3, IgnoreMarks) selects **cascade
   variant glyphs** by lookahead — this is the Ruqaa stair-step.
4. GPOS `curs` (type 3 cursive attachment, lookupFlag RTL|IgnoreMarks) plus contextual `kern`
   (type 8 → type 1 singles) produce the vertical cascade positions; `mark`/`mkmk` attach dots.
5. **opentype.js cannot parse GPOS types 3/4/6/8** (returns `{error}` subtables) and its
   built-in Arabic shaper cannot run type-2 lookups (returns raw cmap gids). Its parsed GSUB
   structures (types 1/2/6, all formats used) are complete and usable.
6. Why the eager pane thrashes, precisely: RTL cursive attachment makes the *last* glyph the
   baseline anchor; y-offsets propagate backward, so each keystroke lifts the whole prefix.

## Spec correction (documented deviation)

The request said: uncommitted tail "evaluates its leftLink as **false** … to force an open
medial/initial form". Open forms require the left link treated as **connected** (a joining
continuation is *expected*). We implement the intended behavior: uncommitted tail with
`connectsLeft === true` gets `joinsNext = true` forced, yielding init/medi. The name we use:
the tail "refuses to close its left link" — `lazyOpen`.

## Architecture

- `src/ime/joining.ts` — compact directional metadata: `{ connectsRight, connectsLeft }` per
  char (from Unicode ArabicShaping joining types: D → true/true, R → true/false, U → false/false).
  No combinatorial matrix. Terminators are `!connectsLeft`.
- `src/ime/fst.ts` — `resolveBuffer(tokens, isCommitted)` transducer → per-token
  `{ form: isol|init|medi|fina, joinsPrev, joinsNext, lazyOpen }`. Pure function.
  Segmentation: active buffer = maximal trailing run of tokens that can still change
  (empty right after a commit event).
- `src/otl/` — mini OpenType layout engine:
  - `reader.ts` binary reader + coverage/classdef/anchor readers (raw SFNT → GDEF, GPOS).
  - `gdef.ts` glyph classes + mark filtering sets (own parser).
  - `gpos.ts` parser + applier for lookup types 1, 2, 3 (cursive, RTL flag semantics per
    HarfBuzz), 4 (mark-base), 6 (mark-mark), 8 (chained context) with lookupFlag skipping.
  - `gsub.ts` applier over opentype.js's parsed GSUB for types 1, 2, 6 (fmts 1/2/3) with
    recursion and IgnoreMarks.
  - `shaper.ts` pipeline: cmap → ccmp → per-token form features (masks from the FST — this is
    the GSUB feature hijack; the lazy tail simply gets a medi/init mask instead of fina/isol)
    → calt → GPOS (lookups in index order: curs, mark, mkmk, kern) → positioned glyph run
    (logical order; mark advances zeroed late, HarfBuzz-style).
- `src/font/loader.ts` — fetch vendored `public/fonts/ArefRuqaa-Regular.ttf` (OFL, from
  google/fonts), parse with opentype.js, keep raw ArrayBuffer for the otl parsers, register a
  `FontFace` so the eager `<textarea>` uses the identical binary.
- `src/render/canvas.ts` — HiDPI canvas; **cursor-anchored layout**: the active word is
  anchored at its *first* glyph (relative geometry of the prefix is stable under append —
  cursive deltas and calt variant swaps only touch the local tail); words cascade down-left
  from the anchor; caret drawn at the live pen position; on commit the word "settles" onto the
  line baseline with a short eased translation (the one permitted movement, exactly at commit).
  Line wraps when pen passes the left margin.
- `src/ui/` — hidden input capturing keys: direct Arabic input, QWERTY→Arabic standard-layout
  mapping, on-screen keyboard; Space/Enter commit; terminator letters auto-commit; Backspace
  pops. Debug panel: token list with per-token FST output, `isCommitted`, glyph ids, events.
- Top pane: live `<textarea>` (mirrored from the same keystream) in Aref Ruqaa showing the
  eager thrash. Bottom pane: the canvas engine.

## Testing

- Vitest. Unit: joining metadata vs Unicode expectations; FST resolution incl. lazy override,
  terminators, hamza/teh-marbuta edge cases.
- **Oracle tests**: `harfbuzzjs` (wasm HarfBuzz, dev-dependency only) shapes a corpus of real
  words; engine output (committed) must match glyph ids + advances + offsets exactly.
  Lazy states are validated against HarfBuzz shaping of `text + ZWJ` (ZWJ forces open forms),
  ignoring the ZWJ artifact glyph.
- **Stability invariant test**: typing a word char-by-char, positions of all glyphs relative
  to the word's first glyph must be unchanged by appends, except glyphs belonging to the last
  two tokens (the organic local adjustment).
- `vite build` + `tsc --noEmit` must pass.

## Out of scope (YAGNI)

Harakat/diacritic input, jalt/stylistic sets, locl langsys, Latin text, bidi mixing,
text selection/cursor movement within the word, IME candidate windows.

## Presentation model v2 (adopted from external review, 2026-08-23)

The first-glyph-pinned model (active word hanging below the baseline, plus a fixed
pen-lift drop for the دلك ambiguity) was replaced after review:

1. **Pen-anchored raw frame.** The shaped output is already pen-anchored: every
   cursive chain roots its newest glyph at dy 0, so drawing the raw frame puts the
   caret on the input line and previously typed glyphs *rise* as the cascade grows
   (tweened). No per-segment shifts — the font's kern and cursive geometry are
   co-designed and must share one frame.
2. **Seal segments are shaping boundaries while molten** (`src/render/compose.ts`).
   In a single lazy run, contextual kerning reaches across a seal immediately (the
   dal in دل+lams is tucked −146 units) while the elevation justifying the tuck is
   deferred — measured as a real 41.5 px² ink crossing at 72px. Shaping each seal
   segment as its own run freezes sealed geometry (dal keeps its isolated cell;
   crossing → tangent 0.5 px²) and every cross-seal interaction arrives *together*
   at commit, carried by the settle animation. Committed words remain one untouched
   HarfBuzz-exact run. Regression: `tests/seal-composition.test.ts` (each molten
   segment bit-exact against its own oracle; unsealed words unchanged vs HB+ZWJ).
3. Diagnostic probes and SVG preview generators for this geometry live in
   `tests/probe*.test.ts`, `tests/render-preview.test.ts`, `tests/preview2.test.ts`
   (output under `tests/__preview__/`, gitignored).
