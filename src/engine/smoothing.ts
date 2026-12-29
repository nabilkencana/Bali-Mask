// One Euro Filter (Casiez, Roussel, Vogel 2012) untuk menghaluskan getaran tanpa lag berlebih saat bergerak cepat.

function smoothingFactor(dtSec: number, cutoffHz: number): number {
  const r = 2 * Math.PI * cutoffHz * dtSec;
  return r / (r + 1);
}

export class OneEuroFilter {
  private minCutoff: number;
  private beta: number;
  private readonly dCutoff: number;
  private prevValue: number | null = null;
  private prevDerivative = 0;

  constructor(minCutoff = 1.2, beta = 0.04, dCutoff = 1.0) {
    this.minCutoff = minCutoff;
    this.beta = beta;
    this.dCutoff = dCutoff;
  }

  setParams(minCutoff: number, beta: number): void {
    this.minCutoff = minCutoff;
    this.beta = beta;
  }

  reset(): void {
    this.prevValue = null;
    this.prevDerivative = 0;
  }

  filter(value: number, dtSec: number): number {
    if (this.prevValue === null || dtSec <= 0) {
      this.prevValue = value;
      this.prevDerivative = 0;
      return value;
    }

    const rawDerivative = (value - this.prevValue) / dtSec;
    const alphaD = smoothingFactor(dtSec, this.dCutoff);
    const derivative = alphaD * rawDerivative + (1 - alphaD) * this.prevDerivative;
    const cutoff = this.minCutoff + this.beta * Math.abs(derivative);
    const alpha = smoothingFactor(dtSec, cutoff);
    const filtered = alpha * value + (1 - alpha) * this.prevValue;

    this.prevValue = filtered;
    this.prevDerivative = derivative;
    return filtered;
  }
}

export interface QuatLike {
  x: number;
  y: number;
  z: number;
  w: number;
}

export interface Vec3Like {
  x: number;
  y: number;
  z: number;
}

export interface PoseSample {
  position: Vec3Like;
  quaternion: QuatLike;
  scale: Vec3Like;
}

export interface SmoothedPoseOutput {
  pose: PoseSample | null;
  opacity: number;
  isHolding: boolean;
}

function normalizeQuat(q: QuatLike): QuatLike {
  const len = Math.hypot(q.x, q.y, q.z, q.w);
  if (len <= 1e-8) return { x: 0, y: 0, z: 0, w: 1 };
  return { x: q.x / len, y: q.y / len, z: q.z / len, w: q.w / len };
}

function dotQuat(a: QuatLike, b: QuatLike): number {
  return a.x * b.x + a.y * b.y + a.z * b.z + a.w * b.w;
}

function slerpQuat(a: QuatLike, b: QuatLike, t: number): QuatLike {
  let bx = b.x;
  let by = b.y;
  let bz = b.z;
  let bw = b.w;
  let cosHalf = dotQuat(a, b);

  // Balik tanda kuaternion agar interpolasi selalu melewati jalur terpendek.
  if (cosHalf < 0) {
    cosHalf = -cosHalf;
    bx = -bx;
    by = -by;
    bz = -bz;
    bw = -bw;
  }

  if (cosHalf > 0.9995) {
    return normalizeQuat({
      x: a.x + (bx - a.x) * t,
      y: a.y + (by - a.y) * t,
      z: a.z + (bz - a.z) * t,
      w: a.w + (bw - a.w) * t,
    });
  }

  const clamped = Math.min(1, Math.max(-1, cosHalf));
  const halfAngle = Math.acos(clamped);
  const sinHalf = Math.sin(halfAngle);
  const wA = Math.sin((1 - t) * halfAngle) / sinHalf;
  const wB = Math.sin(t * halfAngle) / sinHalf;

  return normalizeQuat({
    x: a.x * wA + bx * wB,
    y: a.y * wA + by * wB,
    z: a.z * wA + bz * wB,
    w: a.w * wA + bw * wB,
  });
}

