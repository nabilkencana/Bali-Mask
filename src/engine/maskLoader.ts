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
  storyStatus: string;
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

interface GeneratedDetailMaps {
  normalMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
  metalnessMap: THREE.CanvasTexture;
  clearcoatRoughnessMap: THREE.CanvasTexture;
}

// Bangun peta detail PBR (normal ukiran, kasar/halus per area, dan kilau emas) dari tekstur warna topeng.
// Dikerjakan sekali di canvas lokal saat model dimuat sehingga tetap ringan di 60 FPS tanpa file tambahan.
function buildDetailMaps(sourceMap: THREE.Texture, maxAnisotropy: number, size = 1024): GeneratedDetailMaps | null {
  const img = sourceMap.image as (HTMLImageElement | ImageBitmap | HTMLCanvasElement | undefined);
  if (!img || typeof document === "undefined") return null;

  const srcCanvas = document.createElement("canvas");
  srcCanvas.width = size;
  srcCanvas.height = size;
  const srcCtx = srcCanvas.getContext("2d", { willReadFrequently: true });
  if (!srcCtx) return null;

  srcCtx.drawImage(img as CanvasImageSource, 0, 0, size, size);
  const src = srcCtx.getImageData(0, 0, size, size).data;
  const total = size * size;
  const lum = new Float32Array(total);
  const smoothLum = new Float32Array(total);

  const roughCanvas = document.createElement("canvas");
  roughCanvas.width = size;
  roughCanvas.height = size;
  const roughCtx = roughCanvas.getContext("2d");
  const metalCanvas = document.createElement("canvas");
  metalCanvas.width = size;
  metalCanvas.height = size;
  const metalCtx = metalCanvas.getContext("2d");
  const coatCanvas = document.createElement("canvas");
  coatCanvas.width = size;
  coatCanvas.height = size;
  const coatCtx = coatCanvas.getContext("2d");
  const normCanvas = document.createElement("canvas");
  normCanvas.width = size;
  normCanvas.height = size;
  const normCtx = normCanvas.getContext("2d");
  if (!roughCtx || !metalCtx || !coatCtx || !normCtx) return null;

  const roughImg = roughCtx.createImageData(size, size);
  const metalImg = metalCtx.createImageData(size, size);
  const coatImg = coatCtx.createImageData(size, size);
  const normImg = normCtx.createImageData(size, size);

  for (let i = 0; i < total; i += 1) {
    const p = i * 4;
    const r = src[p] / 255;
    const g = src[p + 1] / 255;
    const b = src[p + 2] / 255;
    const l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    lum[i] = l;

    // Deteksi ketat ornamen emas/prada saja agar kulit kayu krem atau cokelat (Ratu, Patih Manis) tidak ikut jadi logam.
    const isGold = r > 0.42 && g > 0.28 && r > g * 1.08 && g > b * 1.65 && r - b > 0.3;
    const isRed = !isGold && r > g * 1.35 && r > b * 1.3 && r > 0.2;
    const isDark = l < 0.15;

    let roughness = 0.42;
    let metalness = 0.0;
    let coatRough = 0.16;

    if (isGold) {
      roughness = 0.22;
      metalness = 0.72;
      coatRough = 0.1;
    } else if (isRed) {
      roughness = 0.28;
      metalness = 0.0;
      coatRough = 0.12;
    } else if (isDark) {
      roughness = 0.76;
      metalness = 0.0;
      coatRough = 0.62;
    }

    const rByte = Math.round(roughness * 255);
    const mByte = Math.round(metalness * 255);
    const cByte = Math.round(coatRough * 255);
    roughImg.data[p] = rByte;
    roughImg.data[p + 1] = rByte;
    roughImg.data[p + 2] = rByte;
    roughImg.data[p + 3] = 255;

    metalImg.data[p] = mByte;
    metalImg.data[p + 1] = mByte;
    metalImg.data[p + 2] = mByte;
    metalImg.data[p + 3] = 255;

    coatImg.data[p] = cByte;
    coatImg.data[p + 1] = cByte;
    coatImg.data[p + 2] = cByte;
    coatImg.data[p + 3] = 255;
  }

  // Haluskan sedikit sebelum Sobel supaya noise kompresi JPEG tidak berubah jadi bintik normal.
  for (let y = 0; y < size; y += 1) {
    const ym = y > 0 ? y - 1 : 0;
    const yp = y < size - 1 ? y + 1 : size - 1;
    for (let x = 0; x < size; x += 1) {
      const xm = x > 0 ? x - 1 : 0;
      const xp = x < size - 1 ? x + 1 : size - 1;
      const sum =
        lum[ym * size + xm] + 2 * lum[ym * size + x] + lum[ym * size + xp] +
        2 * lum[y * size + xm] + 4 * lum[y * size + x] + 2 * lum[y * size + xp] +
        lum[yp * size + xm] + 2 * lum[yp * size + x] + lum[yp * size + xp];
      smoothLum[y * size + x] = sum / 16;
    }
  }

  const strength = 2.6;
  for (let y = 0; y < size; y += 1) {
    const ym = y > 0 ? y - 1 : 0;
    const yp = y < size - 1 ? y + 1 : size - 1;
    for (let x = 0; x < size; x += 1) {
      const xm = x > 0 ? x - 1 : 0;
      const xp = x < size - 1 ? x + 1 : size - 1;
      const tl = smoothLum[ym * size + xm];
      const t = smoothLum[ym * size + x];
      const tr = smoothLum[ym * size + xp];
      const l = smoothLum[y * size + xm];
      const r = smoothLum[y * size + xp];
      const bl = smoothLum[yp * size + xm];
      const b = smoothLum[yp * size + x];
      const br = smoothLum[yp * size + xp];

      const dx = (tr + 2 * r + br - (tl + 2 * l + bl)) * strength;
      const dy = (bl + 2 * b + br - (tl + 2 * t + tr)) * strength;
      const dz = 1.0;
      const invLen = 1 / Math.hypot(dx, dy, dz);

      const p = (y * size + x) * 4;
      normImg.data[p] = Math.round((-dx * invLen * 0.5 + 0.5) * 255);
      normImg.data[p + 1] = Math.round((dy * invLen * 0.5 + 0.5) * 255);
      normImg.data[p + 2] = Math.round((dz * invLen * 0.5 + 0.5) * 255);
      normImg.data[p + 3] = 255;
    }
  }

  roughCtx.putImageData(roughImg, 0, 0);
  metalCtx.putImageData(metalImg, 0, 0);
  coatCtx.putImageData(coatImg, 0, 0);
  normCtx.putImageData(normImg, 0, 0);

  const aniso = Math.min(8, Math.max(1, maxAnisotropy));
  const configure = (canvas: HTMLCanvasElement) => {
    const tex = new THREE.CanvasTexture(canvas);
    // Samakan flipY dan pembungkus UV dengan tekstur glTF asli agar peta detail tidak terbalik.
    tex.flipY = sourceMap.flipY;
    tex.wrapS = sourceMap.wrapS;
    tex.wrapT = sourceMap.wrapT;
    tex.colorSpace = THREE.NoColorSpace;
    tex.anisotropy = aniso;
    tex.needsUpdate = true;
    return tex;
  };

  return {
    normalMap: configure(normCanvas),
    roughnessMap: configure(roughCanvas),
    metalnessMap: configure(metalCanvas),
    clearcoatRoughnessMap: configure(coatCanvas),
  };
}

