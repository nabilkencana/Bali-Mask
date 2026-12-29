import type { NormalizedLandmark } from "@mediapipe/tasks-vision";
import type { HairSegmentationFrame } from "./segmenter";

export class HairRemovalCompositor {
  private readonly bgCanvas: HTMLCanvasElement;
  private readonly bgCtx: CanvasRenderingContext2D;
  private readonly bgSampleCanvas: HTMLCanvasElement;
  private readonly bgSampleCtx: CanvasRenderingContext2D;
  private readonly maskCanvas: HTMLCanvasElement;
  private readonly maskCtx: CanvasRenderingContext2D;
  private readonly debugCanvas: HTMLCanvasElement;
  private readonly debugCtx: CanvasRenderingContext2D;

  private bgImageData: Uint8ClampedArray | null = null;
  private bgWidth = 0;
  private bgHeight = 0;
  private hasBg = false;

  private dilatedTemp: Float32Array | null = null;
  private dilatedHair: Float32Array | null = null;
  private patchImageData: ImageData | null = null;
  private debugImageData: ImageData | null = null;
  private cachedWidth = 0;
  private cachedHeight = 0;
  private lastSegVersion = -1;
  private lastHasBg = false;
  private lastDebugFlag = false;

  constructor() {
    this.bgCanvas = document.createElement("canvas");
    const bgCtx = this.bgCanvas.getContext("2d");
    this.bgSampleCanvas = document.createElement("canvas");
    const bgSampleCtx = this.bgSampleCanvas.getContext("2d", { willReadFrequently: true });
    this.maskCanvas = document.createElement("canvas");
    const maskCtx = this.maskCanvas.getContext("2d");
    this.debugCanvas = document.createElement("canvas");
    const debugCtx = this.debugCanvas.getContext("2d");

    if (!bgCtx || !bgSampleCtx || !maskCtx || !debugCtx) {
      throw new Error("Gagal membuat kanvas pemrosesan penghapus rambut.");
    }
    this.bgCtx = bgCtx;
    this.bgSampleCtx = bgSampleCtx;
    this.maskCtx = maskCtx;
    this.debugCtx = debugCtx;
  }

  get hasBackground(): boolean {
    return this.hasBg;
  }

  captureBackground(video: HTMLVideoElement): boolean {
    if (video.readyState < 2 || video.videoWidth === 0 || video.videoHeight === 0) return false;
    this.bgCanvas.width = video.videoWidth;
    this.bgCanvas.height = video.videoHeight;
    this.bgCtx.drawImage(video, 0, 0, video.videoWidth, video.videoHeight);
    this.bgImageData = null;
    this.bgWidth = 0;
    this.bgHeight = 0;
    this.lastSegVersion = -1;
    this.hasBg = true;
    return true;
  }

  clearBackground(): void {
    this.hasBg = false;
    this.bgImageData = null;
    this.bgWidth = 0;
    this.bgHeight = 0;
    this.lastSegVersion = -1;
  }

  private ensureMaskBuffers(w: number, h: number): void {
    if (
      this.cachedWidth === w &&
      this.cachedHeight === h &&
      this.dilatedTemp &&
      this.dilatedHair &&
      this.patchImageData &&
      this.debugImageData
    ) {
      return;
    }
    this.cachedWidth = w;
    this.cachedHeight = h;
    this.maskCanvas.width = w;
    this.maskCanvas.height = h;
    this.debugCanvas.width = w;
    this.debugCanvas.height = h;
    this.dilatedTemp = new Float32Array(w * h);
    this.dilatedHair = new Float32Array(w * h);
    this.patchImageData = this.maskCtx.createImageData(w, h);
    this.debugImageData = this.debugCtx.createImageData(w, h);
    this.lastSegVersion = -1;
  }

  private ensureBgSample(w: number, h: number): Uint8ClampedArray | null {
    if (!this.hasBg) return null;
    if (this.bgImageData && this.bgWidth === w && this.bgHeight === h) {
      return this.bgImageData;
    }
    this.bgSampleCanvas.width = w;
    this.bgSampleCanvas.height = h;
    this.bgSampleCtx.drawImage(this.bgCanvas, 0, 0, w, h);
    this.bgImageData = this.bgSampleCtx.getImageData(0, 0, w, h).data;
    this.bgWidth = w;
    this.bgHeight = h;
    return this.bgImageData;
  }

