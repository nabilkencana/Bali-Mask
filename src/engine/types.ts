import type { HairCalibration } from "./hair/types";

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
  showAxes: boolean;
  showWireframe: boolean;
  showOccluder: boolean;
  showDepthArc: boolean;
}

export interface HeadPoseAngles {
  yaw: number;
  pitch: number;
  roll: number;
}

export interface EngineTelemetry {
  status: EngineStatus;
  trackingStatus: TrackingStatus;
  trackingDelegate: TrackingDelegate;
  hairStatus: HairLoadStatus;
  activeHairId: string;
  faceDetected: boolean;
  poseHolding: boolean;
  hairOpacity: number;
  headPose: HeadPoseAngles | null;
  fps: number | null;
  frameTimeMs: number | null;
  videoWidth: number;
  videoHeight: number;
  brightness: number | null;
  isLowLight: boolean;
  webglSupport: WebglSupport;
  debug: DebugFlags;
  calibration: HairCalibration;
  smoothingStrength: number;
  error: EngineErrorInfo | null;
}

export interface MirrorEngineOptions {
  canvas: HTMLCanvasElement;
  video: HTMLVideoElement;
  initialDebug?: Partial<DebugFlags>;
  initialCalibration?: Partial<HairCalibration>;
  initialSmoothing?: number;
  onTelemetry: (telemetry: EngineTelemetry) => void;
}
