import { mkdirSync, writeFileSync } from 'node:fs';
import { test } from 'vitest';
import { resolveBuffer } from '../src/ime/fst';
import { RuqaaShaper } from '../src/otl/shaper';
import { fontBytes } from './helpers/oracle';

const shaper = RuqaaShaper.fromBytes(fontBytes());
const FONT_PX = 72;
const scale = FONT_PX / shaper.font.unitsPerEm;
const INK = '#eae1ce';
const AMBER = '#e5a94f';

function shaped(text: string) {
  const forms = resolveBuffer([...text], false).map((t) => t.form);
  return shaper.shape(text, forms);
}

function placeRun(glyphs: ReturnType<typeof shaped>, amberFrom: number, currentModel: boolean) {
  let moltenShift = 0;
  if (currentModel) {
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
    out.unshift({ g, x: cursor + g.xOffset * scale, y: -g.yOffset * scale + (molten && currentModel ? moltenShift : 0) });
  }
  // caret y per model: first non-mark in visual order (newest base glyph)
  let caretY = 0;
  for (const e of out) {
    if (!shaper.isMark(e.g.gid)) { caretY = e.y; break; }
  }
  return { placed: out, penX: cursor, caretY, width: right * scale };
}

function panel(text: string, amberFrom: number, currentModel: boolean, label: string, ox: number, oy: number): string {
  const { placed, penX, caretY } = placeRun(shaped(text), amberFrom, currentModel);
  let s = '';
  // input line guide
  s += `<line x1="${ox - 260}" y1="${oy}" x2="${ox + 20}" y2="${oy}" stroke="rgba(234,225,206,0.14)" stroke-dasharray="2 5"/>`;
  s += `<text x="${ox + 20}" y="${oy - 62}" text-anchor="end" font-family="monospace" font-size="11" fill="#8d8371">${label}</text>`;
  for (const e of placed) {
    const molten = e.g.cluster >= amberFrom;
    const d = shaper.font.glyphs.get(e.g.gid).getPath(ox + e.x - 300, oy + e.y, FONT_PX).toPathData(2);
    s += `<path d="${d}" fill="${molten ? AMBER : INK}"/>`;
  }
  // caret
  const cx = ox + penX - 300;
  s += `<rect x="${cx - 1.5}" y="${oy + caretY - FONT_PX * 0.85}" width="3" height="${FONT_PX * 1.05}" fill="${AMBER}" opacity="0.9"/>`;
  return s;
}

test('render side-by-side preview', () => {
  const W = 780, H = 740;
  let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">`;
  svg += `<rect width="${W}" height="${H}" fill="#211c11"/>`;
  svg += `<line x1="${W / 2}" y1="10" x2="${W / 2}" y2="${H - 10}" stroke="rgba(234,225,206,0.08)"/>`;
  svg += `<text x="190" y="26" text-anchor="middle" font-family="monospace" font-size="13" fill="#b3a88f">NOW (first letter pinned, tail pushed down)</text>`;
  svg += `<text x="${190 + W / 2}" y="26" text-anchor="middle" font-family="monospace" font-size="13" fill="#b3a88f">RAW FRAME (caret on the line, text climbs)</text>`;

  // دللللللللللللل — dal sealed (ink), lams molten (amber)
  const lamWord = 'د' + 'ل'.repeat(14);
  svg += panel(lamWord, 1, true, 'dal + 14 lams (dal sealed)', 330, 140);
  svg += panel(lamWord, 1, false, 'dal + 14 lams (dal sealed)', 330 + W / 2, 140);

  // ممممممم — all molten, cascading
  const meems = 'م'.repeat(7);
  svg += panel(meems, 0, true, '7 meems (all molten)', 330, 400);
  svg += panel(meems, 0, false, '7 meems (all molten)', 330 + W / 2, 400);

  // حجيج — deep cascade with marks
  svg += panel('حجيج', 0, true, 'hah-jim-ya-jim (all molten)', 330, 660);
  svg += panel('حجيج', 0, false, 'hah-jim-ya-jim (all molten)', 330 + W / 2, 660);

  svg += `</svg>`;
  mkdirSync('tests/__preview__', { recursive: true });
  writeFileSync('tests/__preview__/preview.svg', svg);
  console.log('wrote tests/__preview__/preview.svg');
});