  // Gambar tambalan rambut asli ke atas kanvas video mentah sebelum layer rambut 3D dirender.
  drawRemovalLayer(
    targetCtx: CanvasRenderingContext2D,
    video: HTMLVideoElement,
    width: number,
    height: number,
    seg: HairSegmentationFrame,
    landmarks: NormalizedLandmark[] | null,
    applyPatch: boolean,
    showHairMask: boolean,
  ): void {
    const mw = seg.width;
    const mh = seg.height;
    this.ensureMaskBuffers(mw, mh);

    // Pakai ulang kanvas mask yang sama saat hasil segmentasi belum berubah untuk menjaga 60 FPS.
    const needsRebuild =
      this.lastSegVersion !== seg.version ||
      this.lastHasBg !== this.hasBg ||
      this.lastDebugFlag !== showHairMask;

    if (needsRebuild) {
      this.lastSegVersion = seg.version;
      this.lastHasBg = this.hasBg;
      this.lastDebugFlag = showHairMask;

      const temp = this.dilatedTemp!;
      const dilated = this.dilatedHair!;
      const patch = this.patchImageData!;
      const debug = this.debugImageData!;
      const bgData = this.ensureBgSample(mw, mh);

      // Dilasi separable 1D horizontal lalu vertikal (radius 2) jauh lebih cepat dari loop 5x5 penuh.
      for (let y = 0; y < mh; y += 1) {
        const row = y * mw;
        for (let x = 0; x < mw; x += 1) {
          const x0 = Math.max(0, x - 2);
          const x1 = Math.min(mw - 1, x + 2);
          let maxVal = 0;
          for (let xx = x0; xx <= x1; xx += 1) {
            const v = seg.hair[row + xx];
            if (v > maxVal) maxVal = v;
          }
          temp[row + x] = maxVal;
        }
      }
      for (let y = 0; y < mh; y += 1) {
        const y0 = Math.max(0, y - 2);
        const y1 = Math.min(mh - 1, y + 2);
        for (let x = 0; x < mw; x += 1) {
          let maxVal = 0;
          for (let yy = y0; yy <= y1; yy += 1) {
            const v = temp[yy * mw + x];
            if (v > maxVal) maxVal = v;
          }
          dilated[y * mw + x] = maxVal;
        }
      }

      let videoPixels: Uint8ClampedArray | null = null;
      if (!bgData) {
        this.bgSampleCanvas.width = mw;
        this.bgSampleCanvas.height = mh;
        this.bgSampleCtx.drawImage(video, 0, 0, mw, mh);
        videoPixels = this.bgSampleCtx.getImageData(0, 0, mw, mh).data;
      }

      let skinR = 165;
      let skinG = 132;
      let skinB = 112;
      if (videoPixels) {
        let sr = 0;
        let sg = 0;
        let sb = 0;
        let count = 0;
        for (let i = 0; i < mw * mh; i += 4) {
          if (seg.faceSkin[i] > 0.72) {
            const p = i * 4;
            sr += videoPixels[p];
            sg += videoPixels[p + 1];
            sb += videoPixels[p + 2];
            count += 1;
          }
        }
        if (count > 20) {
          skinR = sr / count;
          skinG = sg / count;
          skinB = sb / count;
        }
      }

      const foreheadY = landmarks?.[9] ? landmarks[9].y * mh : mh * 0.42;
      const rowBgR = new Float32Array(mh);
      const rowBgG = new Float32Array(mh);
      const rowBgB = new Float32Array(mh);
      if (!bgData && videoPixels) {
        let lastR = 170;
        let lastG = 178;
        let lastB = 190;
        for (let y = 0; y < mh; y += 1) {
          let rSum = 0;
          let gSum = 0;
          let bSum = 0;
          let cnt = 0;
          const row = y * mw;
          for (let x = 0; x < mw; x += 2) {
            if (seg.background[row + x] > 0.75) {
              const p = (row + x) * 4;
              rSum += videoPixels[p];
              gSum += videoPixels[p + 1];
              bSum += videoPixels[p + 2];
              cnt += 1;
            }
          }
          if (cnt > 4) {
            lastR = rSum / cnt;
            lastG = gSum / cnt;
            lastB = bSum / cnt;
          }
          rowBgR[y] = lastR;
          rowBgG[y] = lastG;
          rowBgB[y] = lastB;
        }
      }

      const patchData = patch.data;
      const debugData = debug.data;

      for (let y = 0; y < mh; y += 1) {
        const row = y * mw;
        for (let x = 0; x < mw; x += 1) {
          const i = row + x;
          const p = i * 4;
          const rawHair = seg.hair[i];
          const softHair = Math.max(0, Math.min(1, (dilated[i] - 0.14) / 0.56));
          const faceProtect = seg.faceSkin[i];
          const alpha = softHair * (1 - faceProtect * 0.7);

          if (alpha > 0.02) {
            if (bgData) {
              patchData[p] = bgData[p];
              patchData[p + 1] = bgData[p + 1];
              patchData[p + 2] = bgData[p + 2];
              patchData[p + 3] = Math.round(alpha * 255);
            } else {
              const skinMix = y > foreheadY - 6 && faceProtect > 0.08 ? 0.8 : 0.0;
              patchData[p] = Math.round(rowBgR[y] * (1 - skinMix) + skinR * skinMix);
              patchData[p + 1] = Math.round(rowBgG[y] * (1 - skinMix) + skinG * skinMix);
              patchData[p + 2] = Math.round(rowBgB[y] * (1 - skinMix) + skinB * skinMix);
              patchData[p + 3] = Math.round(alpha * 0.9 * 255);
            }
          } else {
            patchData[p + 3] = 0;
          }

          if (showHairMask) {
            if (rawHair > 0.25) {
              debugData[p] = 236;
              debugData[p + 1] = 72;
              debugData[p + 2] = 153;
              debugData[p + 3] = Math.round(Math.min(1, rawHair) * 145);
            } else {
              debugData[p + 3] = 0;
            }
          }
        }
      }

      this.maskCtx.putImageData(patch, 0, 0);
      if (showHairMask) {
        this.debugCtx.putImageData(debug, 0, 0);
      }
    }

    if (applyPatch) {
      targetCtx.drawImage(this.maskCanvas, 0, 0, width, height);
    }

    if (showHairMask) {
      targetCtx.drawImage(this.debugCanvas, 0, 0, width, height);
    }
  }
}
