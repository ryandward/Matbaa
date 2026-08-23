/**
 * Press metrics, derived from the font's measured vertical metrics by rules stated
 * here. Provenance: everything in `PressMetrics` is Measured (read from the font) or
 * Derived (a stated rule over measured values). No literal here approximates a fact
 * the font already knows.
 */
export interface FontMetricsSource {
  unitsPerEm: number;
  ascender: number;
  /** Negative in font convention (distance below the baseline). */
  descender: number;
}

export interface PressMetrics {
  /** Measured: css px per font unit at the chosen display size. */
  scale: number;
  /** Measured: ascent above the baseline, px. */
  ascentPx: number;
  /** Measured: descent below the baseline as a positive px magnitude. */
  descentPx: number;
  /** Measured: ascent + descent — the font's em span, px. */
  emSpanPx: number;
  /** Derived: margin + ascent + rise budget (see RISE_BUDGET). */
  firstBaseline: number;
  /** Derived: em span + rise budget — each line reserves room for cascade rise. */
  lineHeight: number;
  /** Derived: the caret spans the measured em box. */
  caretHeightPx: number;
  /** Measured: the font's space-glyph advance, px. */
  spaceAdvancePx: number;
}

/**
 * Derived multiplier: fraction of the em span reserved above each line's ascent for
 * cascade rise. Ruqaa chains climb without bound in principle (each joining letter
 * adds a step), so no measured quantity bounds the rise of arbitrary input; this is
 * a display budget, not a geometric claim. Content that outgrows it clips against
 * the line above rather than moving other ink (Law 2).
 */
export const RISE_BUDGET = 0.25;

export function deriveMetrics(
  font: FontMetricsSource,
  fontPx: number,
  marginPx: number,
  spaceAdvanceUnits: number,
): PressMetrics {
  const scale = fontPx / font.unitsPerEm;
  const ascentPx = font.ascender * scale;
  const descentPx = -font.descender * scale;
  const emSpanPx = ascentPx + descentPx;
  const riseBudgetPx = emSpanPx * RISE_BUDGET;
  return {
    scale,
    ascentPx,
    descentPx,
    emSpanPx,
    firstBaseline: marginPx + ascentPx + riseBudgetPx,
    lineHeight: emSpanPx + riseBudgetPx,
    caretHeightPx: emSpanPx,
    spaceAdvancePx: spaceAdvanceUnits * scale,
  };
}
