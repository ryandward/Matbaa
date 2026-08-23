import { resolveBuffer } from '../ime/fst';
import type { RuqaaShaper, ShapedGlyph } from '../otl/shaper';
import { flowWords, splitParagraphs } from './layout';

const INK = { r: 0xea, g: 0xe1, b: 0xce };
const AMBER = { r: 0xe5, g: 0xa9, b: 0x4f };
const GUIDE = 'rgba(234, 225, 206, 0.07)';
const ANCHOR_TICK = 'rgba(229, 169, 79, 0.8)';

const FONT_PX = 72;
const MARGIN = 30;
const LINE_HEIGHT = FONT_PX * 2.1;
const FIRST_BASELINE = MARGIN + FONT_PX * 1.5;
const MIN_CANVAS_PX = 300;
const COOL_MS = 260;
const TWEEN_MS = 170;
const ENTRANCE_MS = 150;

interface ShapedWord {
  glyphs: ShapedGlyph[]; // visual order
  totalAdvance: number; // font units
}

/** A commit is cooling: glyphs at/after `amberFrom` (word-relative cluster) lerp amber→ink. */
interface Cooling {
  paragraph: number;
  word: number;
  amberFrom: number;
  t0: number;
}

/** Per-glyph animation state: glyphs slide to new positions and fade in on arrival. */
interface GlyphTween {
  x: number;
  y: number;
  fromX: number;
  fromY: number;
  t0: number;
  born: number;
}

export interface PressState {
  tokens: string[];
  bufferStart: number;
}

