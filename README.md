# Cermin Topeng Bali (ITC 9.0)

Website edukasi interaktif untuk mencoba dan mengenal topeng Bali secara **real-time** langsung di browser, tanpa instal aplikasi, tanpa marker, dan tanpa mengunggah video kamera ke server. Saat ini repository fokus pada **Cermin AR 16 Topeng Bali 3D (`CC-BY 4.0` dari `nusaheritage.id`)**: Auto-Fit seragam `1:1:1`, detail PBR prosedural dengan arah cahaya kamera, pelacakan responsif minim delay, oklusi tangan di depan topeng, gestur tutup-lalu-buka untuk berganti topeng, tombol cadangan `Sebelumnya` / `Ganti Topeng`, serta `Ambil Foto` lokal (PNG).

*(Catatan: eksperimen prototipe gaya rambut sebelumnya diarsipkan pada branch Git `arsip-rambut`. Halaman Beranda/Galeri/Kuis ditunda sesuai rencana tim sampai riset narasumber budaya Bali selesai.)*

## Teknologi
- Vite 8 + React 19 + TypeScript 7 + Tailwind CSS 4
- Three.js 0.188.0 (`PerspectiveCamera` FOV vertikal 63 derajat, head occluder depth-only, `MeshPhysicalMaterial` + `PMREMGenerator` prosedural, peta detail PBR `normal/roughness/metalness/clearcoatRoughness`)
- `@mediapipe/tasks-vision` 1.5.0 (`FaceLandmarker` + `HandLandmarker` lokal, fallback `GPU -> CPU`)

## Cara Menjalankan
```bash
npm install
npm run setup:mediapipe
npm run dev
```

Buka URL lokal yang tampil di terminal menggunakan **Chrome** atau **Safari** (izin kamera membutuhkan `localhost` atau `https`).

## Deploy ke Vercel
Konfigurasi [vercel.json](vercel.json) sudah disiapkan (header MIME `application/wasm` dan `model/gltf-binary`, cache panjang untuk `/wasm/`, `/models/`, dan `/masks/*.glb`). Saat Vercel menjalankan `npm run build`, skrip `prebuild` (`scripts/setup-mediapipe.mjs`) otomatis menyalin 4 file `vision_wasm_*` ke `public/wasm/`.

## Perintah Penting
- `npm run dev`: jalankan server pengembangan Vite.
- `npm run typecheck`: cek tipe TypeScript (`tsc --noEmit`).
- `npm test`: jalankan unit test (`autoFit`, `handGesture`, `smoothing`).
- `npm run build`: jalankan `setup:mediapipe`, typecheck, dan build produksi ke `dist/`.
- `npm run setup:mediapipe`: salin 4 file `vision_wasm_*` ke `public/wasm/` dan unduh `face_landmarker.task` serta `hand_landmarker.task` ke `public/models/`.
- `python3 scripts/audit-masks.py <folder-glb>`: audit metadata GLB (read-only).
- `python3 scripts/convert-mask-material.py <in.glb> <out.glb> 2048 "<copyright>"`: konversi material lama (`SpecGloss`/`Unlit`), buang primitif garis `mode=1`, perkecil tekstur 2K, dan weld *triangle soup*.

## Struktur Singkat
- `src/engine/`: kamera, error, `tracker.ts`, `handTracker.ts`, `handGesture.ts`, `handOcclusion.ts`, `autoFit.ts`, `maskLoader.ts`, `renderer.ts`, `smoothing.ts`, dan `loop.ts`.
- `src/components/`: `DebugPanel.tsx`.
- `public/masks/`: 16 model GLB topeng Bali terverifikasi `CC-BY 4.0` dan `masks.json`.
- `docs/ASSETS.md`: tabel audit lengkap 17 aset GLB & status lisensi.
- `docs/SOURCES.md`: sumber budaya dan edukasi terverifikasi (tanpa mengarang).
- `docs/AI_LOG.md`: catatan jujur penggunaan AI.

## Privasi
Video kamera diproses sepenuhnya di browser lokal dan tidak disimpan maupun dikirim ke server mana pun. Foto hanya diunduh ke perangkat saat pengguna menekan tombol `Ambil Foto`.
