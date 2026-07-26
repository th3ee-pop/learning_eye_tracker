import { median } from '../core/geometry';
import type {
  AccuracyReport,
  ReferenceFrame,
  ValidationResult,
  ViewingGeometry,
} from '../core/types';

export function buildReport(args: {
  geometry: ViewingGeometry;
  referenceFrame: ReferenceFrame;
  calibrationPointCount: number;
  sampleRateHz: number;
  perTarget: ValidationResult[];
}): AccuracyReport {
  const { perTarget } = args;
  return {
    startedAt: new Date().toISOString(),
    geometry: args.geometry,
    referenceFrame: args.referenceFrame,
    userAgent: navigator.userAgent,
    calibrationPointCount: args.calibrationPointCount,
    sampleRateHz: args.sampleRateHz,
    perTarget,
    medianBiasDeg: median(perTarget.map((t) => t.biasDeg)),
    medianBiasPx: median(perTarget.map((t) => t.biasPx)),
    medianPrecisionPx: median(perTarget.map((t) => t.precisionPx)),
  };
}

/**
 * Phase 0 decision gate, stated up front so the number is read against a
 * criterion rather than rationalised after the fact.
 *
 * 3 degrees is not arbitrary: it is roughly the granularity at which
 * paragraph-level and figure-level AOIs remain separable on a laptop at normal
 * viewing distance. Published WebGazer figures sit around 4.17 degrees, which
 * is why region-level analysis is the ceiling for that backend.
 */
export const PHASE0_GATE_DEG = 3;

export function verdict(report: AccuracyReport): { pass: boolean; text: string } {
  const pass = report.medianBiasDeg <= PHASE0_GATE_DEG;
  return {
    pass,
    text: pass
      ? `通过：中位误差 ${report.medianBiasDeg.toFixed(2)}° ≤ ${PHASE0_GATE_DEG}° 门槛`
      : `未通过：中位误差 ${report.medianBiasDeg.toFixed(2)}° > ${PHASE0_GATE_DEG}° 门槛`,
  };
}

export function renderReport(host: HTMLElement, report: AccuracyReport): void {
  const v = verdict(report);
  const rows = report.perTarget
    .map(
      (t) => `
      <tr>
        <td>(${t.target.u.toFixed(2)}, ${t.target.v.toFixed(2)})</td>
        <td>${t.biasPx.toFixed(1)}</td>
        <td>${t.biasDeg.toFixed(2)}</td>
        <td>${t.precisionPx.toFixed(1)}</td>
        <td>${t.samples.length}</td>
      </tr>`,
    )
    .join('');

  host.innerHTML = `
    <div class="verdict ${v.pass ? 'pass' : 'fail'}">${v.text}</div>
    <dl class="meta">
      <dt>中位误差</dt><dd>${report.medianBiasDeg.toFixed(2)}° / ${report.medianBiasPx.toFixed(1)} px</dd>
      <dt>中位精度 (离散度)</dt><dd>${report.medianPrecisionPx.toFixed(1)} px</dd>
      <dt>采样率</dt><dd>${report.sampleRateHz.toFixed(1)} Hz</dd>
      <dt>校准点数</dt><dd>${report.calibrationPointCount}</dd>
      <dt>px/cm</dt><dd>${report.geometry.pxPerCm.toFixed(2)}</dd>
      <dt>观看距离</dt><dd>${report.geometry.viewingDistanceCm.toFixed(1)} cm</dd>
      <dt>视口</dt><dd>${report.geometry.viewportWidth}×${report.geometry.viewportHeight} @ DPR ${report.geometry.devicePixelRatio}</dd>
      <dt>参考系</dt><dd>${report.referenceFrame}</dd>
    </dl>
    <table>
      <thead>
        <tr><th>目标 (u,v)</th><th>偏差 px</th><th>偏差 °</th><th>离散 px</th><th>样本数</th></tr>
      </thead>
      <tbody>${rows}</tbody>
    </table>`;
}

function download(filename: string, content: string, mime: string): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

/**
 * Full export including every raw sample. This is participant gaze data — the
 * repo gitignores *.gaze.json for that reason. Store it wherever the project's
 * approved object storage is, never in Git.
 */
export function exportJson(report: AccuracyReport): void {
  const stamp = report.startedAt.replace(/[:.]/g, '-');
  download(`phase0-${stamp}.gaze.json`, JSON.stringify(report, null, 2), 'application/json');
}

/** Per-target summary only — safe to paste into the device matrix. */
export function exportCsv(report: AccuracyReport): void {
  const header = 'u,v,bias_px,bias_deg,precision_px,n_samples';
  const lines = report.perTarget.map((t) =>
    [t.target.u, t.target.v, t.biasPx.toFixed(2), t.biasDeg.toFixed(3), t.precisionPx.toFixed(2), t.samples.length].join(','),
  );
  const summary = [
    '',
    `# median_bias_deg,${report.medianBiasDeg.toFixed(3)}`,
    `# median_bias_px,${report.medianBiasPx.toFixed(2)}`,
    `# median_precision_px,${report.medianPrecisionPx.toFixed(2)}`,
    `# sample_rate_hz,${report.sampleRateHz.toFixed(2)}`,
    `# px_per_cm,${report.geometry.pxPerCm.toFixed(3)}`,
    `# viewing_distance_cm,${report.geometry.viewingDistanceCm.toFixed(2)}`,
    `# reference_frame,${report.referenceFrame}`,
    `# user_agent,"${report.userAgent.replace(/"/g, "'")}"`,
  ];
  const stamp = report.startedAt.replace(/[:.]/g, '-');
  download(`phase0-${stamp}.gaze.csv`, [header, ...lines, ...summary].join('\n'), 'text/csv');
}
