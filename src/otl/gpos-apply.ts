import { ATTACH_CURSIVE, ATTACH_MARK, type GlyphItem, type GlyphPos } from './buffer';
import { GLYPH_CLASS_MARK, type GdefTable } from './gdef';
import type { GposLookup, GposSubtable, SeqLookupRecord } from './gpos';
import { GposTable } from './gpos';
import { matchChainAt, prevNonSkipped, type ChainSpec, type SkipFn } from './match';
import type { ValueRecord } from './reader';

const LOOKUP_FLAG_RIGHT_TO_LEFT = 0x0001;

/** Applies GPOS with HarfBuzz semantics for horizontal right-to-left text. */
export class GposEngine {
  private readonly enabled: GposLookup[];

  constructor(
    private readonly gpos: GposTable,
    private readonly gdef: GdefTable,
    scriptTag = 'arab',
  ) {
    this.enabled = gpos.lookupIndicesForScript(scriptTag).map((i) => gpos.lookups[i]!);
  }

  apply(items: GlyphItem[], pos: GlyphPos[]): void {
    for (const lookup of this.enabled) {
      const skip: SkipFn = (gid) => this.gdef.shouldSkip(gid, lookup.flag, lookup.markFilteringSet);
      for (let i = 0; i < items.length; ) {
        if (skip(items[i]!.gid)) {
          i++;
          continue;
        }
        const next = this.applySubtables(lookup, items, pos, i, skip);
        i = next ?? i + 1;
      }
    }
    this.zeroMarkAdvances(items, pos);
    propagateAttachments(pos);
  }

  private applySubtables(
    lookup: GposLookup,
    items: GlyphItem[],
    pos: GlyphPos[],
    i: number,
    skip: SkipFn,
  ): number | null {
    for (const st of lookup.subtables) {
      const next = this.applySubtable(lookup, st, items, pos, i, skip);
      if (next !== null) return next;
    }
    return null;
  }

