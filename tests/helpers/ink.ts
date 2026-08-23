import type { RuqaaShaper } from '../../src/otl/shaper';

export interface PlacedGlyph {
  gid: number;
  x: number;
  y: number;
}

/** Flatten a glyph's outline into closed contours at a draw position (device px). */
function contours(shaper: RuqaaShaper, fontPx: number, g: PlacedGlyph): { x: number; y: number }[][] {
  const path = shaper.font.glyphs.get(g.gid).getPath(g.x, g.y, fontPx);
  const cs: { x: number; y: number }[][] = [];
  let cur: { x: number; y: number }[] = [];
  let sx = 0,
    sy = 0,
    px = 0,
    py = 0;
  for (const c of path.commands as any[]) {
    if (c.type === 'M') {
      if (cur.length > 1) cs.push(cur);
      cur = [{ x: c.x, y: c.y }];
      sx = px = c.x;
      sy = py = c.y;
    } else if (c.type === 'L') {
      cur.push({ x: c.x, y: c.y });
      px = c.x;
      py = c.y;
    } else if (c.type === 'Q') {
      for (let i = 1; i <= 8; i++) {
        const t = i / 8,
          u = 1 - t;
        cur.push({
          x: u * u * px + 2 * u * t * c.x1 + t * t * c.x,
          y: u * u * py + 2 * u * t * c.y1 + t * t * c.y,
        });
      }
      px = c.x;
      py = c.y;
    } else if (c.type === 'C') {
      for (let i = 1; i <= 8; i++) {
        const t = i / 8,
          u = 1 - t;
        cur.push({
          x: u * u * u * px + 3 * u * u * t * c.x1 + 3 * u * t * t * c.x2 + t * t * t * c.x,
          y: u * u * u * py + 3 * u * u * t * c.y1 + 3 * u * t * t * c.y2 + t * t * t * c.y,
        });
      }
      px = c.x;
      py = c.y;
    } else if (c.type === 'Z') {
      cur.push({ x: sx, y: sy });
      if (cur.length > 2) cs.push(cur);
      cur = [];
      px = sx;
      py = sy;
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
      const a = c[i]!,
        b = c[i + 1]!;
      if (a.y <= y) {
        if (b.y > y && (b.x - a.x) * (y - a.y) - (x - a.x) * (b.y - a.y) > 0) w++;
      } else if (b.y <= y && (b.x - a.x) * (y - a.y) - (x - a.x) * (b.y - a.y) < 0) w--;
    }
  }
  return w !== 0;
}

/** True-ink intersection area (px²) between two placed glyphs, by rasterized sampling. */
export function inkIntersectionArea(
  shaper: RuqaaShaper,
  fontPx: number,
  a: PlacedGlyph,
  b: PlacedGlyph,
): number {
  const ca = contours(shaper, fontPx, a);
  const cb = contours(shaper, fontPx, b);
  const bbox = (cs: { x: number; y: number }[][]) => {
    let x1 = 1e9,
      y1 = 1e9,
      x2 = -1e9,
      y2 = -1e9;
    for (const c of cs)
      for (const p of c) {
        x1 = Math.min(x1, p.x);
        y1 = Math.min(y1, p.y);
        x2 = Math.max(x2, p.x);
        y2 = Math.max(y2, p.y);
      }
    return { x1, y1, x2, y2 };
  };
  const A = bbox(ca),
    B = bbox(cb);
  const x1 = Math.max(A.x1, B.x1),
    x2 = Math.min(A.x2, B.x2);
  const y1 = Math.max(A.y1, B.y1),
    y2 = Math.min(A.y2, B.y2);
  if (x2 <= x1 || y2 <= y1) return 0;
  const step = 0.35;
  let hits = 0;
  for (let y = y1; y <= y2; y += step) {
    for (let x = x1; x <= x2; x += step) {
      if (inside(ca, x, y) && inside(cb, x, y)) hits++;
    }
  }
  return +(hits * step * step).toFixed(1);
}
