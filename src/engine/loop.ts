import type { NormalizedLandmark } from "@mediapipe/tasks-vision";
import { HAIR_CATALOG } from "../data/hairCatalog";
import {
  detectWebglSupport,
  isCameraApiAvailable,
  openFrontCamera,
  sampleFrameBrightness,
  stopCameraStream,
} from "./camera";
import {
  createCameraEndedError,
  createCameraUnsupportedError,
  createHairLoadError,
  createSegmenterLoadError,
  createTrackerLoadError,
  createWebglUnavailableError,
  mapCameraError,
} from "./errors";
import {
  DEFAULT_HAIR_APPEARANCE,
  DEFAULT_HAIR_CALIBRATION,
  type HairAppearanceOptions,
  type HairCalibration,
} from "./hair/types";
import { HairRemovalCompositor } from "./hairRemoval";
import { LightingEstimator } from "./lighting";
import { HeadSceneRenderer } from "./renderer";
import { HairSegmenter } from "./segmenter";
import { HeadPoseSmoother } from "./smoothing";
import { FACE_OVAL_CONNECTIONS, FACE_TESSELATION_CONNECTIONS, FaceTracker } from "./tracker";
import type {
  DebugFlags,
  EngineErrorInfo,
  EngineStatus,
  EngineTelemetry,
  HairLoadStatus,
  HeadPoseAngles,
  MirrorEngineOptions,
  TrackingDelegate,
  TrackingStatus,
  WebglSupport,
} from "./types";

const FPS_WINDOW_SIZE = 30;
const TELEMETRY_INTERVAL_MS = 250;
const BRIGHTNESS_INTERVAL_MS = 500;
const LOW_LIGHT_THRESHOLD = 55;

const DEFAULT_DEBUG: DebugFlags = {
  mirror: true,
  showHair: true,
  removeOriginalHair: true,
  showHairMask: false,
  showAxes: false,
  showWireframe: false,
  showOccluder: false,
  showEarGuide: false,
  showDepthArc: false,
};

function drawLandmarkConnections(
  ctx: CanvasRenderingContext2D,
  landmarks: NormalizedLandmark[],
  connections: ReadonlyArray<{ start: number; end: number }>,
  width: number,
  height: number,
  strokeStyle: string,
  lineWidth: number,
): void {
  ctx.beginPath();
  for (const { start, end } of connections) {
    const a = landmarks[start];
    const b = landmarks[end];
    if (!a || !b) continue;
    ctx.moveTo(a.x * width, a.y * height);
    ctx.lineTo(b.x * width, b.y * height);
  }
  ctx.strokeStyle = strokeStyle;
  ctx.lineWidth = lineWidth;
  ctx.stroke();
}

export class MirrorEngine {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly video: HTMLVideoElement;
  private readonly onTelemetry: (telemetry: EngineTelemetry) => void;
  private readonly sampleCanvas: HTMLCanvasElement;
  private readonly sampleCtx: CanvasRenderingContext2D;
  private readonly webglSupport: WebglSupport;

  private readonly tracker = new FaceTracker();
  private readonly segmenter = new HairSegmenter();
  private readonly hairRemoval = new HairRemovalCompositor();
  private readonly lighting = new LightingEstimator();
  private readonly smoother: HeadPoseSmoother;
  private renderer3d: HeadSceneRenderer | null = null;

  private stream: MediaStream | null = null;
  private rafId: number | null = null;
  private disposed = false;
  private startToken = 0;

  private status: EngineStatus = "idle";
  private trackingStatus: TrackingStatus = "idle";
  private trackingDelegate: TrackingDelegate = null;
  private segmenterStatus: TrackingStatus = "idle";
  private segmenterDelegate: TrackingDelegate = null;
  private hairStatus: HairLoadStatus = "idle";
  private activeHairId: string = HAIR_CATALOG[0].id;
  private faceDetected = false;
  private poseHolding = false;
  private hairOpacity = 0;
  private headPose: HeadPoseAngles | null = null;
  private debug: DebugFlags;
  private calibration: HairCalibration;
  private appearance: HairAppearanceOptions;
  private smoothingStrength: number;
  private error: EngineErrorInfo | null = null;