  private applySubtable(
    lookup: GposLookup,
    st: GposSubtable,
    items: GlyphItem[],
    pos: GlyphPos[],
    i: number,
    skip: SkipFn,
  ): number | null {
    const gid = items[i]!.gid;
    switch (st.kind) {
      case 'single1': {
        const ci = st.coverage.index(gid);
        if (ci === -1) return null;
        addValue(pos[i]!, st.value);
        return i + 1;
      }
      case 'single2': {
        const ci = st.coverage.index(gid);
        if (ci === -1) return null;
        addValue(pos[i]!, st.values[ci]!);
        return i + 1;
      }
      case 'pair1':
      case 'pair2': {
        const ci = st.coverage.index(gid);
        if (ci === -1) return null;
        const j = nextForPair(items, i, skip);
        if (j === -1) return null;
        let values: [ValueRecord, ValueRecord] | undefined;
        if (st.kind === 'pair1') {
          values = st.pairSets[ci]?.get(items[j]!.gid);
        } else {
          const c1 = st.classDef1.classOf(gid);
          const c2 = st.classDef2.classOf(items[j]!.gid);
          values = st.values[c1]?.[c2];
        }
        if (!values) return null;
        addValue(pos[i]!, values[0]);
        addValue(pos[j]!, values[1]);
        return st.hasValue2 ? j + 1 : j;
      }
      case 'cursive': {
        const ci = st.coverage.index(gid);
        if (ci === -1) return null;
        const entry = st.entryExit[ci]?.entry;
        if (!entry) return null;
        const j = prevNonSkipped(items, i - 1, skip);
        if (j === -1) return null;
        const cj = st.coverage.index(items[j]!.gid);
        if (cj === -1) return null;
        const exit = st.entryExit[cj]?.exit;
        if (!exit) return null;

        // Horizontal RTL major-axis alignment (HarfBuzz CursivePosFormat1, RTL branch).
        const d = exit.x + pos[j]!.xOffset;
        pos[j]!.xAdvance -= d;
        pos[j]!.xOffset -= d;
        pos[i]!.xAdvance = entry.x + pos[i]!.xOffset;

        // Minor-axis (y) attachment: the lookup's RIGHT_TO_LEFT flag picks the child.
        let child = j;
        let parent = i;
        let yOffset = entry.y - exit.y;
        if (!(lookup.flag & LOOKUP_FLAG_RIGHT_TO_LEFT)) {
          child = i;
          parent = j;
          yOffset = -yOffset;
        }
        reverseCursiveMinorOffset(pos, child, parent);
        pos[child]!.attachType = ATTACH_CURSIVE;
        pos[child]!.attachChain = parent - child;
        pos[child]!.yOffset = yOffset;
        return i + 1;
      }
      case 'markBase': {
        const mi = st.markCoverage.index(gid);
        if (mi === -1) return null;
        // The base search always ignores marks, regardless of the lookup flag.
        const baseSkip: SkipFn = (g) => this.gdef.glyphClass(g) === GLYPH_CLASS_MARK;
        const j = prevNonSkipped(items, i - 1, baseSkip);
        if (j === -1) return null;
        const bi = st.baseCoverage.index(items[j]!.gid);
        if (bi === -1) return null;
        const mark = st.marks[mi]!;
        const baseAnchor = st.bases[bi]?.[mark.markClass];
        if (!baseAnchor) return null;
        pos[i]!.xOffset = baseAnchor.x - mark.anchor.x;
        pos[i]!.yOffset = baseAnchor.y - mark.anchor.y + resolveCrossOffset(pos, j);
        pos[i]!.attachType = ATTACH_MARK;
        pos[i]!.attachChain = j - i;
        return i + 1;
      }
      case 'markMark': {
        const mi = st.mark1Coverage.index(gid);
        if (mi === -1) return null;
        const j = prevNonSkipped(items, i - 1, skip);
        if (j === -1) return null;
        if (this.gdef.glyphClass(items[j]!.gid) !== GLYPH_CLASS_MARK) return null;
        const m2 = st.mark2Coverage.index(items[j]!.gid);
        if (m2 === -1) return null;
        const mark = st.mark1s[mi]!;
        const mark2Anchor = st.mark2s[m2]?.[mark.markClass];
        if (!mark2Anchor) return null;
        pos[i]!.xOffset = mark2Anchor.x - mark.anchor.x;
        pos[i]!.yOffset = mark2Anchor.y - mark.anchor.y + resolveCrossOffset(pos, j);
        pos[i]!.attachType = ATTACH_MARK;
        pos[i]!.attachChain = j - i;
        return i + 1;
      }
      case 'chain1': {
        const ci = st.coverage.index(gid);
        if (ci === -1) return null;
        const rules = st.ruleSets[ci];
        if (!rules) return null;
        for (const rule of rules) {
          const spec: ChainSpec = {
            inputLen: rule.input.length + 1,
            matchInput: (g, idx) => g === rule.input[idx - 1],
            backtrackLen: rule.backtrack.length,
            matchBacktrack: (g, idx) => g === rule.backtrack[idx],
            lookaheadLen: rule.lookahead.length,
            matchLookahead: (g, idx) => g === rule.lookahead[idx],
          };
          const match = matchChainAt(items, i, skip, spec);
          if (match) {
            this.applyNested(rule.records, match.positions, items, pos);
            return match.end;
          }
        }
        return null;
      }
      case 'chain2': {
        if (st.coverage.index(gid) === -1) return null;
        const rules = st.ruleSets[st.inputClasses.classOf(gid)];
        if (!rules) return null;
        for (const rule of rules) {
          const spec: ChainSpec = {
            inputLen: rule.input.length + 1,
            matchInput: (g, idx) => st.inputClasses.classOf(g) === rule.input[idx - 1],
            backtrackLen: rule.backtrack.length,
            matchBacktrack: (g, idx) => st.backtrackClasses.classOf(g) === rule.backtrack[idx],
            lookaheadLen: rule.lookahead.length,
            matchLookahead: (g, idx) => st.lookaheadClasses.classOf(g) === rule.lookahead[idx],
          };
          const match = matchChainAt(items, i, skip, spec);
          if (match) {
            this.applyNested(rule.records, match.positions, items, pos);
            return match.end;
          }
        }
        return null;
      }
      case 'chain3': {
        if (st.input.length === 0 || st.input[0]!.index(gid) === -1) return null;
        const spec: ChainSpec = {
          inputLen: st.input.length,
          matchInput: (g, idx) => st.input[idx]!.index(g) !== -1,
          backtrackLen: st.backtrack.length,
          matchBacktrack: (g, idx) => st.backtrack[idx]!.index(g) !== -1,
          lookaheadLen: st.lookahead.length,
          matchLookahead: (g, idx) => st.lookahead[idx]!.index(g) !== -1,
        };
        const match = matchChainAt(items, i, skip, spec);
        if (match) {
          this.applyNested(st.records, match.positions, items, pos);
          return match.end;
        }
        return null;
      }
    }
  }

