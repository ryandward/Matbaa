import './style.css';
import { loadRuqaa } from './font/loader';
import { EditorState } from './ime/editor';
import { PressRenderer } from './render/canvas';
import { RISE_BUDGET } from './render/metrics';
import { DebugPanel } from './ui/debug';
import { attachPhysicalKeyboard, buildScreenKeyboard } from './ui/keyboard';

async function main(): Promise<void> {
  const status = document.getElementById('status')!;
  try {
    const { shaper } = await loadRuqaa();
    status.remove();

    const editor = new EditorState();
    const textarea = document.getElementById('eager-pane') as HTMLTextAreaElement;
    // Both presses share one derived line-advance rule: em span × (1 + RISE_BUDGET),
    // measured from the font (see src/render/metrics.ts). No hand-written line-height.
    const f = shaper.font;
    textarea.style.lineHeight = String(
      ((f.ascender - f.descender) / f.unitsPerEm) * (1 + RISE_BUDGET),
    );
    const canvas = document.getElementById('lazy-pane') as HTMLCanvasElement;
    const debugRoot = document.getElementById('debug')!;
    const keyboardRoot = document.getElementById('keyboard')!;

    const renderer = new PressRenderer(canvas, shaper, () => ({
      tokens: editor.tokens,
      bufferStart: editor.bufferStart,
    }));
    const debug = new DebugPanel(debugRoot, editor, shaper);

    editor.onChange = () => {
      textarea.value = editor.tokens.join('');
      debug.render();
    };
    editor.onCommit = (reason) => {
      debug.noteEvent(
        reason === 'terminator'
          ? 'intrinsic terminator — the letter cannot connect leftward, segment cast'
          : reason === 'space'
            ? 'space — word committed, settled onto the baseline'
            : 'enter — word committed, new line',
      );
      renderer.noteCommit(reason);
    };

    attachPhysicalKeyboard(editor);
    buildScreenKeyboard(keyboardRoot, editor);
    renderer.start();
    debug.render();
  } catch (err) {
    status.textContent = `The press could not start: ${err instanceof Error ? err.message : String(err)}`;
    status.classList.add('error');
    throw err;
  }
}

void main();
