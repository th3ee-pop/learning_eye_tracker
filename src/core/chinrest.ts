/**
 * Virtual chinrest — measures px/cm and viewing distance without hardware.
 *
 * Two steps, following Li, Joo, Yeatman & Reinecke (2020), the same procedure
 * jsPsych ships as its virtual-chinrest plugin:
 *
 *  1. Card resize. The user scales an on-screen rectangle until it matches a
 *     real ID-1 bank card (ISO/IEC 7810: 85.60 x 53.98 mm). Known physical
 *     width over measured px width gives px/cm.
 *
 *  2. Blind-spot localisation. With one eye covered and gaze held on a fixation
 *     cross, a dot travelling toward the nose vanishes when it lands on the
 *     optic disc, which sits a well-established ~13.5 degrees from the fovea.
 *     Distance follows from that angle and the measured eccentricity in cm.
 *
 * Without this step an error in px is uninterpretable: 100 px is a large error
 * on a dense laptop panel at 40 cm and a small one on a TV at 3 m. Published
 * webcam-eye-tracking validations that skipped it could not report degrees at
 * all, which is what makes them hard to compare against lab trackers.
 */

/** ISO/IEC 7810 ID-1 card width in cm. */
const CARD_WIDTH_CM = 8.56;
const CARD_ASPECT = 53.98 / 85.6;

/** Angular eccentricity of the optic disc from the fovea, in degrees. */
const BLIND_SPOT_ANGLE_DEG = 13.5;

/** Median of repeated blind-spot trials is used; this many trials are run. */
const BLIND_SPOT_TRIALS = 5;

export interface ChinrestResult {
  pxPerCm: number;
  viewingDistanceCm: number;
  /** Per-trial distances, so the caller can inspect spread before trusting it. */
  trialDistancesCm: number[];
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  style: Partial<CSSStyleDeclaration>,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  Object.assign(node.style, style);
  if (text !== undefined) node.textContent = text;
  return node;
}

/** Step 1: returns px per cm. */
function measurePxPerCm(host: HTMLElement): Promise<number> {
  return new Promise((resolve) => {
    const panel = el('div', {
      position: 'fixed',
      inset: '0',
      background: '#111',
      color: '#eee',
      display: 'flex',
      flexDirection: 'column',
      alignItems: 'center',
      justifyContent: 'center',
      gap: '24px',
      font: '16px system-ui, sans-serif',
      zIndex: '9999',
    });

    panel.append(
      el('h2', { margin: '0', fontSize: '20px' }, '第 1 步 / 3：屏幕标尺'),
      el(
        'p',
        { margin: '0', maxWidth: '520px', textAlign: 'center', lineHeight: '1.6' },
        '请找一张银行卡或身份证，贴在屏幕上，拖动滑块直到方框大小与卡片完全一致。',
      ),
    );

    // Start from a plausible 38 px/cm so the box is near-correct on most panels.
    let widthPx = CARD_WIDTH_CM * 38;
    const card = el('div', {
      width: `${widthPx}px`,
      height: `${widthPx * CARD_ASPECT}px`,
      border: '2px solid #4ade80',
      borderRadius: '10px',
      background: 'rgba(74,222,128,0.08)',
    });

    const slider = el('input', { width: '420px' }) as HTMLInputElement;
    slider.type = 'range';
    slider.min = '150';
    slider.max = '900';
    slider.step = '1';
    slider.value = String(widthPx);

    const readout = el('div', { fontVariantNumeric: 'tabular-nums', opacity: '0.7' });
    const render = () => {
      widthPx = Number(slider.value);
      card.style.width = `${widthPx}px`;
      card.style.height = `${widthPx * CARD_ASPECT}px`;
      readout.textContent = `${(widthPx / CARD_WIDTH_CM).toFixed(1)} px/cm`;
    };
    slider.addEventListener('input', render);
    render();

    const done = el(
      'button',
      {
        padding: '10px 24px',
        fontSize: '15px',
        cursor: 'pointer',
        borderRadius: '8px',
        border: '0',
        background: '#4ade80',
        color: '#062',
      },
      '尺寸一致，继续',
    );
    done.addEventListener('click', () => {
      panel.remove();
      resolve(widthPx / CARD_WIDTH_CM);
    });

    panel.append(card, slider, readout, done);
    host.append(panel);
  });
}

