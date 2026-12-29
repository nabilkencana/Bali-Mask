# Cermin Gaya Rambut Real-Time (ITC 9.0)

Prototipe **uji rendering** untuk mencoba potongan rambut pria secara langsung dari kamera browser, tanpa upload foto dan tanpa mengirim video ke server. Saat ini repository berfokus pada **Fase 2.5: preview rambut 3D (6 model *hair cards* GLB sementara + eksperimen French Crop multi-view Gemini), ear occluder (melindungi kuping asli), segmentasi & penghapus rambut asli (`selfie_multiclass_256x256.tflite` + foto latar kosong), serta penyesuaian cahaya & warna otomatis**.

## Teknologi
- Vite 8 + React 19 + TypeScript 7 + Tailwind CSS 4
- Three.js 0.188.0 (kamera FOV 63 derajat, pencahayaan PBR `HemisphereLight`/`DirectionalLight` + ACESFilmic, head & ear occluder, `GLTFLoader` bercache dan shader proyeksi 5 sudut)
- `@mediapipe/tasks-vision` 1.5.0 (WASM dan model disimpan lokal di `public/`, tidak bergantung CDN saat runtime)

## Cara Menjalankan
```bash
npm install
npm run setup:mediapipe
npm run dev
```

Buka URL lokal yang tampil di terminal lewat **Chrome** atau **Safari** (kamera butuh `localhost` atau `https`).

## Perintah Penting
- `npm run dev`: jalankan server pengembangan Vite.
- `npm run typecheck`: cek tipe TypeScript (`tsc --noEmit`).
- `npm run build`: jalankan typecheck lalu build produksi ke `dist/`.
- `npm run setup:mediapipe`: salin 4 file `vision_wasm_*` dari `node_modules` ke `public/wasm/` (tidak di-commit ke Git agar repo ringan; berjalan otomatis saat `npm run build`) dan unduh model `face_landmarker.task` ke `public/models/`.

## Struktur Singkat
- `src/engine/`: logika kamera, error handling, dan loop render `requestAnimationFrame` (terpisah dari React).
- `src/components/`: panel debug dan komponen UI pendukung.
- `scripts/setup-mediapipe.mjs`: skrip penyalin WASM dan pengunduh model lokal.
- `docs/AI_LOG.md`: catatan jujur penggunaan AI.
- `docs/ASSETS.md`: daftar aset, sumber, dan lisensi.

## Privasi
Video kamera diproses lokal di browser dan tidak disimpan atau dikirim ke server mana pun.
