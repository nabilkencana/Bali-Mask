import {
  FilesetResolver,
  HandLandmarker,
  type HandLandmarkerResult,
} from "@mediapipe/tasks-vision";
import type { TrackingDelegate } from "./types";

const WASM_BASE_PATH = "/wasm";
const HAND_MODEL_PATH = "/models/hand_landmarker.task";

export const HAND_CONNECTIONS = HandLandmarker.HAND_CONNECTIONS;

export class HandTracker {
  private landmarker: HandLandmarker | null = null;
  private delegate: TrackingDelegate = null;
  private lastVideoTime = -1;
  private lastTimestampMs = -1;
  private lastResult: HandLandmarkerResult | null = null;

  get activeDelegate(): TrackingDelegate {
    return this.delegate;
  }

  get isReady(): boolean {
    return this.landmarker !== null;
  }

  async init(): Promise<TrackingDelegate> {
    if (this.landmarker) return this.delegate;

    const vision = await FilesetResolver.forVisionTasks(WASM_BASE_PATH);

    // Coba GPU lebih dulu agar ringan bersama FaceLandmarker; jatuh ke CPU bila WebGL delegate ditolak.
    try {
      this.landmarker = await this.createLandmarker(vision, "GPU");
      this.delegate = "GPU";
    } catch {
      this.landmarker = await this.createLandmarker(vision, "CPU");
      this.delegate = "CPU";
    }

    return this.delegate;
  }

  private async createLandmarker(
    vision: Awaited<ReturnType<typeof FilesetResolver.forVisionTasks>>,
    delegate: "GPU" | "CPU",
  ): Promise<HandLandmarker> {
    return HandLandmarker.createFromOptions(vision, {
      baseOptions: {
        modelAssetPath: HAND_MODEL_PATH,
        delegate,
      },
      runningMode: "VIDEO",
      numHands: 2,
      minHandDetectionConfidence: 0.5,
      minHandPresenceConfidence: 0.5,
      minTrackingConfidence: 0.5,
    });
  }

  detect(video: HTMLVideoElement, nowMs: number): HandLandmarkerResult | null {
    if (!this.landmarker || video.readyState < 2) return null;

    // Lewati inferensi ulang pada frame webcam yang sama supaya tidak menguras GPU/CPU.
    if (video.currentTime === this.lastVideoTime) {
      return this.lastResult;
    }

    const timestamp = nowMs > this.lastTimestampMs ? nowMs : this.lastTimestampMs + 1;
    this.lastVideoTime = video.currentTime;
    this.lastTimestampMs = timestamp;

    this.lastResult = this.landmarker.detectForVideo(video, timestamp);
    return this.lastResult;
  }

  resetFrameCache(): void {
    this.lastVideoTime = -1;
    this.lastResult = null;
  }

  dispose(): void {
    this.landmarker?.close();
    this.landmarker = null;
    this.delegate = null;
    this.resetFrameCache();
  }
}
