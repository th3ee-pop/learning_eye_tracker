import { runVirtualChinrest } from './core/chinrest';
import { runCalibration, runValidation } from './core/calibration';
import { WebEyeTrackEstimator } from './core/estimator';
import type { GazeEstimator, RawFrameFeatures } from './core/estimator';
import { captureViewingGeometry } from './core/geometry';
import type { AccuracyReport, GazeSample, ReferenceFrame, ViewingGeometry } from './core/types';
import { TargetOverlay } from './ui/overlay';
import { buildReport, exportCsv, exportJson, renderReport } from './ui/report';

/**
 * Which rect normPog is relative to. See the ReferenceFrame docs in types.ts —
 * resolving this empirically is one of Phase 0's deliverables. Start with
 * 'viewport'; if validation error is large AND grows when the window is made
 * smaller than the screen, switch to 'screen' and re-measure.
 */
const REFERENCE_FRAME: ReferenceFrame = 'viewport';

const $ = <T extends HTMLElement>(id: string): T => {
  const node = document.getElementById(id);
  if (!node) throw new Error(`missing element #${id}`);
  return node as T;
};

const ui = {
  chinrest: $<HTMLButtonElement>('btn-chinrest'),
  start: $<HTMLButtonElement>('btn-start'),
  stop: $<HTMLButtonElement>('btn-stop'),
  calibrate: $<HTMLButtonElement>('btn-calibrate'),
  validate: $<HTMLButtonElement>('btn-validate'),
  csv: $<HTMLButtonElement>('btn-csv'),
  json: $<HTMLButtonElement>('btn-json'),
  status: $<HTMLDivElement>('status'),
  geometryReadout: $<HTMLSpanElement>('geometry-readout'),
  report: $<HTMLDivElement>('report'),
};

const overlay = new TargetOverlay();
const liveTap: { current: ((s: GazeSample, f: RawFrameFeatures) => void) | null } = {
  current: null,
};

let geometry: ViewingGeometry | null = null;
let estimator: GazeEstimator | null = null;
let calibrationPointCount = 0;
let report: AccuracyReport | null = null;
let sampleCount = 0;
let lastSample: GazeSample | null = null;

const setStatus = (text: string) => {
  ui.status.textContent = text;
};

/** Surface failures in the page, not only the console — the operator running a
 *  session on a borrowed laptop will not have devtools open. */
const fail = (context: string, error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  setStatus(`${context}失败：${message}`);
  console.error(context, error);
};

ui.chinrest.addEventListener('click', async () => {
  ui.chinrest.disabled = true;
  try {
    const result = await runVirtualChinrest();
    geometry = captureViewingGeometry(result.pxPerCm, result.viewingDistanceCm);

    const spread = Math.max(...result.trialDistancesCm) - Math.min(...result.trialDistancesCm);
    ui.geometryReadout.textContent =
      `${result.pxPerCm.toFixed(1)} px/cm · ${result.viewingDistanceCm.toFixed(1)} cm` +
      (spread > 15 ? ` ⚠ 试次离散 ${spread.toFixed(0)} cm，建议重测` : '');

    ui.start.disabled = false;
    setStatus('几何测量完成，可以启动摄像头');
  } catch (error) {
    fail('几何测量', error);
  } finally {
    ui.chinrest.disabled = false;
  }
});

ui.start.addEventListener('click', async () => {
  ui.start.disabled = true;
  setStatus('正在加载模型…');
  try {
    estimator = new WebEyeTrackEstimator({
      videoElementId: 'webcam',
      referenceFrame: REFERENCE_FRAME,
    });
    await estimator.init();
    await estimator.start((sample, features) => {
      sampleCount++;
      lastSample = sample;
      liveTap.current?.(sample, features);
    });

    ui.stop.disabled = false;
    ui.calibrate.disabled = false;
    setStatus(`运行中 · ${estimator.name}`);
  } catch (error) {
    ui.start.disabled = false;
    fail('启动', error);
  }
});

ui.stop.addEventListener('click', () => {
  estimator?.stop();
  estimator = null;
  liveTap.current = null;
  ui.stop.disabled = true;
  ui.calibrate.disabled = true;
  ui.validate.disabled = true;
  ui.start.disabled = false;
  setStatus('已停止，本机缓冲已释放');
});

ui.calibrate.addEventListener('click', async () => {
  if (!estimator) return;
  ui.calibrate.disabled = true;
  try {
    const result = await runCalibration(estimator, overlay, liveTap, REFERENCE_FRAME);
    calibrationPointCount = result.exampleCount;
    ui.validate.disabled = false;
    setStatus(`校准完成：${result.exampleCount} / ${result.targetsUsed} 个点位有有效样本`);
  } catch (error) {
    overlay.hide();
    fail('校准', error);
  } finally {
    ui.calibrate.disabled = false;
  }
});

ui.validate.addEventListener('click', async () => {
  if (!geometry) return;
  ui.validate.disabled = true;
  try {
    const { perTarget, sampleRateHz } = await runValidation(overlay, liveTap, geometry);
    if (perTarget.length === 0) throw new Error('没有采集到有效样本');

    report = buildReport({
      geometry,
      referenceFrame: REFERENCE_FRAME,
      calibrationPointCount,
      sampleRateHz,
      perTarget,
    });
    renderReport(ui.report, report);
    ui.csv.disabled = false;
    ui.json.disabled = false;
    setStatus(`验证完成 · 采样率 ${sampleRateHz.toFixed(1)} Hz`);
  } catch (error) {
    overlay.hide();
    fail('验证', error);
  } finally {
    ui.validate.disabled = false;
  }
});

ui.csv.addEventListener('click', () => report && exportCsv(report));
ui.json.addEventListener('click', () => report && exportJson(report));

/**
 * Clicks double as implicit calibration hints: a user almost always looks at
 * what they click. This is the mechanism WebGazer built its self-calibration on,
 * and it is how Phase 1 will fight the head-pose drift that degrades accuracy
 * over a long session.
 */
window.addEventListener('click', (e) => {
  estimator?.notifyClick(e.clientX, e.clientY);
});

// Throughput readout — a quiet drop in sample rate is the usual first sign that
// main-thread inference is saturating a low-end machine.
setInterval(() => {
  if (!estimator) return;
  const rate = sampleCount;
  sampleCount = 0;
  const pos = lastSample
    ? ` · gaze ${lastSample.xViewport.toFixed(0)},${lastSample.yViewport.toFixed(0)} (${lastSample.eyeState})`
    : '';
  setStatus(`运行中 · ${rate} fps${pos}`);
}, 1000);
