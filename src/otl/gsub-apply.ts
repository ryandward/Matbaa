import type { Form } from '../ime/fst';
import type { GlyphItem } from './buffer';
import type { GdefTable } from './gdef';
import { matchChainAt, type ChainSpec, type SkipFn } from './match';

/* Spec: GSUB single-substitution delta arithmetic is modulo 2^16. */
const GID_MASK = 0xffff;

/* ---- Evaluators over opentype.js's parsed GSUB structures ---- */

interface OtCoverage {
  format: 1 | 2;
  glyphs?: number[];
  ranges?: { start: number; end: number; index: number }[];
}

interface OtClassDef {
  format: 1 | 2;
  startGlyph?: number;
  classes?: number[];
  ranges?: { start: number; end: number; classId: number }[];
}

class Cov {
  private readonly map = new Map<number, number>();

  static from(cov: OtCoverage): Cov {
    const c = new Cov();
    if (cov.format === 1) {
      cov.glyphs!.forEach((g, i) => c.map.set(g, i));
    } else {
      for (const range of cov.ranges!) {
        for (let g = range.start; g <= range.end; g++) c.map.set(g, range.index + (g - range.start));
      }
    }
    return c;
  }

  index(gid: number): number {
    return this.map.get(gid) ?? -1;
  }
}

class Cls {
  private readonly map = new Map<number, number>();

  static from(cd: OtClassDef): Cls {
    const c = new Cls();
    if (cd.format === 1) {
      cd.classes!.forEach((cls, i) => {
        if (cls !== 0) c.map.set(cd.startGlyph! + i, cls);
      });
    } else {
      for (const range of cd.ranges!) {
        if (range.classId !== 0) {
          for (let g = range.start; g <= range.end; g++) c.map.set(g, range.classId);
        }
      }
    }
    return c;
  }

  classOf(gid: number): number {
    return this.map.get(gid) ?? 0;
  }
}

interface GsubRule {
  backtrack: number[];
  input: number[];
  lookahead: number[];
  records: { sequenceIndex: number; lookupListIndex: number }[];
}

type GsubSubtable =
  | { kind: 'single1'; coverage: Cov; delta: number }
  | { kind: 'single2'; coverage: Cov; substitutes: number[] }
  | { kind: 'multiple'; coverage: Cov; sequences: number[][] }
  | { kind: 'chain1'; coverage: Cov; ruleSets: (GsubRule[] | null)[] }
  | {
      kind: 'chain2';
      coverage: Cov;
      backtrackClasses: Cls;
      inputClasses: Cls;
      lookaheadClasses: Cls;
      ruleSets: (GsubRule[] | null)[];
    }
  | { kind: 'chain3'; backtrack: Cov[]; input: Cov[]; lookahead: Cov[]; records: { sequenceIndex: number; lookupListIndex: number }[] };

interface GsubLookup {
  index: number;
  type: number;
  flag: number;
  markFilteringSet: number | undefined;
  subtables: GsubSubtable[];
}

type Gate = 'global' | Form;

const POSITIONAL_TAGS = new Set(['isol', 'init', 'medi', 'fina']);
const GLOBAL_TAGS = new Set(['ccmp', 'calt', 'rlig', 'rclt', 'liga', 'clig']);

export class GsubEngine {
  private readonly lookups: (GsubLookup | null)[];
  private readonly plan: { lookup: GsubLookup; gate: Gate }[];

  constructor(
    otGsub: any,
    private readonly gdef: GdefTable,
    scriptTag = 'arab',
  ) {
    this.lookups = (otGsub.lookups as any[]).map((l, index) => convertLookup(l, index));

    const script =
      otGsub.scripts.find((s: any) => s.tag === scriptTag) ??
      otGsub.scripts.find((s: any) => s.tag === 'DFLT');
    const featureIndexes: number[] = script?.script?.defaultLangSys?.featureIndexes ?? [];

    const gates = new Map<number, Gate>();
    for (const fi of featureIndexes) {
      const record = otGsub.features[fi];
      if (!record) continue;
      const tag: string = record.tag;
      const gate: Gate | null = POSITIONAL_TAGS.has(tag)
        ? (tag as Form)
        : GLOBAL_TAGS.has(tag)
          ? 'global'
          : null;
      if (!gate) continue;
      for (const li of record.feature.lookupListIndexes as number[]) {
        // A lookup shared by several features keeps the widest gate.
        if (gates.get(li) !== 'global') gates.set(li, gate);
      }
    }
    this.plan = [...gates.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([index, gate]) => {
        const lookup = this.lookups[index];
        if (!lookup) throw new Error(`GSUB lookup ${index} uses an unsupported type`);
        return { lookup, gate };
      });
  }

