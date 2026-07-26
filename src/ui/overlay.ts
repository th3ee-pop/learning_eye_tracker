import type { Point } from '../core/types';

/**
 * Full-screen target presenter for calibration and validation.
 *
 * The dot shrinks while a target is active. That is not decoration: a
 * contracting target pulls fixation to its centre and gives the participant an
 * unambiguous cue for how long to hold still, which tightens the ground-truth
 * label that personalization is trained on.
 */
export class TargetOverlay {
  private readonly root: HTMLDivElement;
  private readonly dot: HTMLDivElement;
  private readonly caption: HTMLDivElement;

  constructor(host: HTMLElement = document.body) {
    this.root = document.createElement('div');
    Object.assign(this.root.style, {
      position: 'fixed',
      inset: '0',
      background: '#111',
      zIndex: '9998',
      display: 'none',
      cursor: 'none',
    } satisfies Partial<CSSStyleDeclaration>);

    this.dot = document.createElement('div');
    Object.assign(this.dot.style, {
      position: 'absolute',
      width: '28px',
      height: '28px',
      borderRadius: '50%',
      background: '#4ade80',
      boxShadow: '0 0 0 3px rgba(74,222,128,0.25)',
      transform: 'translate(-50%,-50%)',
      transition: 'none',
    } satisfies Partial<CSSStyleDeclaration>);

    this.caption = document.createElement('div');
    Object.assign(this.caption.style, {
      position: 'absolute',
      bottom: '40px',
      left: '50%',
      transform: 'translateX(-50%)',
      color: '#888',
      font: '14px system-ui, sans-serif',
      textAlign: 'center',
    } satisfies Partial<CSSStyleDeclaration>);

    this.root.append(this.dot, this.caption);
    host.append(this.root);
  }

  show(caption = ''): void {
    this.caption.textContent = caption;
    this.root.style.display = 'block';
  }

  hide(): void {
    this.root.style.display = 'none';
  }

  setCaption(text: string): void {
    this.caption.textContent = text;
  }

  /** Move the dot instantly, with no shrink animation running. */
  moveTo(p: Point): void {
    this.dot.style.transition = 'none';
    this.dot.style.width = '28px';
    this.dot.style.height = '28px';
    this.dot.style.left = `${p.x}px`;
    this.dot.style.top = `${p.y}px`;
  }

  /** Animate the shrink over the collection window. */
  beginShrink(durationMs: number): void {
    // Force a style flush so the transition actually runs from 28px.
    void this.dot.offsetWidth;
    this.dot.style.transition = `width ${durationMs}ms linear, height ${durationMs}ms linear`;
    this.dot.style.width = '8px';
    this.dot.style.height = '8px';
  }

  destroy(): void {
    this.root.remove();
  }
}

export const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));
