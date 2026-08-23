import { describe, expect, test } from 'vitest';
import { parseLayout } from '../src/otl/layout';
import { fontBytes } from './helpers/oracle';

const layout = parseLayout(fontBytes());

describe('GDEF', () => {
  test('classifies skeleton bases and dot marks', () => {
    expect(layout.gdef.glyphClass(69)).toBe(1); // beh skeleton = base
    expect(layout.gdef.glyphClass(124)).toBe(3); // dot-below = mark
    expect(layout.gdef.glyphClass(121)).toBe(3); // dot-above = mark
  });
});

describe('GPOS', () => {
  test('arab script enables curs, kern, mark, mkmk lookups', () => {
    const indices = layout.gpos.lookupIndicesForScript('arab');
    expect(indices).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 14, 15]);
  });

  test('parses every lookup type the font uses', () => {
    const types = new Set(layout.gpos.lookups.map((l) => l.type));
    expect([...types].sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 6, 8]);
    for (const lookup of layout.gpos.lookups) {
      expect(lookup.subtables.length, `lookup type ${lookup.type}`).toBeGreaterThan(0);
    }
  });

  test('cursive lookups carry entry/exit anchors', () => {
    const curs = layout.gpos.lookups.filter((l) => l.type === 3);
    expect(curs.length).toBe(2);
    const withAnchors = curs.flatMap((l) => l.subtables).filter((st: any) => st.entryExit?.length > 0);
    expect(withAnchors.length).toBeGreaterThan(0);
  });
});
