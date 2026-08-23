import { LOOKUP_FLAG_USE_MARK_FILTERING_SET } from './gdef';
import {
  Anchor,
  ClassDef,
  Coverage,
  EMPTY_VALUE,
  Reader,
  ValueRecord,
  parseAnchor,
  parseValueRecord,
  sfntTableOffset,
} from './reader';

export interface SeqLookupRecord {
  sequenceIndex: number;
  lookupIndex: number;
}

export interface ChainRule {
  backtrack: number[];
  input: number[];
  lookahead: number[];
  records: SeqLookupRecord[];
}

export type GposSubtable =
  | { kind: 'single1'; coverage: Coverage; value: ValueRecord }
  | { kind: 'single2'; coverage: Coverage; values: ValueRecord[] }
  | {
      kind: 'pair1';
      coverage: Coverage;
      hasValue2: boolean;
      pairSets: Map<number, [ValueRecord, ValueRecord]>[];
    }
  | {
      kind: 'pair2';
      coverage: Coverage;
      hasValue2: boolean;
      classDef1: ClassDef;
      classDef2: ClassDef;
      values: [ValueRecord, ValueRecord][][];
    }
  | { kind: 'cursive'; coverage: Coverage; entryExit: { entry: Anchor | null; exit: Anchor | null }[] }
  | {
      kind: 'markBase';
      markCoverage: Coverage;
      baseCoverage: Coverage;
      classCount: number;
      marks: { markClass: number; anchor: Anchor }[];
      bases: (Anchor | null)[][];
    }
  | {
      kind: 'markMark';
      mark1Coverage: Coverage;
      mark2Coverage: Coverage;
      classCount: number;
      mark1s: { markClass: number; anchor: Anchor }[];
      mark2s: (Anchor | null)[][];
    }
  | { kind: 'chain1'; coverage: Coverage; ruleSets: (ChainRule[] | null)[] }
  | {
      kind: 'chain2';
      coverage: Coverage;
      backtrackClasses: ClassDef;
      inputClasses: ClassDef;
      lookaheadClasses: ClassDef;
      ruleSets: (ChainRule[] | null)[];
    }
  | {
      kind: 'chain3';
      backtrack: Coverage[];
      input: Coverage[];
      lookahead: Coverage[];
      records: SeqLookupRecord[];
    };

export interface GposLookup {
  type: number;
  flag: number;
  markFilteringSet: number | undefined;
  subtables: GposSubtable[];
}

interface FeatureRecord {
  tag: string;
  lookupIndices: number[];
}

interface ScriptRecord {
  tag: string;
  featureIndices: number[];
}

/** GPOS feature tags a default horizontal shaper enables globally. */
const ENABLED_GPOS_TAGS = new Set(['curs', 'dist', 'kern', 'mark', 'mkmk']);

export class GposTable {
  private constructor(
    public readonly lookups: GposLookup[],
    private readonly features: FeatureRecord[],
    private readonly scripts: ScriptRecord[],
  ) {}

  static parse(bytes: ArrayBuffer): GposTable {
    const offset = sfntTableOffset(bytes, 'GPOS');
    if (offset === null) return new GposTable([], [], []);
    const view = new DataView(bytes);
    const r = new Reader(view, offset);
    r.u32(); // version
    const scriptListOffset = offset + r.u16();
    const featureListOffset = offset + r.u16();
    const lookupListOffset = offset + r.u16();

    const scripts: ScriptRecord[] = [];
    {
      const sr = r.at(scriptListOffset);
      const count = sr.u16();
      const entries: { tag: string; off: number }[] = [];
      for (let i = 0; i < count; i++) entries.push({ tag: sr.tag(), off: sr.u16() });
      for (const e of entries) {
        const scriptOffset = scriptListOffset + e.off;
        const sc = r.at(scriptOffset);
        const defaultLangSys = sc.u16();
        if (!defaultLangSys) {
          scripts.push({ tag: e.tag, featureIndices: [] });
          continue;
        }
        const ls = r.at(scriptOffset + defaultLangSys);
        ls.u16(); // lookupOrder
        ls.u16(); // requiredFeatureIndex
        const featureCount = ls.u16();
        scripts.push({ tag: e.tag, featureIndices: ls.u16List(featureCount) });
      }
    }

    const features: FeatureRecord[] = [];
    {
      const fr = r.at(featureListOffset);
      const count = fr.u16();
      const entries: { tag: string; off: number }[] = [];
      for (let i = 0; i < count; i++) entries.push({ tag: fr.tag(), off: fr.u16() });
      for (const e of entries) {
        const fo = r.at(featureListOffset + e.off);
        fo.u16(); // featureParams
        const lookupCount = fo.u16();
        features.push({ tag: e.tag, lookupIndices: fo.u16List(lookupCount) });
      }
    }

    const lookups: GposLookup[] = [];
    {
      const lr = r.at(lookupListOffset);
      const count = lr.u16();
      const offsets = lr.u16List(count);
      for (const lo of offsets) {
        lookups.push(parseLookup(r, lookupListOffset + lo));
      }
    }
    return new GposTable(lookups, features, scripts);
  }

