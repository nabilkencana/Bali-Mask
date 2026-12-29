import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";

export interface MaskCalibration {
  scale: number;
  offsetX: number;
  offsetY: number;
  offsetZ: number;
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
  baseHeightCm: number;
  calibration: MaskCalibration;
}

interface MaskCatalogFile {
  masks: MaskCatalogEntry[];
}

export interface MaskAssetHandle {
  entry: MaskCatalogEntry;
  group: THREE.Group;
  applyCalibration(cal: MaskCalibration): void;
  setOpacity(opacity: number): void;
  dispose(): void;
}

const CALIBRATION_STORAGE_KEY = "cermin-topeng-bali:calibrations:v1";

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

export function loadSavedCalibration(maskId: string): MaskCalibration | null {
  try {
    const raw = window.localStorage.getItem(CALIBRATION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Record<string, MaskCalibration>;
    const cal = parsed[maskId];
    if (!cal || typeof cal.scale !== "number") return null;
    return cal;
  } catch {
    return null;
  }
}

export function saveCalibration(maskId: string, cal: MaskCalibration): boolean {
  try {
    const raw = window.localStorage.getItem(CALIBRATION_STORAGE_KEY);
    const parsed = raw ? (JSON.parse(raw) as Record<string, MaskCalibration>) : {};
    parsed[maskId] = cal;
    window.localStorage.setItem(CALIBRATION_STORAGE_KEY, JSON.stringify(parsed));
    return true;
  } catch {
    return false;
  }
}

export function clearSavedCalibration(maskId: string): void {
  try {
    const raw = window.localStorage.getItem(CALIBRATION_STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as Record<string, MaskCalibration>;
    delete parsed[maskId];
    window.localStorage.setItem(CALIBRATION_STORAGE_KEY, JSON.stringify(parsed));
  } catch {
    // Abaikan jika penyimpanan lokal diblokir browser.
  }
}

// Lazy load satu file GLB topeng dan normalisasi pusat serta tingginya ke skala wajah (cm).
export async function loadMaskAsset(entry: MaskCatalogEntry): Promise<MaskAssetHandle> {
  const loader = new GLTFLoader();
  const gltf = await loader.loadAsync(entry.url);

  gltf.scene.updateMatrixWorld(true);
  const rawBox = new THREE.Box3().setFromObject(gltf.scene);
  const rawCenter = new THREE.Vector3();
  const rawSize = new THREE.Vector3();
  rawBox.getCenter(rawCenter);
  rawBox.getSize(rawSize);

  const normalizeScale = entry.baseHeightCm / Math.max(rawSize.y, 1e-4);

  const normalizedPivot = new THREE.Group();
  gltf.scene.position.set(-rawCenter.x * normalizeScale, -rawCenter.y * normalizeScale, -rawCenter.z * normalizeScale);
  gltf.scene.scale.setScalar(normalizeScale);
  normalizedPivot.add(gltf.scene);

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
  root.add(normalizedPivot);

  const applyCalibration = (cal: MaskCalibration) => {
    root.scale.setScalar(cal.scale);
    root.position.set(cal.offsetX, cal.offsetY, cal.offsetZ);
    root.rotation.set(
      THREE.MathUtils.degToRad(cal.rotXDeg),
      THREE.MathUtils.degToRad(cal.rotYDeg),
      THREE.MathUtils.degToRad(cal.rotZDeg),
      "YXZ",
    );
  };

  const setOpacity = (opacity: number) => {
    const clamped = Math.max(0, Math.min(1, opacity));
    const wantTransparent = clamped < 0.99;
    for (const mat of materials) {
      // Gunakan mode solid penuh saat wajah terdeteksi agar depth sorting topeng bersih.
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

  applyCalibration(entry.calibration);
  return { entry, group: root, applyCalibration, setOpacity, dispose };
}
