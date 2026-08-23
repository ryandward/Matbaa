import { mkdirSync, writeFileSync } from 'node:fs';
import { test } from 'vitest';
import { resolveBuffer } from '../src/ime/fst';
import { shapeWordRuns } from '../src/render/compose';
import { RuqaaShaper } from '../src/otl/shaper';
import { fontBytes } from './helpers/oracle';

const shaper = RuqaaShaper.fromBytes(fontBytes());
const FONT_PX = 72;
const scale = FONT_PX / shaper.font.unitsPerEm;
const INK = '#eae1ce';
const AMBER = '#e5a94f';

function singleRunLazy(text: string) {
  const forms = resolveBuffer([...text], false).map((t) => t.form);
  return shaper.shape(text, forms);
}

function placed(glyphs: ReturnType<typeof singleRunLazy>) {
  let right = 0;
  for (const g of glyphs) right += g.xAdvance;
  let cursor = right * scale;
  const out: { g: (typeof glyphs)[number]; x: number; y: number }[] = [];
  for (let k = glyphs.length - 1; k >= 0; k--) {
    const g = glyphs[k]!;
    cursor -= g.xAdvance * scale;
    out.unshift({ g, x: cursor + g.xOffset * scale, y: -g.yOffset * scale });
  }
  return { out, penX: cursor };
}

function inkGap(run: ReturnType<typeof singleRunLazy>) {
  const p = placed(run).out;
  const dal = p.find((e) => e.g.cluster === 0)!;
  const lam = p.find((e) => e.g.cluster === 1)!;
  const db = shaper.font.glyphs.get(dal.g.gid).getPath(dal.x, dal.y, FONT_PX).getBoundingBox();
  const lb = shaper.font.glyphs.get(lam.g.gid).getPath(lam.x, lam.y, FONT_PX).getBoundingBox();
  return +(db.x1 - lb.x2).toFixed(1); // horizontal air between lam ink and dal ink
}

function panel(glyphs: ReturnType<typeof singleRunLazy>, amberFrom: number, label: string, oy: number): string {
  const { out, penX } = placed(glyphs);
  let s = `<text x="750" y="${oy - 78}" text-anchor="end" font-family="monospace" font-size="13" fill="#b3a88f">${label}</text>`;
  s += `<line x1="30" y1="${oy}" x2="760" y2="${oy}" stroke="rgba(234,225,206,0.14)" stroke-dasharray="2 5"/>`;
  for (const e of out) {
    const molten = e.g.cluster >= amberFrom;
    const d = shaper.font.glyphs.get(e.g.gid).getPath(e.x + 420, oy + e.y, FONT_PX).toPathData(2);
    s += `<path d="${d}" fill="${molten ? AMBER : INK}"/>`;
  }
  s += `<rect x="${penX + 420 - 1.5}" y="${oy - FONT_PX * 0.85}" width="3" height="${FONT_PX * 1.05}" fill="${AMBER}" opacity="0.9"/>`;
  return s;
}

test('preview: dal breathing across models', () => {
  const text = 'د' + 'ل'.repeat(14);
  const today = singleRunLazy(text);
  const proposed = shapeWordRuns(shaper, [...text], false);
  const committed = shapeWordRuns(shaper, [...text], true);
  console.log(`\nink air between lam#1 and dal:`);
  console.log(`  today (single lazy run, HarfBuzz+ZWJ): ${inkGap(today)}px`);
  console.log(`  proposed (seal-segmented):             ${inkGap(proposed)}px`);
  console.log(`  committed (HarfBuzz):                  ${inkGap(committed)}px`);

  const W = 820, H = 470;
  let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">`;
  svg += `<rect width="${W}" height="${H}" fill="#211c11"/>`;
  svg += panel(today, 1, 'TODAY — one lazy run: kern tucks dal now, elevation deferred', 130);
  svg += panel(proposed, 1, 'PROPOSED — seals are shaping boundaries: dal frozen at its own cell', 275);
  svg += panel(committed, Infinity, 'COMMITTED — one HarfBuzz run: tuck + elevation arrive together', 425);
  svg += `</svg>`;
  mkdirSync('tests/__preview__', { recursive: true });
  writeFileSync('tests/__preview__/preview2.svg', svg);
});
