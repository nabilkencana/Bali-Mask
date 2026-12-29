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

  // Hanya hapus rambut asli menggunakan foto latar kosong asli; hindari bercak putih buatan di sisi kepala.
  drawRemovalLayer(
    targetCtx: CanvasRenderingContext2D,
    _video: HTMLVideoElement,
    width: number,
    height: number,
    seg: HairSegmentationFrame,
    landmarks: NormalizedLandmark[] | null,
    yawDeg: number,
    applyPatch: boolean,
    showHairMask: boolean,
  ): void {
    const mw = seg.width;
    const mh = seg.height;
    this.ensureMaskBuffers(mw, mh);
    const bgData = applyPatch ? this.ensureBgSample(mw, mh) : null;

    const shouldPatch = Boolean(bgData && applyPatch);
    const needsRebuild =
      this.lastSegVersion !== seg.version ||
      this.lastHasBg !== shouldPatch ||
      this.lastDebugFlag !== showHairMask;

    if (needsRebuild) {
      this.lastSegVersion = seg.version;
      this.lastHasBg = shouldPatch;
      this.lastDebugFlag = showHairMask;

      const temp = this.dilatedTemp!;
      const dilated = this.dilatedHair!;
      const patch = this.patchImageData!;
      const debug = this.debugImageData!;

      // Saat foto latar asli tersedia, pakai dilasi radius 2 agar helaian rambut yang nyangkut ikut hilang.
      const rad = shouldPatch ? 2 : 1;
      for (let y = 0; y < mh; y += 1) {
        const row = y * mw;
        for (let x = 0; x < mw; x += 1) {
          const x0 = Math.max(0, x - rad);
          const x1 = Math.min(mw - 1, x + rad);
          let maxVal = 0;
          for (let xx = x0; xx <= x1; xx += 1) {
            const v = seg.hair[row + xx];
            if (v > maxVal) maxVal = v;
          }
          temp[row + x] = maxVal;
        }
      }
      for (let y = 0; y < mh; y += 1) {
        const y0 = Math.max(0, y - rad);
        const y1 = Math.min(mh - 1, y + rad);
        for (let x = 0; x < mw; x += 1) {
          let maxVal = 0;
          for (let yy = y0; yy <= y1; yy += 1) {
            const v = temp[yy * mw + x];
            if (v > maxVal) maxVal = v;
          }
          dilated[y * mw + x] = maxVal;
        }
      }

      // Saat foto latar asli dipakai, cukup lindungi area wajah & pipi agar sisa rambut belakang/tengkuk terhapus bersih.
      let faceCx = mw * 0.5;
      let faceCy = mh * 0.45;
      let faceRx = mw * 0.08;
      let faceRy = mh * 0.14;
      if (landmarks && landmarks.length > 454) {
        const leftEdge = landmarks[454];
        const rightEdge = landmarks[234];
        const topForehead = landmarks[10];
        const chin = landmarks[152];
        const yawShift = Math.max(-1, Math.min(1, yawDeg / 60));
        const rawW = Math.abs(leftEdge.x - rightEdge.x) * mw;
        const rawH = Math.abs(chin.y - topForehead.y) * mh;
        faceCx = 0.5 * (leftEdge.x + rightEdge.x) * mw - yawShift * rawW * 0.08;
        faceCy = (0.5 * (topForehead.y + chin.y) + 0.025) * mh;
        faceRx = Math.max(10, rawW * 0.5);
        faceRy = Math.max(12, rawH * 0.48);
      }

      const patchData = patch.data;
      const debugData = debug.data;

      for (let y = 0; y < mh; y += 1) {
        const row = y * mw;
        const dy = (y - faceCy) / faceRy;
        for (let x = 0; x < mw; x += 1) {
          const i = row + x;
          const p = i * 4;
          const rawHair = seg.hair[i];

          if (shouldPatch && bgData) {
            const softHair = Math.max(0, Math.min(1, (dilated[i] - 0.18) / 0.44));
            const dx = (x - faceCx) / faceRx;
            const ellipDist = Math.hypot(dx, dy);
            const cheekProtect = Math.max(0, Math.min(1, (0.95 - ellipDist) / 0.18));
            const faceProtect = Math.max(seg.faceSkin[i] * 0.9, cheekProtect);
            const alpha = softHair * (1 - faceProtect);

            if (alpha > 0.03) {
              patchData[p] = bgData[p];
              patchData[p + 1] = bgData[p + 1];
              patchData[p + 2] = bgData[p + 2];
              patchData[p + 3] = Math.round(alpha * 255);
            } else {
              patchData[p + 3] = 0;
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

      if (shouldPatch) {
        this.maskCtx.putImageData(patch, 0, 0);
      }
      if (showHairMask) {
        this.debugCtx.putImageData(debug, 0, 0);
      }
    }

    if (shouldPatch) {
      targetCtx.save();
      targetCtx.filter = "blur(2px)";
      targetCtx.drawImage(this.maskCanvas, 0, 0, width, height);
      targetCtx.restore();
    }

    if (showHairMask) {
      targetCtx.drawImage(this.debugCanvas, 0, 0, width, height);
    }
  }
}
