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
  createWebglUnavailableError,
  mapCameraError,
} from "./errors";
import type { EngineErrorInfo, EngineStatus, EngineTelemetry, MirrorEngineOptions, WebglSupport } from "./types";

const FPS_WINDOW_SIZE = 30;
const TELEMETRY_INTERVAL_MS = 250;
const BRIGHTNESS_INTERVAL_MS = 500;
const LOW_LIGHT_THRESHOLD = 55;

export class MirrorEngine {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly video: HTMLVideoElement;
  private readonly onTelemetry: (telemetry: EngineTelemetry) => void;
  private readonly sampleCanvas: HTMLCanvasElement;
  private readonly sampleCtx: CanvasRenderingContext2D;
  private readonly webglSupport: WebglSupport;

  private stream: MediaStream | null = null;
  private rafId: number | null = null;
  private disposed = false;
  private startToken = 0;

  private status: EngineStatus = "idle";
  private mirror: boolean;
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
    this.mirror = options.initialMirror ?? true;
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

      // Batalkan bila stop() atau dispose() dipanggil saat pengguna masih memilih izin kamera.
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

      if (!this.webglSupport) {
        this.error = createWebglUnavailableError();
      }

      this.status = "running";
      this.emitTelemetry(true);
      this.scheduleNextFrame();
    } catch (err) {
      if (this.disposed || token !== this.startToken) return;
      this.setError(mapCameraError(err));
    }
  }

  stop(): void {
    this.startToken += 1;
    this.cancelLoop();
    this.releaseStream();
    this.clearCanvas();
    this.resetMetrics();
    this.error = null;
    this.status = "idle";
    this.emitTelemetry(true);
  }

  setMirror(enabled: boolean): void {
    if (this.mirror === enabled) return;
    this.mirror = enabled;
    this.emitTelemetry(true);
  }

  dispose(): void {
    this.disposed = true;
    this.startToken += 1;
    this.cancelLoop();
    this.releaseStream();
  }

  private readonly handleTrackEnded = (): void => {
    if (this.disposed || this.status !== "running") return;
    this.cancelLoop();
    this.releaseStream();
    this.clearCanvas();
    this.resetMetrics();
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
    }
  }

  private readonly renderFrame = (now: number): void => {
    if (this.disposed || this.status !== "running") return;

    this.syncCanvasSize();
    const { width, height } = this.canvas;

    if (this.video.readyState >= 2 && width > 0 && height > 0) {
      // Mirror hanya diterapkan di komposit akhir agar koordinat pelacakan 3D tidak terbalik.
      this.ctx.save();
      if (this.mirror) {
        this.ctx.translate(width, 0);
        this.ctx.scale(-1, 1);
      }
      this.ctx.drawImage(this.video, 0, 0, width, height);
      this.ctx.restore();
    }

    if (this.lastFrameTs !== null) {
      const delta = now - this.lastFrameTs;
      // Abaikan jeda panjang saat tab disembunyikan agar rata-rata FPS tetap jujur.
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
      fps: this.fps !== null ? Math.round(this.fps) : null,
      frameTimeMs: this.frameTimeMs !== null ? Number(this.frameTimeMs.toFixed(1)) : null,
      videoWidth: this.video.videoWidth,
      videoHeight: this.video.videoHeight,
      brightness: this.brightness,
      isLowLight: this.brightness !== null && this.brightness < LOW_LIGHT_THRESHOLD,
      webglSupport: this.webglSupport,
      mirror: this.mirror,
      error: this.error,
    });
  }
}