  /** Sorted lookup indices enabled for the script's default langsys under a default shaper. */
  lookupIndicesForScript(scriptTag: string): number[] {
    const script =
      this.scripts.find((s) => s.tag === scriptTag) ?? this.scripts.find((s) => s.tag === 'DFLT');
    if (!script) return [];
    const indices = new Set<number>();
    for (const fi of script.featureIndices) {
      const feature = this.features[fi];
      if (!feature || !ENABLED_GPOS_TAGS.has(feature.tag)) continue;
      for (const li of feature.lookupIndices) indices.add(li);
    }
    return [...indices].sort((a, b) => a - b);
  }
}

function parseLookup(r: Reader, lookupOffset: number): GposLookup {
  const lr = r.at(lookupOffset);
  let type = lr.u16();
  const flag = lr.u16();
  const subtableCount = lr.u16();
  let subtableOffsets = lr.u16List(subtableCount).map((o) => lookupOffset + o);
  const markFilteringSet = flag & LOOKUP_FLAG_USE_MARK_FILTERING_SET ? lr.u16() : undefined;

  if (type === 9) {
    const resolved: number[] = [];
    let extType: number | null = null;
    for (const so of subtableOffsets) {
      const er = r.at(so);
      er.u16(); // format
      const t = er.u16();
      const extOffset = er.u32();
      if (extType === null) extType = t;
      resolved.push(so + extOffset);
    }
    type = extType ?? 1;
    subtableOffsets = resolved;
  }

  const subtables: GposSubtable[] = [];
  for (const so of subtableOffsets) {
    const st = parseSubtable(r, type, so);
    if (st) subtables.push(st);
  }
  return { type, flag, markFilteringSet, subtables };
}

