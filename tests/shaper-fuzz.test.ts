import { describe, expect, test } from 'vitest';
import { ARABIC_LETTERS, EXTENDED_LETTERS } from '../src/ime/joining';
import { resolveBuffer } from '../src/ime/fst';
import { RuqaaShaper } from '../src/otl/shaper';
import { fontBytes, oracleShape, oracleShapeLazy } from './helpers/oracle';

const shaper = RuqaaShaper.fromBytes(fontBytes());

// Deterministic PRNG so failures are reproducible.
function mulberry32(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const rand = mulberry32(0x5eed);
const letters = [...(ARABIC_LETTERS + EXTENDED_LETTERS)];
const words: string[] = [];
for (let i = 0; i < 300; i++) {
  const len = 1 + Math.floor(rand() * 8);
  let w = '';
  for (let k = 0; k < len; k++) w += letters[Math.floor(rand() * letters.length)];
  words.push(w);
}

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

describe('fuzz: 300 random letter strings match HarfBuzz', () => {
  test('committed', () => {
    for (const w of words) {
      expect(engineShape(w, true), `word ${w}`).toEqual(oracleShape(w));
    }
  });

  test('lazy (text+ZWJ oracle)', () => {
    for (const w of words) {
      expect(engineShape(w, false), `word ${w}`).toEqual(oracleShapeLazy(w));
    }
  });
});
