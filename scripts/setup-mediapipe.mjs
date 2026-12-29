import { copyFileSync, existsSync, mkdirSync, readdirSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const wasmSourceDir = path.join(rootDir, "node_modules", "@mediapipe", "tasks-vision", "wasm");
const wasmTargetDir = path.join(rootDir, "public", "wasm");
const modelsDir = path.join(rootDir, "public", "models");

// URL resmi model MediaPipe untuk disiapkan secara lokal tanpa CDN saat runtime.
const MODELS = [
  {
    name: "face_landmarker.task",
    url: "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/latest/face_landmarker.task",
    minBytes: 1_000_000,
  },
  {
    name: "selfie_multiclass_256x256.tflite",
    url: "https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_multiclass_256x256/float32/latest/selfie_multiclass_256x256.tflite",
    minBytes: 10_000_000,
  },
];

function copyWasmFiles() {
  if (!existsSync(wasmSourceDir)) {
    throw new Error(
      `Folder WASM tidak ditemukan di ${wasmSourceDir}. Jalankan npm install terlebih dahulu.`,
    );
  }
  mkdirSync(wasmTargetDir, { recursive: true });
  const files = readdirSync(wasmSourceDir);
  let copied = 0;
  for (const file of files) {
    // Hanya salin runtime vision_wasm agar tidak ikut membawa mask_tracker (~37 MB) yang belum dipakai.
    if (!file.startsWith("vision_wasm_")) continue;
    const src = path.join(wasmSourceDir, file);
    if (!statSync(src).isFile()) continue;
    copyFileSync(src, path.join(wasmTargetDir, file));
    copied += 1;
  }
  if (copied === 0) {
    throw new Error(`Tidak ditemukan file vision_wasm_* di ${wasmSourceDir}.`);
  }
  console.log(`[setup] Menyalin ${copied} file vision WASM ke public/wasm/.`);
}

async function downloadModel({ name, url, minBytes }) {
  mkdirSync(modelsDir, { recursive: true });
  const targetPath = path.join(modelsDir, name);

  if (existsSync(targetPath) && statSync(targetPath).size >= minBytes) {
    const mb = (statSync(targetPath).size / 1_048_576).toFixed(2);
    console.log(`[setup] ${name} sudah ada (${mb} MB), dilewati.`);
    return;
  }

  console.log(`[setup] Mengunduh ${name} dari server resmi MediaPipe...`);
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`Gagal mengunduh ${name}: HTTP ${res.status} ${res.statusText}`);
  }

  const bytes = Buffer.from(await res.arrayBuffer());
  if (bytes.length < minBytes) {
    throw new Error(`Ukuran file ${name} tidak wajar (${bytes.length} byte).`);
  }

  // Tulis ke file sementara dulu agar unduhan terputus tidak meninggalkan file rusak.
  const tmpPath = `${targetPath}.tmp`;
  try {
    writeFileSync(tmpPath, bytes);
    renameSync(tmpPath, targetPath);
  } catch (err) {
    if (existsSync(tmpPath)) unlinkSync(tmpPath);
    throw err;
  }

  const mb = (bytes.length / 1_048_576).toFixed(2);
  console.log(`[setup] Tersimpan ${name} (${mb} MB) di public/models/${name}.`);
}

async function main() {
  copyWasmFiles();
  for (const model of MODELS) {
    await downloadModel(model);
  }
  console.log("[setup] Selesai. File WASM dan model siap di-self-host.");
}

main().catch((err) => {
  console.error("[setup] Gagal:", err instanceof Error ? err.message : err);
  process.exit(1);
});
