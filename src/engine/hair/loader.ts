import { loadGlbHairAsset } from "./glbProvider";
import { loadMultiViewHairAsset } from "./multiviewProvider";
import type { HairAssetHandle, HairAssetSpec } from "./types";

export function loadHairAsset(spec: HairAssetSpec): Promise<HairAssetHandle> {
  if (spec.kind === "glb") {
    return loadGlbHairAsset(spec);
  }
  return loadMultiViewHairAsset(spec);
}
