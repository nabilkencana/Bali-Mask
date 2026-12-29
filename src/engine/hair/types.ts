import type * as THREE from "three";

export interface HairCalibration {
  scale: number;
  widthScale: number;
  heightScale: number;
  depthScale: number;
  offsetY: number;
  offsetZ: number;
}

export const DEFAULT_HAIR_CALIBRATION: HairCalibration = {
  scale: 1,
  widthScale: 1,
  heightScale: 1,
  depthScale: 1,
  offsetY: 0,
  offsetZ: 0,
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
  dispose(): void;
}
