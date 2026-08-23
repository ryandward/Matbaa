import { activeStart } from './fst';
import { isTerminator, joiningOf } from './joining';

export type CommitReason = 'space' | 'enter' | 'terminator';

/**
 * The IME's token-stream state. Commitment is derived, not stored: the active
 * buffer is the maximal trailing run of tokens that later keystrokes can still
 * reshape, so backspacing across a boundary naturally reopens the previous word.
 */
export class EditorState {
  readonly tokens: string[] = [];
  onCommit: ((reason: CommitReason) => void) | null = null;
  onChange: (() => void) | null = null;

  get bufferStart(): number {
    return activeStart(this.tokens);
  }

  get bufferTokens(): string[] {
    return this.tokens.slice(this.bufferStart);
  }

  get isCommitted(): boolean {
    return this.bufferStart === this.tokens.length;
  }

  type(ch: string): void {
    const hadBuffer = !this.isCommitted;
    this.tokens.push(ch);
    if (isTerminator(ch)) {
      const isLetter = joiningOf(ch).connectsRight;
      const reason: CommitReason = ch === '\n' ? 'enter' : isLetter || ch === 'ء' ? 'terminator' : 'space';
      if (hadBuffer || reason === 'terminator') this.onCommit?.(reason);
    }
    this.onChange?.();
  }

  backspace(): void {
    if (this.tokens.length === 0) return;
    this.tokens.pop();
    this.onChange?.();
  }

  clear(): void {
    this.tokens.length = 0;
    this.onChange?.();
  }
}
