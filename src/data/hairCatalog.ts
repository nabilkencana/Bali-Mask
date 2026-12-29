import type { HairCatalogItem } from "../engine/hair/types";

// Data katalog dipisah agar model baru (multi-view Gemini atau GLB Meshy) gampang ditambahkan.
export const HAIR_CATALOG: ReadonlyArray<HairCatalogItem> = [
  {
    id: "french-crop",
    name: "French Crop (Mid Fade)",
    summary: "Atas bertekstur pendek maju, poni rapi di atas alis, samping fade sedang.",
    asset: {
      kind: "multiview",
      id: "french-crop",
      label: "French Crop (Mid Fade)",
      basePath: "/hair/french-crop",
      metaPath: "/hair/french-crop/metadata.json",
    },
  },
];
