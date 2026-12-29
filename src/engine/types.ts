export type EngineStatus = "idle" | "starting" | "running" | "error";

export type EngineErrorCode =
  | "camera-unsupported"
  | "camera-denied"
  | "camera-not-found"
  | "camera-busy"
  | "camera-constraints"
  | "camera-ended"
  | "webgl-unavailable"
  | "unknown";

export interface EngineErrorInfo {
  code: EngineErrorCode;
  title: string;
  message: string;
  hint: string;
}

export type WebglSupport = "WebGL2" | "WebGL1" | null;

export interface EngineTelemetry {
  status: EngineStatus;
  fps: number | null;
  frameTimeMs: number | null;
  videoWidth: number;
  videoHeight: number;
  brightness: number | null;
  isLowLight: boolean;
  webglSupport: WebglSupport;
  mirror: boolean;
  error: EngineErrorInfo | null;
}

export interface MirrorEngineOptions {
  canvas: HTMLCanvasElement;
  video: HTMLVideoElement;
  initialMirror?: boolean;
  onTelemetry: (telemetry: EngineTelemetry) => void;
}
