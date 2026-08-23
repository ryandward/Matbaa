import { describe, expect, test } from 'vitest';
import { activeStart, resolveBuffer } from '../src/ime/fst';

const forms = (tokens: string, committed: boolean) =>
  resolveBuffer([...tokens], committed).map((t) => t.form);

describe('resolveBuffer, committed (standard eager shaping)', () => {
  test('بيت resolves init-medi-fina', () => {
    expect(forms('بيت', true)).toEqual(['init', 'medi', 'fina']);
  });

  test('single letter resolves isolated', () => {
    expect(forms('ب', true)).toEqual(['isol']);
  });

  test('word broken by a terminator: مدرسة', () => {
    // م joins د; د cannot join ر; ر cannot join س; س joins ة
    expect(forms('مدرسة', true)).toEqual(['init', 'fina', 'isol', 'init', 'fina']);
  });

  test('hamza never joins: شيء', () => {
    expect(forms('شيء', true)).toEqual(['init', 'fina', 'isol']);
  });
});

describe('resolveBuffer, uncommitted (THE CORE TRICK)', () => {
  test('tail refuses to close: بيت stays expectant as init-medi-medi', () => {
    const resolved = resolveBuffer([...'بيت'], false);
    expect(resolved.map((t) => t.form)).toEqual(['init', 'medi', 'medi']);
    expect(resolved[2]!.lazyOpen).toBe(true);
  });

  test('a lone letter stays open in initial form', () => {
    const resolved = resolveBuffer([...'ب'], false);
    expect(resolved[0]!.form).toBe('init');
    expect(resolved[0]!.lazyOpen).toBe(true);
  });

  test('a terminator tail cannot be held open: بد resolves closed', () => {
    const resolved = resolveBuffer([...'بد'], false);
    expect(resolved.map((t) => t.form)).toEqual(['init', 'fina']);
    expect(resolved[1]!.lazyOpen).toBe(false);
  });

  test('non-tail tokens are unaffected by laziness', () => {
    const committed = resolveBuffer([...'بيت'], true);
    const lazy = resolveBuffer([...'بيت'], false);
    expect(lazy.slice(0, 2)).toEqual(committed.slice(0, 2));
  });

  test('empty buffer resolves to nothing', () => {
    expect(resolveBuffer([], false)).toEqual([]);
  });
});

describe('activeStart segmentation', () => {
  test('all-dual word stays fully active', () => {
    expect(activeStart([...'بيت'])).toBe(0);
  });

  test('terminator letter seals everything through itself', () => {
    expect(activeStart([...'بد'])).toBe(2);
    expect(activeStart([...'بدع'])).toBe(2);
    expect(activeStart([...'مدرسة'])).toBe(5);
  });

  test('space seals the buffer', () => {
    expect(activeStart([...'بيت '])).toBe(4);
    expect(activeStart([...'بيت ست'])).toBe(4);
  });

  test('empty token list has active start 0', () => {
    expect(activeStart([])).toBe(0);
  });
});
