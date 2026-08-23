import { describe, expect, test } from 'vitest';
import { activeStart, resolveBuffer } from '../src/ime/fst';
import { RuqaaShaper } from '../src/otl/shaper';
import { fontBytes, oracleShape, oracleShapeLazy } from './helpers/oracle';

const shaper = RuqaaShaper.fromBytes(fontBytes());

const engineShape = (text: string, committed: boolean) => {
  const forms = resolveBuffer([...text], committed).map((t) => t.form);
  return shaper.shape(text, forms).map((g) => ({
    g: g.gid,
    cl: g.cluster,
    ax: g.xAdvance,
    dx: g.xOffset,
    dy: g.yOffset,
  }));
};

const COMMITTED_CORPUS = [
  'بيت', 'كتب', 'سلام', 'مدرسة', 'محمد', 'ححح', 'ممم', 'ككك',
  'لا', 'ألا', 'لآ', 'لإ', 'الله', 'بالله',
  'صف', 'خلق', 'خود', 'كمثل', 'الشمس', 'إذ', 'بزغت',
  'يحظى', 'الضجيع', 'بها', 'نجلاء', 'معطار',
  'قرآن', 'مسؤول', 'شيء', 'هيئة', 'لؤلؤة', 'بئر', 'سأل', 'قراءة',
  'غزة', 'ثعلب', 'ذئب', 'وطن', 'يوم', 'رقعة', 'مطبعة', 'الخط', 'العربية',
];

const LAZY_CORPUS = [
  'ب', 'بي', 'بيت', 'ك', 'كت', 'كتب', 'مع', 'معط', 'يح', 'يحظ',
  'س', 'سل', 'ل', 'لي', 'ه', 'هم', 'مم', 'ممم', 'الخ', 'العربي',
];

describe('committed shaping matches HarfBuzz exactly', () => {
  for (const word of COMMITTED_CORPUS) {
    test(word, () => {
      expect(engineShape(word, true)).toEqual(oracleShape(word));
    });
  }
});

describe('lazy shaping matches HarfBuzz shaping of text+ZWJ', () => {
  for (const word of LAZY_CORPUS) {
    test(word, () => {
      expect(engineShape(word, false)).toEqual(oracleShapeLazy(word));
    });
  }
});

describe('shaped-frame locality invariant', () => {
  // Documents the engine-frame property that keeps motion local: normalizing the
  // molten run to its first base glyph, appending a letter may only disturb glyphs
  // within two tokens of the append point (plus one rigid segment translation on a
  // seal). The renderer now draws the raw pen-anchored frame with seal-segmented
  // composition (src/render/compose.ts), so prefix motion is a smooth tweened rise —
  // this invariant is what guarantees that rise is rigid rather than scrambled.
  const placed = (text: string) => {
    const chars = [...text];
    const amberFrom = activeStart(chars);
    const run = engineShape(text, false);
    let moltenShift = 0;
    for (let k = run.length - 1; k >= 0; k--) {
      const g = run[k]!;
      if (g.cl >= amberFrom && !shaper.isMark(g.g)) {
        moltenShift = g.dy;
        break;
      }
    }
    let x = 0;
    const out: { g: number; cl: number; x: number; y: number }[] = [];
    for (let k = run.length - 1; k >= 0; k--) {
      const g = run[k]!;
      x -= g.ax;
      out.push({ g: g.g, cl: g.cl, x: x + g.dx, y: g.dy - (g.cl >= amberFrom ? moltenShift : 0) });
    }
    return out;
  };

  const rand = ((seed: number) => () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  })(0xa2c407);

  // Tatweel is excluded here (not from the shaping oracle): the font's kashida
  // rules are long-range by design — elongation legitimately re-flows the stretch.
  const letters = [...'ابتثجحخدذرزسشصضطظعغفقكلمنهويءأإآؤئةىپچژگکی'];
  const words: string[] = ['العربية', 'محمود', 'مدرسة', 'ممممم'];
  for (let i = 0; i < 120; i++) {
    let w = '';
    const len = 3 + Math.floor(rand() * 6);
    for (let k = 0; k < len; k++) w += letters[Math.floor(rand() * letters.length)];
    words.push(w);
  }

  // A plain keystroke may not move anything more than two tokens back. A COMMIT
  // keystroke (intrinsic terminator sealing the chain) additionally translates the
  // sealed segment as one rigid body onto the baseline — the animated settle, the
  // one movement the design permits. Nothing else may change.
  test('appending a letter never disturbs glyphs more than two tokens back', () => {
    for (const word of words) {
      const chars = [...word];
      for (let n = 2; n <= chars.length; n++) {
        const prevChars = chars.slice(0, n - 1);
        const curChars = chars.slice(0, n);
        const prevAS = activeStart(prevChars);
        const curAS = activeStart(curChars);
        const sp = placed(prevChars.join('')).filter((p) => p.cl < n - 3);
        const sc = placed(curChars.join('')).filter((p) => p.cl < n - 3);
        const label = `${word} at length ${n}`;
        expect(sc.length, label).toBe(sp.length);
        if (curAS === prevAS) {
          expect(sc, `${label}: plain keystroke moved the prefix`).toEqual(sp);
          continue;
        }
        let settleDelta: number | null = null;
        for (let i = 0; i < sp.length; i++) {
          const a = sp[i]!;
          const b = sc[i]!;
          expect([b.g, b.cl, b.x], `${label}: glyph/x changed`).toEqual([a.g, a.cl, a.x]);
          if (a.cl < prevAS) {
            expect(b.y, `${label}: already-sealed glyph moved`).toBe(a.y);
          } else if (settleDelta === null) {
            settleDelta = b.y - a.y;
          } else {
            expect(b.y - a.y, `${label}: settle was not rigid`).toBe(settleDelta);
          }
        }
      }
    }
  });
});
