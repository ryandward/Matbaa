import { describe, expect, test } from 'vitest';
import { sealSegments } from '../src/ime/fst';
import { shapeWordRuns } from '../src/render/compose';
import { RuqaaShaper } from '../src/otl/shaper';
import { fontBytes, oracleShape, oracleShapeLazy, type OracleGlyph } from './helpers/oracle';

const shaper = RuqaaShaper.fromBytes(fontBytes());

const norm = (gs: ReturnType<typeof shapeWordRuns>): OracleGlyph[] =>
  gs.map((g) => ({ g: g.gid, cl: g.cluster, ax: g.xAdvance, dx: g.xOffset, dy: g.yOffset }));

/** Expected molten composition: each seal segment against its own HarfBuzz oracle. */
function oracleComposition(word: string): OracleGlyph[] {
  const segments = sealSegments([...word]);
  const out: OracleGlyph[] = [];
  for (let s = segments.length - 1; s >= 0; s--) {
    const seg = segments[s]!;
    const live = s === segments.length - 1;
    const text = seg.letters.join('');
    const run = live ? oracleShapeLazy(text) : oracleShape(text);
    for (const g of run) out.push({ ...g, cl: g.cl + seg.start });
  }
  return out;
}

describe('seal-boundary composition (molten words)', () => {
  const SEALED_WORDS = ['دل', 'دللل', 'دلللللللللللللل', 'أكل', 'مدرسة', 'العربية', 'قرآن', 'وطن', 'خود', 'بزغت'];

  test('every seal segment is bit-exact against its own HarfBuzz oracle', () => {
    for (const word of SEALED_WORDS) {
      expect(norm(shapeWordRuns(shaper, [...word], false)), word).toEqual(oracleComposition(word));
    }
  });

  test('words without internal seals are unchanged: identical to HarfBuzz+ZWJ', () => {
    for (const word of ['بيت', 'كتب', 'ممم', 'سل', 'يحظ', 'معط']) {
      expect(norm(shapeWordRuns(shaper, [...word], false)), word).toEqual(oracleShapeLazy(word));
    }
  });

  test('a sealed letter is frozen: the dal never moves as the lam run grows', () => {
    const dalOf = (word: string) =>
      norm(shapeWordRuns(shaper, [...word], false)).filter((g) => g.cl === 0);
    const frozen = dalOf('د');
    for (let n = 1; n <= 6; n++) {
      expect(dalOf('د' + 'ل'.repeat(n)), `د+${n} lams`).toEqual(frozen);
    }
    // …and equals its committed isolated form.
    expect(frozen).toEqual(oracleShape('د'));
  });

  test('committed words remain a single bit-exact HarfBuzz run', () => {
    for (const word of SEALED_WORDS) {
      expect(norm(shapeWordRuns(shaper, [...word], true)), word).toEqual(oracleShape(word));
    }
  });
});
