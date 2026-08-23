import { isTerminator, joiningOf } from './joining';

export type Form = 'isol' | 'init' | 'medi' | 'fina';

export interface ResolvedToken {
  readonly ch: string;
  readonly form: Form;
  readonly joinsPrev: boolean;
  readonly joinsNext: boolean;
  /** True when the lazy override held this token open past its natural closed form. */
  readonly lazyOpen: boolean;
}

/**
 * The lazy-evaluated transducer. Connection links are evaluated dynamically from the
 * directional metadata; while `isCommitted` is false the terminal token refuses to close
 * its left link — it is treated as still-connecting, which forces the open (init/medi)
 * glyph form instead of the closed (isol/fina) one. Terminator tails have no left
 * connection to hold open, so they resolve closed regardless.
 */
export function resolveBuffer(tokens: readonly string[], isCommitted: boolean): ResolvedToken[] {
  return tokens.map((ch, i) => {
    const meta = joiningOf(ch);
    const prev = i > 0 ? joiningOf(tokens[i - 1]!) : undefined;
    const next = i < tokens.length - 1 ? joiningOf(tokens[i + 1]!) : undefined;

    const joinsPrev = !!prev && prev.connectsLeft && meta.connectsRight;
    let joinsNext = !!next && meta.connectsLeft && next.connectsRight;
    let lazyOpen = false;

    if (!isCommitted && i === tokens.length - 1 && meta.connectsLeft && !joinsNext) {
      joinsNext = true;
      lazyOpen = true;
    }

    const form: Form = joinsPrev ? (joinsNext ? 'medi' : 'fina') : joinsNext ? 'init' : 'isol';
    return { ch, form, joinsPrev, joinsNext, lazyOpen };
  });
}

/**
 * Index where the still-mutable tail of the token stream begins. A token that can never
 * host a left connection (terminator letter, space, anything non-joining) seals itself
 * and everything before it — no later keystroke can alter those resolved forms.
 */
export function activeStart(tokens: readonly string[]): number {
  for (let i = tokens.length - 1; i >= 0; i--) {
    if (isTerminator(tokens[i]!)) return i + 1;
  }
  return 0;
}
