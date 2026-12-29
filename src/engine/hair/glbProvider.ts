import * as THREE from "three";
import { GLTFLoader, type GLTF } from "three/examples/jsm/loaders/GLTFLoader.js";
import type { HairLightingState } from "../lighting";
import type { GlbHairSpec, HairAppearanceOptions, HairAssetHandle, HairCalibration } from "./types";

const DEFAULT_TARGET_SIZE = { width: 16.5, height: 20.6, depth: 20.0 };
const DEFAULT_BASE_OFFSET_Y = 2.85;
const DEFAULT_BASE_OFFSET_Z = -3.4;

// Simpan promise GLTF per URL agar pack multi-model hanya diunduh dan diparse sekali.
const gltfCache = new Map<string, Promise<GLTF>>();

function loadGltfCached(url: string): Promise<GLTF> {
  const existing = gltfCache.get(url);
  if (existing) return existing;

  const loader = new GLTFLoader();
  const promise = loader.loadAsync(url).catch((err) => {
    gltfCache.delete(url);
    throw err;
  });
  gltfCache.set(url, promise);
  return promise;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function isScalpName(name: string): boolean {
  return name.toLowerCase().includes("scalp");
}

interface ManagedMaterial {
  material: THREE.Material;
  isScalp: boolean;
  baseColor: THREE.Color | null;
}

interface DeformableMesh {
  geometry: THREE.BufferGeometry;
  restPositions: Float32Array;
}

function tuneHairMaterial(
  source: THREE.Material,
  showScalp: boolean,
  isGreyscaleTint: boolean,
): ManagedMaterial {
  const mat = source.clone();
  const isScalp = isScalpName(source.name || "");

  mat.side = THREE.DoubleSide;
  mat.transparent = true;
  mat.depthWrite = true;

  if ("metalness" in mat && typeof mat.metalness === "number") {
    mat.metalness = 0;
  }
  if ("roughness" in mat && typeof mat.roughness === "number") {
    mat.roughness = isScalp ? 0.96 : 0.88;
  }
  if ("specularIntensity" in mat && typeof mat.specularIntensity === "number") {
    // Redam kilap plastik dari ekstensi KHR_materials_specular agar rambut tetap matte alami.
    mat.specularIntensity = isScalp ? 0.05 : 0.16;
  }
  if ("alphaTest" in mat && typeof mat.alphaTest === "number") {
    mat.alphaTest = isScalp ? 0.2 : 0.22;
  }
  if (isScalp && !showScalp && "opacity" in mat && typeof mat.opacity === "number") {
    mat.opacity = 0;
  }

  let baseColor: THREE.Color | null = null;
  if ("color" in mat && mat.color instanceof THREE.Color) {
    baseColor = mat.color.clone();
    if (isGreyscaleTint) {
      mat.color.setRGB(isScalp ? 0.14 : 0.23, isScalp ? 0.13 : 0.21, isScalp ? 0.12 : 0.19, THREE.SRGBColorSpace);
    }
  }

  mat.needsUpdate = true;
  return { material: mat, isScalp, baseColor };
}

// Loader GLB modular mendukung file satuan maupun pemilihan satu node dari pack multi-model.
export async function loadGlbHairAsset(spec: GlbHairSpec): Promise<HairAssetHandle> {
  const gltf = await loadGltfCached(spec.url);
  gltf.scene.updateMatrixWorld(true);

  const sourceRoot = spec.nodeName ? gltf.scene.getObjectByName(spec.nodeName) : gltf.scene;
  if (!sourceRoot) {
    throw new Error(`Node rambut "${spec.nodeName}" tidak ditemukan di ${spec.url}.`);
  }

  const root = new THREE.Group();
  root.name = `hair-glb-${spec.id}`;

  const showScalp = spec.showScalp ?? true;
  const isGreyscaleTint = spec.colorTintMode === "greyscale-hair";

  const scalpBox = new THREE.Box3();
  const hairBox = new THREE.Box3();
  const sourceMeshes: THREE.Mesh[] = [];

  sourceRoot.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      const posAttr = obj.geometry.getAttribute("position");
      if (posAttr) {
        const box = new THREE.Box3().setFromBufferAttribute(posAttr);
        if (isScalpName(obj.name)) {
          scalpBox.union(box);
        }
        hairBox.union(box);
      }
      sourceMeshes.push(obj);
    }
  });

  if (sourceMeshes.length === 0) {
    throw new Error(`Tidak ada mesh rambut di node "${spec.nodeName ?? "root"}".`);
  }

  const refBox = scalpBox.isEmpty() ? hairBox : scalpBox;
  const refCenter = new THREE.Vector3();
  const refSize = new THREE.Vector3();
  refBox.getCenter(refCenter);
  refBox.getSize(refSize);

  const target = spec.targetSize ?? DEFAULT_TARGET_SIZE;
  const scaleX = spec.baseScale ?? target.width / Math.max(refSize.x, 1e-4);
  const scaleY = spec.baseScale ?? target.height / Math.max(refSize.y, 1e-4);
  const scaleZ = spec.baseScale ?? target.depth / Math.max(refSize.z, 1e-4);
  const rotY = spec.rotationY ?? 0;

  // Bake center, skala Scalp, dan rotasi ke salinan vertex agar lebar jidat bisa diatur langsung dalam satuan cm.
  const bakeMatrix = new THREE.Matrix4()
    .makeRotationY(rotY)
    .multiply(new THREE.Matrix4().makeScale(scaleX, scaleY, scaleZ))
    .multiply(new THREE.Matrix4().makeTranslation(-refCenter.x, -refCenter.y, -refCenter.z));

  const managedMaterials: ManagedMaterial[] = [];
  const deformableMeshes: DeformableMesh[] = [];
  const localBounds = new THREE.Box3();
  const tempBox = new THREE.Box3();
  const tmpVec = new THREE.Vector3();

  for (const src of sourceMeshes) {
    const srcMats = Array.isArray(src.material) ? src.material : [src.material];
    const clonedMats = srcMats.map((m) => {
      const entry = tuneHairMaterial(m, showScalp, isGreyscaleTint);
      managedMaterials.push(entry);
      return entry.material;
    });

    const geo = src.geometry.clone();
    const posAttr = geo.getAttribute("position");
    const restPositions = new Float32Array(posAttr.count * 3);
    for (let i = 0; i < posAttr.count; i += 1) {
      tmpVec.set(posAttr.getX(i), posAttr.getY(i), posAttr.getZ(i)).applyMatrix4(bakeMatrix);
      restPositions[i * 3] = tmpVec.x;
      restPositions[i * 3 + 1] = tmpVec.y;
      restPositions[i * 3 + 2] = tmpVec.z;
    }
    const bakedAttr = new THREE.BufferAttribute(restPositions.slice(), 3);
    geo.setAttribute("position", bakedAttr);
    geo.computeBoundingBox();
    geo.computeBoundingSphere();

    tempBox.setFromBufferAttribute(bakedAttr);
    localBounds.union(tempBox);
    deformableMeshes.push({ geometry: geo, restPositions });

    // Ubah SkinnedMesh rest-pose ke Mesh biasa agar tidak ada beban skinning tulang per frame.
    const plain = new THREE.Mesh(geo, clonedMats.length === 1 ? clonedMats[0] : clonedMats);
    plain.renderOrder = 2;
    root.add(plain);
  }

  let appliedForeheadWidth = 0;
  const applyForeheadWidth = (spreadCm: number) => {
    if (Math.abs(spreadCm - appliedForeheadWidth) < 0.001) return;
    appliedForeheadWidth = spreadCm;

    for (const item of deformableMeshes) {
      const posAttr = item.geometry.getAttribute("position") as THREE.BufferAttribute;
      const dst = posAttr.array as Float32Array;
      const rest = item.restPositions;

      for (let i = 0; i < rest.length; i += 3) {
        const x = rest[i];
        const y = rest[i + 1];
        const z = rest[i + 2];

        // Geser halus area jidat/pelipis tanpa merobek garis belah tengah (x mendekati 0).
        const sideFactor = clamp(x / 3.5, -1, 1);
        const frontWeight = smoothstep(-2.0, 4.0, z);
        const heightWeight = smoothstep(-4.5, -0.5, y) * (1 - smoothstep(7.5, 11.5, y));
        const shiftX = sideFactor * spreadCm * frontWeight * heightWeight;

        dst[i] = x + shiftX;
        dst[i + 1] = y;
        dst[i + 2] = z;
      }
      posAttr.needsUpdate = true;
    }
  };

  const baseOffsetY = spec.baseOffsetY ?? DEFAULT_BASE_OFFSET_Y;
  const baseOffsetZ = spec.baseOffsetZ ?? DEFAULT_BASE_OFFSET_Z;
  const boost = spec.baseColorBoost ?? 1.9;

  const applyCalibration = (cal: HairCalibration) => {
    root.scale.set(cal.scale * cal.widthScale, cal.scale * cal.heightScale, cal.scale * cal.depthScale);
    root.position.set(0, baseOffsetY + cal.offsetY, baseOffsetZ + cal.offsetZ);
    applyForeheadWidth(cal.foreheadWidth);
  };

  const setOpacity = (opacity: number) => {
    const clamped = clamp(opacity, 0, 1);
    const shouldWriteDepth = clamped >= 0.5;
    const isSolid = clamped >= 0.99;
    for (const entry of managedMaterials) {
      const mat = entry.material;
      // Mode solid (alphaTest cutout) menghilangkan tembus pandang semu pada rambut saat wajah terdeteksi penuh.
      const wantTransparent = entry.isScalp ? !isSolid || !showScalp : !isSolid;
      if (mat.transparent !== wantTransparent) {
        mat.transparent = wantTransparent;
        mat.needsUpdate = true;
      }
      if ("opacity" in mat && typeof mat.opacity === "number") {
        mat.opacity = entry.isScalp ? (showScalp ? clamped * 0.96 : 0) : clamped;
      }
      mat.depthWrite = entry.isScalp ? showScalp && shouldWriteDepth : shouldWriteDepth;
    }
    root.visible = clamped > 0.01;
  };

  const setLighting = (lighting: HairLightingState, appearance: HairAppearanceOptions) => {
    const b = appearance.brightness;
    const match = appearance.autoLighting ? clamp(appearance.colorMatchStrength, 0, 1) : 0;

    for (const entry of managedMaterials) {
      const mat = entry.material;
      if (!("color" in mat) || !(mat.color instanceof THREE.Color)) continue;

      if (!isGreyscaleTint) {
        const base = entry.baseColor;
        const rBase = base ? base.r : 1;
        const gBase = base ? base.g : 1;
        const bBase = base ? base.b : 1;
        if (!appearance.autoLighting) {
          mat.color.setRGB(rBase * b, gBase * b, bBase * b);
        } else {
          const scale = lighting.exposure * b;
          mat.color.setRGB(rBase * lighting.tint[0] * scale, gBase * lighting.tint[1] * scale, bBase * lighting.tint[2] * scale);
        }
        continue;
      }

      // Tekstur abu-abu dari pack dikalikan warna rambut asli user dengan kompensasi midtone agar tidak pekat mati.
      const neutralR = 0.24;
      const neutralG = 0.22;
      const neutralB = 0.2;
      const exp = appearance.autoLighting ? clamp(lighting.exposure, 0.72, 1.32) : 1;
      const tintR = appearance.autoLighting ? lighting.tint[0] : 1;
      const tintG = appearance.autoLighting ? lighting.tint[1] : 1;
      const tintB = appearance.autoLighting ? lighting.tint[2] : 1;

      const roomR = neutralR * tintR * exp;
      const roomG = neutralG * tintG * exp;
      const roomB = neutralB * tintB * exp;

      const targetR = (lighting.targetHairRgb[0] / 255) * boost;
      const targetG = (lighting.targetHairRgb[1] / 255) * boost;
      const targetB = (lighting.targetHairRgb[2] / 255) * boost;

      const scalpMul = entry.isScalp ? 0.72 : 1;
      const sr = clamp((roomR * (1 - match) + targetR * match) * b * scalpMul, 0.04, 1);
      const sg = clamp((roomG * (1 - match) + targetG * match) * b * scalpMul, 0.04, 1);
      const sb = clamp((roomB * (1 - match) + targetB * match) * b * scalpMul, 0.04, 1);
      mat.color.setRGB(sr, sg, sb, THREE.SRGBColorSpace);
    }
  };

  const getDepthBounds = () => ({
    frontCm: Number((root.position.z + localBounds.max.z * root.scale.z).toFixed(1)),
    backCm: Number((root.position.z + localBounds.min.z * root.scale.z).toFixed(1)),
  });

  const dispose = () => {
    for (const item of deformableMeshes) {
      item.geometry.dispose();
    }
    for (const entry of managedMaterials) {
      entry.material.dispose();
    }
  };

  return { id: spec.id, group: root, setOpacity, applyCalibration, setLighting, getDepthBounds, dispose };
}