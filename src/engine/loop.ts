import type { NormalizedLandmark } from "@mediapipe/tasks-vision";
import { FaceAutoFitter } from "./autoFit";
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
  createMaskLoadError,
  createTrackerLoadError,
  createWebglUnavailableError,
  mapCameraError,
} from "./errors";
import { CoverRevealGesture, doesAnyHandOverlapFace, type GestureState } from "./handGesture";
import { HandOcclusionLayer } from "./handOcclusion";
import { HAND_CONNECTIONS, HandTracker } from "./handTracker";
import { loadMaskCatalog, type MaskCatalogEntry } from "./maskLoader";
import { HeadSceneRenderer } from "./renderer";
import { HeadPoseSmoother } from "./smoothing";
import {
  extractJawOpen,
  FACE_OVAL_CONNECTIONS,
  FACE_TESSELATION_CONNECTIONS,
  FaceTracker,
} from "./tracker";
import type {
  AutoFitInfo,
  CameraLightSample,
  DebugFlags,
  EngineErrorInfo,
  EngineStatus,
  EngineTelemetry,
  HeadPoseAngles,
  MaskLoadStatus,
  MirrorEngineOptions,
  TrackingDelegate,
  TrackingStatus,
  WebglSupport,
} from "./types";

const FPS_WINDOW_SIZE = 30;
const TELEMETRY_INTERVAL_MS = 180;
const BRIGHTNESS_INTERVAL_MS = 300;
const LOW_LIGHT_THRESHOLD = 55;

