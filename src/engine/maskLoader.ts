import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import type { AutoFitResult, MaskFitSpec } from "./autoFit";

export interface MaskIntrinsicAlign {
  rotXDeg: number;
  rotYDeg: number;
  rotZDeg: number;
}

export interface MaskCatalogEntry {
  id: string;
  name: string;
  url: string;
  sourceUrl: string;
  credit: string;
  license: string;
  hasEyeHoles: boolean;
  hasSeparateJaw: boolean;
  sacredStatus: string;
  intrinsicAlign: MaskIntrinsicAlign;
  fit: MaskFitSpec;
}

interface MaskCatalogFile {
  masks: MaskCatalogEntry[];
}

export interface MaskAssetHandle {
  entry: MaskCatalogEntry;
  group: THREE.Group;
  applyAutoFit(fit: AutoFitResult): void;
  setOpacity(opacity: number): void;
  dispose(): void;
}

export async function loadMaskCatalog(): Promise<MaskCatalogEntry[]> {
  const res = await fetch("/masks/masks.json");
  if (!res.ok) {
    throw new Error(`Gagal memuat masks.json (HTTP ${res.status}).`);
  }
  const data = (await res.json()) as MaskCatalogFile;
  if (!Array.isArray(data.masks) || data.masks.length === 0) {
    throw new Error("Daftar topeng di masks.json kosong.");
  }
  return data.masks;
}

// Lazy load satu file GLB topeng dan normalisasi ukurannya ke dimensi 1x1x? sehingga auto-fit tinggal mengatur cm asli.
export async function loadMaskAsset(entry: MaskCatalogEntry): Promise<MaskAssetHandle> {
  const loader = new GLTFLoader();
  const gltf = await loader.loadAsync(entry.url);

  gltf.scene.updateMatrixWorld(true);
  const alignedPivot = new THREE.Group();
  alignedPivot.rotation.set(
    THREE.MathUtils.degToRad(entry.intrinsicAlign.rotXDeg),
    THREE.MathUtils.degToRad(entry.intrinsicAlign.rotYDeg),
    THREE.MathUtils.degToRad(entry.intrinsicAlign.rotZDeg),
    "YXZ",
  );
  alignedPivot.add(gltf.scene);
  alignedPivot.updateMatrixWorld(true);

  const alignedBox = new THREE.Box3().setFromObject(alignedPivot);
  const rawCenter = new THREE.Vector3();
  const rawSize = new THREE.Vector3();
  alignedBox.getCenter(rawCenter);
  alignedBox.getSize(rawSize);

  const safeW = Math.max(rawSize.x, 1e-4);
  const safeH = Math.max(rawSize.y, 1e-4);
  const safeD = Math.max(rawSize.z, 1e-4);
  const depthPerHeight = safeD / safeH;

  // Pusat mesh digeser tepat ke (0,0,0) lalu diskalakan menjadi lebar=1, tinggi=1 sebelum dipasang ke wajah.
  const unitGroup = new THREE.Group();
  alignedPivot.position.set(-rawCenter.x, -rawCenter.y, -rawCenter.z);
  unitGroup.add(alignedPivot);
  unitGroup.scale.set(1 / safeW, 1 / safeH, depthPerHeight / safeD);

  const materials: THREE.Material[] = [];
  const geometries = new Set<THREE.BufferGeometry>();
  const textures = new Set<THREE.Texture>();

  gltf.scene.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    obj.renderOrder = 2;
    geometries.add(obj.geometry);
    const list = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const mat of list) {
      if (materials.includes(mat)) continue;
      mat.side = THREE.DoubleSide;
      mat.transparent = false;
      mat.depthWrite = true;
      if ("roughness" in mat && typeof mat.roughness === "number") {
        mat.roughness = 0.62;
      }
      if ("metalness" in mat && typeof mat.metalness === "number") {
        mat.metalness = 0;
      }
      if ("map" in mat && mat.map instanceof THREE.Texture) {
        mat.map.colorSpace = THREE.SRGBColorSpace;
        textures.add(mat.map);
      }
      materials.push(mat);
    }
  });

  const root = new THREE.Group();
  root.name = `mask-${entry.id}`;
  root.add(unitGroup);

  const applyAutoFit = (fit: AutoFitResult) => {
    root.position.set(fit.centerX, fit.centerY, fit.centerZ);
    root.scale.set(fit.widthCm, fit.heightCm, fit.heightCm);
  };

  const setOpacity = (opacity: number) => {
    const clamped = Math.max(0, Math.min(1, opacity));
    const wantTransparent = clamped < 0.99;
    for (const mat of materials) {
      if (mat.transparent !== wantTransparent) {
        mat.transparent = wantTransparent;
        mat.needsUpdate = true;
      }
      if ("opacity" in mat && typeof mat.opacity === "number") {
        mat.opacity = clamped;
      }
      mat.depthWrite = clamped >= 0.5;
    }
    root.visible = clamped > 0.01;
  };

  const dispose = () => {
    for (const geo of geometries) geo.dispose();
    for (const mat of materials) mat.dispose();
    for (const tex of textures) tex.dispose();
  };

  return { entry, group: root, applyAutoFit, setOpacity, dispose };
}
