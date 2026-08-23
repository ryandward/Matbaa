import { describe, expect, test } from 'vitest';
import { flowWords, splitParagraphs } from '../src/render/layout';

describe('splitParagraphs', () => {
  test('splits words and records each word start index in the token stream', () => {
    expect(splitParagraphs([...'بي ت'])).toEqual([
      [
        { letters: ['ب', 'ي'], start: 0 },
        { letters: ['ت'], start: 3 },
      ],
    ]);
  });

  test('double separators keep start indices aligned', () => {
    expect(splitParagraphs([...'بي  ت'])).toEqual([
      [
        { letters: ['ب', 'ي'], start: 0 },
        { letters: ['ت'], start: 4 },
      ],
    ]);
  });

  test('newlines open new paragraphs', () => {
    expect(splitParagraphs([...'ب\nت'])).toEqual([
      [{ letters: ['ب'], start: 0 }],
      [{ letters: ['ت'], start: 2 }],
    ]);
  });

  test('empty stream yields one empty paragraph', () => {
    expect(splitParagraphs([])).toEqual([[]]);
  });
});

describe('flowWords', () => {
  test('words accumulate right-to-left on one line', () => {
    const flow = flowWords([100, 50, 80], 20, 1000);
    expect(flow).toEqual([
      { line: 0, xRight: 0 },
      { line: 0, xRight: 120 },
      { line: 0, xRight: 190 },
    ]);
  });

  test('wraps when a word would cross the line width', () => {
    const flow = flowWords([300, 300, 300], 20, 700);
    expect(flow).toEqual([
      { line: 0, xRight: 0 },
      { line: 0, xRight: 320 },
      { line: 1, xRight: 0 },
    ]);
  });

  test('an overlong word still occupies its own line', () => {
    const flow = flowWords([900, 100], 20, 700);
    expect(flow).toEqual([
      { line: 0, xRight: 0 },
      { line: 1, xRight: 0 },
    ]);
  });

  test('empty input flows to nothing', () => {
    expect(flowWords([], 20, 700)).toEqual([]);
  });
});