function clonePose(pose: PoseSample): PoseSample {
  return {
    position: { ...pose.position },
    quaternion: normalizeQuat(pose.quaternion),
    scale: { ...pose.scale },
  };
}

export interface HeadPoseSmootherOptions {
  holdDurationMs?: number;
  fadeDurationMs?: number;
  fadeInDurationMs?: number;
  strength?: number;
}

export class HeadPoseSmoother {
  private readonly holdDurationMs: number;
  private readonly maxOcclusionHoldMs = 3000;
  private readonly fadeDurationMs: number;
  private readonly fadeInDurationMs: number;

  private readonly posFilters = [
    new OneEuroFilter(4.1, 0.9, 8.0),
    new OneEuroFilter(4.1, 0.9, 8.0),
    new OneEuroFilter(4.1, 0.9, 8.0),
  ];
  private readonly scaleFilters = [
    new OneEuroFilter(2.5, 0.35, 6.0),
    new OneEuroFilter(2.5, 0.35, 6.0),
    new OneEuroFilter(2.5, 0.35, 6.0),
  ];
  private readonly angSpeedFilter = new OneEuroFilter(10.0, 0.0, 12.0);

  private rotMinCutoff = 4.3;
  private rotBeta = 7.2;

  private lastTimestampMs: number | null = null;
  private lastSampleMs: number | null = null;
  private lastSeenMs: number | null = null;
  private lastPose: PoseSample | null = null;
  private opacity = 0;

  constructor(options: HeadPoseSmootherOptions = {}) {
    this.holdDurationMs = options.holdDurationMs ?? 240;
    this.fadeDurationMs = options.fadeDurationMs ?? 360;
    this.fadeInDurationMs = options.fadeInDurationMs ?? 110;
    this.setStrength(options.strength ?? 0.12);
  }

  // strength 0 = respons tercepat (minim delay), 1 = paling halus (untuk kamera penuh noise).
  // Nilai beta disetel ke satuan asli pose: cm untuk posisi dan radian untuk rotasi.
  setStrength(strength: number): void {
    const s = Math.min(1, Math.max(0, strength));
    const rotMinCutoff = 4.8 - s * 3.8;
    const rotBeta = 8.0 - s * 6.5;
    const posMinCutoff = 4.5 - s * 3.5;
    const posBeta = 1.0 - s * 0.8;

    for (const f of this.posFilters) f.setParams(posMinCutoff, posBeta);
    for (const f of this.scaleFilters) f.setParams(Math.max(0.6, posMinCutoff * 0.55), posBeta * 0.35);
    this.rotMinCutoff = rotMinCutoff;
    this.rotBeta = rotBeta;
  }

  reset(): void {
    for (const f of this.posFilters) f.reset();
    for (const f of this.scaleFilters) f.reset();
    this.angSpeedFilter.reset();
    this.lastTimestampMs = null;
    this.lastSampleMs = null;
    this.lastSeenMs = null;
    this.lastPose = null;
    this.opacity = 0;
  }

