import type { Form } from '../ime/fst';

/** A glyph in the shaping buffer, kept in logical order until final reversal. */
export interface GlyphItem {
  gid: number;
  /** Index of the source character in the input text. */
  cluster: number;
  /** Positional form assigned by the FST; gates the isol/init/medi/fina lookups. */
  form: Form;
}

export const ATTACH_NONE = 0;
export const ATTACH_MARK = 1;
export const ATTACH_CURSIVE = 2;

export interface GlyphPos {
  xAdvance: number;
  yAdvance: number;
  xOffset: number;
  yOffset: number;
  attachChain: number;
  attachType: number;
}

export function emptyPos(xAdvance: number): GlyphPos {
  return { xAdvance, yAdvance: 0, xOffset: 0, yOffset: 0, attachChain: 0, attachType: ATTACH_NONE };
}
