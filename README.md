# Cermin Topeng Bali (ITC 9.0)

Website edukasi interaktif untuk mencoba dan mengenal topeng Bali secara **real-time** langsung di browser, tanpa instal aplikasi, tanpa marker, dan tanpa mengunggah video kamera ke server. Saat ini repository berada di **Fase 2: `Topeng Rama` 3D (`1,43 MB`, `41.999` tris, CC-BY 4.0 `nusaheritage.id`) dengan Auto-Fit otomatis per wajah (tanpa kalibrasi manual), One Euro smoothing, pencahayaan kamera ringan, dan head occluder**.

*(Catatan: eksperimen prototipe gaya rambut sebelumnya diarsipkan pada branch Git `arsip-rambut`.)*

## Teknologi
- Vite 8 + React 19 + TypeScript 7 + Tailwind CSS 4
- Three.js 0.188.0 (kamera `PerspectiveCamera` FOV vertikal 63 derajat, head occluder depth-only, pencahayaan PBR siap Fase 2)
- `@mediapipe/tasks-vision` 1.5.0 (`FaceLandmarker` lokal dengan `outputFacialTransformationMatrixes` & `outputFaceBlendshapes`, serta model `HandLandmarker` disiapkan untuk Fase 3)

## Cara Menjalankan
```bash
npm install
npm run setup:mediapipe
npm run dev
```

Buka URL lokal yang tampil di terminal menggunakan **Chrome** atau **Safari** (izin kamera membutuhkan `localhost` atau `https`).

## Perintah Penting
- `npm run dev`: jalankan server pengembangan Vite.
- `npm run typecheck`: cek tipe TypeScript (`tsc --noEmit`).
- `npm test`: jalankan unit test (`OneEuroFilter` dan `HeadPoseSmoother`).
- `npm run build`: jalankan `setup:mediapipe`, typecheck, dan build produksi ke `dist/`.
- `npm run setup:mediapipe`: salin 4 file `vision_wasm_*` ke `public/wasm/` dan unduh `face_landmarker.task` serta `hand_landmarker.task` ke `public/models/`.
- `python3 scripts/audit-masks.py <folder-glb>`: audit metadata ukuran file, segitiga, tekstur, dan ekstensi glTF dari kumpulan file topeng.

## Struktur Singkat
- `src/engine/`: kamera, error handling, pelacakan wajah (`tracker.ts`), renderer Three.js (`renderer.ts`), smoothing quaternion (`smoothing.ts`), dan loop `requestAnimationFrame` (`loop.ts`) terpisah dari React.
- `src/components/`: panel debug (`DebugPanel.tsx`).
- `public/masks/`: tempat topeng GLB yang **sudah terverifikasi lisensinya** dan sudah dioptimasi.
- `scripts/audit-masks.py`: skrip audit GLB (read-only).
- `scripts/convert-mask-material.py`: konversi `SpecGloss` ke PBR standar, resize tekstur 2K, dan welding *triangle soup*.
- `public/masks/masks.json`: konfigurasi skala, offset, rotasi, dan kredit per topeng.
- `docs/ASSETS.md`: tabel audit lengkap 17 aset GLB & status lisensi.
- `docs/SOURCES.md`: sumber budaya dan edukasi terverifikasi (tanpa mengarang).
- `docs/AI_LOG.md`: catatan jujur penggunaan AI.

## Privasi
Video kamera diproses sepenuhnya di browser lokal dan tidak disimpan maupun dikirim ke server mana pun.
