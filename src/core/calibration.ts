import { TargetOverlay, sleep } from '../ui/overlay';
import { centroid, distance, pxToDegrees, viewportToNormPog } from './geometry';
import type { CalibrationExample, GazeEstimator, RawFrameFeatures } from './estimator';
import type {
  GazeSample,
  Point,
  ReferenceFrame,
  Target,
  ValidationResult,
  ViewingGeometry,
} from './types';

/**
 * 3x3 grid inset from the edges. Fully-cornered targets sit where the gaze
 * model is least reliable and where the eyelid occludes the iris, so they add
 * more label noise than coverage.
 */
const CALIBRATION_GRID: ReadonlyArray<[number, number]> = [
  [0.1, 0.1], [0.5, 0.1], [0.9, 0.1],
  [0.1, 0.5], [0.5, 0.5], [0.9, 0.5],
  [0.1, 0.9], [0.5, 0.9], [0.9, 0.9],
];

/**
 * Validation targets must NOT coincide with calibration targets, otherwise the
 * measurement reports how well the model memorised its training points rather
 * than how well it generalises across the screen.
 */
const VALIDATION_GRID: ReadonlyArray<[number, number]> = [
  [0.3, 0.25], [0.7, 0.25],
  [0.5, 0.5],
  [0.3, 0.75], [0.7, 0.75],
];

export interface CollectionTiming {
  /** Discarded after the dot moves: saccade latency plus settle time. */
  settleMs: number;
  /** Window over which samples are kept for one target. */
  dwellMs: number;
}

export const DEFAULT_TIMING: CollectionTiming = { settleMs: 500, dwellMs: 1200 };

function resolveTargets(grid: ReadonlyArray<[number, number]>): Target[] {
  return grid.map(([u, v]) => ({
    u,
    v,
    x: u * window.innerWidth,
    y: v * window.innerHeight,
  }));
}

/** Fisher-Yates. Fixed presentation order lets participants anticipate the next
 *  target and saccade early, which biases the collected samples. */
function shuffle<T>(items: T[]): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

/**
 * Present targets one at a time, routing the estimator's live sample stream
 * into a per-target bucket only during the dwell window.
 *
 * Samples are gated by tapping the stream rather than by filtering timestamps
 * after the fact: the estimator's timestamp is video-relative and shares no
 * origin with performance.now(), so the two clocks cannot be compared directly.
 */
async function presentAndCollect(
  overlay: TargetOverlay,
  targets: Target[],
  timing: CollectionTiming,
  caption: (index: number, total: number) => string,
  collected: Map<Target, Array<{ sample: GazeSample; features: RawFrameFeatures }>>,
  liveTap: { current: ((s: GazeSample, f: RawFrameFeatures) => void) | null },
): Promise<void> {
  for (const [index, target] of targets.entries()) {
    overlay.setCaption(caption(index, targets.length));
    overlay.moveTo(target);
    await sleep(timing.settleMs);

    const bucket: Array<{ sample: GazeSample; features: RawFrameFeatures }> = [];
    liveTap.current = (sample, features) => bucket.push({ sample, features });

    overlay.beginShrink(timing.dwellMs);
    await sleep(timing.dwellMs);

    liveTap.current = null;
    collected.set(target, bucket);
  }
}

export interface CalibrationRunResult {
  exampleCount: number;
  targetsUsed: number;
}

/**
 * Run calibration and adapt the model. The estimator must already be started —
 * this routine taps its sample stream rather than owning it.
 */
export async function runCalibration(
  estimator: GazeEstimator,
  overlay: TargetOverlay,
  liveTap: { current: ((s: GazeSample, f: RawFrameFeatures) => void) | null },
  referenceFrame: ReferenceFrame,
  timing: CollectionTiming = DEFAULT_TIMING,
): Promise<CalibrationRunResult> {
  const targets = shuffle(resolveTargets(CALIBRATION_GRID));
  const collected = new Map<Target, Array<{ sample: GazeSample; features: RawFrameFeatures }>>();

  overlay.show('校准中，请用眼睛跟随绿点，头部尽量保持不动');
  await presentAndCollect(
    overlay,
    targets,
    timing,
    (i, n) => `校准 ${i + 1} / ${n}`,
    collected,
    liveTap,
  );
  overlay.hide();

  const examples: CalibrationExample[] = [];
  for (const [target, bucket] of collected) {
    // Eyes-closed frames carry no gaze information; a blink inside the dwell
    // window would otherwise be trained as "looked at the target".
    const usable = bucket.filter((b) => b.sample.eyeState === 'open');
    if (usable.length === 0) continue;

    // One example per target, taken from the middle of the window where
    // fixation is most stable.
    const middle = usable[Math.floor(usable.length / 2)]!;
    examples.push({
      ...middle.features,
      targetNormPog: viewportToNormPog({ x: target.x, y: target.y }, referenceFrame),
    });
  }

  if (examples.length === 0) {
    throw new Error('校准失败：没有采集到有效样本（请检查摄像头画面中是否有清晰人脸）');
  }

  estimator.personalize(examples);
  return { exampleCount: examples.length, targetsUsed: collected.size };
}

/**
 * Measure accuracy on independent targets.
 *
 * Reports bias (centroid offset from target — systematic error) separately from
 * precision (spread about the centroid — noise). They call for different fixes:
 * bias means recalibrate, poor precision means the signal needs more smoothing
 * or the AOI granularity must be coarsened.
 */
export async function runValidation(
  overlay: TargetOverlay,
  liveTap: { current: ((s: GazeSample, f: RawFrameFeatures) => void) | null },
  geometry: ViewingGeometry,
  timing: CollectionTiming = DEFAULT_TIMING,
): Promise<{ perTarget: ValidationResult[]; sampleRateHz: number }> {
  const targets = shuffle(resolveTargets(VALIDATION_GRID));
  const collected = new Map<Target, Array<{ sample: GazeSample; features: RawFrameFeatures }>>();

  overlay.show('精度验证中，请继续跟随绿点');
  const wallStart = performance.now();
  await presentAndCollect(
    overlay,
    targets,
    timing,
    (i, n) => `验证 ${i + 1} / ${n}`,
    collected,
    liveTap,
  );
  const wallEnd = performance.now();
  overlay.hide();

  const perTarget: ValidationResult[] = [];
  let totalSamples = 0;

  for (const [target, bucket] of collected) {
    const usable = bucket.filter((b) => b.sample.eyeState === 'open');
    totalSamples += bucket.length;
    if (usable.length === 0) continue;

    const points: Point[] = usable.map((b) => ({ x: b.sample.xViewport, y: b.sample.yViewport }));
    const c = centroid(points);
    const biasPx = distance(c, { x: target.x, y: target.y });
    const precisionPx = Math.sqrt(
      points.reduce((acc, p) => acc + (p.x - c.x) ** 2 + (p.y - c.y) ** 2, 0) / points.length,
    );

    perTarget.push({
      target,
      samples: usable.map((b) => b.sample),
      biasPx,
      precisionPx,
      biasDeg: pxToDegrees(biasPx, geometry),
    });
  }

  const elapsedSec = (wallEnd - wallStart) / 1000;
  return {
    perTarget,
    sampleRateHz: elapsedSec > 0 ? totalSamples / elapsedSec : 0,
  };
}
