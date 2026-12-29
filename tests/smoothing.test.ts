import assert from "node:assert/strict";
import { test } from "node:test";
import { HeadPoseSmoother, OneEuroFilter, type PoseSample } from "../src/engine/smoothing.ts";

function makePose(x: number, y = 0, z = -50, quat = { x: 0, y: 0, z: 0, w: 1 }): PoseSample {
  return {
    position: { x, y, z },
    quaternion: quat,
    scale: { x: 1, y: 1, z: 1 },
  };
}

test("OneEuroFilter reduces jitter on near-constant input", () => {
  const filter = new OneEuroFilter(0.8, 0.02, 1.0);
  const noisy = [0, 2, -2, 1.5, -1.5, 2, -2, 1, -1, 1.5, -1.5, 0.5];
  const outputs = noisy.map((v) => filter.filter(v, 1 / 60));

  const tail = outputs.slice(4);
  const maxAbs = Math.max(...tail.map((v) => Math.abs(v)));
  assert.ok(maxAbs < 1.0, `Expected jitter below 1.0, got ${maxAbs}`);
});

test("HeadPoseSmoother handles antipodal quaternion without spinning", () => {
  const smoother = new HeadPoseSmoother({ strength: 0.5 });
  const q1 = { x: 0, y: 0, z: 0, w: 1 };
  const q2Flipped = { x: 0, y: -0.05, z: 0, w: -Math.sqrt(1 - 0.05 * 0.05) };

  smoother.update(makePose(0, 0, -50, q1), 100);
  const next = smoother.update(makePose(0, 0, -50, q2Flipped), 116);
  assert.ok(next.pose !== null);
  assert.ok(next.pose.quaternion.w > 0.9, `Expected w near 1, got ${next.pose.quaternion.w}`);
});

test("HeadPoseSmoother holds pose briefly then fades to zero when face is lost", () => {
  const smoother = new HeadPoseSmoother({ holdDurationMs: 250, fadeDurationMs: 400, fadeInDurationMs: 100 });
  smoother.update(makePose(1, 2, -50), 0);
  // Jalankan beberapa frame agar opacity mencapai 1.
  for (let t = 16; t <= 160; t += 16) {
    smoother.update(makePose(1, 2, -50), t);
  }

  const held = smoother.update(null, 360);
  assert.equal(held.isHolding, true);
  assert.equal(held.opacity, 1);
  assert.ok(held.pose !== null);

  const fading = smoother.update(null, 610);
  assert.equal(fading.isHolding, true);
  assert.ok(fading.opacity > 0 && fading.opacity < 1, `Expected fading opacity, got ${fading.opacity}`);

  const gone = smoother.update(null, 900);
  assert.equal(gone.pose, null);
  assert.equal(gone.opacity, 0);
  assert.equal(gone.isHolding, false);
});

test("HeadPoseSmoother snaps cleanly to new position after full fade-out", () => {
  const smoother = new HeadPoseSmoother({ holdDurationMs: 100, fadeDurationMs: 100, fadeInDurationMs: 100 });
  smoother.update(makePose(-10, 0, -50), 0);
  smoother.update(null, 500);
  const reacquired = smoother.update(makePose(12, 0, -45), 516);
  assert.ok(reacquired.pose !== null);
  assert.equal(reacquired.pose.position.x, 12);
  assert.equal(reacquired.pose.position.z, -45);
});
