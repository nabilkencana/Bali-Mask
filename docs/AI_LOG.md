# Log Penggunaan AI

Catatan jujur penggunaan alat bantu AI selama pengembangan proyek Cermin Gaya Rambut (ITC 9.0). Setiap perubahan yang dibantu AI wajib ditinjau, dipahami, dan diuji langsung oleh tim.

| Tanggal | Bagian yang dibantu | Peran AI | Perubahan / verifikasi tim |
| --- | --- | --- | --- |
| 2026-12-29 | Perencanaan Fase 0 dan Fase 1 | Membantu menyusun arsitektur, memeriksa versi paket npm, memverifikasi URL model MediaPipe, dan merangkum syarat guidebook ITC 9.0 | Tim menentukan fokus pria saja, perangkat Mac M5 + Chrome, pembagian 3 orang, stack React + Tailwind + Vite, serta alur aset Gemini multi-view |
| 2026-12-29 | Aset konsep French Crop 4 sudut (belum dipakai di Fase 0) | Gambar turnaround dihasilkan pengguna memakai Gemini | Direncanakan untuk dipakai sebagai tekstur proyeksi 3D di Fase 2 dan referensi Kartu Potong (ditambah sudut tampak atas nanti) |
| 2026-12-29 | Setup Fase 0 (Vite, TS, script self-host MediaPipe, modul kamera, loop render, UI debug) | Membantu membuat kerangka kode awal dan dokumentasi berbahasa Indonesia sederhana | Tim memverifikasi kamera berjalan di Fase 0 sebelum lanjut |
| 2026-12-29 | Fase 1 (FaceLandmarker lokal, kamera Three.js FOV 63 derajat, sumbu XYZ, wireframe wajah, head occluder, benda uji kedalaman) | Membantu menulis `tracker.ts`, `renderer.ts`, serta mengintegrasikan toggle debug dan pembacaan sudut kepala | Uji screenshot tim menemukan bug antrean render: `transparent: true` pada occluder membuat titik merah/busur belakang tampil di depan wajah |
| 2026-12-29 | Perbaikan bug antrean render head occluder Fase 1 | Memisahkan mesh occluder `opaque` depth-only dari overlay debug biru transparan dan merapikan tinggi Panel Debug | Diverifikasi pixel WebGL otomatis (`yaw=0` tertutup, `yaw=90` tampak) dan dikonfirmasi screenshot tim |
| 2026-12-29 | Fase 2 (ekstraksi tekstur French Crop, One Euro Filter, tahan pose/fade, MultiViewHairProvider, GLB loader modular, slider kalibrasi) | Menyusun prompt Gemini chroma cyan, menulis `extract-hair-textures.py`, `smoothing.ts`, shader proyeksi 5 sudut, dan panel tab Kalibrasi/Debug | Tim menghasilkan gambar turnaround cyan & top view dengan Gemini; hasil ekstraksi diverifikasi 0 blue leak; menunggu uji kamera asli |
