import type { NormalizedLandmark } from "@mediapipe/tasks-vision";

export interface NormalizedBox {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

export type GestureState = "TERLIHAT" | "TERTUTUP" | "BUKA";

export interface CoverGestureOutput {
  state: GestureState;
  coverProgress: number;
  triggered: boolean;
  isCovering: boolean;
}

export interface CoverGestureOptions {
  holdCoverMs?: number;
  cooldownMs?: number;
  revealBadgeMs?: number;
  abortNoFaceMs?: number;
  minLandmarksInBox?: number;
}

// Indeks pergelangan dan pangkal jari untuk menghitung pusat telapak tangan secara stabil.
const PALM_INDICES = [0, 5, 9, 13, 17] as const;

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function isInsideBox(x: number, y: number, box: NormalizedBox): boolean {
  return x >= box.minX && x <= box.maxX && y >= box.minY && y <= box.maxY;
}

// Hitung kotak area wajah terakhir (dengan sedikit kelonggaran) dari landmark MediaPipe.
export function computeFaceBox(landmarks: ReadonlyArray<NormalizedLandmark> | null): NormalizedBox | null {
  if (!landmarks || landmarks.length === 0) return null;

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;

  for (const lm of landmarks) {
    if (lm.x < minX) minX = lm.x;
    if (lm.x > maxX) maxX = lm.x;
    if (lm.y < minY) minY = lm.y;
    if (lm.y > maxY) maxY = lm.y;
  }

  if (!Number.isFinite(minX)) return null;
  const padX = Math.max(0.02, (maxX - minX) * 0.14);
  const padY = Math.max(0.02, (maxY - minY) * 0.12);

  return {
    minX: clamp01(minX - padX),
    maxX: clamp01(maxX + padX),
    minY: clamp01(minY - padY),
    maxY: clamp01(maxY + padY),
  };
}

// Periksa apakah minimal satu titik tangan masuk ke area wajah (untuk menyalakan oklusi jari di depan topeng).
export function doesAnyHandOverlapFace(
  hands: ReadonlyArray<ReadonlyArray<NormalizedLandmark>>,
  faceBox: NormalizedBox | null,
): boolean {
  if (!faceBox || hands.length === 0) return false;
  for (const hand of hands) {
    for (const lm of hand) {
      if (isInsideBox(lm.x, lm.y, faceBox)) return true;
    }
  }
  return false;
}

// Periksa apakah tangan benar-benar menutupi area wajah (bukan sekadar satu jari lewat di tepi).
export function doesHandCoverFace(
  hands: ReadonlyArray<ReadonlyArray<NormalizedLandmark>>,
  faceBox: NormalizedBox | null,
  minLandmarksInBox = 6,
): boolean {
  if (!faceBox || hands.length === 0) return false;

  let insideCount = 0;
  for (const hand of hands) {
    let palmX = 0;
    let palmY = 0;
    let palmCount = 0;

    for (const idx of PALM_INDICES) {
      const lm = hand[idx];
      if (!lm) continue;
      palmX += lm.x;
      palmY += lm.y;
      palmCount += 1;
    }

    if (palmCount > 0 && isInsideBox(palmX / palmCount, palmY / palmCount, faceBox)) {
      return true;
    }

    for (const lm of hand) {
      if (isInsideBox(lm.x, lm.y, faceBox)) {
        insideCount += 1;
        if (insideCount >= minLandmarksInBox) return true;
      }
    }
  }

  return false;
}

// Mesin status gestur penari topeng: TERLIHAT -> TERTUTUP (~0,3 dtk) -> BUKA (tangan menjauh & wajah muncul).
export class CoverRevealGesture {
  private readonly holdCoverMs: number;
  private readonly cooldownMs: number;
  private readonly revealBadgeMs: number;
  private readonly abortNoFaceMs: number;
  private readonly minLandmarksInBox: number;

