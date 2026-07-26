import { WebEyeTrack, WebcamClient } from 'webeyetrack';
import { normPogToSample } from './geometry';
import type { GazeSample, ReferenceFrame } from './types';

/**
 * The per-frame model inputs that personalization needs as features. Captured
 * alongside every sample so a calibration target can be labelled after the
 * fact without re-running inference.
 */
export interface RawFrameFeatures {
  eyePatch: ImageData;
  headVector: number[];
  faceOrigin3D: number[];
}

/** One labelled calibration example: features plus the KNOWN target position. */
export interface CalibrationExample extends RawFrameFeatures {
  /** Ground-truth normalized point-of-gaze of the target the user looked at. */
  targetNormPog: [number, number];
}

export type SampleListener = (sample: GazeSample, features: RawFrameFeatures) => void;

/**
 * Adapter boundary for gaze backends.
 *
 * Phase 0 exists to compare backends, and Phase 1+ may well replace the one we
 * start with — webeyetrack is at v0.0.2 and unmaintained since 2025-09. Keeping
 * every backend behind this interface is what makes that swap cheap. Planned
 * implementations: WebEyeTrackEstimator (here), WebGazerEstimator (baseline for
 * comparison), OnnxGazeEstimator (L2CS-Net high-accuracy mode).
 */
export interface GazeEstimator {
  readonly name: string;
  /** True if the backend supports few-shot personalization via personalize(). */
  readonly supportsPersonalization: boolean;
  init(): Promise<void>;
  start(onSample: SampleListener): Promise<void>;
  stop(): void;
  personalize(examples: CalibrationExample[]): void;
  /** Implicit calibration hint: the user almost certainly looked where they clicked. */
  notifyClick(x: number, y: number): void;
}

export interface WebEyeTrackOptions {
  videoElementId: string;
  referenceFrame: ReferenceFrame;
  /** Sliding window of retained calibration points inside the backend. */
  maxPoints?: number;
  /** Inner-loop gradient steps for MAML adaptation. */
  adaptSteps?: number;
  adaptLearningRate?: number;
}

export class WebEyeTrackEstimator implements GazeEstimator {
  readonly name = 'webeyetrack@0.0.2 (BlazeGaze + MediaPipe)';
  readonly supportsPersonalization = true;

  private readonly options: WebEyeTrackOptions;
  private tracker: WebEyeTrack | null = null;
  private webcam: WebcamClient | null = null;
  private listener: SampleListener | null = null;
  private running = false;

  constructor(options: WebEyeTrackOptions) {
    this.options = options;
  }

  async init(): Promise<void> {
    // NOTE: we deliberately use WebEyeTrack directly rather than
    // WebEyeTrackProxy. The proxy runs inference in a Web Worker, but
    // webeyetrack@0.0.2's npm tarball is missing dist/index.worker.js, so the
    // proxy path throws. Consequence: inference runs on the main thread here.
    // Moving it back into a worker is a Phase 1 task and needs the dependency
    // built from source. See docs/DEPENDENCY_AUDIT.md.
    this.tracker = new WebEyeTrack(this.options.maxPoints ?? 64);
    await this.tracker.initialize();
    this.webcam = new WebcamClient(this.options.videoElementId);
  }

  async start(onSample: SampleListener): Promise<void> {
    const tracker = this.tracker;
    const webcam = this.webcam;
    if (!tracker || !webcam) throw new Error('init() must be awaited before start()');

    this.listener = onSample;
    this.running = true;

    await webcam.startWebcam(async (frame: ImageData, timestamp: number) => {
      if (!this.running) return;
      const result = await tracker.step(frame, timestamp);
      if (!result?.normPog) return;

      const sample = normPogToSample(
        result.normPog,
        result.timestamp ?? timestamp,
        result.gazeState,
        result.headVector,
        this.options.referenceFrame,
      );

      this.listener?.(sample, {
        eyePatch: result.eyePatch,
        headVector: result.headVector,
        faceOrigin3D: result.faceOrigin3D,
      });
    });
  }

  stop(): void {
    this.running = false;
    this.listener = null;
    this.webcam?.stopWebcam();
  }

  personalize(examples: CalibrationExample[]): void {
    const tracker = this.tracker;
    if (!tracker) throw new Error('init() must be awaited before personalize()');
    if (examples.length === 0) throw new Error('personalize() needs at least one example');

    tracker.adapt(
      examples.map((e) => e.eyePatch),
      examples.map((e) => e.headVector),
      examples.map((e) => e.faceOrigin3D),
      examples.map((e) => [e.targetNormPog[0], e.targetNormPog[1]]),
      this.options.adaptSteps ?? 10,
      this.options.adaptLearningRate ?? 1e-3,
      'calib',
    );
  }

  notifyClick(x: number, y: number): void {
    this.tracker?.handleClick(x, y);
  }
}