/** Step 2: returns viewing distance in cm, given a known px/cm. */
function measureViewingDistance(host: HTMLElement, pxPerCm: number): Promise<number[]> {
  return new Promise((resolve) => {
    const panel = el('div', {
      position: 'fixed',
      inset: '0',
      background: '#111',
      color: '#eee',
      font: '16px system-ui, sans-serif',
      zIndex: '9999',
    });

    const instructions = el(
      'div',
      {
        position: 'absolute',
        top: '32px',
        left: '50%',
        transform: 'translateX(-50%)',
        maxWidth: '620px',
        textAlign: 'center',
        lineHeight: '1.6',
      },
      '第 2 步 / 3：遮住左眼，用右眼盯住右侧的十字，不要移动视线。当左侧移动的圆点消失时，立刻按空格键。',
    );

    const trialLabel = el('div', {
      position: 'absolute',
      top: '140px',
      left: '50%',
      transform: 'translateX(-50%)',
      opacity: '0.7',
    });

    // Fixation cross sits on the right; the dot travels left toward the nose.
    const crossX = window.innerWidth * 0.85;
    const midY = window.innerHeight * 0.5;

    const cross = el(
      'div',
      {
        position: 'absolute',
        left: `${crossX}px`,
        top: `${midY}px`,
        transform: 'translate(-50%,-50%)',
        fontSize: '32px',
        color: '#f87171',
      },
      '+',
    );

    const dot = el('div', {
      position: 'absolute',
      top: `${midY}px`,
      width: '18px',
      height: '18px',
      borderRadius: '50%',
      background: '#eee',
      transform: 'translate(-50%,-50%)',
    });

    panel.append(instructions, trialLabel, cross, dot);
    host.append(panel);

    const distances: number[] = [];
    let dotX = crossX;
    let raf = 0;
    const speedPxPerFrame = 3;

    const startTrial = () => {
      dotX = crossX - 20;
      trialLabel.textContent = `第 ${distances.length + 1} / ${BLIND_SPOT_TRIALS} 次`;
      const tick = () => {
        dotX -= speedPxPerFrame;
        dot.style.left = `${dotX}px`;
        if (dotX < window.innerWidth * 0.05) {
          // Ran off without a response — restart this trial rather than record it.
          dotX = crossX - 20;
        }
        raf = requestAnimationFrame(tick);
      };
      raf = requestAnimationFrame(tick);
    };

    const onKey = (e: KeyboardEvent) => {
      if (e.code !== 'Space') return;
      e.preventDefault();
      cancelAnimationFrame(raf);

      const eccentricityCm = Math.abs(crossX - dotX) / pxPerCm;
      const distanceCm = eccentricityCm / Math.tan((BLIND_SPOT_ANGLE_DEG * Math.PI) / 180);
      distances.push(distanceCm);

      if (distances.length >= BLIND_SPOT_TRIALS) {
        window.removeEventListener('keydown', onKey);
        panel.remove();
        resolve(distances);
        return;
      }
      startTrial();
    };

    window.addEventListener('keydown', onKey);
    startTrial();
  });
}

export async function runVirtualChinrest(
  host: HTMLElement = document.body,
): Promise<ChinrestResult> {
  const pxPerCm = await measurePxPerCm(host);
  const trialDistancesCm = await measureViewingDistance(host, pxPerCm);

  const sorted = [...trialDistancesCm].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  const viewingDistanceCm =
    sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;

  return { pxPerCm, viewingDistanceCm, trialDistancesCm };
}
