/** Screen-space point in CSS pixels. */
export interface Point {
  x: number;
  y: number;
}

/**
 * Which rectangle the estimator's normalized point-of-gaze is relative to.
 *
 * webeyetrack documents normPog as origin-at-"screen"-center, but its training
 * data (GazeCapture / MPIIFaceGaze) is device-screen relative while a browser
 * component can only observe the viewport. Which one it actually behaves like
 * is an OPEN QUESTION that Phase 0 must answer empirically: calibrate, then
 * validate with the window maximized vs. half-height. If error jumps when the
 * viewport shrinks, it is screen-relative.
 */
export type ReferenceFrame = 'viewport' | 'screen';

/** One gaze sample, already mapped out of normalized space. */
export interface GazeSample {
  /** ms, from the estimator's own clock (video-relative). */
  t: number;
  /** Viewport CSS px, origin top-left. */
  xViewport: number;
  yViewport: number;
  /** Document CSS px — viewport plus scroll offset. */
  xDocument: number;
  yDocument: number;
  scrollX: number;
  scrollY: number;
  eyeState: 'open' | 'closed';
  /** Head direction vector from the landmark model, for drift diagnostics. */
  headVector: number[];
}

/**
 * Everything needed to convert px error into degrees of visual angle, and to
 * make measurements comparable across devices. Without this, Phase 0 numbers
 * are uninterpretable — the main flaw called out in published WebGazer
 * validations is precisely that viewing distance went unrecorded.
 */
export interface ViewingGeometry {
  pxPerCm: number;
  viewingDistanceCm: number;
  devicePixelRatio: number;
  viewportWidth: number;
  viewportHeight: number;
  screenWidth: number;
  screenHeight: number;
}

/** A presented calibration or validation target. */
export interface Target {
  /** Normalized position within the presentation rect, 0..1. */
  u: number;
  v: number;
  /** Resolved viewport CSS px at presentation time. */
  x: number;
  y: number;
}

export interface ValidationResult {
  target: Target;
  samples: GazeSample[];
  /** Euclidean offset of the sample centroid from the target, px. */
  biasPx: number;
  /** RMS spread of samples about their own centroid, px — precision. */
  precisionPx: number;
  /** biasPx expressed as degrees of visual angle. */
  biasDeg: number;
}

export interface AccuracyReport {
  startedAt: string;
  geometry: ViewingGeometry;
  referenceFrame: ReferenceFrame;
  userAgent: string;
  calibrationPointCount: number;
  sampleRateHz: number;
  perTarget: ValidationResult[];
  /** Median across targets — the headline Phase 0 number. */
  medianBiasDeg: number;
  medianBiasPx: number;
  medianPrecisionPx: number;
}

export interface Fixation {
  tStart: number;
  durationMs: number;
  x: number;
  y: number;
  dispersionPx: number;
  sampleCount: number;
}
