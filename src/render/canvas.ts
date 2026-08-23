import type { RuqaaShaper, ShapedGlyph } from '../otl/shaper';
import { shapeWordRuns } from './compose';
import { flowWords, splitParagraphs } from './layout';
import { deriveMetrics, type PressMetrics } from './metrics';

/* ---- Aesthetic quarantine (see PROVENANCE.md): taste, never measurement. ---- */

/** Colors and glow. No geometric claims. */
const PALETTE = {
  ink: { r: 0xea, g: 0xe1, b: 0xce },
  amber: { r: 0xe5, g: 0xa9, b: 0x4f },
  guide: 'rgba(234, 225, 206, 0.07)',
  anchorTick: 'rgba(229, 169, 79, 0.8)',
  glow: 'rgba(229, 169, 79, 0.35)',
  glowBlurPx: 14,
  hint: 'rgba(141, 131, 113, 0.8)',
};

/** Animation timing and easing. Transient states only: every tween converges to the
 *  rigid shaped frame, so settled geometry is never touched (Law 2). */
const MOTION = {
  coolMs: 260,
  tweenMs: 170,
  entranceMs: 150,
  /** Drop-in distance for newborn glyphs — a transient, not a layout offset. */
  entranceDropPx: 12,
  /** Below this, a target change is jitter, not movement worth re-tweening. */
  targetEpsilonPx: 0.25,
  /** easeOutBack overshoot — softened from Penner's standard c1 = 1.70158 (10%
   *  overshoot) to ≈5% for a subtler settle. Aesthetic choice, no standard claimed;
   *  easeOutBack(1) = 1 for any c1, so tweens land exactly on the rigid frame. */
  easeBackOvershoot: 1.20158,
  caretPulsePeriodMs: 480,
  caretPulseFloor: 0.55,
  caretPulseAmplitude: 0.45,
};

