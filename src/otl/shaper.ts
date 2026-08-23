import * as opentype from 'opentype.js';
import type { Form } from '../ime/fst';
import { emptyPos, type GlyphItem } from './buffer';
import { GLYPH_CLASS_MARK, type GdefTable } from './gdef';
import { GposEngine } from './gpos-apply';
import { GsubEngine } from './gsub-apply';
import { parseLayout } from './layout';

export interface ShapedGlyph {
  gid: number;
  cluster: number;
  xAdvance: number;
  xOffset: number;
  yOffset: number;
}

/**
 * The full shaping pipeline for Aref Ruqaa, with the positional features under
 * external control: the caller supplies one Form per input character (from the
 * lazy FST), instead of the eager joining analysis a stock shaper would run.
 * Output is in visual (left-to-right) order in font units, HarfBuzz-compatible.
 */
export class RuqaaShaper {
  private readonly advances = new Map<number, number>();

  private constructor(
    readonly font: opentype.Font,
    private readonly gdef: GdefTable,
    private readonly gsub: GsubEngine,
    private readonly gpos: GposEngine,
  ) {}

  static fromBytes(bytes: ArrayBuffer): RuqaaShaper {
    const font = opentype.parse(bytes);
    const layout = parseLayout(bytes);
    const gsub = new GsubEngine((font.tables as any).gsub, layout.gdef);
    const gpos = new GposEngine(layout.gpos, layout.gdef);
    return new RuqaaShaper(font, layout.gdef, gsub, gpos);
  }

  /** GDEF mark class — lets the renderer distinguish dots/hamzas from pen-line bases. */
  isMark(gid: number): boolean {
    return this.gdef.glyphClass(gid) === GLYPH_CLASS_MARK;
  }

  shape(text: string, forms: readonly Form[]): ShapedGlyph[] {
    const chars = [...text];
    const items: GlyphItem[] = chars.map((ch, i) => ({
      gid: this.font.charToGlyphIndex(ch),
      cluster: i,
      form: forms[i] ?? 'isol',
    }));
    this.gsub.apply(items);
    const pos = items.map((item) => emptyPos(this.advanceOf(item.gid)));
    this.gpos.apply(items, pos);
    const out: ShapedGlyph[] = items.map((item, i) => ({
      gid: item.gid,
      cluster: item.cluster,
      xAdvance: pos[i]!.xAdvance,
      xOffset: pos[i]!.xOffset,
      yOffset: pos[i]!.yOffset,
    }));
    out.reverse();
    return out;
  }

  private advanceOf(gid: number): number {
    let adv = this.advances.get(gid);
    if (adv === undefined) {
      adv = this.font.glyphs.get(gid)?.advanceWidth ?? 0;
      this.advances.set(gid, adv);
    }
    return adv;
  }
}
