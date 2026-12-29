import assert from "node:assert/strict";
import { test } from "node:test";
import type { NormalizedLandmark } from "@mediapipe/tasks-vision";
import {
  computeFaceBox,
  CoverRevealGesture,
  doesAnyHandOverlapFace,
  doesHandCoverFace,
} from "../src/engine/handGesture.ts";

function makeFaceLandmarks(cx = 0.5, cy = 0.5, halfW = 0.1, halfH = 0.15): NormalizedLandmark[] {
  return [
    { x: cx - halfW, y: cy - halfH, z: 0, visibility: 1 },
    { x: cx + halfW, y: cy - halfH, z: 0, visibility: 1 },
    { x: cx - halfW, y: cy + halfH, z: 0, visibility: 1 },
    { x: cx + halfW, y: cy + halfH, z: 0, visibility: 1 },
  ];
}

function makeHandLandmarks(cx: number, cy: number, spread = 0.04): NormalizedLandmark[] {
  const pts: NormalizedLandmark[] = [];
  for (let i = 0; i < 21; i += 1) {
    const dx = ((i % 5) - 2) * spread * 0.4;
    const dy = (Math.floor(i / 5) - 2) * spread * 0.4;
    pts.push({ x: cx + dx, y: cy + dy, z: 0, visibility: 1 });
  }
  return pts;
}

test("computeFaceBox adds margin around face landmarks", () => {
  const box = computeFaceBox(makeFaceLandmarks(0.5, 0.5, 0.1, 0.15));
  assert.ok(box !== null);
  assert.ok(box.minX < 0.4 && box.maxX > 0.6);
  assert.ok(box.minY < 0.35 && box.maxY > 0.65);
});

test("doesHandCoverFace distinguishes palm covering face vs hand away", () => {
  const box = computeFaceBox(makeFaceLandmarks());
  assert.equal(doesHandCoverFace([makeHandLandmarks(0.15, 0.85)], box), false);
  assert.equal(doesAnyHandOverlapFace([makeHandLandmarks(0.15, 0.85)], box), false);
  assert.equal(doesHandCoverFace([makeHandLandmarks(0.5, 0.5)], box), true);
  assert.equal(doesAnyHandOverlapFace([makeHandLandmarks(0.5, 0.5)], box), true);
});

test("CoverRevealGesture transitions TERLIHAT -> TERTUTUP -> BUKA even when face disappears", () => {
  const g = new CoverRevealGesture({ holdCoverMs: 300, cooldownMs: 1200, revealBadgeMs: 400 });
  const face = makeFaceLandmarks();
  const handOnFace = [makeHandLandmarks(0.5, 0.5)];

  // Awal: wajah terlihat, belum ada tangan.
  assert.equal(g.update([], face, 0).state, "TERLIHAT");

  // Tangan menutup wajah selama < 300 ms -> masih TERLIHAT dengan progres berjalan.
  const mid = g.update(handOnFace, null, 150);
  assert.equal(mid.state, "TERLIHAT");
  assert.equal(mid.triggered, false);

  const mid2 = g.update(handOnFace, null, 350);
  assert.equal(mid2.state, "TERLIHAT");
  assert.ok(mid2.coverProgress > 0.6);

  // Melewati 300 ms (meski wajah hilang tertutup telapak) -> masuk status TERTUTUP.
  const closed = g.update(handOnFace, null, 460);
  assert.equal(closed.state, "TERTUTUP");
  assert.equal(closed.triggered, false);

  // Tangan menjauh tapi wajah belum kembali -> tetap menunggu di TERTUTUP.
  assert.equal(g.update([], null, 520).state, "TERTUTUP");

  // Wajah kembali terlihat -> BUKA dan memicu pergantian topeng tepat 1 kali.
  const opened = g.update([], face, 560);
  assert.equal(opened.state, "BUKA");
  assert.equal(opened.triggered, true);

  // Selama cooldown aktif, menutup lagi tidak langsung memicu ulang.
  assert.equal(g.update(handOnFace, face, 1000).state, "TERLIHAT");
  assert.equal(g.update(handOnFace, face, 1400).coverProgress, 0);
});

test("CoverRevealGesture aborts TERTUTUP cleanly if user walks away without returning face", () => {
  const g = new CoverRevealGesture({ holdCoverMs: 300, abortNoFaceMs: 1000 });
  const face = makeFaceLandmarks();
  const handOnFace = [makeHandLandmarks(0.5, 0.5)];

  g.update([], face, 0);
  g.update(handOnFace, null, 100);
  assert.equal(g.update(handOnFace, null, 410).state, "TERTUTUP");
  assert.equal(g.update([], null, 500).state, "TERTUTUP");
  assert.equal(g.update([], null, 1600).state, "TERLIHAT");
});
