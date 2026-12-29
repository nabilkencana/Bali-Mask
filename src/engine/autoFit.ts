import * as THREE from "three";
import type { NormalizedLandmark } from "@mediapipe/tasks-vision";
import type { PoseSample } from "./smoothing";
import type { HeadPoseAngles } from "./types";

export interface MaskFitSpec {
  widthRatio: number;
  heightRatio: number;
  depthRatio: number;
  offsetYRatio: number;
}

export interface AutoFitResult {
  widthCm: number;
  heightCm: number;
  centerX: number;
  centerY: number;
  centerZ: number;
  userFaceWidthCm: number;
  userFaceHeightCm: number;
  locked: boolean;
}

// 36 indeks FACE_OVAL resmi dari @mediapipe/tasks-vision agar ukuran topeng mengikuti wireframe wajah penuh.
export const FACE_OVAL_INDICES: ReadonlyArray<number> = [
  10, 21, 54, 58, 67, 93, 103, 109, 127, 132, 136, 148, 149, 150, 152, 162, 172, 176,
  234, 251, 284, 288, 297, 323, 332, 338, 356, 361, 365, 377, 378, 379, 389, 397, 400, 454,
];

const DEFAULT_WIDTH_CM = 14.2;
const DEFAULT_HEIGHT_CM = 17.2;
const DEFAULT_CENTER_Y = 0.0;
const FACE_PLANE_LOCAL_Z = 2.0;

const FOV_V_DEG = 63;
const TAN_HALF_FOV_V = Math.tan(THREE.MathUtils.degToRad(FOV_V_DEG) / 2);

const MIN_FACE_WIDTH_CM = 10.5;
const MAX_FACE_WIDTH_CM = 19.5;
const MIN_FACE_HEIGHT_CM = 12.5;
const MAX_FACE_HEIGHT_CM = 23.0;

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

export interface FaceMeasurement {
  widthCm: number;
  heightCm: number;
  centerX: number;
  centerY: number;
}

// Proyeksi balik landmark 2D kamera (FOV 63 derajat) ke bidang wajah lokal kepala agar pas untuk tiap bentuk wajah.
export function measureUserFaceInHeadSpace(
  landmarks: ReadonlyArray<NormalizedLandmark>,
  pose: PoseSample,
  aspect: number,
): FaceMeasurement | null {
  if (aspect <= 0 || landmarks.length < 455) return null;

  const quat = new THREE.Quaternion(pose.quaternion.x, pose.quaternion.y, pose.quaternion.z, pose.quaternion.w);
  const pos = new THREE.Vector3(pose.position.x, pose.position.y, pose.position.z);
  const scale = new THREE.Vector3(pose.scale.x || 1, pose.scale.y || 1, pose.scale.z || 1);

  const headMatrix = new THREE.Matrix4().compose(pos, quat, scale);
  const invHeadMatrix = headMatrix.clone().invert();

  const normal = new THREE.Vector3(0, 0, 1).applyQuaternion(quat).normalize();
  const planePoint = new THREE.Vector3(0, 0, FACE_PLANE_LOCAL_Z).applyMatrix4(headMatrix);
  const denomBase = planePoint.dot(normal);

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let validCount = 0;

  const ray = new THREE.Vector3();
  for (const idx of FACE_OVAL_INDICES) {
    const lm = landmarks[idx];
    if (!lm) continue;
    const ndcX = lm.x * 2 - 1;
    const ndcY = 1 - lm.y * 2;
    ray.set(ndcX * TAN_HALF_FOV_V * aspect, ndcY * TAN_HALF_FOV_V, -1);
    const denom = ray.dot(normal);
    if (Math.abs(denom) < 1e-4) continue;
    const t = denomBase / denom;
    if (t <= 0) continue;
    ray.multiplyScalar(t).applyMatrix4(invHeadMatrix);

    if (ray.x < minX) minX = ray.x;
    if (ray.x > maxX) maxX = ray.x;
    if (ray.y < minY) minY = ray.y;
    if (ray.y > maxY) maxY = ray.y;
    validCount += 1;
  }

  if (validCount < 8 || !Number.isFinite(minX)) return null;

  const widthCm = clamp(maxX - minX, MIN_FACE_WIDTH_CM, MAX_FACE_WIDTH_CM);
  const heightCm = clamp(maxY - minY, MIN_FACE_HEIGHT_CM, MAX_FACE_HEIGHT_CM);
  const centerX = clamp((minX + maxX) * 0.5, -2.5, 2.5);
  const centerY = clamp((minY + maxY) * 0.5, -3.5, 3.5);

  return { widthCm, heightCm, centerX, centerY };
}

export class FaceAutoFitter {
  private hasBaseline = false;
  private smoothWidthCm = DEFAULT_WIDTH_CM;
  private smoothHeightCm = DEFAULT_HEIGHT_CM;
  private smoothCenterX = 0;
  private smoothCenterY = DEFAULT_CENTER_Y;
  private readonly emaAlpha: number;

  constructor(emaAlpha = 0.14) {
    this.emaAlpha = emaAlpha;
  }

  reset(): void {
    this.hasBaseline = false;
    this.smoothWidthCm = DEFAULT_WIDTH_CM;
    this.smoothHeightCm = DEFAULT_HEIGHT_CM;
    this.smoothCenterX = 0;
    this.smoothCenterY = DEFAULT_CENTER_Y;
  }

  update(
    landmarks: ReadonlyArray<NormalizedLandmark> | null,
    pose: PoseSample | null,
    angles: HeadPoseAngles | null,
    aspect: number,
    fit: MaskFitSpec,
  ): AutoFitResult {
    // Kunci ukuran saat kepala menoleh tajam agar perspektif miring tidak membuat topeng mengecil.
    const isFrontal = angles !== null && Math.abs(angles.yaw) <= 22 && Math.abs(angles.pitch) <= 18;
    let locked = !isFrontal;

    if (landmarks && pose && isFrontal) {
      const m = measureUserFaceInHeadSpace(landmarks, pose, aspect);
      if (m) {
        if (!this.hasBaseline) {
          this.smoothWidthCm = m.widthCm;
          this.smoothHeightCm = m.heightCm;
          this.smoothCenterX = m.centerX;
          this.smoothCenterY = m.centerY;
          this.hasBaseline = true;
        } else {
          const a = this.emaAlpha;
          this.smoothWidthCm += (m.widthCm - this.smoothWidthCm) * a;
          this.smoothHeightCm += (m.heightCm - this.smoothHeightCm) * a;
          this.smoothCenterX += (m.centerX - this.smoothCenterX) * a;
          this.smoothCenterY += (m.centerY - this.smoothCenterY) * a;
        }
        locked = false;
      }
    }

    const widthCm = this.smoothWidthCm * fit.widthRatio;
    const heightCm = this.smoothHeightCm * fit.heightRatio;

    return {
      widthCm,
      heightCm,
      centerX: this.smoothCenterX,
      centerY: this.smoothCenterY + this.smoothHeightCm * fit.offsetYRatio,
      centerZ: this.smoothHeightCm * fit.depthRatio,
      userFaceWidthCm: Number(this.smoothWidthCm.toFixed(1)),
      userFaceHeightCm: Number(this.smoothHeightCm.toFixed(1)),
      locked: locked && this.hasBaseline,
    };
  }
}