  private frameDeltas: number[] = [];
  private lastFrameTs: number | null = null;
  private lastTelemetryTs = 0;
  private lastBrightnessTs = 0;
  private brightness: number | null = null;
  private fps: number | null = null;
  private frameTimeMs: number | null = null;

  constructor(options: MirrorEngineOptions) {
    this.canvas = options.canvas;
    const ctx = this.canvas.getContext("2d");
    if (!ctx) {
      throw new Error("Canvas 2D tidak didukung pada browser ini.");
    }
    this.ctx = ctx;
    this.video = options.video;
    this.debug = { ...DEFAULT_DEBUG, ...options.initialDebug };
    this.calibration = { ...DEFAULT_HAIR_CALIBRATION, ...options.initialCalibration };
    this.appearance = { ...DEFAULT_HAIR_APPEARANCE, ...options.initialAppearance };
    this.smoothingStrength = options.initialSmoothing ?? 0.55;
    this.smoother = new HeadPoseSmoother({ strength: this.smoothingStrength });
    this.onTelemetry = options.onTelemetry;

    this.sampleCanvas = document.createElement("canvas");
    this.sampleCanvas.width = 32;
    this.sampleCanvas.height = 18;
    const sampleCtx = this.sampleCanvas.getContext("2d", { willReadFrequently: true });
    if (!sampleCtx) {
      throw new Error("Gagal membuat konteks sampel kecerahan.");
    }
    this.sampleCtx = sampleCtx;

    this.webglSupport = detectWebglSupport();
    this.emitTelemetry(true);
  }

  async start(): Promise<void> {
    if (this.disposed) return;
    if (this.status === "starting" || this.status === "running") return;

    this.error = null;
    if (!isCameraApiAvailable()) {
      this.setError(createCameraUnsupportedError());
      return;
    }

    const token = ++this.startToken;
    this.status = "starting";
    this.emitTelemetry(true);

    try {
      const stream = await openFrontCamera(this.video);

      if (this.disposed || token !== this.startToken) {
        for (const track of stream.getTracks()) track.stop();
        return;
      }

      this.stream = stream;
      const [videoTrack] = stream.getVideoTracks();
      if (videoTrack) {
        videoTrack.addEventListener("ended", this.handleTrackEnded, { once: true });
      }

      this.syncCanvasSize();
      this.resetMetrics();
      this.smoother.reset();
      this.lighting.reset();

      if (!this.webglSupport) {
        this.error = createWebglUnavailableError();
      } else {
        this.ensureRenderer();
        void this.loadActiveHair(token);
      }

      this.status = "running";
      this.emitTelemetry(true);
      this.scheduleNextFrame();

      void this.initTracker(token);
      void this.initSegmenter(token);
    } catch (err) {
      if (this.disposed || token !== this.startToken) return;
      this.setError(mapCameraError(err));
    }
  }

  stop(): void {
    this.startToken += 1;
    this.cancelLoop();
    this.releaseStream();
    this.tracker.resetFrameCache();
    this.segmenter.resetFrameCache();
    this.smoother.reset();
    this.lighting.reset();
    this.clearCanvas();
    this.resetMetrics();
    this.faceDetected = false;
    this.poseHolding = false;
    this.hairOpacity = 0;
    this.headPose = null;
    this.error = null;
    this.status = "idle";
    this.emitTelemetry(true);
  }

  captureBackground(): boolean {
    const ok = this.hairRemoval.captureBackground(this.video);
    this.emitTelemetry(true);
    return ok;
  }

  clearBackground(): void {
    this.hairRemoval.clearBackground();
    this.emitTelemetry(true);
  }

  setDebugFlag<K extends keyof DebugFlags>(key: K, value: DebugFlags[K]): void {
    if (this.debug[key] === value) return;
    this.debug = { ...this.debug, [key]: value };
    this.renderer3d?.setDebugFlags(this.debug);
    this.emitTelemetry(true);
  }

