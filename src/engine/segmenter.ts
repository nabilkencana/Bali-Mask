import { FilesetResolver, ImageSegmenter } from "@mediapipe/tasks-vision";
import type { TrackingDelegate } from "./types";

const WASM_BASE_PATH = "/wasm";
const SEGMENTER_MODEL_PATH = "/models/selfie_multiclass_256x256.tflite";
// Perkecil input ke 256x144 agar MediaPipe tidak meng-upsample output ke 1280x720 (224 ms -> ~34 ms).
const INPUT_WIDTH = 256;
const INPUT_HEIGHT = 144;

export interface HairSegmentationFrame {
  version: number;
  width: number;
  height: number;
  hair: Float32Array;
  faceSkin: Float32Array;
  background: Float32Array;
}

export class HairSegmenter {
  private segmenter: ImageSegmenter | null = null;
  private delegate: TrackingDelegate = null;
  private hairIdx = 1;
  private faceSkinIdx = 3;
  private bgIdx = 0;

  private readonly inputCanvas: HTMLCanvasElement;
  private readonly inputCtx: CanvasRenderingContext2D;

  private lastTimestampMs = -1;
  private lastVideoTime = -1;
  private frameCounter = 0;
  private lastFrame: HairSegmentationFrame | null = null;
  private lastDurationMs: number | null = null;

  constructor() {
    this.inputCanvas = document.createElement("canvas");
    this.inputCanvas.width = INPUT_WIDTH;
    this.inputCanvas.height = INPUT_HEIGHT;
    const ctx = this.inputCanvas.getContext("2d");
    if (!ctx) {
      throw new Error("Gagal membuat kanvas input segmentasi.");
    }
    this.inputCtx = ctx;
  }

  get activeDelegate(): TrackingDelegate {
    return this.delegate;
  }

  get durationMs(): number | null {
    return this.lastDurationMs;
  }

  get isReady(): boolean {
    return this.segmenter !== null;
  }

  async init(): Promise<TrackingDelegate> {
    if (this.segmenter) return this.delegate;

    const vision = await FilesetResolver.forVisionTasks(WASM_BASE_PATH);

    // Gunakan GPU dulu; jatuh ke CPU bila browser menolak WebGL delegate untuk ImageSegmenter.
    try {
      this.segmenter = await this.createSegmenter(vision, "GPU");
      this.delegate = "GPU";
    } catch {
      this.segmenter = await this.createSegmenter(vision, "CPU");
      this.delegate = "CPU";
    }

    const labels = this.segmenter.getLabels();
    const hIdx = labels.findIndex((label) => label.toLowerCase().includes("hair"));
    const fIdx = labels.findIndex((label) => label.toLowerCase().includes("face"));
    const bIdx = labels.findIndex((label) => label.toLowerCase().includes("background"));
    if (hIdx >= 0) this.hairIdx = hIdx;
    if (fIdx >= 0) this.faceSkinIdx = fIdx;
    if (bIdx >= 0) this.bgIdx = bIdx;

    return this.delegate;
  }

  private async createSegmenter(
    vision: Awaited<ReturnType<typeof FilesetResolver.forVisionTasks>>,
    delegate: "GPU" | "CPU",
  ): Promise<ImageSegmenter> {
    return ImageSegmenter.createFromOptions(vision, {
      baseOptions: {
        modelAssetPath: SEGMENTER_MODEL_PATH,
        delegate,
      },
      runningMode: "VIDEO",
      outputConfidenceMasks: true,
      outputCategoryMask: false,
    });
  }

  // Jalankan segmentasi tiap `everyNFrames` frame video baru agar render tetap ringan.
  segment(video: HTMLVideoElement, nowMs: number, everyNFrames = 3): HairSegmentationFrame | null {
    if (!this.segmenter || video.readyState < 2) return null;

    if (video.currentTime === this.lastVideoTime) {
      return this.lastFrame;
    }
    this.lastVideoTime = video.currentTime;
    this.frameCounter += 1;

    if (this.lastFrame !== null && this.frameCounter % everyNFrames !== 0) {
      return this.lastFrame;
    }

    const timestamp = nowMs > this.lastTimestampMs ? nowMs : this.lastTimestampMs + 1;
    this.lastTimestampMs = timestamp;

    const t0 = performance.now();
    this.inputCtx.drawImage(video, 0, 0, INPUT_WIDTH, INPUT_HEIGHT);
    const result = this.segmenter.segmentForVideo(this.inputCanvas, timestamp);
    try {
      const masks = result.confidenceMasks;
      if (!masks || masks.length === 0) return this.lastFrame;

      const hairMask = masks[this.hairIdx];
      const faceMask = masks[this.faceSkinIdx];
      const bgMask = masks[this.bgIdx];
      if (!hairMask || !bgMask) return this.lastFrame;

      const width = hairMask.width;
      const height = hairMask.height;
      const len = width * height;

      if (!this.lastFrame || this.lastFrame.width !== width || this.lastFrame.height !== height) {
        this.lastFrame = {
          version: 1,
          width,
          height,
          hair: new Float32Array(len),
          faceSkin: new Float32Array(len),
          background: new Float32Array(len),
        };
      } else {
        this.lastFrame.version += 1;
      }

      this.lastFrame.hair.set(hairMask.getAsFloat32Array());
      this.lastFrame.background.set(bgMask.getAsFloat32Array());
      if (faceMask) {
        this.lastFrame.faceSkin.set(faceMask.getAsFloat32Array());
      } else {
        this.lastFrame.faceSkin.fill(0);
      }

      this.lastDurationMs = Number((performance.now() - t0).toFixed(1));
      return this.lastFrame;
    } finally {
      if (result.confidenceMasks) {
        for (const mask of result.confidenceMasks) mask.close();
      }
      result.categoryMask?.close();
    }
  }

  resetFrameCache(): void {
    this.lastVideoTime = -1;
    this.frameCounter = 0;
    this.lastFrame = null;
    this.lastDurationMs = null;
  }

  dispose(): void {
    this.segmenter?.close();
    this.segmenter = null;
    this.delegate = null;
    this.resetFrameCache();
  }
}
