import assert from "node:assert/strict";
import { test } from "node:test";
import { FaceAutoFitter, measureUserFaceInHeadSpace, type MaskFitSpec } from "../src/engine/autoFit.ts";
import type { PoseSample } from "../src/engine/smoothing.ts";

const FIT: MaskFitSpec = {
  widthRatio: 1.13,
  heightRatio: 1.11,
  depthRatio: 0.22,
  offsetYRatio: 0.015,
};

function makeLandmarks(faceWidthCm: number, faceHeightCm: number, distCm: number, aspect = 16 / 9) {
  const tanHalfV = Math.tan(((63 * Math.PI) / 180) / 2);
  const planeDist = distCm - 2.0; // FACE_PLANE_LOCAL_Z = +2.0
  const halfH = planeDist * tanHalfV;
  const halfW = halfH * aspect;

  const toLm = (x: number, y: number) => ({
    x: 0.5 + x / (2 * halfW),
    y: 0.5 - y / (2 * halfH),
    z: 0,
    visibility: 1,
  });

  const arr = Array.from({ length: 478 }, () => ({ x: 0.5, y: 0.5, z: 0, visibility: 1 }));
  arr[10] = toLm(0, faceHeightCm / 2);
  arr[152] = toLm(0, -faceHeightCm / 2);
  arr[234] = toLm(-faceWidthCm / 2, 0);
  arr[454] = toLm(faceWidthCm / 2, 0);
  return arr;
}

function makePose(distCm: number): PoseSample {
  return {
    position: { x: 0, y: 0, z: -distCm },
    quaternion: { x: 0, y: 0, z: 0, w: 1 },
    scale: { x: 1, y: 1, z: 1 },
  };
}

test("measureUserFaceInHeadSpace recovers accurate width and height regardless of camera distance", () => {
  const near = measureUserFaceInHeadSpace(makeLandmarks(14.0, 17.0, 35), makePose(35), 16 / 9);
  const far = measureUserFaceInHeadSpace(makeLandmarks(14.0, 17.0, 70), makePose(70), 16 / 9);
  assert.ok(near !== null && far !== null);
  assert.ok(Math.abs(near.widthCm - 14.0) < 0.05, `Expected 14.0 near, got ${near.widthCm}`);
  assert.ok(Math.abs(near.heightCm - 17.0) < 0.05, `Expected 17.0 near, got ${near.heightCm}`);
  assert.ok(Math.abs(far.widthCm - 14.0) < 0.05, `Expected 14.0 far, got ${far.widthCm}`);
  assert.ok(Math.abs(far.heightCm - 17.0) < 0.05, `Expected 17.0 far, got ${far.heightCm}`);
});

test("FaceAutoFitter scales proportionally across narrow and wide faces", () => {
  const narrowFitter = new FaceAutoFitter();
  const wideFitter = new FaceAutoFitter();
  const frontal = { yaw: 0, pitch: 0, roll: 0 };

  const narrow = narrowFitter.update(makeLandmarks(12.2, 15.0, 45), makePose(45), frontal, 16 / 9, FIT);
  const wide = wideFitter.update(makeLandmarks(16.0, 18.8, 45), makePose(45), frontal, 16 / 9, FIT);

  assert.ok(wide.widthCm > narrow.widthCm + 3.0, "Wide face must receive a noticeably wider mask");
  assert.ok(wide.heightCm > narrow.heightCm + 3.0, "Tall face must receive a noticeably taller mask");
});

test("FaceAutoFitter locks baseline while turning sideways and resets for a new person", () => {
  const fitter = new FaceAutoFitter();
  const first = fitter.update(makeLandmarks(13.8, 16.8, 45), makePose(45), { yaw: 0, pitch: 0, roll: 0 }, 16 / 9, FIT);
  const turned = fitter.update(makeLandmarks(10.8, 16.8, 45), makePose(45), { yaw: 40, pitch: 0, roll: 0 }, 16 / 9, FIT);
  assert.equal(turned.locked, true);
  assert.equal(turned.widthCm, first.widthCm);

  fitter.reset();
  const nextPerson = fitter.update(makeLandmarks(16.2, 19.0, 45), makePose(45), { yaw: 0, pitch: 0, roll: 0 }, 16 / 9, FIT);
  assert.ok(Math.abs(nextPerson.userFaceWidthCm - 16.2) < 0.15, "New user should snap immediately after reset");
});
