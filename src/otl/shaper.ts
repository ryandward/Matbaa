import * as opentype from 'opentype.js';
import type { Form } from '../ime/fst';
import { emptyPos, type GlyphItem } from './buffer';
import { GLYPH_CLASS_MARK, type GdefTable } from './gdef';
import { GposEngine } from './gpos-apply';
import type { GposTable } from './gpos';
import { GsubEngine } from './gsub-apply';
import { parseLayout } from './layout';
import type { Anchor } from './reader';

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
  private readonly cursiveAnchors = new Map<number, { entry: Anchor | null; exit: Anchor | null }>();

  private constructor(
    readonly font: opentype.Font,
    private readonly gdef: GdefTable,
    private readonly gsub: GsubEngine,
    private readonly gpos: GposEngine,
    gposTable: GposTable,
  ) {
    // Read-only measurement surface: the font's cursive entry/exit anchors, per gid,
    // from the first cursive subtable (LookupList order) covering the gid — the
    // general attachment record. This font's second cursive lookup re-covers 50 of
    // those gids (26 entries, 28 exits); every exit it defines is bit-identical to
    // the general record, so exits — what the caret uses — are unambiguous, while
    // 3 gids carry a genuinely context-dependent entry a context-free query cannot
    // resolve. Both facts are asserted in tests/measured-surfaces.test.ts.
    // Walks the already-parsed subtables; the apply pipeline is untouched.
    for (const lookup of gposTable.lookups) {
      for (const st of lookup.subtables) {
        if (st.kind !== 'cursive') continue;
        for (const [gid, ci] of st.coverage.entries()) {
          if (!this.cursiveAnchors.has(gid)) {
            const ee = st.entryExit[ci];
            this.cursiveAnchors.set(gid, { entry: ee?.entry ?? null, exit: ee?.exit ?? null });
          }
        }
      }
    }
  }

  static fromBytes(bytes: ArrayBuffer): RuqaaShaper {
    const font = opentype.parse(bytes);
    const layout = parseLayout(bytes);
    const gsub = new GsubEngine((font.tables as any).gsub, layout.gdef);
    const gpos = new GposEngine(layout.gpos, layout.gdef);
    return new RuqaaShaper(font, layout.gdef, gsub, gpos, layout.gpos);
  }

  /** GDEF mark class — lets the renderer distinguish dots/hamzas from pen-line bases. */
  isMark(gid: number): boolean {
    return this.gdef.glyphClass(gid) === GLYPH_CLASS_MARK;
  }

  /** Measured: where the next (logical) glyph's pen enters this glyph, font units. */
  cursiveEntry(gid: number): Anchor | null {
    return this.cursiveAnchors.get(gid)?.entry ?? null;
  }

  /** Measured: where this glyph's pen exits toward the next (logical) glyph, font units. */
  cursiveExit(gid: number): Anchor | null {
    return this.cursiveAnchors.get(gid)?.exit ?? null;
  }

  /** Measured: the font's space-glyph advance, font units. */
  spaceAdvanceUnits(): number {
    return this.advanceOf(this.font.charToGlyphIndex(' '));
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
