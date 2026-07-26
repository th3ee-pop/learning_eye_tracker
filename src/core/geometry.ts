import type { GazeSample, Point, ReferenceFrame, ViewingGeometry } from './types';

/**
 * Convert the estimator's normalized point-of-gaze into viewport and document
 * coordinates.
 *
 * normPog is [-0.5, 0.5] on both axes with the origin at the centre of the
 * reference rect; +x is right and +y is DOWN, which already matches CSS, so no
 * axis flip is needed.
 *
 * When the reference frame is the physical screen, the result is first resolved
 * against screen dimensions and then shifted into the viewport using the
 * browser-chrome offset. window.screenX/screenY give the window position, and
 * outerHeight-innerHeight approximates the chrome above the content box. This
 * is an approximation: it cannot see OS menu bars or split-screen offsets, and
 * it is exactly why Phase 0 should prefer a viewport-relative calibration if
 * the empirical check allows it.
 */
export function normPogToSample(
  normPog: readonly number[],
  timestamp: number,
  eyeState: 'open' | 'closed',
  headVector: number[],
  frame: ReferenceFrame,
): GazeSample {
  const nx = normPog[0] ?? 0;
  const ny = normPog[1] ?? 0;

  let xViewport: number;
  let yViewport: number;

  if (frame === 'viewport') {
    xViewport = (nx + 0.5) * window.innerWidth;
    yViewport = (ny + 0.5) * window.innerHeight;
  } else {
    const xScreen = (nx + 0.5) * window.screen.width;
    const yScreen = (ny + 0.5) * window.screen.height;
    const chromeHeight = Math.max(0, window.outerHeight - window.innerHeight);
    xViewport = xScreen - window.screenX;
    yViewport = yScreen - window.screenY - chromeHeight;
  }

  const scrollX = window.scrollX;
  const scrollY = window.scrollY;

  return {
    t: timestamp,
    xViewport,
    yViewport,
    xDocument: xViewport + scrollX,
    yDocument: yViewport + scrollY,
    scrollX,
    scrollY,
    eyeState,
    headVector,
  };
}

/** Inverse of the viewport branch above — used to build calibration labels. */
export function viewportToNormPog(p: Point, frame: ReferenceFrame): [number, number] {
  if (frame === 'viewport') {
    return [p.x / window.innerWidth - 0.5, p.y / window.innerHeight - 0.5];
  }
  const chromeHeight = Math.max(0, window.outerHeight - window.innerHeight);
  const xScreen = p.x + window.screenX;
  const yScreen = p.y + window.screenY + chromeHeight;
  return [xScreen / window.screen.width - 0.5, yScreen / window.screen.height - 0.5];
}

/**
 * Convert an on-screen error in CSS px to degrees of visual angle.
 *
 * Uses atan of the offset over the viewing distance. Both are converted to cm
 * first, so pxPerCm must come from a real physical measurement (see chinrest).
 */
export function pxToDegrees(errorPx: number, geometry: ViewingGeometry): number {
  const errorCm = errorPx / geometry.pxPerCm;
  return (Math.atan2(errorCm, geometry.viewingDistanceCm) * 180) / Math.PI;
}

export function captureViewingGeometry(
  pxPerCm: number,
  viewingDistanceCm: number,
): ViewingGeometry {
  return {
    pxPerCm,
    viewingDistanceCm,
    devicePixelRatio: window.devicePixelRatio,
    viewportWidth: window.innerWidth,
    viewportHeight: window.innerHeight,
    screenWidth: window.screen.width,
    screenHeight: window.screen.height,
  };
}

export function centroid(points: readonly Point[]): Point {
  if (points.length === 0) return { x: NaN, y: NaN };
  let sx = 0;
  let sy = 0;
  for (const p of points) {
    sx += p.x;
    sy += p.y;
  }
  return { x: sx / points.length, y: sy / points.length };
}

export function distance(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

export function median(values: readonly number[]): number {
  if (values.length === 0) return NaN;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  if (sorted.length % 2 === 1) return sorted[mid]!;
  return ((sorted[mid - 1]! + sorted[mid]!) / 2);
}