  apply(items: GlyphItem[]): void {
    for (const { lookup, gate } of this.plan) {
      const skip: SkipFn = (gid) => this.gdef.shouldSkip(gid, lookup.flag, lookup.markFilteringSet);
      for (let i = 0; i < items.length; ) {
        const item = items[i]!;
        if ((gate !== 'global' && item.form !== gate) || skip(item.gid)) {
          i++;
          continue;
        }
        const next = this.applySubtables(lookup, items, i, skip);
        i = next ?? i + 1;
      }
    }
  }

  /** Returns the next buffer index to process, or null when nothing applied. */
  private applySubtables(lookup: GsubLookup, items: GlyphItem[], i: number, skip: SkipFn): number | null {
    const item = items[i]!;
    for (const st of lookup.subtables) {
      switch (st.kind) {
        case 'single1': {
          const ci = st.coverage.index(item.gid);
          if (ci === -1) break;
          item.gid = (item.gid + st.delta) & GID_MASK;
          return i + 1;
        }
        case 'single2': {
          const ci = st.coverage.index(item.gid);
          if (ci === -1) break;
          item.gid = st.substitutes[ci]!;
          return i + 1;
        }
        case 'multiple': {
          const ci = st.coverage.index(item.gid);
          if (ci === -1) break;
          const seq = st.sequences[ci]!;
          const replacement = seq.map((gid) => ({ gid, cluster: item.cluster, form: item.form }));
          items.splice(i, 1, ...replacement);
          return i + replacement.length;
        }
        case 'chain1': {
          const ci = st.coverage.index(item.gid);
          if (ci === -1) break;
          const rules = st.ruleSets[ci];
          if (!rules) break;
          for (const rule of rules) {
            const match = matchChainAt(items, i, skip, glyphRuleSpec(rule));
            if (match) {
              this.applyNested(rule.records, match.positions, items);
              return match.end;
            }
          }
          break;
        }
        case 'chain2': {
          if (st.coverage.index(item.gid) === -1) break;
          const rules = st.ruleSets[st.inputClasses.classOf(item.gid)];
          if (!rules) break;
          for (const rule of rules) {
            const spec: ChainSpec = {
              inputLen: rule.input.length + 1,
              matchInput: (gid, idx) => st.inputClasses.classOf(gid) === rule.input[idx - 1],
              backtrackLen: rule.backtrack.length,
              matchBacktrack: (gid, idx) => st.backtrackClasses.classOf(gid) === rule.backtrack[idx],
              lookaheadLen: rule.lookahead.length,
              matchLookahead: (gid, idx) => st.lookaheadClasses.classOf(gid) === rule.lookahead[idx],
            };
            const match = matchChainAt(items, i, skip, spec);
            if (match) {
              this.applyNested(rule.records, match.positions, items);
              return match.end;
            }
          }
          break;
        }
        case 'chain3': {
          if (st.input.length === 0 || st.input[0]!.index(item.gid) === -1) break;
          const spec: ChainSpec = {
            inputLen: st.input.length,
            matchInput: (gid, idx) => st.input[idx]!.index(gid) !== -1,
            backtrackLen: st.backtrack.length,
            matchBacktrack: (gid, idx) => st.backtrack[idx]!.index(gid) !== -1,
            lookaheadLen: st.lookahead.length,
            matchLookahead: (gid, idx) => st.lookahead[idx]!.index(gid) !== -1,
          };
          const match = matchChainAt(items, i, skip, spec);
          if (match) {
            this.applyNested(st.records, match.positions, items);
            return match.end;
          }
          break;
        }
      }
    }
    return null;
  }

