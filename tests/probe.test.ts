import { test } from 'vitest';
import { resolveBuffer } from '../src/ime/fst';
import { parseLayout } from '../src/otl/layout';
import { RuqaaShaper } from '../src/otl/shaper';
import { fontBytes } from './helpers/oracle';

const bytes = fontBytes();
const shaper = RuqaaShaper.fromBytes(bytes);
const layout = parseLayout(bytes);

// Collect every cursive subtable's entry/exit anchors, keyed by gid.
type Anchor = { x: number; y: number };
const cursive = new Map<number, { entry: Anchor | null; exit: Anchor | null }>();
const numGlyphs = shaper.font.numGlyphs;
for (const lookup of layout.gpos.lookups) {
  for (const st of lookup.subtables as any[]) {
    if (st.kind !== 'cursive') continue;
    for (let gid = 0; gid < numGlyphs; gid++) {
      const ci = st.coverage.index(gid);
      if (ci === -1) continue;
      const ee = st.entryExit[ci];
      if (ee && !cursive.has(gid)) cursive.set(gid, { entry: ee.entry, exit: ee.exit });
    }
  }
}

function dump(label: string, text: string, committed: boolean) {
  const forms = resolveBuffer([...text], committed).map((t) => t.form);
  const glyphs = shaper.shape(text, forms); // visual order (LTR), font units
  console.log(`\n=== ${label} "${text}" committed=${committed} forms=[${forms.join(',')}]`);
  // Walk visual order right-to-left, accumulating pen x like the renderer does.
  let right = 0;
  for (const g of glyphs) right += g.xAdvance;
  let cursor = right;
  const rows: string[] = [];
  // newest base glyph = first non-mark in visual order (leftmost)
  let newestBaseReport: string | null = null;
  const placed: { g: (typeof glyphs)[number]; x: number }[] = [];
  for (let k = glyphs.length - 1; k >= 0; k--) {
    const g = glyphs[k]!;
    cursor -= g.xAdvance;
    placed.unshift({ g, x: cursor + g.xOffset });
  }
  for (const { g, x } of placed) {
    const mark = shaper.isMark(g.gid);
    const ee = cursive.get(g.gid);
    const entry = ee?.entry ? `entry(${ee.entry.x},${ee.entry.y})` : 'entry:-';
    const exit = ee?.exit ? `exit(${ee.exit.x},${ee.exit.y})` : 'exit:-';
    rows.push(
      `  gid=${g.gid} cl=${g.cluster} ${mark ? 'MARK' : 'base'} ax=${g.xAdvance} dx=${g.xOffset} dy=${g.yOffset}  ${entry} ${exit}` +
        (ee?.exit && !mark ? `  → penPoint=(${(x + ee.exit.x).toFixed(0)}, ${(g.yOffset + ee.exit.y).toFixed(0)})` : ''),
    );
  }
  for (const { g, x } of placed) {
    if (!shaper.isMark(g.gid)) {
      const ee = cursive.get(g.gid);
      newestBaseReport = ee?.exit
        ? `NEWEST base gid=${g.gid}: measured pen exit = (${(x + ee.exit.x).toFixed(0)}, ${(g.yOffset + ee.exit.y).toFixed(0)}) [font units, y-up, run-relative]`
        : `NEWEST base gid=${g.gid}: no exit anchor (closed form) — pen falls back to advance edge, dy=${g.yOffset}`;
      break;
    }
  }
  console.log(rows.join('\n'));
  if (newestBaseReport) console.log('  ' + newestBaseReport);
}

test('probe: دلك vs ىلك geometry, lazy and committed', () => {
  dump('unjoined restart', 'دلك', false);
  dump('unjoined restart', 'دلك', true);
  dump('fully joined', 'ىلك', false);
  dump('fully joined', 'ىلك', true);
});

test('probe: deep cascade pen positions', () => {
  dump('deep cascade', 'حجيج', false);
  dump('deep cascade', 'محمد', true);
  dump('tuck pair live', 'مح', false);
});
