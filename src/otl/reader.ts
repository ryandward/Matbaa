/** Minimal big-endian SFNT binary reader for the OpenType layout tables that
 *  opentype.js does not parse (GPOS lookup types 3/4/6/8, GDEF mark sets). */
export class Reader {
  constructor(
    private readonly view: DataView,
    public pos: number,
  ) {}

  u8(): number {
    return this.view.getUint8(this.pos++);
  }
  u16(): number {
    const v = this.view.getUint16(this.pos);
    this.pos += 2;
    return v;
  }
  i16(): number {
    const v = this.view.getInt16(this.pos);
    this.pos += 2;
    return v;
  }
  u32(): number {
    const v = this.view.getUint32(this.pos);
    this.pos += 4;
    return v;
  }
  tag(): string {
    let s = '';
    for (let i = 0; i < 4; i++) s += String.fromCharCode(this.u8());
    return s;
  }
  u16List(count: number): number[] {
    const out = new Array<number>(count);
    for (let i = 0; i < count; i++) out[i] = this.u16();
    return out;
  }
  at(pos: number): Reader {
    return new Reader(this.view, pos);
  }
}

export function sfntTableOffset(bytes: ArrayBuffer, tag: string): number | null {
  const view = new DataView(bytes);
  const r = new Reader(view, 0);
  const sfntVersion = r.u32();
  if (sfntVersion !== 0x00010000 && sfntVersion !== 0x4f54544f) return null;
  const numTables = r.u16();
  r.pos = 12;
  for (let i = 0; i < numTables; i++) {
    const entryTag = r.tag();
    r.u32(); // checksum
    const offset = r.u32();
    r.u32(); // length
    if (entryTag === tag) return offset;
  }
  return null;
}

/** Coverage table → gid → coverage index (or -1). */
export class Coverage {
  private readonly map = new Map<number, number>();

  static parse(r: Reader): Coverage {
    const cov = new Coverage();
    const format = r.u16();
    if (format === 1) {
      const count = r.u16();
      for (let i = 0; i < count; i++) cov.map.set(r.u16(), i);
    } else if (format === 2) {
      const rangeCount = r.u16();
      for (let i = 0; i < rangeCount; i++) {
        const start = r.u16();
        const end = r.u16();
        const startIndex = r.u16();
        for (let g = start; g <= end; g++) cov.map.set(g, startIndex + (g - start));
      }
    } else {
      throw new Error(`unsupported coverage format ${format}`);
    }
    return cov;
  }

  index(gid: number): number {
    return this.map.get(gid) ?? -1;
  }
  has(gid: number): boolean {
    return this.map.has(gid);
  }
}

/** ClassDef table → gid → class (default 0). */
export class ClassDef {
  private readonly map = new Map<number, number>();

  static parse(r: Reader): ClassDef {
    const cd = new ClassDef();
    const format = r.u16();
    if (format === 1) {
      const startGlyph = r.u16();
      const count = r.u16();
      for (let i = 0; i < count; i++) {
        const cls = r.u16();
        if (cls !== 0) cd.map.set(startGlyph + i, cls);
      }
    } else if (format === 2) {
      const rangeCount = r.u16();
      for (let i = 0; i < rangeCount; i++) {
        const start = r.u16();
        const end = r.u16();
        const cls = r.u16();
        if (cls !== 0) for (let g = start; g <= end; g++) cd.map.set(g, cls);
      }
    } else {
      throw new Error(`unsupported classdef format ${format}`);
    }
    return cd;
  }

  classOf(gid: number): number {
    return this.map.get(gid) ?? 0;
  }
}

export interface Anchor {
  x: number;
  y: number;
}

export function parseAnchor(r: Reader): Anchor {
  const format = r.u16();
  const x = r.i16();
  const y = r.i16();
  if (format !== 1 && format !== 2 && format !== 3) {
    throw new Error(`unsupported anchor format ${format}`);
  }
  // format 2 adds a contour point, format 3 device tables — both irrelevant unhinted.
  return { x, y };
}

export interface ValueRecord {
  xPlacement: number;
  yPlacement: number;
  xAdvance: number;
  yAdvance: number;
}

export function parseValueRecord(r: Reader, valueFormat: number): ValueRecord {
  const v: ValueRecord = { xPlacement: 0, yPlacement: 0, xAdvance: 0, yAdvance: 0 };
  if (valueFormat & 0x0001) v.xPlacement = r.i16();
  if (valueFormat & 0x0002) v.yPlacement = r.i16();
  if (valueFormat & 0x0004) v.xAdvance = r.i16();
  if (valueFormat & 0x0008) v.yAdvance = r.i16();
  if (valueFormat & 0x0010) r.u16();
  if (valueFormat & 0x0020) r.u16();
  if (valueFormat & 0x0040) r.u16();
  if (valueFormat & 0x0080) r.u16();
  return v;
}

export const EMPTY_VALUE: ValueRecord = { xPlacement: 0, yPlacement: 0, xAdvance: 0, yAdvance: 0 };
