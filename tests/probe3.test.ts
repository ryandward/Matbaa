import { test } from 'vitest';
import { resolveBuffer } from '../src/ime/fst';
import { RuqaaShaper } from '../src/otl/shaper';
import { fontBytes } from './helpers/oracle';

const shaper = RuqaaShaper.fromBytes(fontBytes());
const FONT_PX = 72;
const scale = FONT_PX / shaper.font.unitsPerEm;

function shapedRun(text: string, committed: boolean) {
  const forms = resolveBuffer([...text], committed).map((t) => t.form);
  return shaper.shape(text, forms);
}

function place(glyphs: ReturnType<typeof shapedRun>, amberFrom: number, drop: boolean) {
  let moltenShift = 0;
  if (drop) {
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
    cursor -= g.xAdvance * scale;
    out.unshift({
      g,
      x: cursor + g.xOffset * scale,
      y: -g.yOffset * scale + (g.cluster >= amberFrom && drop ? moltenShift : 0),
    });
  }
  return out;
}

/** Flatten a glyph path into closed contours (device px). */
function contours(gid: number, x: number, y: number): { x: number; y: number }[][] {
  const path = shaper.font.glyphs.get(gid).getPath(x, y, FONT_PX);
  const cs: { x: number; y: number }[][] = [];
  let cur: { x: number; y: number }[] = [];
  let sx = 0, sy = 0, px = 0, py = 0;
  for (const c of path.commands as any[]) {
    if (c.type === 'M') {
      if (cur.length > 1) cs.push(cur);
      cur = [{ x: c.x, y: c.y }];
      sx = px = c.x; sy = py = c.y;
    } else if (c.type === 'L') {
      cur.push({ x: c.x, y: c.y }); px = c.x; py = c.y;
    } else if (c.type === 'Q') {
      for (let i = 1; i <= 8; i++) {
        const t = i / 8, u = 1 - t;
        cur.push({ x: u * u * px + 2 * u * t * c.x1 + t * t * c.x, y: u * u * py + 2 * u * t * c.y1 + t * t * c.y });
      }
      px = c.x; py = c.y;
    } else if (c.type === 'C') {
      for (let i = 1; i <= 8; i++) {
        const t = i / 8, u = 1 - t;
        cur.push({
          x: u * u * u * px + 3 * u * u * t * c.x1 + 3 * u * t * t * c.x2 + t * t * t * c.x,
          y: u * u * u * py + 3 * u * u * t * c.y1 + 3 * u * t * t * c.y2 + t * t * t * c.y,
        });
      }
      px = c.x; py = c.y;
    } else if (c.type === 'Z') {
      cur.push({ x: sx, y: sy });
      if (cur.length > 2) cs.push(cur);
      cur = [];
      px = sx; py = sy;
    }
  }
  if (cur.length > 2) cs.push(cur);
  return cs;
}

/** Nonzero-winding containment. */
function inside(cs: { x: number; y: number }[][], x: number, y: number): boolean {
  let w = 0;
  for (const c of cs) {
    for (let i = 0; i < c.length - 1; i++) {
      const a = c[i]!, b = c[i + 1]!;
      if (a.y <= y) {
        if (b.y > y && (b.x - a.x) * (y - a.y) - (x - a.x) * (b.y - a.y) > 0) w++;
      } else if (b.y <= y && (b.x - a.x) * (y - a.y) - (x - a.x) * (b.y - a.y) < 0) w--;
    }
  }
  return w !== 0;
}

function inkCollision(a: { gid: number; x: number; y: number }, b: { gid: number; x: number; y: number }) {
  const ca = contours(a.gid, a.x, a.y);
  const cb = contours(b.gid, b.x, b.y);
  const bb = (cs: { x: number; y: number }[][]) => {
    let x1 = 1e9, y1 = 1e9, x2 = -1e9, y2 = -1e9;
    for (const c of cs) for (const p of c) { x1 = Math.min(x1, p.x); y1 = Math.min(y1, p.y); x2 = Math.max(x2, p.x); y2 = Math.max(y2, p.y); }
    return { x1, y1, x2, y2 };
  };
  const A = bb(ca), B = bb(cb);
  const x1 = Math.max(A.x1, B.x1), x2 = Math.min(A.x2, B.x2);
  const y1 = Math.max(A.y1, B.y1), y2 = Math.min(A.y2, B.y2);
  if (x2 <= x1 || y2 <= y1) return { px: 0, area: 0 };
  const step = 0.35;
  let hits = 0;
  for (let y = y1; y <= y2; y += step)
    for (let x = x1; x <= x2; x += step)
      if (inside(ca, x, y) && inside(cb, x, y)) hits++;
  return { px: hits, area: +(hits * step * step).toFixed(1) };
}

test('probe: true ink collision, lazy vs committed frames', () => {
  const N = 14;
  const text = 'د' + 'ل'.repeat(N);

  const lazy = shapedRun(text, false);
  const comm = shapedRun(text, true);

  const pick = (placed: ReturnType<typeof place>, cl: number) =>
    placed.find((e) => e.g.cluster === cl && !shaper.isMark(e.g.gid))!;

  console.log('\n=== committed frame per-glyph (font units):');
  for (const g of [...comm].sort((a, b) => a.cluster - b.cluster).slice(0, 4))
    console.log(`  cl=${g.cluster} gid=${g.gid} ax=${g.xAdvance} dx=${g.xOffset} dy=${g.yOffset}`);
  console.log('  …');
  const cLast = [...comm].sort((a, b) => a.cluster - b.cluster).slice(-2);
  for (const g of cLast) console.log(`  cl=${g.cluster} gid=${g.gid} ax=${g.xAdvance} dx=${g.xOffset} dy=${g.yOffset}`);

  for (const [label, glyphs, amberFrom, drop] of [
    ['CURRENT lazy (0.12 drop on molten)', lazy, 1, true],
    ['RAW lazy (single frame, no drop)', lazy, 1, false],
    ['COMMITTED (pure HarfBuzz frame)', comm, Infinity, false],
  ] as const) {
    const placed = place(glyphs, amberFrom, drop);
    const dal = pick(placed, 0);
    const lam1 = pick(placed, 1);
    const hit = inkCollision(
      { gid: dal.g.gid, x: dal.x, y: dal.y },
      { gid: lam1.g.gid, x: lam1.x, y: lam1.y },
    );
    console.log(
      `\n--- ${label}\n  dal gid=${dal.g.gid} @(${dal.x.toFixed(1)}, ${dal.y.toFixed(1)})  lam#1 gid=${lam1.g.gid} @(${lam1.x.toFixed(1)}, ${lam1.y.toFixed(1)})\n  INK collision: ${hit.px} samples ≈ ${hit.area} px²  ${hit.area > 1 ? '← REAL CROSSING' : '(tangent/none)'}`,
    );
  }

  // Kern-context depth check: does the tuck depend on distant tail state?
  for (const t of ['دل', 'دلل', 'دللل']) {
    for (const committed of [false, true]) {
      const g = shapedRun(t, committed).sort((a, b) => a.cluster - b.cluster);
      const dal = g.find((e) => e.cluster === 0 && !shaper.isMark(e.gid))!;
      console.log(`  "${t}" committed=${committed}: dal ax=${dal.xAdvance} dx=${dal.xOffset}`);
    }
  }
});
