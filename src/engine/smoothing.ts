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
  private readonly fadeDurationMs: number;
  private readonly fadeInDurationMs: number;

  private readonly posFilters = [new OneEuroFilter(), new OneEuroFilter(), new OneEuroFilter()];
  private readonly scaleFilters = [new OneEuroFilter(), new OneEuroFilter(), new OneEuroFilter()];
  private readonly angSpeedFilter = new OneEuroFilter(1.2, 0.04, 1.0);

  private rotMinCutoff = 1.2;
  private rotBeta = 0.04;

  private lastTimestampMs: number | null = null;
  private lastSeenMs: number | null = null;
  private lastPose: PoseSample | null = null;
  private opacity = 0;

  constructor(options: HeadPoseSmootherOptions = {}) {
    this.holdDurationMs = options.holdDurationMs ?? 260;
    this.fadeDurationMs = options.fadeDurationMs ?? 380;
    this.fadeInDurationMs = options.fadeInDurationMs ?? 180;
    this.setStrength(options.strength ?? 0.55);
  }

  // strength 0 = paling responsif, 1 = paling halus.
  setStrength(strength: number): void {
    const s = Math.min(1, Math.max(0, strength));
    const minCutoff = 2.6 - s * 2.0;
    const beta = 0.12 - s * 0.09;
    const posMinCutoff = 2.4 - s * 1.8;
    const posBeta = 0.09 - s * 0.065;

    for (const f of this.posFilters) f.setParams(posMinCutoff, posBeta);
    for (const f of this.scaleFilters) f.setParams(Math.max(0.4, posMinCutoff * 0.7), posBeta * 0.5);
    this.rotMinCutoff = minCutoff;
    this.rotBeta = beta;
    this.angSpeedFilter.setParams(minCutoff, beta);
  }

  reset(): void {
    for (const f of this.posFilters) f.reset();
    for (const f of this.scaleFilters) f.reset();
    this.angSpeedFilter.reset();
    this.lastTimestampMs = null;
    this.lastSeenMs = null;
    this.lastPose = null;
    this.opacity = 0;
  }

  update(rawPose: PoseSample | null, nowMs: number): SmoothedPoseOutput {
    const rawDtSec = this.lastTimestampMs === null ? 1 / 60 : (nowMs - this.lastTimestampMs) / 1000;
    const dtSec = Math.min(0.1, Math.max(0.001, rawDtSec));
    this.lastTimestampMs = nowMs;

    if (rawPose === null) {
      if (this.lastPose === null || this.lastSeenMs === null) {
        this.opacity = 0;
        return { pose: null, opacity: 0, isHolding: false };
      }

      const lostMs = Math.max(0, nowMs - this.lastSeenMs);
      if (lostMs <= this.holdDurationMs) {
        return { pose: this.lastPose, opacity: this.opacity, isHolding: true };
      }

      const fadeProgress = (lostMs - this.holdDurationMs) / Math.max(1, this.fadeDurationMs);
      this.opacity = Math.max(0, 1 - fadeProgress);
      if (this.opacity <= 0) {
        this.lastPose = null;
        return { pose: null, opacity: 0, isHolding: false };
      }
      return { pose: this.lastPose, opacity: this.opacity, isHolding: true };
    }

    // Jika sempat memudar habis, langsung lompat ke pose baru supaya rambut tidak terbang dari posisi lama.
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
      this.lastSeenMs = nowMs;
      this.opacity = Math.min(1, (dtSec * 1000) / Math.max(1, this.fadeInDurationMs));
      return { pose: this.lastPose, opacity: this.opacity, isHolding: false };
    }

    const pos = {
      x: this.posFilters[0].filter(rawPose.position.x, dtSec),
      y: this.posFilters[1].filter(rawPose.position.y, dtSec),
      z: this.posFilters[2].filter(rawPose.position.z, dtSec),
    };
    const scale = {
      x: this.scaleFilters[0].filter(rawPose.scale.x, dtSec),
      y: this.scaleFilters[1].filter(rawPose.scale.y, dtSec),
      z: this.scaleFilters[2].filter(rawPose.scale.z, dtSec),
    };

    const incomingQ = normalizeQuat(rawPose.quaternion);
    const cosHalf = Math.min(1, Math.max(-1, Math.abs(dotQuat(this.lastPose.quaternion, incomingQ))));
    const angleRad = 2 * Math.acos(cosHalf);
    const rawAngSpeed = angleRad / dtSec;
    const filteredAngSpeed = this.angSpeedFilter.filter(rawAngSpeed, dtSec);
    const rotCutoff = this.rotMinCutoff + this.rotBeta * Math.abs(filteredAngSpeed);
    const rotAlpha = smoothingFactor(dtSec, rotCutoff);
    const quaternion = slerpQuat(this.lastPose.quaternion, incomingQ, rotAlpha);

    this.lastPose = { position: pos, quaternion, scale };
    this.lastSeenMs = nowMs;
    this.opacity = Math.min(1, this.opacity + (dtSec * 1000) / Math.max(1, this.fadeInDurationMs));

    return { pose: this.lastPose, opacity: this.opacity, isHolding: false };
  }
}
