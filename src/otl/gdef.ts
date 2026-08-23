import { ClassDef, Coverage, Reader, sfntTableOffset } from './reader';

export const GLYPH_CLASS_BASE = 1;
export const GLYPH_CLASS_LIGATURE = 2;
export const GLYPH_CLASS_MARK = 3;

/* OpenType lookupFlag bits (Spec). */
const LOOKUP_FLAG_IGNORE_BASE_GLYPHS = 0x0002;
const LOOKUP_FLAG_IGNORE_LIGATURES = 0x0004;
const LOOKUP_FLAG_IGNORE_MARKS = 0x0008;
export const LOOKUP_FLAG_USE_MARK_FILTERING_SET = 0x0010;
const LOOKUP_FLAG_MARK_ATTACHMENT_TYPE_SHIFT = 8;

export class GdefTable {
  private constructor(
    private readonly glyphClasses: ClassDef | null,
    private readonly markAttachClasses: ClassDef | null,
    private readonly markSets: Coverage[],
  ) {}

  static parse(bytes: ArrayBuffer): GdefTable {
    const offset = sfntTableOffset(bytes, 'GDEF');
    if (offset === null) return new GdefTable(null, null, []);
    const view = new DataView(bytes);
    const r = new Reader(view, offset);
    r.u16(); // major version
    const minor = r.u16();
    const glyphClassDefOffset = r.u16();
    r.u16(); // attachList
    r.u16(); // ligCaretList
    const markAttachClassDefOffset = r.u16();
    const markGlyphSetsOffset = minor >= 2 ? r.u16() : 0;

    const glyphClasses = glyphClassDefOffset ? ClassDef.parse(r.at(offset + glyphClassDefOffset)) : null;
    const markAttach = markAttachClassDefOffset
      ? ClassDef.parse(r.at(offset + markAttachClassDefOffset))
      : null;

    const markSets: Coverage[] = [];
    if (markGlyphSetsOffset) {
      const base = offset + markGlyphSetsOffset;
      const mr = r.at(base);
      mr.u16(); // format
      const count = mr.u16();
      for (let i = 0; i < count; i++) {
        const covOffset = mr.u32();
        markSets.push(Coverage.parse(r.at(base + covOffset)));
      }
    }
    return new GdefTable(glyphClasses, markAttach, markSets);
  }

  glyphClass(gid: number): number {
    return this.glyphClasses?.classOf(gid) ?? 0;
  }

  markAttachClass(gid: number): number {
    return this.markAttachClasses?.classOf(gid) ?? 0;
  }

  markSetCovers(setIndex: number, gid: number): boolean {
    return this.markSets[setIndex]?.has(gid) ?? false;
  }

  /** True when `gid` must be skipped while matching/positioning under `lookupFlag`. */
  shouldSkip(gid: number, lookupFlag: number, markFilteringSet: number | undefined): boolean {
    const cls = this.glyphClass(gid);
    if (lookupFlag & LOOKUP_FLAG_IGNORE_BASE_GLYPHS && cls === GLYPH_CLASS_BASE) return true;
    if (lookupFlag & LOOKUP_FLAG_IGNORE_LIGATURES && cls === GLYPH_CLASS_LIGATURE) return true;
    if (cls === GLYPH_CLASS_MARK) {
      if (lookupFlag & LOOKUP_FLAG_IGNORE_MARKS) return true;
      if (lookupFlag & LOOKUP_FLAG_USE_MARK_FILTERING_SET && markFilteringSet !== undefined) {
        return !this.markSetCovers(markFilteringSet, gid);
      }
      const attachType = lookupFlag >> LOOKUP_FLAG_MARK_ATTACHMENT_TYPE_SHIFT;
      if (attachType !== 0 && this.markAttachClass(gid) !== attachType) return true;
    }
    return false;
  }
}