  update(rawPose: PoseSample | null, nowMs: number, isNewSample = true, keepHeld = false): SmoothedPoseOutput {
    const rawDtSec = this.lastTimestampMs === null ? 1 / 60 : (nowMs - this.lastTimestampMs) / 1000;
    const dtSec = Math.min(0.1, Math.max(0.001, rawDtSec));
    this.lastTimestampMs = nowMs;

    if (rawPose === null) {
      if (this.lastPose === null || this.lastSeenMs === null) {
        this.opacity = 0;
        return { pose: null, opacity: 0, isHolding: false };
      }

      const lostMs = Math.max(0, nowMs - this.lastSeenMs);
      // Saat tangan masih menutupi wajah, tahan topeng tetap penuh di belakang tangan agar oklusi tidak putus.
      const effectiveHoldMs = keepHeld ? this.maxOcclusionHoldMs : this.holdDurationMs;
      if (lostMs <= effectiveHoldMs) {
        return { pose: this.lastPose, opacity: this.opacity, isHolding: true };
      }

      const fadeProgress = (lostMs - effectiveHoldMs) / Math.max(1, this.fadeDurationMs);
      this.opacity = Math.max(0, 1 - fadeProgress);
      if (this.opacity <= 0) {
        this.lastPose = null;
        this.lastSampleMs = null;
        return { pose: null, opacity: 0, isHolding: false };
      }
      return { pose: this.lastPose, opacity: this.opacity, isHolding: true };
    }

    // Jika sempat memudar habis, langsung lompat ke pose baru supaya topeng tidak terbang dari posisi lama.
    if (this.lastPose === null || this.opacity <= 0.01) {
      const snapped = clonePose(rawPose);
      for (const f of this.posFilters) f.reset();
      for (const f of this.scaleFilters) f.reset();
      this.angSpeedFilter.reset();
      this.posFilters[0].filter(snapped.position.x, dtSec);
      this.posFilters[1].filter(snapped.position.y, dtSec);
      this.posFilters[2].filter(snapped.position.z, dtSec);
      this.scaleFilters[0].filter(snapped.scale.x, dtSec);
      this.scaleFilters[1].filter(snapped.scale.y, dtSec);
      this.scaleFilters[2].filter(snapped.scale.z, dtSec);
      this.lastPose = snapped;
      this.lastSampleMs = nowMs;
      this.lastSeenMs = nowMs;
      this.opacity = Math.min(1, (dtSec * 1000) / Math.max(1, this.fadeInDurationMs));
      return { pose: this.lastPose, opacity: this.opacity, isHolding: false };
    }

    // Jangan memfilter ulang frame webcam yang sama (misal layar 60 Hz, kamera 30 FPS) agar kecepatan kepala tidak anjlok.
    if (!isNewSample) {
      this.lastSeenMs = nowMs;
      this.opacity = Math.min(1, this.opacity + (dtSec * 1000) / Math.max(1, this.fadeInDurationMs));
      return { pose: this.lastPose, opacity: this.opacity, isHolding: false };
    }

    const rawSampleDtSec = this.lastSampleMs === null ? dtSec : (nowMs - this.lastSampleMs) / 1000;
    const sampleDtSec = Math.min(0.1, Math.max(0.001, rawSampleDtSec));
    this.lastSampleMs = nowMs;

    const pos = {
      x: this.posFilters[0].filter(rawPose.position.x, sampleDtSec),
      y: this.posFilters[1].filter(rawPose.position.y, sampleDtSec),
      z: this.posFilters[2].filter(rawPose.position.z, sampleDtSec),
    };
    const scale = {
      x: this.scaleFilters[0].filter(rawPose.scale.x, sampleDtSec),
      y: this.scaleFilters[1].filter(rawPose.scale.y, sampleDtSec),
      z: this.scaleFilters[2].filter(rawPose.scale.z, sampleDtSec),
    };

    const incomingQ = normalizeQuat(rawPose.quaternion);
    const cosHalf = Math.min(1, Math.max(-1, Math.abs(dotQuat(this.lastPose.quaternion, incomingQ))));
    const angleRad = 2 * Math.acos(cosHalf);
    const rawAngSpeed = angleRad / sampleDtSec;
    const fastAngSpeed = this.angSpeedFilter.filter(rawAngSpeed, sampleDtSec);
    const rotCutoff = this.rotMinCutoff + this.rotBeta * Math.max(rawAngSpeed, Math.abs(fastAngSpeed));
    const rotAlpha = smoothingFactor(sampleDtSec, rotCutoff);
    const quaternion = slerpQuat(this.lastPose.quaternion, incomingQ, rotAlpha);

    this.lastPose = { position: pos, quaternion, scale };
    this.lastSeenMs = nowMs;
    this.opacity = Math.min(1, this.opacity + (dtSec * 1000) / Math.max(1, this.fadeInDurationMs));

    return { pose: this.lastPose, opacity: this.opacity, isHolding: false };
  }
}