  setCalibration(patch: Partial<HairCalibration>): void {
    this.calibration = { ...this.calibration, ...patch };
    this.renderer3d?.setCalibration(this.calibration);
    this.emitTelemetry(true);
  }

  setAppearance(patch: Partial<HairAppearanceOptions>): void {
    this.appearance = { ...this.appearance, ...patch };
    this.renderer3d?.setAppearance(this.appearance);
    this.renderer3d?.applyLighting(this.lighting.current);
    this.emitTelemetry(true);
  }

  resetCalibration(): void {
    this.calibration = { ...DEFAULT_HAIR_CALIBRATION };
    this.appearance = { ...DEFAULT_HAIR_APPEARANCE };
    this.smoothingStrength = 0.55;
    this.smoother.setStrength(this.smoothingStrength);
    this.renderer3d?.setCalibration(this.calibration);
    this.renderer3d?.setAppearance(this.appearance);
    this.renderer3d?.applyLighting(this.lighting.current);
    this.emitTelemetry(true);
  }

  setSmoothingStrength(strength: number): void {
    const clamped = Math.min(1, Math.max(0, strength));
    if (this.smoothingStrength === clamped) return;
    this.smoothingStrength = clamped;
    this.smoother.setStrength(clamped);
    this.emitTelemetry(true);
  }

  async selectHair(hairId: string): Promise<void> {
    if (hairId === this.activeHairId && this.hairStatus === "ready") return;
    const item = HAIR_CATALOG.find((entry) => entry.id === hairId);
    if (!item) return;
    this.activeHairId = item.id;
    if (this.renderer3d) {
      await this.loadActiveHair(this.startToken);
    } else {
      this.emitTelemetry(true);
    }
  }

  dispose(): void {
    this.disposed = true;
    this.startToken += 1;
    this.cancelLoop();
    this.releaseStream();
    this.tracker.dispose();
    this.segmenter.dispose();
    this.renderer3d?.dispose();
    this.renderer3d = null;
  }

  private async loadActiveHair(token: number): Promise<void> {
    if (!this.renderer3d) return;
    const item = HAIR_CATALOG.find((entry) => entry.id === this.activeHairId) ?? HAIR_CATALOG[0];
    this.hairStatus = "loading";
    this.emitTelemetry(true);

    try {
      await this.renderer3d.setHairAsset(item.asset);
      if (this.disposed || token !== this.startToken) return;
      this.renderer3d.setAppearance(this.appearance);
      this.renderer3d.applyLighting(this.lighting.current);
      this.hairStatus = "ready";
      this.emitTelemetry(true);
    } catch (err) {
      if (this.disposed || token !== this.startToken) return;
      this.hairStatus = "error";
      this.error = createHairLoadError(err);
      this.emitTelemetry(true);
    }
  }

  private async initTracker(token: number): Promise<void> {
    if (this.tracker.isReady) {
      this.trackingStatus = "ready";
      this.trackingDelegate = this.tracker.activeDelegate;
      this.emitTelemetry(true);
      return;
    }

    this.trackingStatus = "loading";
    this.emitTelemetry(true);

    try {
      const delegate = await this.tracker.init();
      if (this.disposed || token !== this.startToken) return;
      this.trackingDelegate = delegate;
      this.trackingStatus = "ready";
      this.emitTelemetry(true);
    } catch (err) {
      if (this.disposed || token !== this.startToken) return;
      this.trackingStatus = "error";
      this.error = createTrackerLoadError(err);
      this.emitTelemetry(true);
    }
  }

  private async initSegmenter(token: number): Promise<void> {
    if (this.segmenter.isReady) {
      this.segmenterStatus = "ready";
      this.segmenterDelegate = this.segmenter.activeDelegate;
      this.emitTelemetry(true);
      return;
    }

    this.segmenterStatus = "loading";
    this.emitTelemetry(true);

    try {
      const delegate = await this.segmenter.init();
      if (this.disposed || token !== this.startToken) return;
      this.segmenterDelegate = delegate;
      this.segmenterStatus = "ready";
      this.emitTelemetry(true);
    } catch (err) {
      if (this.disposed || token !== this.startToken) return;
      this.segmenterStatus = "error";
      this.error = createSegmenterLoadError(err);
      this.emitTelemetry(true);
    }
  }

