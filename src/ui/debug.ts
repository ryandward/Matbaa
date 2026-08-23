import type { EditorState } from '../ime/editor';
import { resolveBuffer } from '../ime/fst';
import { joiningOf } from '../ime/joining';
import type { RuqaaShaper } from '../otl/shaper';

const LETTER_NAMES: Record<string, string> = {
  ا: 'alef', ب: 'beh', ت: 'teh', ث: 'theh', ج: 'jeem', ح: 'hah', خ: 'khah',
  د: 'dal', ذ: 'thal', ر: 'reh', ز: 'zain', س: 'seen', ش: 'sheen', ص: 'sad',
  ض: 'dad', ط: 'tah', ظ: 'zah', ع: 'ain', غ: 'ghain', ف: 'feh', ق: 'qaf',
  ك: 'kaf', ل: 'lam', م: 'meem', ن: 'noon', ه: 'heh', و: 'waw', ي: 'yeh',
  ء: 'hamza', أ: 'alef+hamza', إ: 'alef+hamza-below', آ: 'alef madda',
  ؤ: 'waw+hamza', ئ: 'yeh+hamza', ة: 'teh marbuta', ى: 'alef maksura',
  ـ: 'tatweel', پ: 'peh', چ: 'tcheh', ژ: 'jeh', گ: 'gaf', ک: 'keheh', ی: 'farsi yeh',
};

export class DebugPanel {
  private lastEvent = '—';

  constructor(
    private readonly root: HTMLElement,
    private readonly editor: EditorState,
    private readonly shaper: RuqaaShaper,
  ) {}

  noteEvent(text: string): void {
    this.lastEvent = text;
  }

  render(): void {
    const buffer = this.editor.bufferTokens;
    const committed = this.editor.isCommitted;
    const resolved = resolveBuffer(buffer, committed);
    const shaped = buffer.length
      ? this.shaper.shape(buffer.join(''), resolved.map((t) => t.form))
      : [];

    const rows = resolved
      .map((t) => {
        const meta = joiningOf(t.ch);
        const links = `${meta.connectsRight ? '⟵' : '·'}${meta.connectsLeft ? '⟶' : '·'}`;
        const formClass = t.lazyOpen ? 'form lazy' : 'form';
        const lazyBadge = t.lazyOpen ? ' <span class="badge molten">held open</span>' : '';
        return `<tr>
          <td class="glyph" lang="ar">${t.ch}</td>
          <td class="name">${LETTER_NAMES[t.ch] ?? '—'}</td>
          <td class="links" title="connectsRight / connectsLeft">${links}</td>
          <td class="${formClass}">${t.form}${lazyBadge}</td>
        </tr>`;
      })
      .join('');

    const gids = shaped.map((g) => g.gid).join(' · ');
    const stateBadge = committed
      ? '<span class="badge cooled">committed</span>'
      : '<span class="badge molten">molten</span>';

    this.root.innerHTML = `
      <div class="dbg-head">
        <span class="dbg-title">composition buffer</span>
        ${stateBadge}
      </div>
      <table class="dbg-table">
        <thead><tr><th>letter</th><th>name</th><th>joins</th><th>fst form</th></tr></thead>
        <tbody>${rows || '<tr><td colspan="4" class="dbg-empty">buffer empty — everything is committed</td></tr>'}</tbody>
      </table>
      <dl class="dbg-facts">
        <div><dt>isCommitted</dt><dd class="${committed ? 'ok' : 'hot'}">${committed}</dd></div>
        <div><dt>buffer glyphs</dt><dd>${gids || '—'}</dd></div>
        <div><dt>last event</dt><dd>${this.lastEvent}</dd></div>
        <div><dt>commits on</dt><dd>space · enter · <span lang="ar">ا د ذ ر ز و ة أ إ آ ؤ ء</span></dd></div>
      </dl>`;
  }
}
