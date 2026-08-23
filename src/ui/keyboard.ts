import type { EditorState } from '../ime/editor';
import { isSupportedChar } from '../ime/joining';

/** Standard Arabic 101 layout, QWERTY position → letter. */
const QWERTY_MAP: Record<string, string> = {
  q: 'ض', w: 'ص', e: 'ث', r: 'ق', t: 'ف', y: 'غ', u: 'ع', i: 'ه', o: 'خ', p: 'ح',
  '[': 'ج', ']': 'د',
  a: 'ش', s: 'س', d: 'ي', f: 'ب', g: 'ل', h: 'ا', j: 'ت', k: 'ن', l: 'م',
  ';': 'ك', "'": 'ط',
  z: 'ئ', x: 'ء', c: 'ؤ', v: 'ر', b: 'لا', n: 'ى', m: 'ة',
  ',': 'و', '.': 'ز', '/': 'ظ', '`': 'ذ',
  H: 'أ', Y: 'إ', N: 'آ', T: 'لإ', G: 'لأ', B: 'لآ',
};

export function attachPhysicalKeyboard(editor: EditorState): void {
  window.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const target = e.target as HTMLElement | null;
    if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;

    if (e.key === 'Backspace') {
      editor.backspace();
      e.preventDefault();
      return;
    }
    if (e.key === 'Enter') {
      editor.type('\n');
      e.preventDefault();
      return;
    }
    if (e.key === ' ') {
      editor.type(' ');
      e.preventDefault();
      return;
    }
    // Admit only characters the joining table knows — harakat, digits, and bidi
    // controls from a real Arabic layout would otherwise corrupt the FST.
    const mapped = isSupportedChar(e.key) ? e.key : QWERTY_MAP[e.key];
    if (mapped) {
      for (const ch of mapped) editor.type(ch);
      e.preventDefault();
    }
  });
}

/** Rows mirror the physical mapping so on-screen and QWERTY agree. */
const SCREEN_ROWS: string[][] = [
  ['ض', 'ص', 'ث', 'ق', 'ف', 'غ', 'ع', 'ه', 'خ', 'ح', 'ج', 'د'],
  ['ش', 'س', 'ي', 'ب', 'ل', 'ا', 'ت', 'ن', 'م', 'ك', 'ط'],
  ['ئ', 'ء', 'ؤ', 'ر', 'لا', 'ى', 'ة', 'و', 'ز', 'ظ', 'ذ'],
  ['أ', 'إ', 'آ'],
];

export function buildScreenKeyboard(root: HTMLElement, editor: EditorState): void {
  for (const row of SCREEN_ROWS) {
    const rowEl = document.createElement('div');
    rowEl.className = 'kb-row';
    for (const key of row) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'kb-key';
      btn.textContent = key;
      btn.addEventListener('click', () => {
        for (const ch of key) editor.type(ch);
      });
      rowEl.appendChild(btn);
    }
    root.appendChild(rowEl);
  }

  const controls = document.createElement('div');
  controls.className = 'kb-row kb-controls';
  const make = (label: string, cls: string, fn: () => void) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `kb-key ${cls}`;
    btn.textContent = label;
    btn.addEventListener('click', fn);
    controls.appendChild(btn);
  };
  make('⌫ backspace', 'kb-wide', () => editor.backspace());
  make('space · commit', 'kb-space', () => editor.type(' '));
  make('⏎ enter', 'kb-wide', () => editor.type('\n'));
  make('clear', 'kb-wide kb-danger', () => editor.clear());
  root.appendChild(controls);
}
