export interface WordSpan {
  letters: string[];
  /** Global index of the word's first token in the editor stream. */
  start: number;
}

/** Token stream → paragraphs → words, each word keeping its global start index. */
export function splitParagraphs(tokens: readonly string[]): WordSpan[][] {
  const paragraphs: WordSpan[][] = [[]];
  let word: WordSpan | null = null;
  const flush = () => {
    if (word) {
      paragraphs[paragraphs.length - 1]!.push(word);
      word = null;
    }
  };
  tokens.forEach((t, i) => {
    if (t === ' ') flush();
    else if (t === '\n') {
      flush();
      paragraphs.push([]);
    } else {
      word ??= { letters: [], start: i };
      word.letters.push(t);
    }
  });
  flush();
  return paragraphs;
}

export interface WordFlow {
  line: number;
  /** Distance of the word's right edge from the line's right margin. */
  xRight: number;
}

/** Flow word widths right-to-left with wrapping. Pure layout math. */
export function flowWords(widths: number[], spaceWidth: number, maxLineWidth: number): WordFlow[] {
  const out: WordFlow[] = [];
  let line = 0;
  let x = 0;
  for (const width of widths) {
    if (x > 0 && x + width > maxLineWidth) {
      line++;
      x = 0;
    }
    out.push({ line, xRight: x });
    x += width + spaceWidth;
  }
  return out;
}
