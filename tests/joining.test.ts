import { describe, expect, test } from 'vitest';
import { ARABIC_LETTERS, EXTENDED_LETTERS, isSupportedChar, isTerminator, joiningOf } from '../src/ime/joining';

describe('joiningOf', () => {
  test('dual-joining letters connect on both sides', () => {
    for (const ch of 'بتثجحخسشصضطظعغفقكلمنهيئى') {
      expect(joiningOf(ch), `letter ${ch}`).toEqual({ connectsRight: true, connectsLeft: true });
    }
  });

  test('right-joining letters connect only to the preceding letter', () => {
    for (const ch of 'اأإآدذرزوؤة') {
      expect(joiningOf(ch), `letter ${ch}`).toEqual({ connectsRight: true, connectsLeft: false });
    }
  });

  test('hamza is non-joining', () => {
    expect(joiningOf('ء')).toEqual({ connectsRight: false, connectsLeft: false });
  });

  test('tatweel is join-causing on both sides', () => {
    expect(joiningOf('ـ')).toEqual({ connectsRight: true, connectsLeft: true });
  });

  test('Persian letters in the font follow their Unicode joining types', () => {
    for (const ch of 'پچگکی') {
      expect(joiningOf(ch), `letter ${ch}`).toEqual({ connectsRight: true, connectsLeft: true });
    }
    expect(joiningOf('ژ')).toEqual({ connectsRight: true, connectsLeft: false });
  });

  test('space and unknown characters are non-joining', () => {
    expect(joiningOf(' ')).toEqual({ connectsRight: false, connectsLeft: false });
    expect(joiningOf('x')).toEqual({ connectsRight: false, connectsLeft: false });
  });
});

describe('isTerminator', () => {
  test('non-left-connecting letters intrinsically terminate the buffer', () => {
    for (const ch of 'دذرزواأإآؤةء ') expect(isTerminator(ch), `char ${ch}`).toBe(true);
  });

  test('dual-joining letters do not terminate', () => {
    for (const ch of 'بسليمئى') expect(isTerminator(ch), `char ${ch}`).toBe(false);
  });
});

describe('isSupportedChar', () => {
  test('accepts exactly the characters the joining table knows', () => {
    for (const ch of ARABIC_LETTERS + EXTENDED_LETTERS) expect(isSupportedChar(ch), ch).toBe(true);
  });

  test('rejects harakat, digits, ALM, and anything outside the table', () => {
    for (const ch of ['َ', 'ُ', 'ِ', 'ّ', '٥', '؟', '؜', 'x', ' ']) {
      expect(isSupportedChar(ch), `U+${ch.codePointAt(0)!.toString(16)}`).toBe(false);
    }
  });
});

describe('ARABIC_LETTERS', () => {
  test('every supported letter has explicit metadata', () => {
    expect(ARABIC_LETTERS.length).toBeGreaterThanOrEqual(36);
    for (const ch of ARABIC_LETTERS) {
      const meta = joiningOf(ch);
      const isExplicit = meta.connectsRight || meta.connectsLeft || ch === 'ء';
      expect(isExplicit, `letter ${ch} must not fall through to the unknown default`).toBe(true);
    }
  });
});
