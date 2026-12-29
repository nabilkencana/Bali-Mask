import type { NormalizedLandmark } from "@mediapipe/tasks-vision";
import type { HairSegmentationFrame } from "./segmenter";

export interface HairLightingState {
  exposure: number;
  tint: [number, number, number];
  dirX: number;
  targetHairRgb: [number, number, number];
}

const DEFAULT_LIGHTING: HairLightingState = {
  exposure: 1,
  tint: [1, 1, 1],
  dirX: 0,
  targetHairRgb: [36, 35, 36],
};

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function sampleRegionRgb(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  nx: number,
  ny: number,
  radiusPx: number,
): [number, number, number] | null {
  const cx = Math.round(clamp(nx, 0, 1) * (w - 1));
  const cy = Math.round(clamp(ny, 0, 1) * (h - 1));
  let r = 0;
  let g = 0;
  let b = 0;
  let count = 0;

  for (let y = Math.max(0, cy - radiusPx); y <= Math.min(h - 1, cy + radiusPx); y += 1) {
    for (let x = Math.max(0, cx - radiusPx); x <= Math.min(w - 1, cx + radiusPx); x += 1) {
      const i = (y * w + x) * 4;
      r += data[i];
      g += data[i + 1];
      b += data[i + 2];
      count += 1;
    }
  }
  if (count === 0) return null;
  return [r / count, g / count, b / count];
}

export class LightingEstimator {
  private readonly sampleCanvas: HTMLCanvasElement;
  private readonly sampleCtx: CanvasRenderingContext2D;
  private state: HairLightingState = {
    exposure: DEFAULT_LIGHTING.exposure,
    tint: [...DEFAULT_LIGHTING.tint],
    dirX: DEFAULT_LIGHTING.dirX,
    targetHairRgb: [...DEFAULT_LIGHTING.targetHairRgb],
  };
  private lastSampleMs = 0;
  private readonly intervalMs = 180;

  constructor() {
    this.sampleCanvas = document.createElement("canvas");
    this.sampleCanvas.width = 96;
    this.sampleCanvas.height = 54;
    const ctx = this.sampleCanvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) {
      throw new Error("Gagal membuat kanvas estimasi cahaya.");
    }
    this.sampleCtx = ctx;
  }

  get current(): HairLightingState {
    return this.state;
  }

  reset(): void {
    this.lastSampleMs = 0;
    this.state = {
      exposure: DEFAULT_LIGHTING.exposure,
      tint: [...DEFAULT_LIGHTING.tint],
      dirX: DEFAULT_LIGHTING.dirX,
      targetHairRgb: [...DEFAULT_LIGHTING.targetHairRgb],
    };
  }

  update(
    video: HTMLVideoElement,
    landmarks: NormalizedLandmark[] | null,
    seg: HairSegmentationFrame | null,
    nowMs: number,
  ): HairLightingState {
    if (video.readyState < 2 || nowMs - this.lastSampleMs < this.intervalMs) {
      return this.state;
    }
    this.lastSampleMs = nowMs;

    const w = this.sampleCanvas.width;
    const h = this.sampleCanvas.height;
    this.sampleCtx.drawImage(video, 0, 0, w, h);
    const data = this.sampleCtx.getImageData(0, 0, w, h).data;

    const alpha = 0.2;

    if (landmarks) {
      // Landmark 123 (pipi kanan subjek / kiri layar mentah) dan 352 (pipi kiri subjek / kanan layar mentah).
      const cheekRight = sampleRegionRgb(data, w, h, landmarks[123]?.x ?? 0.45, landmarks[123]?.y ?? 0.5, 2);
      const cheekLeft = sampleRegionRgb(data, w, h, landmarks[352]?.x ?? 0.55, landmarks[352]?.y ?? 0.5, 2);
      const forehead = sampleRegionRgb(data, w, h, landmarks[151]?.x ?? 0.5, landmarks[151]?.y ?? 0.35, 2);

      if (cheekRight && cheekLeft) {
        const lumR = 0.2126 * cheekRight[0] + 0.7152 * cheekRight[1] + 0.0722 * cheekRight[2];
        const lumL = 0.2126 * cheekLeft[0] + 0.7152 * cheekLeft[1] + 0.0722 * cheekLeft[2];
        const avgLum = Math.max(20, 0.5 * (lumR + lumL));

        const targetExposure = clamp(avgLum / 138, 0.62, 1.35);
        // Jika pipi +X (kiri subjek) lebih terang, cahaya datang dari arah +X.
        const targetDirX = clamp((lumL - lumR) / Math.max(avgLum * 0.6, 25), -1, 1);

        this.state.exposure += (targetExposure - this.state.exposure) * alpha;
        this.state.dirX += (targetDirX - this.state.dirX) * alpha;
      }

      if (forehead) {
        // Bandingkan rona kulit dahi terhadap kulit netral untuk menangkap warna cahaya ruangan (dingin biru vs kuning hangat).
        const avg = Math.max(20, (forehead[0] + forehead[1] + forehead[2]) / 3);
        const nr = forehead[0] / avg;
        const ng = forehead[1] / avg;
        const nb = forehead[2] / avg;
        const neutralR = 1.15;
        const neutralG = 0.97;
        const neutralB = 0.88;

        const targetTintR = clamp(nr / neutralR, 0.82, 1.18);
        const targetTintG = clamp(ng / neutralG, 0.88, 1.12);
        const targetTintB = clamp(nb / neutralB, 0.82, 1.24);
        this.state.tint[0] += (targetTintR - this.state.tint[0]) * alpha;
        this.state.tint[1] += (targetTintG - this.state.tint[1]) * alpha;
        this.state.tint[2] += (targetTintB - this.state.tint[2]) * alpha;
      }
    }

    // Sampel warna rambut asli user dari area segmentasi `hair` (buang shadow pekat dan silau).
    if (seg) {
      let hr = 0;
      let hg = 0;
      let hb = 0;
      let count = 0;
      const stepY = Math.max(1, Math.floor(seg.height / 36));
      const stepX = Math.max(1, Math.floor(seg.width / 48));
      for (let sy = 0; sy < seg.height; sy += stepY) {
        const vx = Math.min(h - 1, Math.floor((sy / seg.height) * h));
        for (let sx = 0; sx < seg.width; sx += stepX) {
          if (seg.hair[sy * seg.width + sx] < 0.72) continue;
          const ux = Math.min(w - 1, Math.floor((sx / seg.width) * w));
          const p = (vx * w + ux) * 4;
          const r = data[p];
          const g = data[p + 1];
          const b = data[p + 2];
          const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
          if (lum > 10 && lum < 120) {
            hr += r;
            hg += g;
            hb += b;
            count += 1;
          }
        }
      }
      if (count >= 8) {
        const tr = hr / count;
        const tg = hg / count;
        const tb = hb / count;
        this.state.targetHairRgb[0] += (tr - this.state.targetHairRgb[0]) * alpha;
        this.state.targetHairRgb[1] += (tg - this.state.targetHairRgb[1]) * alpha;
        this.state.targetHairRgb[2] += (tb - this.state.targetHairRgb[2]) * alpha;
      }
    }

    return this.state;
  }
}
