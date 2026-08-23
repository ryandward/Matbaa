import type { GlyphItem } from './buffer';

export type SkipFn = (gid: number) => boolean;

export function nextNonSkipped(items: GlyphItem[], from: number, skip: SkipFn): number {
  for (let i = from; i < items.length; i++) {
    if (!skip(items[i]!.gid)) return i;
  }
  return -1;
}

export function prevNonSkipped(items: GlyphItem[], from: number, skip: SkipFn): number {
  for (let i = from; i >= 0; i--) {
    if (!skip(items[i]!.gid)) return i;
  }
  return -1;
}

export interface ChainSpec {
  inputLen: number;
  /** idx is 1-based: element 0 is the already-matched first input glyph. */
  matchInput(gid: number, idx: number): boolean;
  backtrackLen: number;
  /** idx 0 = closest preceding glyph. */
  matchBacktrack(gid: number, idx: number): boolean;
  lookaheadLen: number;
  /** idx 0 = closest following glyph after the input run. */
  matchLookahead(gid: number, idx: number): boolean;
}

export interface ChainMatchResult {
  /** Buffer indices of the matched input glyphs (length inputLen). */
  positions: number[];
  /** Buffer index just past the last matched input glyph. */
  end: number;
}

/** Match a chained-context rule whose first input glyph already matched at `p`. */
export function matchChainAt(
  items: GlyphItem[],
  p: number,
  skip: SkipFn,
  spec: ChainSpec,
): ChainMatchResult | null {
  const positions = [p];
  let cursor = p;
  for (let k = 1; k < spec.inputLen; k++) {
    cursor = nextNonSkipped(items, cursor + 1, skip);
    if (cursor === -1 || !spec.matchInput(items[cursor]!.gid, k)) return null;
    positions.push(cursor);
  }
  let ahead = positions[positions.length - 1]!;
  for (let k = 0; k < spec.lookaheadLen; k++) {
    ahead = nextNonSkipped(items, ahead + 1, skip);
    if (ahead === -1 || !spec.matchLookahead(items[ahead]!.gid, k)) return null;
  }
  let back = p;
  for (let k = 0; k < spec.backtrackLen; k++) {
    back = prevNonSkipped(items, back - 1, skip);
    if (back === -1 || !spec.matchBacktrack(items[back]!.gid, k)) return null;
  }
  return { positions, end: positions[positions.length - 1]! + 1 };
}
