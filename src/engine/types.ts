import type { HairAppearanceOptions, HairCalibration } from "./hair/types";

export type EngineStatus = "idle" | "starting" | "running" | "error";

export type EngineErrorCode =
  | "camera-unsupported"
  | "camera-denied"
  | "camera-not-found"
  | "camera-busy"
  | "camera-constraints"
  | "camera-ended"
  | "webgl-unavailable"
  | "tracker-load-failed"
  | "segmenter-load-failed"
  | "hair-load-failed"
  | "unknown";

export interface EngineErrorInfo {
  code: EngineErrorCode;
  title: string;
  message: string;
  hint: string;
}

export type WebglSupport = "WebGL2" | "WebGL1" | null;
export type TrackingStatus = "idle" | "loading" | "ready" | "error";
export type TrackingDelegate = "GPU" | "CPU" | null;
export type HairLoadStatus = "idle" | "loading" | "ready" | "error";

export interface DebugFlags {
  mirror: boolean;
  showHair: boolean;
  removeOriginalHair: boolean;
  showHairMask: boolean;
  showAxes: boolean;
  showWireframe: boolean;
  showOccluder: boolean;
  showEarGuide: boolean;
  showDepthArc: boolean;
}

export interface HeadPoseAngles {
  yaw: number;
  pitch: number;
  roll: number;
}

export interface SkullCoverage {
  frontCm: number;
  backCm: number;
}

export interface EngineTelemetry {
  status: EngineStatus;
  trackingStatus: TrackingStatus;
  trackingDelegate: TrackingDelegate;
  segmenterStatus: TrackingStatus;
  segmenterDelegate: TrackingDelegate;
  segmenterDurationMs: number | null;
  hasBackgroundSnapshot: boolean;
  hairStatus: HairLoadStatus;
  activeHairId: string;
  faceDetected: boolean;
  poseHolding: boolean;
  hairOpacity: number;
  headPose: HeadPoseAngles | null;
  skullCoverage: SkullCoverage | null;
  fps: number | null;
  frameTimeMs: number | null;
  videoWidth: number;
  videoHeight: number;
  brightness: number | null;
  isLowLight: boolean;
  webglSupport: WebglSupport;
  debug: DebugFlags;
  calibration: HairCalibration;
  appearance: HairAppearanceOptions;
  smoothingStrength: number;
  error: EngineErrorInfo | null;
}

export interface MirrorEngineOptions {
  canvas: HTMLCanvasElement;
  video: HTMLVideoElement;
  initialDebug?: Partial<DebugFlags>;
  initialCalibration?: Partial<HairCalibration>;
  initialAppearance?: Partial<HairAppearanceOptions>;
  initialSmoothing?: number;
  onTelemetry: (telemetry: EngineTelemetry) => void;
}
