import type { Fixation, GazeSample } from './types';

/**
 * I-DT (dispersion-threshold) fixation detection.
 *
 * I-DT rather than I-VT deliberately. I-VT thresholds velocity, which means
 * differentiating the position signal — and differentiation amplifies noise. At
 * a webcam's ~30 Hz with several degrees of error that produces mostly spurious
 * saccades. I-DT only ever compares positions, so it degrades gracefully.
 *
 * The dispersion threshold should be derived from measured validation error,
 * not hard-coded: a tracker with 3 degrees of error cannot resolve fixations
 * 1 degree apart, and pretending otherwise manufactures structure that is not
 * in the data.
 */
export interface IdtOptions {
  /** Max (x-range + y-range) within a window still counted as one fixation, px. */
  dispersionThresholdPx: number;
  /** Minimum duration for a group to qualify as a fixation, ms. */
  minDurationMs: number;
}

/** Suggested threshold: fixations cannot be tighter than the tracker's own error. */
export function suggestDispersionThreshold(medianBiasPx: number): number {
  return Math.max(40, medianBiasPx * 1.5);
}

function dispersion(samples: readonly GazeSample[]): number {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const s of samples) {
    if (s.xViewport < minX) minX = s.xViewport;
    if (s.xViewport > maxX) maxX = s.xViewport;
    if (s.yViewport < minY) minY = s.yViewport;
    if (s.yViewport > maxY) maxY = s.yViewport;
  }
  return maxX - minX + (maxY - minY);
}

function toFixation(samples: readonly GazeSample[]): Fixation {
  const n = samples.length;
  const first = samples[0]!;
  const last = samples[n - 1]!;
  let sx = 0;
  let sy = 0;
  for (const s of samples) {
    sx += s.xViewport;
    sy += s.yViewport;
  }
  return {
    tStart: first.t,
    durationMs: last.t - first.t,
    x: sx / n,
    y: sy / n,
    dispersionPx: dispersion(samples),
    sampleCount: n,
  };
}

/**
 * Batch detection over an ordered sample series. Closed-eye samples break the
 * current group: a blink is a gap in the signal, not evidence of a saccade.
 */
export function detectFixations(samples: readonly GazeSample[], options: IdtOptions): Fixation[] {
  const fixations: Fixation[] = [];
  let window: GazeSample[] = [];

  const flush = () => {
    if (window.length >= 2) {
      const candidate = toFixation(window);
      if (candidate.durationMs >= options.minDurationMs) fixations.push(candidate);
    }
    window = [];
  };

  for (const sample of samples) {
    if (sample.eyeState === 'closed') {
      flush();
      continue;
    }

    window.push(sample);
    if (dispersion(window) <= options.dispersionThresholdPx) continue;

    // Adding this sample broke the group: emit what came before, then restart
    // the window from the offending sample.
    const overflow = window.pop()!;
    flush();
    window = [overflow];
  }
  flush();

  return fixations;
}