  private applyNested(
    records: { sequenceIndex: number; lookupListIndex: number }[],
    positions: number[],
    items: GlyphItem[],
  ): void {
    for (const record of records) {
      const pos = positions[record.sequenceIndex];
      if (pos === undefined) continue;
      const nested = this.lookups[record.lookupListIndex];
      if (!nested) throw new Error(`nested GSUB lookup ${record.lookupListIndex} unsupported`);
      if (nested.type !== 1) {
        throw new Error(`nested GSUB lookup ${record.lookupListIndex} has type ${nested.type}; only singles supported`);
      }
      const item = items[pos]!;
      for (const st of nested.subtables) {
        if (st.kind === 'single1') {
          const ci = st.coverage.index(item.gid);
          if (ci !== -1) {
            item.gid = (item.gid + st.delta) & GID_MASK;
            break;
          }
        } else if (st.kind === 'single2') {
          const ci = st.coverage.index(item.gid);
          if (ci !== -1) {
            item.gid = st.substitutes[ci]!;
            break;
          }
        }
      }
    }
  }
}

function glyphRuleSpec(rule: GsubRule): ChainSpec {
  return {
    inputLen: rule.input.length + 1,
    matchInput: (gid, idx) => gid === rule.input[idx - 1],
    backtrackLen: rule.backtrack.length,
    matchBacktrack: (gid, idx) => gid === rule.backtrack[idx],
    lookaheadLen: rule.lookahead.length,
    matchLookahead: (gid, idx) => gid === rule.lookahead[idx],
  };
}

function convertLookup(l: any, index: number): GsubLookup | null {
  const base = {
    index,
    type: l.lookupType as number,
    flag: (l.lookupFlag ?? 0) as number,
    markFilteringSet: l.markFilteringSet as number | undefined,
  };
  const subtables: GsubSubtable[] = [];
  for (const st of l.subtables ?? []) {
    if (!st) continue;
    switch (l.lookupType) {
      case 1:
        subtables.push(
          st.substFormat === 1
            ? { kind: 'single1', coverage: Cov.from(st.coverage), delta: st.deltaGlyphId }
            : { kind: 'single2', coverage: Cov.from(st.coverage), substitutes: st.substitute },
        );
        break;
      case 2:
        subtables.push({ kind: 'multiple', coverage: Cov.from(st.coverage), sequences: st.sequences });
        break;
      case 6:
        if (st.substFormat === 1) {
          subtables.push({
            kind: 'chain1',
            coverage: Cov.from(st.coverage),
            ruleSets: (st.chainRuleSets as (any[] | null)[]).map((rs) =>
              rs
                ? rs.map((rule: any) => ({
                    backtrack: rule.backtrack,
                    input: rule.input,
                    lookahead: rule.lookahead,
                    records: rule.lookupRecords,
                  }))
                : null,
            ),
          });
        } else if (st.substFormat === 2) {
          subtables.push({
            kind: 'chain2',
            coverage: Cov.from(st.coverage),
            backtrackClasses: Cls.from(st.backtrackClassDef),
            inputClasses: Cls.from(st.inputClassDef),
            lookaheadClasses: Cls.from(st.lookaheadClassDef),
            ruleSets: (st.chainClassSet as (any[] | null)[]).map((rs) =>
              rs
                ? rs.map((rule: any) => ({
                    backtrack: rule.backtrack,
                    input: rule.input,
                    lookahead: rule.lookahead,
                    records: rule.lookupRecords,
                  }))
                : null,
            ),
          });
        } else {
          subtables.push({
            kind: 'chain3',
            backtrack: (st.backtrackCoverage as OtCoverage[]).map(Cov.from),
            input: (st.inputCoverage as OtCoverage[]).map(Cov.from),
            lookahead: (st.lookaheadCoverage as OtCoverage[]).map(Cov.from),
            records: st.lookupRecords,
          });
        }
        break;
      default:
        return null;
    }
  }
  return { ...base, subtables };
}