  private applyNested(
    records: SeqLookupRecord[],
    positions: number[],
    items: GlyphItem[],
    pos: GlyphPos[],
  ): void {
    for (const record of records) {
      const p = positions[record.sequenceIndex];
      if (p === undefined) continue;
      const nested = this.gpos.lookups[record.lookupIndex];
      if (!nested) continue;
      if (nested.type !== 1) {
        throw new Error(`nested GPOS lookup ${record.lookupIndex} has type ${nested.type}; only singles supported`);
      }
      const gid = items[p]!.gid;
      for (const st of nested.subtables) {
        if (st.kind === 'single1') {
          const ci = st.coverage.index(gid);
          if (ci !== -1) {
            addValue(pos[p]!, st.value);
            break;
          }
        } else if (st.kind === 'single2') {
          const ci = st.coverage.index(gid);
          if (ci !== -1) {
            addValue(pos[p]!, st.values[ci]!);
            break;
          }
        }
      }
    }
  }

  /** Arabic zeroes GDEF-mark advances late — after GPOS, before propagation. */
  private zeroMarkAdvances(items: GlyphItem[], pos: GlyphPos[]): void {
    for (let i = 0; i < items.length; i++) {
      if (this.gdef.glyphClass(items[i]!.gid) === GLYPH_CLASS_MARK) {
        pos[i]!.xAdvance = 0;
        pos[i]!.yAdvance = 0;
      }
    }
  }
}

function addValue(p: GlyphPos, v: ValueRecord): void {
  p.xOffset += v.xPlacement;
  p.yOffset += v.yPlacement;
  p.xAdvance += v.xAdvance;
  p.yAdvance += v.yAdvance;
}

/** Pair positioning pairs the glyph with the next non-skipped glyph. */
function nextForPair(items: GlyphItem[], i: number, skip: SkipFn): number {
  for (let j = i + 1; j < items.length; j++) {
    if (!skip(items[j]!.gid)) return j;
  }
  return -1;
}

/**
 * HarfBuzz resolve_cross_offset (MarkArray.hh): at mark-attach time the mark absorbs
 * the base's current minor-axis offset plus the sum along its cursive chain. Value
 * records applied to the base by later lookups intentionally do not reach the mark.
 */
function resolveCrossOffset(pos: GlyphPos[], glyphPos: number): number {
  let offset = pos[glyphPos]!.yOffset;
  while (pos[glyphPos]!.attachType === ATTACH_CURSIVE) {
    const chain = pos[glyphPos]!.attachChain;
    if (!chain) break;
    const parent = glyphPos + chain;
    if (parent < 0 || parent >= pos.length) break;
    glyphPos = parent;
    offset += pos[glyphPos]!.yOffset;
  }
  return offset;
}

/** HarfBuzz reverse_cursive_minor_offset: re-root an existing cursive chain. */
function reverseCursiveMinorOffset(pos: GlyphPos[], i: number, newParent: number): void {
  const chain = pos[i]!.attachChain;
  const type = pos[i]!.attachType;
  if (!chain || type !== ATTACH_CURSIVE) return;
  pos[i]!.attachChain = 0;
  const j = i + chain;
  if (j === newParent) return;
  reverseCursiveMinorOffset(pos, j, newParent);
  pos[j]!.yOffset = -pos[i]!.yOffset;
  pos[j]!.attachChain = -chain;
  pos[j]!.attachType = type;
}

/** HarfBuzz propagate_attachment_offsets for backward (RTL) direction. */
export function propagateAttachments(pos: GlyphPos[]): void {
  const propagate = (i: number): void => {
    const chain = pos[i]!.attachChain;
    const type = pos[i]!.attachType;
    if (!chain) return;
    pos[i]!.attachChain = 0;
    const j = i + chain;
    if (j < 0 || j >= pos.length) return;
    if (pos[j]!.attachChain) propagate(j);
    if (type === ATTACH_CURSIVE) {
      // Horizontal text: cursive chains carry the minor axis (y) only.
      pos[i]!.yOffset += pos[j]!.yOffset;
    } else {
      // Horizontal text: marks inherit the parent's x placement only, plus the
      // advance run between parent and mark (backward direction: j+1..i).
      pos[i]!.xOffset += pos[j]!.xOffset;
      if (j < i) {
        for (let k = j + 1; k <= i; k++) {
          pos[i]!.xOffset += pos[k]!.xAdvance;
          pos[i]!.yOffset += pos[k]!.yAdvance;
        }
      } else {
        for (let k = i + 1; k <= j; k++) {
          pos[i]!.xOffset -= pos[k]!.xAdvance;
          pos[i]!.yOffset -= pos[k]!.yAdvance;
        }
      }
    }
  };
  for (let i = 0; i < pos.length; i++) propagate(i);
}
