import type * as THREE from "three";
import type { HairLightingState } from "../lighting";

export interface HairCalibration {
  scale: number;
  widthScale: number;
  heightScale: number;
  depthScale: number;
  offsetY: number;
  offsetZ: number;
  foreheadWidth: number;
  earOffsetX: number;
  earOffsetY: number;
  earOffsetZ: number;
  earScale: number;
}

export const DEFAULT_HAIR_CALIBRATION: HairCalibration = {
  scale: 1,
  widthScale: 1,
  heightScale: 1,
  depthScale: 1,
  offsetY: 0,
  offsetZ: 0,
  foreheadWidth: 0.6,
  earOffsetX: 8.0,
  earOffsetY: -1.3,
  earOffsetZ: -3.0,
  earScale: 1.15,
};

export interface HairAppearanceOptions {
  autoLighting: boolean;
  colorMatchStrength: number;
  brightness: number;
}

export const DEFAULT_HAIR_APPEARANCE: HairAppearanceOptions = {
  autoLighting: true,
  colorMatchStrength: 0.78,
  brightness: 1.0,
};

export interface MultiViewHairSpec {
  kind: "multiview";
  id: string;
  label: string;
  basePath: string;
  metaPath: string;
}

export interface GlbHairSpec {
  kind: "glb";
  id: string;
  label: string;
  url: string;
  nodeName?: string;
  rotationY?: number;
  showScalp?: boolean;
  colorTintMode?: "greyscale-hair" | "authored";
  baseColorBoost?: number;
  targetSize?: { width: number; height: number; depth: number };
  baseOffsetY?: number;
  baseOffsetZ?: number;
  baseScale?: number;
}

export type HairAssetSpec = MultiViewHairSpec | GlbHairSpec;

export interface HairCatalogItem {
  id: string;
  name: string;
  summary: string;
  asset: HairAssetSpec;
}

export interface HairAssetHandle {
  id: string;
  group: THREE.Group;
  setOpacity(opacity: number): void;
  applyCalibration(calibration: HairCalibration): void;
  setLighting(lighting: HairLightingState, appearance: HairAppearanceOptions): void;
  getDepthBounds?(): { frontCm: number; backCm: number };
  dispose(): void;
}