  private state: GestureState = "TERLIHAT";
  private coverStartMs: number | null = null;
  private lastRevealMs: number | null = null;
  private uncoveredWithoutFaceMs: number | null = null;
  private lastFaceBox: NormalizedBox | null = null;

  constructor(options: CoverGestureOptions = {}) {
    this.holdCoverMs = options.holdCoverMs ?? 300;
    this.cooldownMs = options.cooldownMs ?? 1200;
    this.revealBadgeMs = options.revealBadgeMs ?? 450;
    this.abortNoFaceMs = options.abortNoFaceMs ?? 2000;
    this.minLandmarksInBox = options.minLandmarksInBox ?? 6;
  }

  get faceBox(): NormalizedBox | null {
    return this.lastFaceBox;
  }

  reset(): void {
    this.state = "TERLIHAT";
    this.coverStartMs = null;
    this.lastRevealMs = null;
    this.uncoveredWithoutFaceMs = null;
    this.lastFaceBox = null;
  }

  update(
    hands: ReadonlyArray<ReadonlyArray<NormalizedLandmark>>,
    faceLandmarks: ReadonlyArray<NormalizedLandmark> | null,
    nowMs: number,
  ): CoverGestureOutput {
    const faceDetected = faceLandmarks !== null && faceLandmarks.length > 0;
    if (faceDetected) {
      const box = computeFaceBox(faceLandmarks);
      if (box) this.lastFaceBox = box;
    }

    const isCovering = doesHandCoverFace(hands, this.lastFaceBox, this.minLandmarksInBox);

    if (this.state === "BUKA") {
      if (this.lastRevealMs !== null && nowMs - this.lastRevealMs >= this.revealBadgeMs) {
        this.state = "TERLIHAT";
      }
      return {
        state: this.state,
        coverProgress: 0,
        triggered: false,
        isCovering,
      };
    }

    if (this.state === "TERLIHAT") {
      const inCooldown = this.lastRevealMs !== null && nowMs - this.lastRevealMs < this.cooldownMs;
      if (inCooldown || !isCovering || !this.lastFaceBox) {
        this.coverStartMs = null;
        return { state: "TERLIHAT", coverProgress: 0, triggered: false, isCovering };
      }

      if (this.coverStartMs === null) {
        this.coverStartMs = nowMs;
      }

      const elapsed = Math.max(0, nowMs - this.coverStartMs);
      const progress = clamp01(elapsed / Math.max(1, this.holdCoverMs));
      if (elapsed >= this.holdCoverMs) {
        this.state = "TERTUTUP";
        this.uncoveredWithoutFaceMs = null;
        return { state: "TERTUTUP", coverProgress: 1, triggered: false, isCovering: true };
      }

      return { state: "TERLIHAT", coverProgress: progress, triggered: false, isCovering: true };
    }

    // Status TERTUTUP: tunggu sampai tangan menjauh dari area wajah dan wajah kembali terdeteksi.
    if (isCovering) {
      this.uncoveredWithoutFaceMs = null;
      return { state: "TERTUTUP", coverProgress: 1, triggered: false, isCovering: true };
    }

    if (faceDetected) {
      this.state = "BUKA";
      this.coverStartMs = null;
      this.lastRevealMs = nowMs;
      this.uncoveredWithoutFaceMs = null;
      return { state: "BUKA", coverProgress: 0, triggered: true, isCovering: false };
    }

    // Jika pengguna pergi lama setelah menutup kamera tanpa menampilkan wajah lagi, batalkan agar tidak menggantung.
    if (this.uncoveredWithoutFaceMs === null) {
      this.uncoveredWithoutFaceMs = nowMs;
    } else if (nowMs - this.uncoveredWithoutFaceMs >= this.abortNoFaceMs) {
      this.state = "TERLIHAT";
      this.coverStartMs = null;
      this.uncoveredWithoutFaceMs = null;
      return { state: "TERLIHAT", coverProgress: 0, triggered: false, isCovering: false };
    }

    return { state: "TERTUTUP", coverProgress: 1, triggered: false, isCovering: false };
  }
}
