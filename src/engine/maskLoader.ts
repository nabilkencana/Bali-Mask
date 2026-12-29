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
  setEnvIntensity(intensity: number): void;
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

// Konversi ke MeshPhysicalMaterial berpernis (clearcoat) agar topeng kayu Bali terlihat mengkilap dan tajam.
function upgradeToLacquerMaterial(source: THREE.Material, maxAnisotropy: number): THREE.MeshPhysicalMaterial {
  const src = source as THREE.MeshStandardMaterial;
  const map = src.map ?? null;
  if (map) {
    map.colorSpace = THREE.SRGBColorSpace;
    map.anisotropy = Math.min(8, Math.max(1, maxAnisotropy));
    map.needsUpdate = true;
  }

  return new THREE.MeshPhysicalMaterial({
    name: src.name || "mask_lacquer",
    color: src.color ? src.color.clone() : new THREE.Color(0xffffff),
    map,
    normalMap: src.normalMap ?? null,
    // Pakai ulang tekstur diffuse sebagai micro-bump agar ukiran kayu dan ornamen emas menangkap kilap.
    bumpMap: map,
    bumpScale: map ? 0.065 : 0,
    roughness: 0.36,
    metalness: 0.08,
    clearcoat: 0.92,
    clearcoatRoughness: 0.11,
    reflectivity: 0.9,
    envMapIntensity: 0.85,
    side: THREE.DoubleSide,
    transparent: false,
    depthWrite: true,
  });
}

// Lazy load satu file GLB topeng dan normalisasi ukurannya ke dimensi 1x1x? sehingga auto-fit mengatur cm asli.
export async function loadMaskAsset(entry: MaskCatalogEntry, maxAnisotropy = 4): Promise<MaskAssetHandle> {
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

  const unitGroup = new THREE.Group();
  alignedPivot.position.set(-rawCenter.x, -rawCenter.y, -rawCenter.z);
  unitGroup.add(alignedPivot);
  unitGroup.scale.set(1 / safeW, 1 / safeH, depthPerHeight / safeD);

  const upgradedMap = new Map<THREE.Material, THREE.MeshPhysicalMaterial>();
  const oldMaterials = new Set<THREE.Material>();
  const materials: THREE.MeshPhysicalMaterial[] = [];
  const geometries = new Set<THREE.BufferGeometry>();
  const textures = new Set<THREE.Texture>();

  gltf.scene.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    obj.renderOrder = 2;
    geometries.add(obj.geometry);

    const convert = (srcMat: THREE.Material) => {
      const cached = upgradedMap.get(srcMat);
      if (cached) return cached;
      oldMaterials.add(srcMat);
      const phys = upgradeToLacquerMaterial(srcMat, maxAnisotropy);
      if (phys.map) textures.add(phys.map);
      if (phys.normalMap) textures.add(phys.normalMap);
      upgradedMap.set(srcMat, phys);
      materials.push(phys);
      return phys;
    };

    if (Array.isArray(obj.material)) {
      obj.material = obj.material.map(convert);
    } else {
      obj.material = convert(obj.material);
    }
  });

  // Buang material lama hasil GLTFLoader setelah diganti ke MeshPhysicalMaterial.
  for (const old of oldMaterials) {
    old.dispose();
  }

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
      mat.opacity = clamped;
      mat.depthWrite = clamped >= 0.5;
    }
    root.visible = clamped > 0.01;
  };

  const setEnvIntensity = (intensity: number) => {
    for (const mat of materials) {
      mat.envMapIntensity = intensity;
    }
  };

  const dispose = () => {
    for (const geo of geometries) geo.dispose();
    for (const mat of materials) mat.dispose();
    for (const tex of textures) tex.dispose();
  };

  return { entry, group: root, applyAutoFit, setOpacity, setEnvIntensity, dispose };
}