/** UI chrome: display size, margins, decorations. */
const CHROME = {
  /** Display size choice; every geometric px value derives from font units × this. */
  fontPx: 72,
  marginPx: 30,
  /** Matches the stylesheet's #lazy-pane base height. */
  minCanvasPx: 300,
  shapeCacheCap: 400,
  caretWidthPx: 3,
  tickTopPx: 6,
  tickBottomPx: 16,
  tickWidthPx: 1.5,
  guideDash: [1, 5] as const,
  hintArabicPx: 26,
  hintMonoPx: 12,
};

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
  private readonly m: PressMetrics;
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
    this.m = deriveMetrics(shaper.font, CHROME.fontPx, CHROME.marginPx, shaper.spaceAdvanceUnits());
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
      const glyphs = shapeWordRuns(this.shaper, word, committed);
      const totalAdvance = glyphs.reduce((s, g) => s + g.xAdvance, 0);
      shaped = { glyphs, totalAdvance };
      if (this.cache.size > CHROME.shapeCacheCap) this.cache.clear();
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
    const maxLineWidth = width - CHROME.marginPx * 2;
    const now = performance.now();

    ctx.clearRect(0, 0, width, rect.height);
    this.frameTouched.clear();

    if (tokens.length === 0) this.drawHint(width);

    const last = tokens[tokens.length - 1];
    const trailingSeparator = last === ' ' || last === '\n';
    const paragraphs = splitParagraphs(tokens);

    let lineOffset = 0;
    let caret: { x: number; y: number } | null = null;

    paragraphs.forEach((words, p) => {
      const isLastParagraph = p === paragraphs.length - 1;
      const shapedWords = words.map((w, wi) => {
        const live = isLastParagraph && !trailingSeparator && wi === words.length - 1;
        return this.shapeWord(w.letters, !live);
      });
      const flow = flowWords(
        shapedWords.map((s) => s.totalAdvance * this.m.scale),
        this.m.spaceAdvancePx,
        maxLineWidth,
      );

      words.forEach((word, wi) => {
        const shaped = shapedWords[wi]!;
        const slot = flow[wi]!;
        const live = isLastParagraph && !trailingSeparator && wi === words.length - 1;
        const anchorX = width - CHROME.marginPx - slot.xRight;
        const baseY = this.m.firstBaseline + (lineOffset + slot.line) * this.m.lineHeight;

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
          const t = Math.min(1, (now - cooling.t0) / MOTION.coolMs);
          coolT = this.reducedMotion ? 1 : easeOutCubic(t);
          if (t >= 1) this.cooling = null;
        }

        const drawn = this.drawWord(shaped, {
          anchorX,
          baseY,
          amberFrom,
          coolFrom: cooling ? cooling.amberFrom : Infinity,
          coolT,
          tweenPrefix: live || cooling ? `w${p}:${word.start}` : null,
          now,
        });

        if (live) {
          const molten = amberFrom < word.letters.length;
          caret = { x: drawn.penX, y: drawn.penY };
          if (molten && drawn.tickX !== null) this.drawAnchorTick(drawn.tickX, baseY);
        }
      });

      // Idle caret: a separator was just typed; the pen waits for the next word.
      if (isLastParagraph && trailingSeparator) {
        const lastSlot = flow[flow.length - 1];
        const lastShaped = shapedWords[shapedWords.length - 1];
        let x = width - CHROME.marginPx;
        let line = flow.length ? flow[flow.length - 1]!.line : 0;
        if (last === '\n' || !lastSlot || !lastShaped) {
          x = width - CHROME.marginPx;
          if (last === '\n') line = 0; // caret rendered by the next (empty) paragraph pass
        } else {
          x =
            width -
            CHROME.marginPx -
            lastSlot.xRight -
            lastShaped.totalAdvance * this.m.scale -
            this.m.spaceAdvancePx;
          if (x < CHROME.marginPx) {
            x = width - CHROME.marginPx;
            line++;
          }
        }
        if (last !== '\n') {
          caret = { x, y: this.m.firstBaseline + (lineOffset + line) * this.m.lineHeight };
        }
      }
      if (isLastParagraph && words.length === 0) {
        caret = { x: width - CHROME.marginPx, y: this.m.firstBaseline + lineOffset * this.m.lineHeight };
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
      /** Word-relative clusters at/after this index are molten (amber). */
      amberFrom: number;
      /** Clusters at/after this index (but before amberFrom) are cooling. */
      coolFrom: number;
      coolT: number;
      /** Non-null enables the per-glyph slide/bounce tween layer for this word. */
      tweenPrefix: string | null;
      now: number;
    },
  ): { penX: number; penY: number; tickX: number | null } {
    const ctx = this.ctx;
    const scale = this.m.scale;
    const { glyphs } = shaped;
    const occ = new Map<number, number>();

    // One rigid frame: every cursive chain roots its newest glyph at dy=0, so the
    // shaped output is already pen-anchored — the caret rides the input line and
    // earlier glyphs climb as the cascade grows. No per-segment shifts: the font's
    // kern and cursive geometry are co-designed and must share one frame (Law 2).

    let tickX: number | null = null;
    let cursor = opts.anchorX;
    // The newest base glyph's untweened draw position — the pen measurement source.
    let newestBase: { gid: number; x: number; y: number } | null = null;
    // Walk the visual-order run from its right edge leftward.
    for (let k = glyphs.length - 1; k >= 0; k--) {
      const g = glyphs[k]!;
      const molten = g.cluster >= opts.amberFrom;
      if (molten && tickX === null) tickX = cursor;
      cursor -= g.xAdvance * scale;
      let x = cursor + g.xOffset * scale;
      let y = opts.baseY - g.yOffset * scale;
      if (!this.shaper.isMark(g.gid)) newestBase = { gid: g.gid, x, y };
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
        ? rgb(PALETTE.amber)
        : g.cluster >= opts.coolFrom
          ? mix(PALETTE.amber, PALETTE.ink, opts.coolT)
          : rgb(PALETTE.ink);
      const path = this.shaper.font.glyphs.get(g.gid).getPath(x, y, CHROME.fontPx);
      ctx.save();
      ctx.globalAlpha = alpha;
      if (molten) {
        ctx.shadowColor = PALETTE.glow;
        ctx.shadowBlur = PALETTE.glowBlurPx;
      }
      path.fill = color;
      path.draw(ctx);
      ctx.restore();
    }

    // Measured pen point: the newest base glyph's cursive exit anchor composed with
    // its draw position (font y-up → canvas y-down). Closed forms carry no exit
    // anchor — the pen has left the glyph — so the advance edge on its baseline is
    // the fallback, by construction rather than approximation.
    let penX = cursor;
    let penY = opts.baseY;
    if (newestBase) {
      const exit = this.shaper.cursiveExit(newestBase.gid);
      if (exit) {
        penX = newestBase.x + exit.x * scale;
        penY = newestBase.y - exit.y * scale;
      } else {
        penY = newestBase.y;
      }
    }
    return { penX, penY, tickX };
  }

  /** Slide a glyph toward its target with a slight bounce; fade it in on arrival. */
  private tweenGlyph(key: string, x: number, y: number, now: number): { x: number; y: number; alpha: number } {
    this.frameTouched.add(key);
    let tw = this.tweens.get(key);
    if (!tw) {
      tw = { x, y, fromX: x, fromY: y - MOTION.entranceDropPx, t0: now, born: now };
      this.tweens.set(key, tw);
    } else if (
      Math.abs(tw.x - x) > MOTION.targetEpsilonPx ||
      Math.abs(tw.y - y) > MOTION.targetEpsilonPx
    ) {
      const cur = tweenPos(tw, now);
      tw.fromX = cur.x;
      tw.fromY = cur.y;
      tw.x = x;
      tw.y = y;
      tw.t0 = now;
    }
    const pos = tweenPos(tw, now);
    const alpha = easeOutCubic(Math.min(1, (now - tw.born) / MOTION.entranceMs));
    return { x: pos.x, y: pos.y, alpha };
  }

  private drawCaret(x: number, y: number, now: number): void {
    const ctx = this.ctx;
    const pulse = this.reducedMotion
      ? 1
      : MOTION.caretPulseFloor +
        MOTION.caretPulseAmplitude * Math.abs(Math.sin(now / MOTION.caretPulsePeriodMs));
    ctx.save();
    ctx.globalAlpha = pulse;
    ctx.fillStyle = rgb(PALETTE.amber);
    // The caret spans the font's measured em box around the pen point.
    ctx.fillRect(
      x - CHROME.caretWidthPx / 2,
      y - this.m.ascentPx,
      CHROME.caretWidthPx,
      this.m.caretHeightPx,
    );
    ctx.restore();
  }

  private drawAnchorTick(x: number, baseY: number): void {
    const ctx = this.ctx;
    ctx.save();
    ctx.strokeStyle = PALETTE.anchorTick;
    ctx.lineWidth = CHROME.tickWidthPx;
    ctx.beginPath();
    ctx.moveTo(x, baseY + CHROME.tickTopPx);
    ctx.lineTo(x, baseY + CHROME.tickBottomPx);
    ctx.stroke();
    ctx.setLineDash([...CHROME.guideDash]);
    ctx.strokeStyle = PALETTE.guide;
    ctx.beginPath();
    ctx.moveTo(CHROME.marginPx, baseY);
    ctx.lineTo(x, baseY);
    ctx.stroke();
    ctx.restore();
  }

  private drawHint(width: number): void {
    const ctx = this.ctx;
    ctx.save();
    ctx.fillStyle = PALETTE.hint;
    ctx.font = `${CHROME.hintArabicPx}px "Aref Ruqaa", serif`;
    ctx.textAlign = 'right';
    ctx.direction = 'rtl';
    ctx.fillText('اكتب هنا', width - CHROME.marginPx, this.m.firstBaseline);
    ctx.font = `${CHROME.hintMonoPx}px "DM Mono", monospace`;
    ctx.direction = 'ltr';
    ctx.textAlign = 'left';
    ctx.fillText('type here — or use the keys below', CHROME.marginPx, this.m.firstBaseline);
    ctx.restore();
  }

  /** Lines never render off-canvas: the element grows with content (CSS px). */
  private growCanvas(totalLines: number): void {
    const needed = Math.ceil(
      this.m.firstBaseline + (totalLines - 1) * this.m.lineHeight + this.m.descentPx + CHROME.marginPx,
    );
    const desired = Math.max(CHROME.minCanvasPx, needed);
    const current = parseFloat(this.canvas.style.height) || CHROME.minCanvasPx;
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
  const c1 = MOTION.easeBackOvershoot;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
}

function easeOutCubic(t: number): number {
  return 1 - Math.pow(1 - t, 3);
}

function tweenPos(tw: GlyphTween, now: number): { x: number; y: number } {
  const t = Math.min(1, (now - tw.t0) / MOTION.tweenMs);
  const e = easeOutBack(t);
  return { x: tw.fromX + (tw.x - tw.fromX) * e, y: tw.fromY + (tw.y - tw.fromY) * e };
}
