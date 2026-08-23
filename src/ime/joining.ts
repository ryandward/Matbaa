/**
 * Compact directional joining metadata — two booleans per character instead of a
 * combinatorial form matrix. Values follow Unicode ArabicShaping.txt joining types:
 * D (dual) → both flags, R (right-joining) → connectsRight only, U → neither.
 *
 * "Right"/"left" are visual RTL sides: a letter joins the *previous* letter via its
 * right side and the *next* letter via its left side.
 */
export interface JoiningMeta {
  readonly connectsRight: boolean;
  readonly connectsLeft: boolean;
}

const DUAL: JoiningMeta = { connectsRight: true, connectsLeft: true };
const RIGHT: JoiningMeta = { connectsRight: true, connectsLeft: false };
const NONE: JoiningMeta = { connectsRight: false, connectsLeft: false };

const DUAL_LETTERS = 'بتثجحخسشصضطظعغفقكلمنهيئى' + 'ـپچگکی';
const RIGHT_LETTERS = 'اآأإؤدذرزوة' + 'ژ';
const NONE_LETTERS = 'ء';

const TABLE = new Map<string, JoiningMeta>();
for (const ch of DUAL_LETTERS) TABLE.set(ch, DUAL);
for (const ch of RIGHT_LETTERS) TABLE.set(ch, RIGHT);
for (const ch of NONE_LETTERS) TABLE.set(ch, NONE);

export const ARABIC_LETTERS = 'ابتثجحخدذرزسشصضطظعغفقكلمنهويءأإآؤئةى';

/** Extra characters the font covers and the engine shapes correctly: tatweel + Persian. */
export const EXTENDED_LETTERS = 'ـپچژگکی';

/** True when the joining table knows the character — the input layer's admission test. */
export function isSupportedChar(ch: string): boolean {
  return TABLE.has(ch);
}

export function joiningOf(ch: string): JoiningMeta {
  return TABLE.get(ch) ?? NONE;
}

/** A character that can never host a left-side connection seals the word segment. */
export function isTerminator(ch: string): boolean {
  return !joiningOf(ch).connectsLeft;
}
