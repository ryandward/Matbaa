import fs from 'node:fs';
import path from 'node:path';
import { Blob, Buffer as HbBuffer, ClusterLevel, Face, Font, shape } from 'harfbuzzjs';

export interface OracleGlyph {
  g: number;
  cl: number;
  ax: number;
  dx: number;
  dy: number;
}

export const FONT_PATH = path.resolve(__dirname, '../../public/fonts/ArefRuqaa-Regular.ttf');

export function fontBytes(): ArrayBuffer {
  const buf = fs.readFileSync(FONT_PATH);
  return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer;
}

const blob = new Blob(new Uint8Array(fs.readFileSync(FONT_PATH)));
const face = new Face(blob, 0);
const hbFont = new Font(face);

/**
 * Shape with real HarfBuzz. Returns glyphs in visual (left-to-right) order in font units.
 * Glyphs whose cluster falls at/after `clusterLimit` (e.g. an appended ZWJ) are dropped.
 */
export function oracleShape(text: string, clusterLimit = Infinity): OracleGlyph[] {
  const buf = new HbBuffer();
  buf.addText(text);
  buf.setClusterLevel(ClusterLevel.CHARACTERS);
  buf.guessSegmentProperties();
  shape(hbFont, buf);
  const arr = buf.getGlyphInfosAndPositions() as unknown as Array<{
    codepoint: number;
    cluster: number;
    xAdvance: number;
    xOffset: number;
    yOffset: number;
  }>;
  const out: OracleGlyph[] = [];
  for (const g of arr) {
    if (g.cluster >= clusterLimit) continue;
    out.push({ g: g.codepoint, cl: g.cluster, ax: g.xAdvance, dx: g.xOffset, dy: g.yOffset });
  }
  return out;
}

/** Oracle for the lazy/uncommitted state: ZWJ forces the tail open, then is dropped. */
export function oracleShapeLazy(text: string): OracleGlyph[] {
  return oracleShape(text + '‍', [...text].length);
}
