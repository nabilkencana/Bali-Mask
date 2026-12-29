import type { NormalizedLandmark } from "@mediapipe/tasks-vision";
import type { NormalizedBox } from "./handGesture";

interface Connection {
  start: number;
  end: number;
}

// Urutan titik poligon telapak tangan MediaPipe agar bagian tengah tangan tertutup rapat.
const PALM_POLYGON = [0, 1, 2, 5, 9, 13, 17] as const;

// Potong piksel tangan asli dari video dengan bentuk kapsul + telapak bertepi lembut agar tampil di depan topeng.
export class HandOcclusionLayer {
  private readonly maskCanvas: HTMLCanvasElement;
  private readonly maskCtx: CanvasRenderingContext2D;
  private readonly compCanvas: HTMLCanvasElement;
  private readonly compCtx: CanvasRenderingContext2D;

  constructor() {
    this.maskCanvas = document.createElement("canvas");
    this.maskCanvas.width = 640;
    this.maskCanvas.height = 360;
    const maskCtx = this.maskCanvas.getContext("2d");
    if (!maskCtx) {
      throw new Error("Canvas 2D tidak tersedia untuk layer oklusi tangan.");
    }
    this.maskCtx = maskCtx;

    this.compCanvas = document.createElement("canvas");
    this.compCanvas.width = 640;
    this.compCanvas.height = 360;
    const compCtx = this.compCanvas.getContext("2d");
    if (!compCtx) {
      throw new Error("Canvas 2D tidak tersedia untuk komposit oklusi tangan.");
    }
    this.compCtx = compCtx;
  }

  private ensureSize(targetWidth: number, targetHeight: number): void {
    // Gunakan setengah resolusi karena tepi masker dihaluskan; 4x lebih ringan tanpa mengorbankan kerapian.
    const mw = Math.max(160, Math.round(targetWidth * 0.5));
    const mh = Math.max(90, Math.round(targetHeight * 0.5));
    if (this.maskCanvas.width !== mw || this.maskCanvas.height !== mh) {
      this.maskCanvas.width = mw;
      this.maskCanvas.height = mh;
      this.compCanvas.width = mw;
      this.compCanvas.height = mh;
    }
  }

  drawHandVideoOverlay(
    targetCtx: CanvasRenderingContext2D,
    video: HTMLVideoElement,
    hands: ReadonlyArray<ReadonlyArray<NormalizedLandmark>>,
    connections: ReadonlyArray<Connection>,
    width: number,
    height: number,
  ): void {
    if (hands.length === 0 || width <= 0 || height <= 0) return;

    this.ensureSize(width, height);
    const mw = this.maskCanvas.width;
    const mh = this.maskCanvas.height;

    const mctx = this.maskCtx;
    mctx.clearRect(0, 0, mw, mh);
    mctx.save();
    mctx.fillStyle = "#ffffff";
    mctx.strokeStyle = "#ffffff";
    mctx.lineCap = "round";
    mctx.lineJoin = "round";
    mctx.filter = "blur(1.4px)";

    for (const hand of hands) {
      const wrist = hand[0];
      const midMcp = hand[9];
      const palmSpanPx =
        wrist && midMcp
          ? Math.hypot((midMcp.x - wrist.x) * mw, (midMcp.y - wrist.y) * mh)
          : Math.min(mw, mh) * 0.14;
      const baseWidth = Math.max(10, Math.min(56, palmSpanPx * 0.3));

      mctx.beginPath();
      PALM_POLYGON.forEach((idx, i) => {
        const lm = hand[idx];
        if (!lm) return;
        const x = lm.x * mw;
        const y = lm.y * mh;
        if (i === 0) mctx.moveTo(x, y);
        else mctx.lineTo(x, y);
      });
      mctx.closePath();
      mctx.fill();

      for (const { start, end } of connections) {
        const a = hand[start];
        const b = hand[end];
        if (!a || !b) continue;
        // Perkecil sedikit ke arah ujung jari agar siluet alami tapi inti jari tetap padat (tidak tembus).
        const maxIdx = Math.max(start, end);
        const factor = maxIdx % 4 === 0 && maxIdx > 0 ? 0.78 : maxIdx >= 5 && maxIdx <= 17 && (maxIdx - 1) % 4 === 0 ? 0.96 : 0.86;
        mctx.lineWidth = baseWidth * factor;
        mctx.beginPath();
        mctx.moveTo(a.x * mw, a.y * mh);
        mctx.lineTo(b.x * mw, b.y * mh);
        mctx.stroke();
      }
    }

    mctx.restore();

    const cctx = this.compCtx;
    cctx.clearRect(0, 0, mw, mh);
    cctx.globalCompositeOperation = "source-over";
    cctx.drawImage(this.maskCanvas, 0, 0);
    cctx.globalCompositeOperation = "source-in";
    cctx.drawImage(video, 0, 0, mw, mh);
    cctx.globalCompositeOperation = "source-over";

    targetCtx.drawImage(this.compCanvas, 0, 0, width, height);
  }

  drawDebugOverlay(
    targetCtx: CanvasRenderingContext2D,
    hands: ReadonlyArray<ReadonlyArray<NormalizedLandmark>>,
    connections: ReadonlyArray<Connection>,
    faceBox: NormalizedBox | null,
    width: number,
    height: number,
    isCovering: boolean,
  ): void {
    targetCtx.save();

    if (faceBox) {
      targetCtx.setLineDash([6, 4]);
      targetCtx.strokeStyle = isCovering ? "rgba(212, 166, 74, 0.95)" : "rgba(125, 211, 252, 0.8)";
      targetCtx.lineWidth = 2;
      targetCtx.strokeRect(
        faceBox.minX * width,
        faceBox.minY * height,
        (faceBox.maxX - faceBox.minX) * width,
        (faceBox.maxY - faceBox.minY) * height,
      );
      targetCtx.setLineDash([]);
    }

    if (hands.length > 0) {
      targetCtx.strokeStyle = isCovering ? "rgba(212, 166, 74, 0.9)" : "rgba(241, 243, 245, 0.75)";
      targetCtx.lineWidth = 2;
      targetCtx.beginPath();
      for (const hand of hands) {
        for (const { start, end } of connections) {
          const a = hand[start];
          const b = hand[end];
          if (!a || !b) continue;
          targetCtx.moveTo(a.x * width, a.y * height);
          targetCtx.lineTo(b.x * width, b.y * height);
        }
      }
      targetCtx.stroke();
    }

    targetCtx.restore();
  }
}
