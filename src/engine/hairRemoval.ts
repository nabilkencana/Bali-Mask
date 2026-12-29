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

  // Hapus rambut asli hanya di luar area dalam wajah/pelipis agar tembok putih tidak menembus fade samping.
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

      // Radius 1 pada 256x144 cukup menelan helaian tepi tanpa memakan area pelipis/telinga.
      for (let y = 0; y < mh; y += 1) {
        const row = y * mw;
        for (let x = 0; x < mw; x += 1) {
          const x0 = Math.max(0, x - 1);
          const x1 = Math.min(mw - 1, x + 1);
          let maxVal = 0;
          for (let xx = x0; xx <= x1; xx += 1) {
            const v = seg.hair[row + xx];
            if (v > maxVal) maxVal = v;
          }
          temp[row + x] = maxVal;
        }
      }
      for (let y = 0; y < mh; y += 1) {
        const y0 = Math.max(0, y - 1);
        const y1 = Math.min(mh - 1, y + 1);
        for (let x = 0; x < mw; x += 1) {
          let maxVal = 0;
          for (let yy = y0; yy <= y1; yy += 1) {
            const v = temp[yy * mw + x];
            if (v > maxVal) maxVal = v;
          }
          dilated[y * mw + x] = maxVal;
        }
      }

      // Hitung elips perlindungan bagian dalam kepala/wajah agar area fade & telinga tidak jadi bolong putih.
      let faceCx = mw * 0.5;
      let faceCy = mh * 0.45;
      let faceRx = mw * 0.1;
      let faceRy = mh * 0.18;
      let eyebrowY = mh * 0.36;
      if (landmarks && landmarks.length > 454) {
        const leftEdge = landmarks[454];
        const rightEdge = landmarks[234];
        const topForehead = landmarks[10];
        const chin = landmarks[152];
        const brow = landmarks[9];
        faceCx = 0.5 * (leftEdge.x + rightEdge.x) * mw;
        faceCy = (0.5 * (topForehead.y + chin.y) + 0.015) * mh;
        faceRx = Math.max(10, Math.abs(leftEdge.x - rightEdge.x) * 0.48 * mw);
        faceRy = Math.max(12, Math.abs(chin.y - topForehead.y) * 0.52 * mh);
        eyebrowY = brow.y * mh;
      }

      let videoPixels: Uint8ClampedArray | null = null;
      if (!bgData) {
        this.bgSampleCanvas.width = mw;
        this.bgSampleCanvas.height = mh;
        this.bgSampleCtx.drawImage(video, 0, 0, mw, mh);
        videoPixels = this.bgSampleCtx.getImageData(0, 0, mw, mh).data;
      }

      // Interpolasi warna latar kiri-ke-kanan per baris agar sisi jendela terang & dinding gelap tidak tercampur.
      const leftR = new Float32Array(mh);
      const leftG = new Float32Array(mh);
      const leftB = new Float32Array(mh);
      const leftX = new Float32Array(mh);
      const rightR = new Float32Array(mh);
      const rightG = new Float32Array(mh);
      const rightB = new Float32Array(mh);
      const rightX = new Float32Array(mh);
      if (!bgData && videoPixels) {
        let prevLR = 170;
        let prevLG = 178;
        let prevLB = 190;
        let prevRR = 195;
        let prevRG = 205;
        let prevRB = 220;
        for (let y = 0; y < mh; y += 1) {
          const row = y * mw;
          let lxFound = -1;
          let rxFound = -1;
          // Cari piksel background bersih terdekat dari pinggir kiri dan kanan.
          for (let x = 0; x < mw; x += 1) {
            if (seg.background[row + x] > 0.85 && dilated[row + x] < 0.08) {
              lxFound = x;
            }
            if (lxFound >= 0 && seg.hair[row + x] > 0.2) break;
          }
          for (let x = mw - 1; x >= 0; x -= 1) {
            if (seg.background[row + x] > 0.85 && dilated[row + x] < 0.08) {
              rxFound = x;
            }
            if (rxFound >= 0 && seg.hair[row + x] > 0.2) break;
          }
          if (lxFound >= 0) {
            const p = (row + lxFound) * 4;
            prevLR = videoPixels[p];
            prevLG = videoPixels[p + 1];
            prevLB = videoPixels[p + 2];
            leftX[y] = lxFound;
          } else {
            leftX[y] = 0;
          }
          if (rxFound >= 0) {
            const p = (row + rxFound) * 4;
            prevRR = videoPixels[p];
            prevRG = videoPixels[p + 1];
            prevRB = videoPixels[p + 2];
            rightX[y] = rxFound;
          } else {
            rightX[y] = mw - 1;
          }
          leftR[y] = prevLR;
          leftG[y] = prevLG;
          leftB[y] = prevLB;
          rightR[y] = prevRR;
          rightG[y] = prevRG;
          rightB[y] = prevRB;
        }
      }

      const patchData = patch.data;
      const debugData = debug.data;

      for (let y = 0; y < mh; y += 1) {
        const row = y * mw;
        const dy = (y - faceCy) / faceRy;
        const span = Math.max(1, rightX[y] - leftX[y]);
        for (let x = 0; x < mw; x += 1) {
          const i = row + x;
          const p = i * 4;
          const rawHair = seg.hair[i];
          const softHair = Math.max(0, Math.min(1, (dilated[i] - 0.18) / 0.5));

          // Lindungi wajah, pelipis bagian dalam, dan sekitar telinga agar tidak diganti tembok putih.
          const dx = (x - faceCx) / faceRx;
          const ellipDist = Math.hypot(dx, dy);
          const headProtect =
            y > eyebrowY - faceRy * 0.25
              ? Math.max(0, Math.min(1, (1.06 - ellipDist) / 0.22))
              : 0;
          const faceProtect = Math.max(seg.faceSkin[i], headProtect);
          const alpha = softHair * (1 - faceProtect);

          if (alpha > 0.03) {
            if (bgData) {
              patchData[p] = bgData[p];
              patchData[p + 1] = bgData[p + 1];
              patchData[p + 2] = bgData[p + 2];
              patchData[p + 3] = Math.round(alpha * 255);
            } else {
              const t = Math.max(0, Math.min(1, (x - leftX[y]) / span));
              patchData[p] = Math.round(leftR[y] * (1 - t) + rightR[y] * t);
              patchData[p + 1] = Math.round(leftG[y] * (1 - t) + rightG[y] * t);
              patchData[p + 2] = Math.round(leftB[y] * (1 - t) + rightB[y] * t);
              patchData[p + 3] = Math.round(alpha * 255);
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
      // Blur halus saat komposit menghilangkan tepi kotak bekas mask rambut asli.
      targetCtx.save();
      targetCtx.filter = "blur(2.5px)";
      targetCtx.drawImage(this.maskCanvas, 0, 0, width, height);
      targetCtx.restore();
    }

    if (showHairMask) {
      targetCtx.drawImage(this.debugCanvas, 0, 0, width, height);
    }
  }
}
