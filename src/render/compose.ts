import { resolveBuffer, sealSegments } from '../ime/fst';
import type { RuqaaShaper, ShapedGlyph } from '../otl/shaper';

/**
 * Shape one word for display.
 *
 * Committed words are a single run — bit-exact HarfBuzz semantics, untouched.
 *
 * While a word is molten, each seal segment is shaped as its own run (sealed
 * segments in their final forms, the live tail lazily) and the runs are abutted.
 * Positioning and substitution rules therefore never reach across a seal: a
 * sealed letter's geometry is frozen the moment it seals, and every deferred
 * cross-seal interaction — kern tucks, cascade elevation — arrives *together*
 * at commit, carried by the settle animation. The alternative (one lazy run over
 * the whole word, i.e. HarfBuzz+ZWJ semantics) applies the tucks now while
 * deferring the elevation that justifies them, which is what crowded the dal.
 */
export function shapeWordRuns(
  shaper: RuqaaShaper,
  letters: readonly string[],
  committed: boolean,
): ShapedGlyph[] {
  if (committed) {
    const forms = resolveBuffer(letters, true).map((t) => t.form);
    return shaper.shape(letters.join(''), forms);
  }
  const segments = sealSegments(letters);
  const out: ShapedGlyph[] = [];
  // Output is visual (left-to-right) order: the molten tail segment is leftmost.
  for (let s = segments.length - 1; s >= 0; s--) {
    const seg = segments[s]!;
    const live = s === segments.length - 1;
    const forms = resolveBuffer(seg.letters, !live).map((t) => t.form);
    for (const g of shaper.shape(seg.letters.join(''), forms)) {
      out.push({ ...g, cluster: g.cluster + seg.start });
    }
  }
  return out;
}
