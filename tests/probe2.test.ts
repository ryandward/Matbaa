import { test } from 'vitest';
import { resolveBuffer } from '../src/ime/fst';
import { RuqaaShaper } from '../src/otl/shaper';
import { fontBytes } from './helpers/oracle';

const shaper = RuqaaShaper.fromBytes(fontBytes());
const FONT_PX = 72;
const scale = FONT_PX / shaper.font.unitsPerEm;

function shapedRun(text: string, committed: boolean) {
  const forms = resolveBuffer([...text], committed).map((t) => t.form);
  return shaper.shape(text, forms); // visual order, font units
}

/** Reproduce canvas.ts placement. Returns per-glyph draw origin (css px, y-down, baseY=0). */
function place(glyphs: ReturnType<typeof shapedRun>, amberFrom: number, applyMoltenShift: boolean) {
  let moltenShift = 0;
  if (applyMoltenShift) {
    for (let k = glyphs.length - 1; k >= 0; k--) {
      const g = glyphs[k]!;
      if (g.cluster >= amberFrom && !shaper.isMark(g.gid)) {
        moltenShift = g.yOffset * scale;
        if (amberFrom > 0) moltenShift += FONT_PX * 0.12;
        break;
      }
    }
  }
  let right = 0;
  for (const g of glyphs) right += g.xAdvance;
  let cursor = right * scale;
  const out: { g: (typeof glyphs)[number]; x: number; y: number }[] = [];
  for (let k = glyphs.length - 1; k >= 0; k--) {
    const g = glyphs[k]!;
    const molten = g.cluster >= amberFrom;
    cursor -= g.xAdvance * scale;
    out.unshift({
      g,
      x: cursor + g.xOffset * scale,
      y: -g.yOffset * scale + (molten && applyMoltenShift ? moltenShift : 0),
    });
  }
  return { placed: out, moltenShift };
}

/** Ink bbox of a placed glyph in css px (y-down). */
function inkBox(gid: number, x: number, y: number) {
  const b = shaper.font.glyphs.get(gid).getPath(x, y, FONT_PX).getBoundingBox();
  return { x1: b.x1, y1: b.y1, x2: b.x2, y2: b.y2 };
}

function overlap(a: ReturnType<typeof inkBox>, b: ReturnType<typeof inkBox>) {
  const w = Math.min(a.x2, b.x2) - Math.max(a.x1, b.x1);
  const h = Math.min(a.y2, b.y2) - Math.max(a.y1, b.y1);
  return w > 0 && h > 0 ? { w: +w.toFixed(1), h: +h.toFixed(1) } : null;
}

test('probe: dal eaten by lam run', () => {
  const N = 14;
  const text = 'د' + 'ل'.repeat(N);
  const glyphs = shapedRun(text, false); // live: dal sealed, lams molten
  console.log(`\n=== "${text}" lazy — shaped frame (font units)`);
  const byCluster = [...glyphs].sort((a, b) => a.cluster - b.cluster);
  for (const g of byCluster) {
    console.log(
      `  cl=${String(g.cluster).padStart(2)} gid=${g.gid} ${shaper.isMark(g.gid) ? 'MARK' : 'base'} ax=${g.xAdvance} dx=${g.xOffset} dy=${g.yOffset}`,
    );
  }

  const dal = (p: ReturnType<typeof place>) => p.placed.find((e) => e.g.cluster === 0 && !shaper.isMark(e.g.gid))!;
  const lam1 = (p: ReturnType<typeof place>) => p.placed.find((e) => e.g.cluster === 1 && !shaper.isMark(e.g.gid))!;

  for (const [label, shift] of [
    ['CURRENT renderer (first-glyph pin + 0.12 drop)', true],
    ['RAW frame (pen-anchored: no per-segment shift)', false],
  ] as const) {
    const p = place(glyphs, 1, shift);
    const d = dal(p);
    const l = lam1(p);
    const db = inkBox(d.g.gid, d.x, d.y);
    const lb = inkBox(l.g.gid, l.x, l.y);
    const ov = overlap(db, lb);
    console.log(`\n--- ${label}  (moltenShift=${p.moltenShift.toFixed(1)}px @${FONT_PX}px)`);
    console.log(`  dal   gid=${d.g.gid} origin=(${d.x.toFixed(1)}, ${d.y.toFixed(1)}) ink=[${db.x1.toFixed(0)}..${db.x2.toFixed(0)} × ${db.y1.toFixed(0)}..${db.y2.toFixed(0)}]`);
    console.log(`  lam#1 gid=${l.g.gid} origin=(${l.x.toFixed(1)}, ${l.y.toFixed(1)}) ink=[${lb.x1.toFixed(0)}..${lb.x2.toFixed(0)} × ${lb.y1.toFixed(0)}..${lb.y2.toFixed(0)}]`);
    console.log(`  ink intersection: ${ov ? `${ov.w}px × ${ov.h}px  ← COLLISION` : 'none — dal nests clear'}`);
  }

  // Sanity: committed word in the pure font frame — does HarfBuzz-exact output collide?
  const cg = shapedRun(text, true);
  const cp = place(cg, Infinity, false);
  const d = cp.placed.find((e) => e.g.cluster === 0 && !shaper.isMark(e.g.gid))!;
  const l = cp.placed.find((e) => e.g.cluster === 1 && !shaper.isMark(e.g.gid))!;
  const ov = overlap(inkBox(d.g.gid, d.x, d.y), inkBox(l.g.gid, l.x, l.y));
  console.log(`\n--- COMMITTED, font frame: dal/lam#1 ink intersection: ${ov ? `${ov.w}px × ${ov.h}px` : 'none'}`);

  // Cascade shape of the lam run itself
  const lamDys = byCluster.filter((g) => !shaper.isMark(g.gid) && g.cluster >= 1).map((g) => g.yOffset);
  console.log(`\nlam-run dys (cl 1→${N}): [${lamDys.join(', ')}]`);
});