export class PressRenderer {
  private readonly ctx: CanvasRenderingContext2D;
  private readonly cache = new Map<string, ShapedWord>();
  private readonly tweens = new Map<string, GlyphTween>();
  private readonly frameTouched = new Set<string>();
  private cooling: Cooling | null = null;
  private lastBufferStart = 0;
  private lastDpr = 0;
  private raf = 0;
  private readonly reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly shaper: RuqaaShaper,
    private readonly getState: () => PressState,
  ) {
    this.ctx = canvas.getContext('2d')!;
    new ResizeObserver(() => this.resize()).observe(canvas);
    this.resize();
  }

  start(): void {
    const loop = () => {
      this.draw();
      this.raf = requestAnimationFrame(loop);
    };
    this.raf = requestAnimationFrame(loop);
  }

  stop(): void {
    cancelAnimationFrame(this.raf);
  }

  /**
   * A commit happened — space, enter, or an intrinsic terminator letter. The glyphs
   * that were molten a frame ago cool to ink, and (for a completed segment) slide to
   * their resting place. Terminators get the same treatment as explicit commits.
   */
  noteCommit(reason: 'space' | 'enter' | 'terminator'): void {
    const { tokens } = this.getState();
    const effective = reason === 'terminator' ? tokens : tokens.slice(0, -1);
    const paragraphs = splitParagraphs(effective);
    const p = paragraphs.length - 1;
    if (p < 0) return;
    const words = paragraphs[p]!;
    const w = words.length - 1;
    if (w < 0) return;
    const amberFrom = Math.max(0, this.lastBufferStart - words[w]!.start);
    if (amberFrom >= words[w]!.letters.length) return;
    this.cooling = { paragraph: p, word: w, amberFrom, t0: performance.now() };
  }

  private resize(): void {
    const dpr = window.devicePixelRatio || 1;
    const rect = this.canvas.getBoundingClientRect();
    this.canvas.width = Math.max(1, Math.round(rect.width * dpr));
    this.canvas.height = Math.max(1, Math.round(rect.height * dpr));
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.lastDpr = dpr;
  }

  private shapeWord(word: string[], committed: boolean): ShapedWord {
    const key = `${committed ? 'c' : 'a'}:${word.join('')}`;
    let shaped = this.cache.get(key);
    if (!shaped) {
      const forms = resolveBuffer(word, committed).map((t) => t.form);
      const glyphs = this.shaper.shape(word.join(''), forms);
      const totalAdvance = glyphs.reduce((s, g) => s + g.xAdvance, 0);
      shaped = { glyphs, totalAdvance };
      if (this.cache.size > 400) this.cache.clear();
      this.cache.set(key, shaped);
    }
    return shaped;
  }

  private draw(): void {
    if ((window.devicePixelRatio || 1) !== this.lastDpr) this.resize();
    const { tokens, bufferStart } = this.getState();
    const ctx = this.ctx;
    const rect = this.canvas.getBoundingClientRect();
    const width = rect.width;
    const scale = FONT_PX / this.shaper.font.unitsPerEm;
    const maxLineWidth = width - MARGIN * 2;
    const now = performance.now();

    ctx.clearRect(0, 0, width, rect.height);
    this.frameTouched.clear();

    if (tokens.length === 0) this.drawHint(width);

    const last = tokens[tokens.length - 1];
    const trailingSeparator = last === ' ' || last === '\n';
    const paragraphs = splitParagraphs(tokens);
    const spaceAdvance = FONT_PX * 0.32;

    let lineOffset = 0;
    let caret: { x: number; y: number } | null = null;

    paragraphs.forEach((words, p) => {
      const isLastParagraph = p === paragraphs.length - 1;
      const shapedWords = words.map((w, wi) => {
        const live = isLastParagraph && !trailingSeparator && wi === words.length - 1;
        return this.shapeWord(w.letters, !live);
      });
      const flow = flowWords(
        shapedWords.map((s) => s.totalAdvance * scale),
        spaceAdvance,
        maxLineWidth,
      );

      words.forEach((word, wi) => {
        const shaped = shapedWords[wi]!;
        const slot = flow[wi]!;
        const live = isLastParagraph && !trailingSeparator && wi === words.length - 1;
        const anchorX = width - MARGIN - slot.xRight;
        const baseY = FIRST_BASELINE + (lineOffset + slot.line) * LINE_HEIGHT;

        const amberFrom = live ? Math.max(0, bufferStart - word.start) : Infinity;

        let cooling =
          this.cooling && this.cooling.paragraph === p && this.cooling.word === wi
            ? this.cooling
            : null;
        if (cooling && amberFrom < cooling.amberFrom) {
          // Backspacing re-melted cooled glyphs; the molten state wins.
          this.cooling = null;
          cooling = null;
        }
        let coolT = 1;
        if (cooling) {
          const t = Math.min(1, (now - cooling.t0) / COOL_MS);
          coolT = this.reducedMotion ? 1 : easeOutCubic(t);
          if (t >= 1) this.cooling = null;
        }

        const drawn = this.drawWord(shaped, {
          anchorX,
          baseY,
          scale,
          amberFrom,
          coolFrom: cooling ? cooling.amberFrom : Infinity,
          coolT,
          tweenPrefix: live || cooling ? `w${p}:${word.start}` : null,
          now,
        });

        if (live) {
          const molten = amberFrom < word.letters.length;
          caret = { x: drawn.penX, y: drawn.caretY };
          if (molten && drawn.tickX !== null) this.drawAnchorTick(drawn.tickX, baseY);
        }
      });

      // Idle caret: a separator was just typed; the pen waits for the next word.
      if (isLastParagraph && trailingSeparator) {
        const lastSlot = flow[flow.length - 1];
        const lastShaped = shapedWords[shapedWords.length - 1];
        let x = width - MARGIN;
        let line = flow.length ? flow[flow.length - 1]!.line : 0;
        if (last === '\n' || !lastSlot || !lastShaped) {
          x = width - MARGIN;
          if (last === '\n') line = 0; // caret rendered by the next (empty) paragraph pass
        } else {
          x = width - MARGIN - lastSlot.xRight - lastShaped.totalAdvance * scale - spaceAdvance;
          if (x < MARGIN) {
            x = width - MARGIN;
            line++;
          }
        }
        if (last !== '\n') caret = { x, y: FIRST_BASELINE + (lineOffset + line) * LINE_HEIGHT };
      }
      if (isLastParagraph && words.length === 0) {
        caret = { x: width - MARGIN, y: FIRST_BASELINE + lineOffset * LINE_HEIGHT };
      }

      const linesUsed = flow.length ? flow[flow.length - 1]!.line + 1 : 1;
      lineOffset += linesUsed;
    });

    // TS cannot see the closure assignments above; widen back from `never`.
    const caretPos = caret as { x: number; y: number } | null;
    if (caretPos) {
      let { x, y } = caretPos;
      if (!this.reducedMotion) {
        const tweened = this.tweenGlyph('caret', x, y, now);
        x = tweened.x;
        y = tweened.y;
      }
      this.drawCaret(x, y, now);
    }

    for (const key of this.tweens.keys()) {
      if (!this.frameTouched.has(key)) this.tweens.delete(key);
    }

    this.growCanvas(lineOffset);
    this.lastBufferStart = bufferStart;
  }

  private drawWord(
    shaped: ShapedWord,
    opts: {
      anchorX: number;
      baseY: number;
      scale: number;
      /** Word-relative clusters at/after this index are molten (amber, hanging). */
      amberFrom: number;
      /** Clusters at/after this index (but before amberFrom) are cooling. */
      coolFrom: number;
      coolT: number;
      /** Non-null enables the per-glyph slide/bounce tween layer for this word. */
      tweenPrefix: string | null;
      now: number;
    },
  ): { penX: number; caretY: number; tickX: number | null } {
    const ctx = this.ctx;
    const { glyphs } = shaped;
    const occ = new Map<number, number>();

    // The live segment hangs from where its pen started: pin its first base glyph's
    // cascade height so appends descend instead of lifting the whole chain. When the
    // segment restarts mid-word after a seal, drop it a little further — the pen-lift
    // cue that keeps an unjoined restart (دلك) from reading as a joined one (ىلك).
    let moltenShift = 0;
    for (let k = glyphs.length - 1; k >= 0; k--) {
      const g = glyphs[k]!;
      if (g.cluster >= opts.amberFrom && !this.shaper.isMark(g.gid)) {
        moltenShift = g.yOffset * opts.scale;
        if (opts.amberFrom > 0) moltenShift += FONT_PX * 0.12;
        break;
      }
    }

    let caretY = opts.baseY;
    let tickX: number | null = null;
    let cursor = opts.anchorX;
    // Walk the visual-order run from its right edge leftward.
    for (let k = glyphs.length - 1; k >= 0; k--) {
      const g = glyphs[k]!;
      const molten = g.cluster >= opts.amberFrom;
      if (molten && tickX === null) tickX = cursor;
      cursor -= g.xAdvance * opts.scale;
      let x = cursor + g.xOffset * opts.scale;
      let y = opts.baseY - g.yOffset * opts.scale + (molten ? moltenShift : 0);
      let alpha = 1;
      if (opts.tweenPrefix && !this.reducedMotion) {
        const n = occ.get(g.cluster) ?? 0;
        occ.set(g.cluster, n + 1);
        const tweened = this.tweenGlyph(`${opts.tweenPrefix}:${g.cluster}:${n}:${g.gid}`, x, y, opts.now);
        x = tweened.x;
        y = tweened.y;
        alpha = tweened.alpha;
      }
      const color = molten
        ? rgb(AMBER)
        : g.cluster >= opts.coolFrom
          ? mix(AMBER, INK, opts.coolT)
          : rgb(INK);
      const path = this.shaper.font.glyphs.get(g.gid).getPath(x, y, FONT_PX);
      ctx.save();
      ctx.globalAlpha = alpha;
      if (molten) {
        ctx.shadowColor = 'rgba(229, 169, 79, 0.35)';
        ctx.shadowBlur = 14;
      }
      path.fill = color;
      path.draw(ctx);
      ctx.restore();
    }

    // Caret rides the pen line: the exit height of the last base glyph, not its dots.
    for (let k = 0; k < glyphs.length; k++) {
      const g = glyphs[k]!;
      if (!this.shaper.isMark(g.gid)) {
        const molten = g.cluster >= opts.amberFrom;
        caretY = opts.baseY - g.yOffset * opts.scale + (molten ? moltenShift : 0);
        break;
      }
    }
    return { penX: cursor, caretY, tickX };
  }

  /** Slide a glyph toward its target with a slight bounce; fade it in on arrival. */
  private tweenGlyph(key: string, x: number, y: number, now: number): { x: number; y: number; alpha: number } {
    this.frameTouched.add(key);
    let tw = this.tweens.get(key);
    if (!tw) {
      tw = { x, y, fromX: x, fromY: y - 12, t0: now, born: now };
      this.tweens.set(key, tw);
    } else if (Math.abs(tw.x - x) > 0.25 || Math.abs(tw.y - y) > 0.25) {
      const cur = tweenPos(tw, now);
      tw.fromX = cur.x;
      tw.fromY = cur.y;
      tw.x = x;
      tw.y = y;
      tw.t0 = now;
    }
    const pos = tweenPos(tw, now);
    const alpha = easeOutCubic(Math.min(1, (now - tw.born) / ENTRANCE_MS));
    return { x: pos.x, y: pos.y, alpha };
  }

  private drawCaret(x: number, y: number, now: number): void {
    const ctx = this.ctx;
    const pulse = this.reducedMotion ? 1 : 0.55 + 0.45 * Math.abs(Math.sin(now / 480));
    ctx.save();
    ctx.globalAlpha = pulse;
    ctx.fillStyle = rgb(AMBER);
    ctx.fillRect(x - 1.5, y - FONT_PX * 0.85, 3, FONT_PX * 1.05);
    ctx.restore();
  }

  private drawAnchorTick(x: number, baseY: number): void {
    const ctx = this.ctx;
    ctx.save();
    ctx.strokeStyle = ANCHOR_TICK;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(x, baseY + 6);
    ctx.lineTo(x, baseY + 16);
    ctx.stroke();
    ctx.setLineDash([1, 5]);
    ctx.strokeStyle = GUIDE;
    ctx.beginPath();
    ctx.moveTo(MARGIN, baseY);
    ctx.lineTo(x, baseY);
    ctx.stroke();
    ctx.restore();
  }

  private drawHint(width: number): void {
    const ctx = this.ctx;
    ctx.save();
    ctx.fillStyle = 'rgba(141, 131, 113, 0.8)';
    ctx.font = `26px "Aref Ruqaa", serif`;
    ctx.textAlign = 'right';
    ctx.direction = 'rtl';
    ctx.fillText('اكتب هنا', width - MARGIN, FIRST_BASELINE);
    ctx.font = '12px "DM Mono", monospace';
    ctx.direction = 'ltr';
    ctx.textAlign = 'left';
    ctx.fillText('type here — or use the keys below', MARGIN, FIRST_BASELINE);
    ctx.restore();
  }

  /** Lines never render off-canvas: the element grows with content (CSS px). */
  private growCanvas(totalLines: number): void {
    const needed = Math.ceil(FIRST_BASELINE + (totalLines - 1) * LINE_HEIGHT + FONT_PX * 1.4);
    const desired = Math.max(MIN_CANVAS_PX, needed);
    const current = parseFloat(this.canvas.style.height) || MIN_CANVAS_PX;
    if (Math.abs(desired - current) > 1) {
      this.canvas.style.height = `${desired}px`;
    }
  }
}

function rgb(c: { r: number; g: number; b: number }): string {
  return `rgb(${c.r}, ${c.g}, ${c.b})`;
}

function mix(a: { r: number; g: number; b: number }, b: { r: number; g: number; b: number }, t: number): string {
  const lerp = (x: number, y: number) => Math.round(x + (y - x) * t);
  return `rgb(${lerp(a.r, b.r)}, ${lerp(a.g, b.g)}, ${lerp(a.b, b.b)})`;
}

/** Ease-out with a small overshoot — the settle-with-a-bounce. */
function easeOutBack(t: number): number {
  const c1 = 1.20158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
}

function easeOutCubic(t: number): number {
  return 1 - Math.pow(1 - t, 3);
}

function tweenPos(tw: GlyphTween, now: number): { x: number; y: number } {
  const t = Math.min(1, (now - tw.t0) / TWEEN_MS);
  const e = easeOutBack(t);
  return { x: tw.fromX + (tw.x - tw.fromX) * e, y: tw.fromY + (tw.y - tw.fromY) * e };
}
