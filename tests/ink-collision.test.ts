import { describe, expect, test } from 'vitest';
import { resolveBuffer, sealSegments } from '../src/ime/fst';
import { shapeWordRuns } from '../src/render/compose';
import { RuqaaShaper } from '../src/otl/shaper';
import { fontBytes } from './helpers/oracle';
import { inkIntersectionArea, type PlacedGlyph } from './helpers/ink';

/**
 * Law 2 tripwire: in the rendered lazy frame, base glyphs adjacent across a seal
 * boundary must not cross ink. The 0.12-em "pen-lift" bug turned 0.5 px² of
 * intentional tangency into 41.5 px² of stroke crossing; this test exists so that
 * class of regression fails loudly instead of shipping.
 */

const shaper = RuqaaShaper.fromBytes(fontBytes());
const FONT_PX = 72;
const scale = FONT_PX / shaper.font.unitsPerEm;

/** The renderer's raw-frame placement: no per-glyph shifts (moltenShiftPx = 0). */
function placeRaw(word: string, moltenShiftPx = 0, amberFrom = Infinity) {
  const glyphs = shapeWordRuns(shaper, [...word], false);
  let right = 0;
  for (const g of glyphs) right += g.xAdvance;
  let cursor = right * scale;
  const out: { cluster: number; mark: boolean; placed: PlacedGlyph }[] = [];
  for (let k = glyphs.length - 1; k >= 0; k--) {
    const g = glyphs[k]!;
    cursor -= g.xAdvance * scale;
    out.unshift({
      cluster: g.cluster,
      mark: shaper.isMark(g.gid),
      placed: {
        gid: g.gid,
        x: cursor + g.xOffset * scale,
        y: -g.yOffset * scale + (g.cluster >= amberFrom ? moltenShiftPx : 0),
      },
    });
  }
  return out;
}

/** Base-glyph pairs adjacent in visual order whose clusters straddle a seal boundary. */
function crossSealPairs(word: string, placed: ReturnType<typeof placeRaw>) {
  const segments = sealSegments([...word]);
  const segmentOf = new Map<number, number>();
  segments.forEach((seg, si) => {
    for (let i = 0; i < seg.letters.length; i++) segmentOf.set(seg.start + i, si);
  });
  const bases = placed.filter((p) => !p.mark);
  const pairs: [PlacedGlyph, PlacedGlyph][] = [];
  for (let i = 0; i + 1 < bases.length; i++) {
    if (segmentOf.get(bases[i]!.cluster) !== segmentOf.get(bases[i + 1]!.cluster)) {
      pairs.push([bases[i]!.placed, bases[i + 1]!.placed]);
    }
  }
  return pairs;
}

const SEAL_WORDS = ['دل', 'دللل', 'د' + 'ل'.repeat(14), 'وطن', 'خود', 'بزغت', 'مدرسة', 'قرآن', 'أكل', 'ورد'];

describe('cross-seal ink separation in the lazy frame', () => {
  for (const word of SEAL_WORDS) {
    test(word, () => {
      const placed = placeRaw(word);
      const pairs = crossSealPairs(word, placed);
      expect(pairs.length, `${word} should have at least one seal boundary`).toBeGreaterThan(0);
      for (const [a, b] of pairs) {
        const area = inkIntersectionArea(shaper, FONT_PX, a, b);
        expect(area, `${word}: gid ${a.gid} × gid ${b.gid}`).toBeLessThan(1);
      }
    });
  }

  test('the rasterizer detects the historical pen-lift violation', () => {
    // Falsification arm — reproduce the shipped bug exactly: the single lazy run
    // (kern already tucks the dal) plus the removed FONT_PX * 0.12 molten-only
    // shift. The measured stroke crossing was ~41.5 px²; the detector must see it.
    const word = 'د' + 'ل'.repeat(14);
    const forms = resolveBuffer([...word], false).map((t) => t.form);
    const glyphs = shaper.shape(word, forms);
    let right = 0;
    for (const g of glyphs) right += g.xAdvance;
    let cursor = right * scale;
    const bases: PlacedGlyph[] = [];
    for (let k = glyphs.length - 1; k >= 0; k--) {
      const g = glyphs[k]!;
      cursor -= g.xAdvance * scale;
      if (!shaper.isMark(g.gid) && (g.cluster === 0 || g.cluster === 1)) {
        bases.unshift({
          gid: g.gid,
          x: cursor + g.xOffset * scale,
          y: -g.yOffset * scale + (g.cluster >= 1 ? FONT_PX * 0.12 : 0),
        });
      }
    }
    const area = inkIntersectionArea(shaper, FONT_PX, bases[0]!, bases[1]!);
    expect(area).toBeGreaterThan(10);
  });
});