function parseSubtable(r: Reader, type: number, so: number): GposSubtable | null {
  const sr = r.at(so);
  switch (type) {
    case 1: {
      const format = sr.u16();
      const coverage = Coverage.parse(r.at(so + sr.u16()));
      const valueFormat = sr.u16();
      if (format === 1) {
        return { kind: 'single1', coverage, value: parseValueRecord(sr, valueFormat) };
      }
      const valueCount = sr.u16();
      const values: ValueRecord[] = [];
      for (let i = 0; i < valueCount; i++) values.push(parseValueRecord(sr, valueFormat));
      return { kind: 'single2', coverage, values };
    }
    case 2: {
      const format = sr.u16();
      const coverageOffset = sr.u16();
      const coverage = Coverage.parse(r.at(so + coverageOffset));
      const valueFormat1 = sr.u16();
      const valueFormat2 = sr.u16();
      if (format === 1) {
        const pairSetCount = sr.u16();
        const pairSetOffsets = sr.u16List(pairSetCount);
        const pairSets: Map<number, [ValueRecord, ValueRecord]>[] = [];
        for (const po of pairSetOffsets) {
          const pr = r.at(so + po);
          const pairCount = pr.u16();
          const set = new Map<number, [ValueRecord, ValueRecord]>();
          for (let i = 0; i < pairCount; i++) {
            const second = pr.u16();
            const v1 = valueFormat1 ? parseValueRecord(pr, valueFormat1) : EMPTY_VALUE;
            const v2 = valueFormat2 ? parseValueRecord(pr, valueFormat2) : EMPTY_VALUE;
            set.set(second, [v1, v2]);
          }
          pairSets.push(set);
        }
        return { kind: 'pair1', coverage, hasValue2: valueFormat2 !== 0, pairSets };
      }
      const classDef1 = ClassDef.parse(r.at(so + sr.u16()));
      const classDef2 = ClassDef.parse(r.at(so + sr.u16()));
      const class1Count = sr.u16();
      const class2Count = sr.u16();
      const values: [ValueRecord, ValueRecord][][] = [];
      for (let c1 = 0; c1 < class1Count; c1++) {
        const row: [ValueRecord, ValueRecord][] = [];
        for (let c2 = 0; c2 < class2Count; c2++) {
          const v1 = valueFormat1 ? parseValueRecord(sr, valueFormat1) : EMPTY_VALUE;
          const v2 = valueFormat2 ? parseValueRecord(sr, valueFormat2) : EMPTY_VALUE;
          row.push([v1, v2]);
        }
        values.push(row);
      }
      return { kind: 'pair2', coverage, hasValue2: valueFormat2 !== 0, classDef1, classDef2, values };
    }
    case 3: {
      sr.u16(); // format
      const coverage = Coverage.parse(r.at(so + sr.u16()));
      const count = sr.u16();
      const entryExit: { entry: Anchor | null; exit: Anchor | null }[] = [];
      for (let i = 0; i < count; i++) {
        const entryOffset = sr.u16();
        const exitOffset = sr.u16();
        entryExit.push({
          entry: entryOffset ? parseAnchor(r.at(so + entryOffset)) : null,
          exit: exitOffset ? parseAnchor(r.at(so + exitOffset)) : null,
        });
      }
      return { kind: 'cursive', coverage, entryExit };
    }
    case 4: {
      sr.u16(); // format
      const markCoverage = Coverage.parse(r.at(so + sr.u16()));
      const baseCoverage = Coverage.parse(r.at(so + sr.u16()));
      const classCount = sr.u16();
      const markArrayOffset = so + sr.u16();
      const baseArrayOffset = so + sr.u16();
      const marks = parseMarkArray(r, markArrayOffset);
      const br = r.at(baseArrayOffset);
      const baseCount = br.u16();
      const bases: (Anchor | null)[][] = [];
      for (let i = 0; i < baseCount; i++) {
        const row: (Anchor | null)[] = [];
        for (let c = 0; c < classCount; c++) {
          const ao = br.u16();
          row.push(ao ? parseAnchor(r.at(baseArrayOffset + ao)) : null);
        }
        bases.push(row);
      }
      return { kind: 'markBase', markCoverage, baseCoverage, classCount, marks, bases };
    }
    case 6: {
      sr.u16(); // format
      const mark1Coverage = Coverage.parse(r.at(so + sr.u16()));
      const mark2Coverage = Coverage.parse(r.at(so + sr.u16()));
      const classCount = sr.u16();
      const mark1ArrayOffset = so + sr.u16();
      const mark2ArrayOffset = so + sr.u16();
      const mark1s = parseMarkArray(r, mark1ArrayOffset);
      const m2 = r.at(mark2ArrayOffset);
      const mark2Count = m2.u16();
      const mark2s: (Anchor | null)[][] = [];
      for (let i = 0; i < mark2Count; i++) {
        const row: (Anchor | null)[] = [];
        for (let c = 0; c < classCount; c++) {
          const ao = m2.u16();
          row.push(ao ? parseAnchor(r.at(mark2ArrayOffset + ao)) : null);
        }
        mark2s.push(row);
      }
      return { kind: 'markMark', mark1Coverage, mark2Coverage, classCount, mark1s, mark2s };
    }
    case 8: {
      const format = sr.u16();
      if (format === 1) {
        const coverage = Coverage.parse(r.at(so + sr.u16()));
        const ruleSets = parseChainRuleSets(r, sr, so);
        return { kind: 'chain1', coverage, ruleSets };
      }
      if (format === 2) {
        const coverage = Coverage.parse(r.at(so + sr.u16()));
        const backtrackClasses = ClassDef.parse(r.at(so + sr.u16()));
        const inputClasses = ClassDef.parse(r.at(so + sr.u16()));
        const lookaheadClasses = ClassDef.parse(r.at(so + sr.u16()));
        const ruleSets = parseChainRuleSets(r, sr, so);
        return { kind: 'chain2', coverage, backtrackClasses, inputClasses, lookaheadClasses, ruleSets };
      }
      // format 3
      const backtrack = parseCoverageList(r, sr, so);
      const input = parseCoverageList(r, sr, so);
      const lookahead = parseCoverageList(r, sr, so);
      const recordCount = sr.u16();
      const records: SeqLookupRecord[] = [];
      for (let i = 0; i < recordCount; i++) {
        records.push({ sequenceIndex: sr.u16(), lookupIndex: sr.u16() });
      }
      return { kind: 'chain3', backtrack, input, lookahead, records };
    }
    default:
      return null;
  }
}

function parseMarkArray(r: Reader, arrayOffset: number): { markClass: number; anchor: Anchor }[] {
  const mr = r.at(arrayOffset);
  const count = mr.u16();
  const out: { markClass: number; anchor: Anchor }[] = [];
  for (let i = 0; i < count; i++) {
    const markClass = mr.u16();
    const anchorOffset = mr.u16();
    out.push({ markClass, anchor: parseAnchor(r.at(arrayOffset + anchorOffset)) });
  }
  return out;
}

function parseCoverageList(r: Reader, sr: Reader, so: number): Coverage[] {
  const count = sr.u16();
  const offsets = sr.u16List(count);
  return offsets.map((o) => Coverage.parse(r.at(so + o)));
}

function parseChainRuleSets(r: Reader, sr: Reader, so: number): (ChainRule[] | null)[] {
  const setCount = sr.u16();
  const setOffsets = sr.u16List(setCount);
  return setOffsets.map((setOffset) => {
    if (!setOffset) return null;
    const base = so + setOffset;
    const rs = r.at(base);
    const ruleCount = rs.u16();
    const ruleOffsets = rs.u16List(ruleCount);
    return ruleOffsets.map((ro) => {
      const rr = r.at(base + ro);
      const backtrack = rr.u16List(rr.u16());
      const inputCount = rr.u16();
      const input = rr.u16List(inputCount - 1);
      const lookahead = rr.u16List(rr.u16());
      const recordCount = rr.u16();
      const records: SeqLookupRecord[] = [];
      for (let i = 0; i < recordCount; i++) {
        records.push({ sequenceIndex: rr.u16(), lookupIndex: rr.u16() });
      }
      return { backtrack, input, lookahead, records };
    });
  });
}
