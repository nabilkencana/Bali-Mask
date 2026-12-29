import {
  FaceLandmarker,
  FilesetResolver,
  type FaceLandmarkerResult,
} from "@mediapipe/tasks-vision";
import type { TrackingDelegate } from "./types";

const WASM_BASE_PATH = "/wasm";
const FACE_MODEL_PATH = "/models/face_landmarker.task";

export const FACE_TESSELATION_CONNECTIONS = FaceLandmarker.FACE_LANDMARKS_TESSELATION;
export const FACE_OVAL_CONNECTIONS = FaceLandmarker.FACE_LANDMARKS_FACE_OVAL;

export function extractJawOpen(result: FaceLandmarkerResult | null): number {
  const categories = result?.faceBlendshapes?.[0]?.categories;
  if (!categories) return 0;
  const entry = categories.find((c) => c.categoryName === "jawOpen");
  return entry ? Math.max(0, Math.min(1, entry.score)) : 0;
}

export class FaceTracker {
  private landmarker: FaceLandmarker | null = null;
  private delegate: TrackingDelegate = null;
  private lastVideoTime = -1;
  private lastTimestampMs = -1;
  private lastResult: FaceLandmarkerResult | null = null;
  private lastFrameWasNew = false;

  get activeDelegate(): TrackingDelegate {
    return this.delegate;
  }

  get isReady(): boolean {
    return this.landmarker !== null;
  }

  get wasLastFrameNew(): boolean {
    return this.lastFrameWasNew;
  }

  async init(): Promise<TrackingDelegate> {
    if (this.landmarker) return this.delegate;

    const vision = await FilesetResolver.forVisionTasks(WASM_BASE_PATH);

    // Coba GPU lebih dulu agar ringan di Mac M5; jatuh ke CPU bila browser menolak WebGL delegate.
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
  ): Promise<FaceLandmarker> {
    return FaceLandmarker.createFromOptions(vision, {
      baseOptions: {
        modelAssetPath: FACE_MODEL_PATH,
        delegate,
      },
      runningMode: "VIDEO",
      outputFacialTransformationMatrixes: true,
      outputFaceBlendshapes: true,
      numFaces: 1,
      minFaceDetectionConfidence: 0.5,
      minFacePresenceConfidence: 0.5,
      minTrackingConfidence: 0.5,
    });
  }

  detect(video: HTMLVideoElement, nowMs: number): FaceLandmarkerResult | null {
    if (!this.landmarker || video.readyState < 2) return null;

    // Lewati inferensi ulang bila frame webcam belum berubah (misal layar 120 Hz, kamera 30 FPS).
    if (video.currentTime === this.lastVideoTime) {
      this.lastFrameWasNew = false;
      return this.lastResult;
    }

    // MediaPipe mewajibkan timestamp monoton naik pada mode VIDEO.
    const timestamp = nowMs > this.lastTimestampMs ? nowMs : this.lastTimestampMs + 1;
    this.lastVideoTime = video.currentTime;
    this.lastTimestampMs = timestamp;
    this.lastFrameWasNew = true;

    this.lastResult = this.landmarker.detectForVideo(video, timestamp);
    return this.lastResult;
  }

  resetFrameCache(): void {
    this.lastVideoTime = -1;
    this.lastResult = null;
    this.lastFrameWasNew = false;
  }

  dispose(): void {
    this.landmarker?.close();
    this.landmarker = null;
    this.delegate = null;
    this.resetFrameCache();
  }
}
