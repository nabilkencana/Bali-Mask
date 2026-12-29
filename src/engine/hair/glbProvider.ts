import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import type { HairLightingState } from "../lighting";
import type { GlbHairSpec, HairAppearanceOptions, HairAssetHandle, HairCalibration } from "./types";

// Loader GLB modular disiapkan agar model hasil Meshy/Blender bisa dipasang tanpa mengubah renderer.
export async function loadGlbHairAsset(spec: GlbHairSpec): Promise<HairAssetHandle> {
  const loader = new GLTFLoader();
  const gltf = await loader.loadAsync(spec.url);

  const root = new THREE.Group();
  root.name = `hair-glb-${spec.id}`;
  root.add(gltf.scene);

  const materials: THREE.Material[] = [];
  gltf.scene.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      obj.renderOrder = 2;
      const list = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const mat of list) {
        if (!materials.includes(mat)) {
          mat.transparent = true;
          materials.push(mat);
        }
      }
    }
  });

  const baseScale = spec.baseScale ?? 1;
  const baseOffsetY = spec.baseOffsetY ?? 0;
  const baseOffsetZ = spec.baseOffsetZ ?? 0;

  const applyCalibration = (cal: HairCalibration) => {
    root.scale.set(
      baseScale * cal.scale * cal.widthScale,
      baseScale * cal.scale * cal.heightScale,
      baseScale * cal.scale * cal.depthScale,
    );
    root.position.set(0, baseOffsetY + cal.offsetY, baseOffsetZ + cal.offsetZ);
  };

  const setOpacity = (opacity: number) => {
    const clamped = Math.max(0, Math.min(1, opacity));
    for (const mat of materials) {
      if ("opacity" in mat && typeof mat.opacity === "number") {
        mat.opacity = clamped;
      }
    }
    root.visible = clamped > 0.01;
  };

  const setLighting = (lighting: HairLightingState, appearance: HairAppearanceOptions) => {
    for (const mat of materials) {
      if (!("color" in mat) || !(mat.color instanceof THREE.Color)) continue;
      if (!appearance.autoLighting) {
        mat.color.setScalar(appearance.brightness);
        continue;
      }
      const scale = lighting.exposure * appearance.brightness;
      mat.color.setRGB(lighting.tint[0] * scale, lighting.tint[1] * scale, lighting.tint[2] * scale);
    }
  };

  const dispose = () => {
    const geos = new Set<THREE.BufferGeometry>();
    gltf.scene.traverse((obj) => {
      if (obj instanceof THREE.Mesh && obj.geometry && !geos.has(obj.geometry)) {
        geos.add(obj.geometry);
        obj.geometry.dispose();
      }
    });
    for (const mat of materials) mat.dispose();
  };

  return { id: spec.id, group: root, setOpacity, applyCalibration, setLighting, dispose };
}
