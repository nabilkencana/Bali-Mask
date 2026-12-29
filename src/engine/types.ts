import type { GestureState } from "./handGesture";
import type { MaskCatalogEntry } from "./maskLoader";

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
  | "mask-load-failed"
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
export type MaskLoadStatus = "idle" | "loading" | "ready" | "error";

export interface DebugFlags {
  mirror: boolean;
  showMask: boolean;
  autoLight: boolean;
  handOcclusion: boolean;
  showHandDebug: boolean;
  showWireframe: boolean;
  showAxes: boolean;
  showOccluder: boolean;
  showDepthArc: boolean;
}

export interface HeadPoseAngles {
  yaw: number;
  pitch: number;
  roll: number;
}

export interface CameraLightSample {
  exposure: number;
  tint: [number, number, number];
  dirX: number;
  dirY: number;
}

export interface AutoFitInfo {
  faceWidthCm: number;
  faceHeightCm: number;
  locked: boolean;
}

export interface EngineTelemetry {
  status: EngineStatus;
  trackingStatus: TrackingStatus;
  trackingDelegate: TrackingDelegate;
  handStatus: TrackingStatus;
  handDelegate: TrackingDelegate;
  handsDetected: number;
  handOccluding: boolean;
  gestureState: GestureState;
  coverProgress: number;
  gestureCount: number;
  maskRevealed: boolean;
  maskStatus: MaskLoadStatus;
  maskCatalog: MaskCatalogEntry[];
  activeMask: MaskCatalogEntry | null;
  activeMaskIndex: number;
  lastSnapshotName: string | null;
  autoFit: AutoFitInfo | null;
  faceDetected: boolean;
  poseHolding: boolean;
  poseOpacity: number;
  headPose: HeadPoseAngles | null;
  jawOpen: number;
  fps: number | null;
  frameTimeMs: number | null;
  videoWidth: number;
  videoHeight: number;
  brightness: number | null;
  isLowLight: boolean;
  webglSupport: WebglSupport;
  debug: DebugFlags;
  error: EngineErrorInfo | null;
}

export interface MirrorEngineOptions {
  canvas: HTMLCanvasElement;
  video: HTMLVideoElement;
  initialDebug?: Partial<DebugFlags>;
  onTelemetry: (telemetry: EngineTelemetry) => void;
}