// Konversi ke MeshPhysicalMaterial berpernis dengan detail ukiran, perbedaan kilau kayu vs emas vs celah gelap.
function upgradeToLacquerMaterial(
  source: THREE.Material,
  maxAnisotropy: number,
  extraTextures: Set<THREE.Texture>,
  detailSize = 1024,
): THREE.MeshPhysicalMaterial {
  const src = source as THREE.MeshStandardMaterial;
  const map = src.map ?? null;
  if (map) {
    map.colorSpace = THREE.SRGBColorSpace;
    map.anisotropy = Math.min(8, Math.max(1, maxAnisotropy));
    map.needsUpdate = true;
  }

  const detail = !src.normalMap && map && detailSize > 0 ? buildDetailMaps(map, maxAnisotropy, detailSize) : null;
  if (detail) {
    extraTextures.add(detail.normalMap);
    extraTextures.add(detail.roughnessMap);
    extraTextures.add(detail.metalnessMap);
    extraTextures.add(detail.clearcoatRoughnessMap);
  }

  return new THREE.MeshPhysicalMaterial({
    name: src.name || "mask_lacquer",
    color: src.color ? src.color.clone() : new THREE.Color(0xffffff),
    map,
    normalMap: src.normalMap ?? detail?.normalMap ?? null,
    normalScale: new THREE.Vector2(0.85, 0.85),
    roughnessMap: detail?.roughnessMap ?? null,
    roughness: detail ? 1.0 : 0.42,
    metalnessMap: detail?.metalnessMap ?? null,
    metalness: detail ? 1.0 : 0.0,
    clearcoat: 0.76,
    clearcoatRoughnessMap: detail?.clearcoatRoughnessMap ?? null,
    clearcoatRoughness: detail ? 1.0 : 0.16,
    reflectivity: 0.62,
    envMapIntensity: 0.68,
    side: THREE.DoubleSide,
    transparent: false,
    depthWrite: true,
  });
}

// Lazy load satu file GLB topeng dan normalisasi ukurannya ke dimensi 1x1x? sehingga auto-fit mengatur cm asli.
export async function loadMaskAsset(
  entry: MaskCatalogEntry,
  maxAnisotropy = 4,
  detailSize = 1024,
): Promise<MaskAssetHandle> {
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

  const safeH = Math.max(rawSize.y, 1e-4);

  // Gunakan skala seragam (1 / safeH di semua sumbu) agar proporsi asli topeng tidak pernah gepeng atau melebar.
  const unitGroup = new THREE.Group();
  alignedPivot.position.set(-rawCenter.x, -rawCenter.y, -rawCenter.z);
  unitGroup.add(alignedPivot);
  unitGroup.scale.setScalar(1 / safeH);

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
      const phys = upgradeToLacquerMaterial(srcMat, maxAnisotropy, textures, detailSize);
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
    // Skalakan X, Y, dan Z secara seragam mengikuti tinggi wajah asli pengguna agar bentuk ukiran tetap autentik.
    root.scale.setScalar(fit.heightCm);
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
