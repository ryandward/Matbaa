import { describe, expect, test } from 'vitest';
import { parseLayout } from '../src/otl/layout';
import { RuqaaShaper } from '../src/otl/shaper';
import { deriveMetrics, RISE_BUDGET } from '../src/render/metrics';
import { fontBytes, oracleShape } from './helpers/oracle';

const shaper = RuqaaShaper.fromBytes(fontBytes());

describe('measured: space advance', () => {
  test('equals what HarfBuzz produces for a space in Arabic context', () => {
    // A lone space guesses Latin script and substitutes a different space glyph;
    // between Arabic letters HarfBuzz uses the font's true Arabic-run space.
    const hb = oracleShape('ب ب');
    const space = hb.find((g) => g.cl === 1)!;
    expect(shaper.spaceAdvanceUnits()).toBe(space.ax);
  });
});

describe('measured: cursive pen anchors', () => {
  test('open connecting forms expose their entry/exit anchors', () => {
    // beh.init (132): starts a chain — exit only. alef.fina (130): ends one — entry only.
    // beh.medi (133): both. Isolated dal (20) never connects — neither.
    expect(shaper.cursiveExit(132)).not.toBeNull();
    expect(shaper.cursiveEntry(130)).not.toBeNull();
    expect(shaper.cursiveEntry(133)).not.toBeNull();
    expect(shaper.cursiveExit(133)).not.toBeNull();
    expect(shaper.cursiveEntry(20)).toBeNull();
    expect(shaper.cursiveExit(20)).toBeNull();
  });

  test('surface returns the first covering lookup, and exits are unambiguous', () => {
    const layout = parseLayout(fontBytes());
    const first = new Map<number, { entry: unknown; exit: unknown }>();
    const exits = new Map<number, string>();
    const differingEntries = new Set<number>();
    for (const lookup of layout.gpos.lookups) {
      for (const st of lookup.subtables) {
        if (st.kind !== 'cursive') continue;
        for (const [gid, ci] of st.coverage.entries()) {
          const ee = st.entryExit[ci]!;
          if (!first.has(gid)) {
            first.set(gid, ee);
          } else if (ee.entry && JSON.stringify(ee.entry) !== JSON.stringify(first.get(gid)!.entry)) {
            differingEntries.add(gid);
          }
          if (ee.exit) {
            // Measured fact the caret relies on: wherever any cursive lookup defines
            // an exit for a gid, all lookups agree on it.
            const key = JSON.stringify(ee.exit);
            expect(exits.get(gid) ?? key, `conflicting exits for gid ${gid}`).toBe(key);
            exits.set(gid, key);
          }
        }
      }
    }
    expect(first.size).toBeGreaterThan(300);
    for (const [gid, ee] of first) {
      expect(shaper.cursiveEntry(gid), `entry gid ${gid}`).toEqual(ee.entry);
      expect(shaper.cursiveExit(gid), `exit gid ${gid}`).toEqual(ee.exit);
    }
    // Pin the census PROVENANCE.md cites, so a font swap invalidates the doc loudly:
    // exactly these gids carry a context-dependent entry the surface cannot resolve.
    expect([...differingEntries].sort((a, b) => a - b)).toEqual([144, 147, 315]);
  });
});

describe('measured: mark classification', () => {
  test('isMark mirrors the GDEF class table over every glyph', () => {
    const layout = parseLayout(fontBytes());
    let markCount = 0;
    for (let gid = 0; gid < shaper.font.numGlyphs; gid++) {
      const expected = layout.gdef.glyphClass(gid) === 3;
      expect(shaper.isMark(gid), `gid ${gid}`).toBe(expected);
      if (expected) markCount++;
    }
    expect(markCount).toBeGreaterThan(0);
  });

  test('every glyph in a GPOS mark coverage is a mark', () => {
    const layout = parseLayout(fontBytes());
    let covered = 0;
    for (const lookup of layout.gpos.lookups) {
      for (const st of lookup.subtables) {
        const coverage =
          st.kind === 'markBase' ? st.markCoverage : st.kind === 'markMark' ? st.mark1Coverage : null;
        if (!coverage) continue;
        for (const [gid] of coverage.entries()) {
          expect(shaper.isMark(gid), `gid ${gid}`).toBe(true);
          covered++;
        }
      }
    }
    expect(covered).toBeGreaterThan(0);
  });
});

describe('derived: press metrics follow the font, by stated rules', () => {
  const font = shaper.font;
  const FONT_PX = 72;
  const MARGIN = 30;
  const m = deriveMetrics(font, FONT_PX, MARGIN, shaper.spaceAdvanceUnits());

  test('scale and em span are measured', () => {
    expect(m.scale).toBe(FONT_PX / font.unitsPerEm);
    expect(m.ascentPx).toBeCloseTo(font.ascender * m.scale, 6);
    expect(m.descentPx).toBeCloseTo(-font.descender * m.scale, 6);
  });

  test('baseline and line advance follow the stated derivation', () => {
    const riseBudgetPx = m.emSpanPx * RISE_BUDGET;
    expect(m.firstBaseline).toBeCloseTo(MARGIN + m.ascentPx + riseBudgetPx, 6);
    expect(m.lineHeight).toBeCloseTo(m.emSpanPx + riseBudgetPx, 6);
  });

  test('caret spans the measured em box', () => {
    expect(m.caretHeightPx).toBeCloseTo(m.ascentPx + m.descentPx, 6);
  });

  test('space advance is the measured glyph advance, scaled', () => {
    expect(m.spaceAdvancePx).toBeCloseTo(shaper.spaceAdvanceUnits() * m.scale, 6);
  });
});
