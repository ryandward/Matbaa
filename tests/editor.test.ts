import { describe, expect, test } from 'vitest';
import { EditorState } from '../src/ime/editor';

describe('EditorState', () => {
  test('typing dual-joining letters keeps the buffer open', () => {
    const ed = new EditorState();
    ed.type('ب');
    ed.type('ي');
    expect(ed.tokens.join('')).toBe('بي');
    expect(ed.isCommitted).toBe(false);
    expect(ed.bufferTokens.join('')).toBe('بي');
  });

  test('a terminator letter auto-commits the buffer', () => {
    const ed = new EditorState();
    const events: string[] = [];
    ed.onCommit = (reason) => events.push(reason);
    ed.type('ب');
    ed.type('د');
    expect(ed.isCommitted).toBe(true);
    expect(ed.bufferTokens).toEqual([]);
    expect(events).toEqual(['terminator']);
  });

  test('space commits and separates words', () => {
    const ed = new EditorState();
    const events: string[] = [];
    ed.onCommit = (reason) => events.push(reason);
    ed.type('ب');
    ed.type('ي');
    ed.type(' ');
    expect(ed.isCommitted).toBe(true);
    expect(ed.tokens.join('')).toBe('بي ');
    expect(events).toEqual(['space']);
  });

  test('space on an empty buffer emits no commit event', () => {
    const ed = new EditorState();
    const events: string[] = [];
    ed.onCommit = (reason) => events.push(reason);
    ed.type(' ');
    expect(events).toEqual([]);
  });

  test('backspace reopens the previous word tail', () => {
    const ed = new EditorState();
    ed.type('ب');
    ed.type('ي');
    ed.type(' ');
    ed.backspace();
    expect(ed.tokens.join('')).toBe('بي');
    expect(ed.isCommitted).toBe(false);
    expect(ed.bufferTokens.join('')).toBe('بي');
  });

  test('backspace on empty is a no-op', () => {
    const ed = new EditorState();
    ed.backspace();
    expect(ed.tokens).toEqual([]);
  });

  test('enter commits and starts a new line', () => {
    const ed = new EditorState();
    const events: string[] = [];
    ed.onCommit = (reason) => events.push(reason);
    ed.type('ب');
    ed.type('\n');
    expect(ed.tokens.join('')).toBe('ب\n');
    expect(events).toEqual(['enter']);
  });
});
