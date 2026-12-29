# Daftar Aset dan Lisensi

Semua aset eksternal (model ML, WASM, maupun aset visual 3D/gambar) dicatat di sini untuk memastikan aman dipakai di repository publik dan memenuhi syarat keaslian karya ITC 9.0.

| Aset | Lokasi | Sumber | Lisensi / Status | Catatan |
| --- | --- | --- | --- | --- |
| WASM runtime `@mediapipe/tasks-vision@1.5.0` (`vision_wasm_*`) | `public/wasm/` (diabaikan Git, dibuat ulang otomatis saat build) | Paket npm `@mediapipe/tasks-vision` (Google MediaPipe) | Apache-2.0 (terverifikasi di `node_modules/@mediapipe/tasks-vision/LICENSE`) | Hanya 4 file `vision_wasm_*` yang disalin via `npm run setup:mediapipe`; file `mask_tracker_*` (~37 MB) tidak disalin karena tidak dipakai |
| `face_landmarker.task` (float16) | `public/models/face_landmarker.task` | `https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/latest/face_landmarker.task` | Apache-2.0 (model resmi Google AI Edge / MediaPipe) | Diunduh untuk persiapan Fase 1; ukuran sekitar 3,76 MB |
| Konsep French Crop 4 sudut (belum masuk `public/`) | Referensi eksternal tim | Dihasilkan menggunakan Gemini oleh tim | Aset buatan AI (wajib dideklarasikan di proposal) | Belum dipakai di Fase 0; rencana dipakai sebagai referensi/tekstur proyeksi 3D di Fase 2 |