const DEFAULT_DEBUG: DebugFlags = {
  mirror: true,
  showMask: true,
  autoLight: true,
  handOcclusion: true,
  showHandDebug: false,
  showWireframe: false,
  showAxes: false,
  showOccluder: false,
  showDepthArc: false,
};

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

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
  private readonly handTracker = new HandTracker();
  private readonly gesture = new CoverRevealGesture({ holdCoverMs: 300, cooldownMs: 1200, revealBadgeMs: 450 });
  private readonly handOcclusionLayer = new HandOcclusionLayer();
  private readonly smoother = new HeadPoseSmoother({ strength: 0.12 });
  private readonly autoFitter = new FaceAutoFitter(0.14);
  private renderer3d: HeadSceneRenderer | null = null;

  private stream: MediaStream | null = null;
  private rafId: number | null = null;
  private disposed = false;
  private startToken = 0;

  private status: EngineStatus = "idle";
  private trackingStatus: TrackingStatus = "idle";
  private trackingDelegate: TrackingDelegate = null;
  private handStatus: TrackingStatus = "idle";
  private handDelegate: TrackingDelegate = null;
  private handsDetected = 0;
  private handOccluding = false;
  private gestureState: GestureState = "TERLIHAT";
  private coverProgress = 0;
  private gestureCount = 0;
  private maskStatus: MaskLoadStatus = "idle";
  private maskCatalog: MaskCatalogEntry[] = [];
  private activeMask: MaskCatalogEntry | null = null;
  private activeMaskIndex = 0;
  private lastSnapshotName: string | null = null;
  private autoFitInfo: AutoFitInfo | null = null;
  private faceDetected = false;
  private poseHolding = false;
  private poseOpacity = 0;
  private headPose: HeadPoseAngles | null = null;
  private jawOpen = 0;
  private lightState: CameraLightSample = { exposure: 1, tint: [1, 1, 1], dirX: 0.35, dirY: 0.4 };
  private debug: DebugFlags;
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
      this.autoFitter.reset();
      this.gesture.reset();
      this.autoFitInfo = null;
      this.handsDetected = 0;
      this.handOccluding = false;
      this.gestureState = "TERLIHAT";
      this.coverProgress = 0;

      if (!this.webglSupport) {
        this.error = createWebglUnavailableError();
      } else {
        this.ensureRenderer();
        void this.initFirstMask(token);
      }

      this.status = "running";
      this.emitTelemetry(true);
      this.scheduleNextFrame();

      void this.initTracker(token);
      void this.initHandTracker(token);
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
    this.handTracker.resetFrameCache();
    this.smoother.reset();
    this.autoFitter.reset();
    this.gesture.reset();
    this.clearCanvas();
    this.resetMetrics();
    this.faceDetected = false;
    this.handsDetected = 0;
    this.handOccluding = false;
    this.gestureState = "TERLIHAT";
    this.coverProgress = 0;
    this.poseHolding = false;
    this.poseOpacity = 0;
    this.headPose = null;
    this.autoFitInfo = null;
    this.jawOpen = 0;
    this.error = null;
    this.status = "idle";
    this.emitTelemetry(true);
  }

  setDebugFlag<K extends keyof DebugFlags>(key: K, value: DebugFlags[K]): void {
    if (this.debug[key] === value) return;
    this.debug = { ...this.debug, [key]: value };
    this.renderer3d?.setDebugFlags(this.debug);
    if (key === "autoLight") {
      this.renderer3d?.applyLighting(value ? this.lightState : null);
    }
    this.emitTelemetry(true);
  }

  async selectMask(maskId: string): Promise<void> {
    if (this.disposed || !this.renderer3d || this.maskCatalog.length === 0) return;
    const idx = this.maskCatalog.findIndex((m) => m.id === maskId);
    if (idx < 0 || idx === this.activeMaskIndex && this.maskStatus === "ready") return;
    await this.loadMaskAtIndex(idx, this.startToken);
  }

  async prevMask(): Promise<void> {
    if (this.disposed || !this.renderer3d || this.maskCatalog.length <= 1) return;
    const prevIdx = (this.activeMaskIndex - 1 + this.maskCatalog.length) % this.maskCatalog.length;
    await this.loadMaskAtIndex(prevIdx, this.startToken);
  }

  async nextMask(): Promise<void> {
    if (this.disposed || !this.renderer3d || this.maskCatalog.length <= 1) return;
    const nextIdx = (this.activeMaskIndex + 1) % this.maskCatalog.length;
    await this.loadMaskAtIndex(nextIdx, this.startToken);
  }

  captureSnapshot(): string | null {
    if (this.status !== "running" || this.canvas.width <= 0 || this.canvas.height <= 0) return null;
    try {
      const dataUrl = this.canvas.toDataURL("image/png");
      const slug = this.activeMask?.id ?? "topeng";
      const fileName = `cermin-${slug}.png`;
      const link = document.createElement("a");
      link.href = dataUrl;
      link.download = fileName;
      link.click();
      this.lastSnapshotName = fileName;
      this.emitTelemetry(true);
      return fileName;
    } catch {
      return null;
    }
  }

  dispose(): void {
    this.disposed = true;
    this.startToken += 1;
    this.cancelLoop();
    this.releaseStream();
    this.tracker.dispose();
    this.handTracker.dispose();
    this.renderer3d?.dispose();
    this.renderer3d = null;
  }

  private async initFirstMask(token: number): Promise<void> {
    if (!this.renderer3d) return;
    this.maskStatus = "loading";
    this.emitTelemetry(true);

    try {
      const catalog = await loadMaskCatalog();
      if (this.disposed || token !== this.startToken) return;
      this.maskCatalog = catalog;
      await this.loadMaskAtIndex(0, token);
    } catch (err) {
      if (this.disposed || token !== this.startToken) return;
      this.maskStatus = "error";
      this.error = createMaskLoadError(err);
      this.emitTelemetry(true);
    }
  }

  private async loadMaskAtIndex(idx: number, token: number): Promise<void> {
    if (!this.renderer3d) return;
    const entry = this.maskCatalog[idx];
    if (!entry) return;
    this.activeMaskIndex = idx;
    this.activeMask = entry;
    this.maskStatus = "loading";
    this.emitTelemetry(true);

    try {
      await this.renderer3d.setMask(entry);
      if (this.disposed || token !== this.startToken || this.activeMaskIndex !== idx) return;
      this.maskStatus = "ready";
      this.emitTelemetry(true);
    } catch (err) {
      if (this.disposed || token !== this.startToken || this.activeMaskIndex !== idx) return;
      this.maskStatus = "error";
      this.error = createMaskLoadError(err);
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

  private async initHandTracker(token: number): Promise<void> {
    if (this.handTracker.isReady) {
      this.handStatus = "ready";
      this.handDelegate = this.handTracker.activeDelegate;
      this.emitTelemetry(true);
      return;
    }

    this.handStatus = "loading";
    this.emitTelemetry(true);

    try {
      const delegate = await this.handTracker.init();
      if (this.disposed || token !== this.startToken) return;
      this.handDelegate = delegate;
      this.handStatus = "ready";
      this.emitTelemetry(true);
    } catch {
      if (this.disposed || token !== this.startToken) return;
      // Kegagalan pelacak tangan tidak memutus pelacakan wajah; tombol cadangan tetap bisa dipakai.
      this.handStatus = "error";
      this.emitTelemetry(true);
    }
  }

  private sampleCameraLight(): void {
    const w = this.sampleCanvas.width;
    const h = this.sampleCanvas.height;
    this.sampleCtx.drawImage(this.video, 0, 0, w, h);
    const data = this.sampleCtx.getImageData(0, 0, w, h).data;

    let rSum = 0;
    let gSum = 0;
    let bSum = 0;
    let centerCount = 0;
    let fullLumSum = 0;
    let leftLum = 0;
    let rightLum = 0;
    let topLum = 0;
    let bottomLum = 0;
    const halfW = w / 2;
    const halfH = h / 2;
    const minCX = w * 0.25;
    const maxCX = w * 0.75;
    const minCY = h * 0.15;
    const maxCY = h * 0.85;
    const count = w * h;

    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const i = (y * w + x) * 4;
        const r = data[i];
        const g = data[i + 1];
        const b = data[i + 2];
        const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        fullLumSum += lum;
        // Ambil warna dan terang dari area tengah (lokasi wajah) supaya tembok putih latar tidak membuat topeng silau.
        if (x >= minCX && x <= maxCX && y >= minCY && y <= maxCY) {
          rSum += r;
          gSum += g;
          bSum += b;
          centerCount += 1;
        }
        if (x < halfW) leftLum += lum;
        else rightLum += lum;
        if (y < halfH) topLum += lum;
        else bottomLum += lum;
      }
    }

    const safeCenter = Math.max(1, centerCount);
    const avgR = rSum / safeCenter;
    const avgG = gSum / safeCenter;
    const avgB = bSum / safeCenter;
    const centerLum = Math.max(20, 0.2126 * avgR + 0.7152 * avgG + 0.0722 * avgB);
    const avgLum = Math.max(20, fullLumSum / count);
    const avgAll = Math.max(16, (avgR + avgG + avgB) / 3);

    const halfCount = count / 2;
    const lrDiff = rightLum / halfCount - leftLum / halfCount;
    const tbDiff = topLum / halfCount - bottomLum / halfCount;

    const targetExp = clamp(centerLum / 145, 0.78, 1.08);
    const targetTintR = clamp(avgR / avgAll, 0.88, 1.12);
    const targetTintG = clamp(avgG / avgAll, 0.9, 1.08);
    const targetTintB = clamp(avgB / avgAll, 0.88, 1.14);
    const targetDirX = clamp(lrDiff / Math.max(avgLum * 0.45, 22), -1, 1);
    const targetDirY = clamp(tbDiff / Math.max(avgLum * 0.45, 22), -0.6, 1);

    const alpha = 0.22;
    this.lightState.exposure += (targetExp - this.lightState.exposure) * alpha;
    this.lightState.tint[0] += (targetTintR - this.lightState.tint[0]) * alpha;
    this.lightState.tint[1] += (targetTintG - this.lightState.tint[1]) * alpha;
    this.lightState.tint[2] += (targetTintB - this.lightState.tint[2]) * alpha;
    this.lightState.dirX += (targetDirX - this.lightState.dirX) * alpha;
    this.lightState.dirY += (targetDirY - this.lightState.dirY) * alpha;
  }

  private ensureRenderer(): void {
    if (!this.renderer3d) {
      this.renderer3d = new HeadSceneRenderer(this.canvas.width, this.canvas.height);
    } else {
      this.renderer3d.resize(this.canvas.width, this.canvas.height);
    }
    this.renderer3d.setDebugFlags(this.debug);
    this.renderer3d.applyLighting(this.debug.autoLight ? this.lightState : null);
  }

  private readonly handleTrackEnded = (): void => {
    if (this.disposed || this.status !== "running") return;
    this.cancelLoop();
    this.releaseStream();
    this.tracker.resetFrameCache();
    this.handTracker.resetFrameCache();
    this.smoother.reset();
    this.autoFitter.reset();
    this.gesture.reset();
    this.clearCanvas();
    this.resetMetrics();
    this.faceDetected = false;
    this.handsDetected = 0;
    this.handOccluding = false;
    this.gestureState = "TERLIHAT";
    this.coverProgress = 0;
    this.poseHolding = false;
    this.poseOpacity = 0;
    this.headPose = null;
    this.autoFitInfo = null;
    this.jawOpen = 0;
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

      let isNewFrame = false;
      let hands: NormalizedLandmark[][] = [];
      if (this.trackingStatus === "ready") {
        const result = this.tracker.detect(this.video, now);
        isNewFrame = this.tracker.wasLastFrameNew;
        landmarks = result?.faceLandmarks?.[0] ?? null;
        matrixData = result?.facialTransformationMatrixes?.[0]?.data ?? null;
        this.jawOpen = extractJawOpen(result);
      }

      if (this.handStatus === "ready") {
        const handResult = this.handTracker.detect(this.video, now);
        hands = handResult?.landmarks ?? [];
      }
      this.handsDetected = hands.length;

      const gestureOut = this.gesture.update(hands, landmarks, now);
      this.gestureState = gestureOut.state;
      this.coverProgress = gestureOut.coverProgress;
      if (gestureOut.triggered) {
        // Gestur tutup-buka mengganti ke topeng berikutnya tanpa pernah meninggalkan wajah tanpa topeng.
        this.gestureCount += 1;
        void this.nextMask();
        this.emitTelemetry(true, now);
      }

      const decomposed = this.renderer3d && matrixData ? this.renderer3d.decomposeMatrix(matrixData) : null;
      this.faceDetected = landmarks !== null && decomposed !== null;
      if (decomposed) {
        this.headPose = decomposed.angles;
      }

      const handOverlapsFace = doesAnyHandOverlapFace(hands, this.gesture.faceBox);
      const keepMaskHeld = handOverlapsFace || gestureOut.isCovering || gestureOut.state === "TERTUTUP";
      const smoothed = this.smoother.update(decomposed?.sample ?? null, now, isNewFrame, keepMaskHeld);
      this.poseHolding = smoothed.isHolding;
      this.poseOpacity = smoothed.opacity;

      if (!smoothed.pose) {
        this.headPose = null;
        this.jawOpen = 0;
        // Reset baseline ukuran wajah saat orang keluar agar pengguna berikutnya langsung diukur ulang.
        this.autoFitter.reset();
        this.autoFitInfo = null;
      } else if (this.renderer3d && this.activeMask) {
        const fit = this.autoFitter.update(
          landmarks,
          decomposed?.sample ?? null,
          decomposed?.angles ?? null,
          this.renderer3d.aspect,
          this.activeMask.fit,
        );
        this.renderer3d.applyAutoFit(fit);
        this.autoFitInfo = {
          faceWidthCm: fit.userFaceWidthCm,
          faceHeightCm: fit.userFaceHeightCm,
          locked: fit.locked,
        };
      }

      if (this.renderer3d) {
        this.renderer3d.applyLighting(this.debug.autoLight ? this.lightState : null);
      }

      const rendered3d = this.renderer3d ? this.renderer3d.renderPose(smoothed.pose, smoothed.opacity) : false;
      const maskVisible = rendered3d && this.debug.showMask && smoothed.opacity > 0.01;
      this.handOccluding = this.debug.handOcclusion && maskVisible && handOverlapsFace;

      // Mirror hanya diterapkan pada hasil komposit akhir agar koordinat 3D tetap akurat.
      this.ctx.save();
      if (this.debug.mirror) {
        this.ctx.translate(width, 0);
        this.ctx.scale(-1, 1);
      }

      this.ctx.drawImage(this.video, 0, 0, width, height);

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
          "rgba(125, 211, 252, 0.85)",
          1.75,
        );
      }

      if (this.renderer3d && rendered3d) {
        this.ctx.drawImage(this.renderer3d.domElement, 0, 0, width, height);
      }

      // Lapisan 4: piksel tangan asli digambar di atas topeng bila tangan berada di depan wajah.
      if (this.handOccluding) {
        this.handOcclusionLayer.drawHandVideoOverlay(
          this.ctx,
          this.video,
          hands,
          HAND_CONNECTIONS,
          width,
          height,
        );
      }

      if (this.debug.showHandDebug) {
        this.handOcclusionLayer.drawDebugOverlay(
          this.ctx,
          hands,
          HAND_CONNECTIONS,
          this.gesture.faceBox,
          width,
          height,
          gestureOut.isCovering,
        );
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
      this.sampleCameraLight();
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
      handStatus: this.handStatus,
      handDelegate: this.handDelegate,
      handsDetected: this.handsDetected,
      handOccluding: this.handOccluding,
      gestureState: this.gestureState,
      coverProgress: Number(this.coverProgress.toFixed(2)),
      gestureCount: this.gestureCount,
      maskRevealed: true,
      maskStatus: this.maskStatus,
      maskCatalog: this.maskCatalog,
      activeMask: this.activeMask,
      activeMaskIndex: this.activeMaskIndex,
      lastSnapshotName: this.lastSnapshotName,
      autoFit: this.autoFitInfo,
      faceDetected: this.faceDetected,
      poseHolding: this.poseHolding,
      poseOpacity: Number(this.poseOpacity.toFixed(2)),
      headPose: this.headPose,
      jawOpen: Number(this.jawOpen.toFixed(2)),
      fps: this.fps !== null ? Math.round(this.fps) : null,
      frameTimeMs: this.frameTimeMs !== null ? Number(this.frameTimeMs.toFixed(1)) : null,
      videoWidth: this.video.videoWidth,
      videoHeight: this.video.videoHeight,
      brightness: this.brightness,
      isLowLight: this.brightness !== null && this.brightness < LOW_LIGHT_THRESHOLD,
      webglSupport: this.webglSupport,
      debug: this.debug,
      error: this.error,
    });
  }
}