  private ensureRenderer(): void {
    if (!this.renderer3d) {
      this.renderer3d = new HeadSceneRenderer(this.canvas.width, this.canvas.height);
    } else {
      this.renderer3d.resize(this.canvas.width, this.canvas.height);
    }
    this.renderer3d.setCalibration(this.calibration);
    this.renderer3d.setAppearance(this.appearance);
    this.renderer3d.setDebugFlags(this.debug);
  }

  private readonly handleTrackEnded = (): void => {
    if (this.disposed || this.status !== "running") return;
    this.cancelLoop();
    this.releaseStream();
    this.tracker.resetFrameCache();
    this.segmenter.resetFrameCache();
    this.smoother.reset();
    this.lighting.reset();
    this.clearCanvas();
    this.resetMetrics();
    this.faceDetected = false;
    this.poseHolding = false;
    this.hairOpacity = 0;
    this.headPose = null;
    this.setError(createCameraEndedError());
  };

  private scheduleNextFrame(): void {
    this.rafId = requestAnimationFrame(this.renderFrame);
  }

  private cancelLoop(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  private releaseStream(): void {
    const [videoTrack] = this.stream?.getVideoTracks() ?? [];
    if (videoTrack) {
      videoTrack.removeEventListener("ended", this.handleTrackEnded);
    }
    stopCameraStream(this.stream, this.video);
    this.stream = null;
  }

  private setError(error: EngineErrorInfo): void {
    this.error = error;
    this.status = "error";
    this.emitTelemetry(true);
  }

  private resetMetrics(): void {
    this.frameDeltas = [];
    this.lastFrameTs = null;
    this.lastBrightnessTs = 0;
    this.brightness = null;
    this.fps = null;
    this.frameTimeMs = null;
  }

  private clearCanvas(): void {
    this.ctx.setTransform(1, 0, 0, 1, 0, 0);
    this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
  }

  private syncCanvasSize(): void {
    const vw = this.video.videoWidth;
    const vh = this.video.videoHeight;
    if (vw > 0 && vh > 0 && (this.canvas.width !== vw || this.canvas.height !== vh)) {
      this.canvas.width = vw;
      this.canvas.height = vh;
      this.renderer3d?.resize(vw, vh);
    }
  }

  private readonly renderFrame = (now: number): void => {
    if (this.disposed || this.status !== "running") return;

    this.syncCanvasSize();
    const { width, height } = this.canvas;

    if (this.video.readyState >= 2 && width > 0 && height > 0) {
      let landmarks: NormalizedLandmark[] | null = null;
      let matrixData: number[] | null = null;

      if (this.trackingStatus === "ready") {
        const result = this.tracker.detect(this.video, now);
        landmarks = result?.faceLandmarks?.[0] ?? null;
        matrixData = result?.facialTransformationMatrixes?.[0]?.data ?? null;
      }

      const segFrame =
        this.segmenterStatus === "ready" && (this.debug.removeOriginalHair || this.debug.showHairMask || this.appearance.autoLighting)
          ? this.segmenter.segment(this.video, now, 3)
          : null;

      const lightState = this.lighting.update(this.video, landmarks, segFrame, now);
      if (this.renderer3d) {
        this.renderer3d.applyLighting(lightState);
      }

      const decomposed = this.renderer3d && matrixData ? this.renderer3d.decomposeMatrix(matrixData) : null;
      this.faceDetected = landmarks !== null && decomposed !== null;
      if (decomposed) {
        this.headPose = decomposed.angles;
      }

      const smoothed = this.smoother.update(decomposed?.sample ?? null, now);
      this.poseHolding = smoothed.isHolding;
      this.hairOpacity = smoothed.opacity;
      if (!smoothed.pose) {
        this.headPose = null;
      }

      const rendered3d = this.renderer3d ? this.renderer3d.renderPose(smoothed.pose, smoothed.opacity) : false;

      // Urutan komposit di koordinat mentah lalu di-mirror sekali di tahap akhir.
      this.ctx.save();
      if (this.debug.mirror) {
        this.ctx.translate(width, 0);
        this.ctx.scale(-1, 1);
      }

      this.ctx.drawImage(this.video, 0, 0, width, height);

      if (segFrame && (this.debug.removeOriginalHair || this.debug.showHairMask)) {
        const applyPatch = this.debug.removeOriginalHair && this.faceDetected;
        if (applyPatch || this.debug.showHairMask) {
          this.hairRemoval.drawRemovalLayer(
            this.ctx,
            this.video,
            width,
            height,
            segFrame,
            landmarks,
            this.headPose?.yaw ?? 0,
            applyPatch,
            this.debug.showHairMask,
          );
        }
      }

      if (this.debug.showWireframe && landmarks) {
        drawLandmarkConnections(
          this.ctx,
          landmarks,
          FACE_TESSELATION_CONNECTIONS,
          width,
          height,
          "rgba(241, 243, 245, 0.28)",
          1,
        );
        drawLandmarkConnections(
          this.ctx,
          landmarks,
          FACE_OVAL_CONNECTIONS,
          width,
          height,
          "rgba(125, 211, 252, 0.8)",
          1.75,
        );
      }

      if (this.renderer3d && rendered3d) {
        this.ctx.drawImage(this.renderer3d.domElement, 0, 0, width, height);
      }

      this.ctx.restore();
    }

    if (this.lastFrameTs !== null) {
      const delta = now - this.lastFrameTs;
      if (delta > 0 && delta < 500) {
        this.frameDeltas.push(delta);
        if (this.frameDeltas.length > FPS_WINDOW_SIZE) {
          this.frameDeltas.shift();
        }
        const sum = this.frameDeltas.reduce((acc, v) => acc + v, 0);
        const avgDelta = sum / this.frameDeltas.length;
        this.frameTimeMs = avgDelta;
        this.fps = 1000 / avgDelta;
      }
    }
    this.lastFrameTs = now;

    if (now - this.lastBrightnessTs >= BRIGHTNESS_INTERVAL_MS) {
      this.lastBrightnessTs = now;
      this.brightness = sampleFrameBrightness(this.video, this.sampleCanvas, this.sampleCtx);
    }

    if (now - this.lastTelemetryTs >= TELEMETRY_INTERVAL_MS) {
      this.emitTelemetry(false, now);
    }

    this.scheduleNextFrame();
  };

  private emitTelemetry(force: boolean, now = performance.now()): void {
    if (!force && now - this.lastTelemetryTs < TELEMETRY_INTERVAL_MS) return;
    this.lastTelemetryTs = now;

    this.onTelemetry({
      status: this.status,
      trackingStatus: this.trackingStatus,
      trackingDelegate: this.trackingDelegate,
      segmenterStatus: this.segmenterStatus,
      segmenterDelegate: this.segmenterDelegate,
      segmenterDurationMs: this.segmenter.durationMs,
      hasBackgroundSnapshot: this.hairRemoval.hasBackground,
      hairStatus: this.hairStatus,
      activeHairId: this.activeHairId,
      faceDetected: this.faceDetected,
      poseHolding: this.poseHolding,
      hairOpacity: Number(this.hairOpacity.toFixed(2)),
      headPose: this.headPose,
      skullCoverage: this.renderer3d?.getSkullCoverage() ?? null,
      fps: this.fps !== null ? Math.round(this.fps) : null,
      frameTimeMs: this.frameTimeMs !== null ? Number(this.frameTimeMs.toFixed(1)) : null,
      videoWidth: this.video.videoWidth,
      videoHeight: this.video.videoHeight,
      brightness: this.brightness,
      isLowLight: this.brightness !== null && this.brightness < LOW_LIGHT_THRESHOLD,
      webglSupport: this.webglSupport,
      debug: this.debug,
      calibration: this.calibration,
      appearance: this.appearance,
      smoothingStrength: this.smoothingStrength,
      error: this.error,
    });
  }
}
