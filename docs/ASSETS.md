# Daftar Aset dan Audit Lisensi (Cermin Topeng Bali)

Semua aset eksternal (runtime WASM, model ML, dan file 3D GLB) dicatat di sini. File tanpa lisensi jelas atau yang tidak boleh didistribusikan ulang **tidak boleh** dimasukkan ke `public/masks/` maupun repository publik ITC 9.0.

## Runtime & Model MediaPipe (Lokal / Self-Host)

| Aset | Lokasi | Sumber | Lisensi | Catatan |
| --- | --- | --- | --- | --- |
| WASM runtime `@mediapipe/tasks-vision@1.5.0` (`vision_wasm_*`) | `public/wasm/` (diabaikan Git, dibuat ulang via script) | Paket npm `@mediapipe/tasks-vision` | Apache-2.0 (`node_modules/@mediapipe/tasks-vision/LICENSE`) | Hanya 4 file `vision_wasm_*` yang disalin (`mask_tracker_*` ~37 MB tidak disalin) |
| `face_landmarker.task` (float16) | `public/models/face_landmarker.task` | `https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/latest/face_landmarker.task` | Apache-2.0 (Google AI Edge / MediaPipe) | Pelacakan wajah, matriks transformasi, dan 52 blendshape (`jawOpen`, dll.); sekitar 3,58 MiB |
| `hand_landmarker.task` (float16) | `public/models/hand_landmarker.task` | `https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/latest/hand_landmarker.task` | Apache-2.0 (Google AI Edge / MediaPipe) | Disiapkan untuk Fase 3 (deteksi 2 tangan, oklusi, gestur tutup-buka) |

## Aset Topeng Aktif (`public/masks/`, 16 Model `CC-BY 4.0` Teroptimasi)

Semua 16 topeng wajah di bawah diverifikasi berlisensi **CC Attribution (`CC-BY 4.0`, `isDownloadable: true`)** dari **`nusaheritage.id` (`@nusaheritage`)** melalui Sketchfab API, dimuat secara *lazy load* satu per satu, dan dioptimasi memakai `scripts/convert-mask-material.py` + `gltf-transform simplify` (tekstur `2048x2048` JPEG, metadata `copyright` ditanam di dalam GLB). Skala menggunakan proporsi seragam `1:1:1` (`unitGroup.scale.setScalar(1 / safeH)` dan `root.scale.setScalar(fit.heightCm)`).

| Aset | Pembuat & Sumber | Lisensi | Ukuran & Segitiga | Rotasi Awal (`rotYDeg`) | Catatan |
| --- | --- | --- | --- | ---: | --- |
| `topeng_rama.glb` | [Topeng Rama](https://sketchfab.com/3d-models/topeng-rama-0b218e78e88b4bf3a8ea19342198c632) | `CC-BY 4.0` | `1,43 MB` (`41.999` tris) | `4°` | Wajah murni, disetujui uji kamera |
| `topeng_ratu.glb` | [Topeng Ratu](https://sketchfab.com/3d-models/topeng-ratu-725b7c08b4bc4e89a4913b07ce553c89) | `CC-BY 4.0` | `1,41 MB` (`40.553` tris) | `0°` | Primitif garis `mode=1` dibuang |
| `topeng_raja_bedahulu.glb` | [Topeng Raja Bedahulu](https://sketchfab.com/3d-models/topeng-raja-bedahulu-1cfcf56485d341fab6a5ccb4f1007a11) | `CC-BY 4.0` | `1,52 MB` (`41.001` tris) | `0°` | Primitif garis `mode=1` dibuang |
| `topeng_patih_manis.glb` | [Topeng Patih Manis](https://sketchfab.com/3d-models/none-1f689e5fa6054cc7832b1fa5f1d117c5) | `CC-BY 4.0` | `1,48 MB` (`39.546` tris) | `-90°` | File asli menghadap `+X` |
| `topeng_merdah.glb` | [Topeng Merdah](https://sketchfab.com/3d-models/none-6fc5d0fa88b046a693d8aa112e1a8d79) | `CC-BY 4.0` | `1,64 MB` (`42.000` tris) | `180°` | File asli menghadap `-Z` |
| `topeng_dasa_bahu.glb` | [Topeng Dasa Bahu](https://sketchfab.com/3d-models/none-80ffbb3850bb4794b6b74c9f5279b067) | `CC-BY 4.0` | `1,63 MB` (`41.391` tris) | `-90°` | File asli menghadap `+X`, *Unlit* -> PBR |
| `topeng_kapi_menda.glb` | [Topeng Kapi Menda](https://sketchfab.com/3d-models/none-c4f7457cd2b14e96acbfccca15a02643) | `CC-BY 4.0` | `1,74 MB` (`40.543` tris) | `0°` | Hiasan samping lebar alami |
| `topeng_kumbakarna.glb` | [Topeng Kumbakarna](https://sketchfab.com/3d-models/none-bb41b9f741f4440a866a3481fa5e4490) | `CC-BY 4.0` | `1,72 MB` (`40.577` tris) | `0°` | Hiasan samping lebar alami |
| `topeng_patih_prahasta.glb` | [Topeng Patih Prahasta](https://sketchfab.com/3d-models/none-3026cef9edcd44a6b2f5f8b1d03b15b4) | `CC-BY 4.0` | `1,74 MB` (`39.995` tris) | `0°` | Mahkota lengkung tinggi (`heightRatio: 1.26`) |
| `topeng_purusadha.glb` | [Topeng Purusadha](https://sketchfab.com/3d-models/none-1a36d26eec6b40ff9f2cb2466b03c689) | `CC-BY 4.0` | `1,80 MB` (`44.450` tris) | `0°` | Diringankan dari `211.667` tris |
| `topeng_raja_naga.glb` | [Topeng Raja Naga](https://sketchfab.com/3d-models/none-90412426539e47c5b3dd4cdea9028a8f) | `CC-BY 4.0` | `1,88 MB` (`44.532` tris) | `0°` | Diringankan dari `234.388` tris (`heightRatio: 1.30`) |
| `topeng_sangsut.glb` | [Topeng Sangsut](https://sketchfab.com/3d-models/none-37569a8f6be2475289ba20b115e297b3) | `CC-BY 4.0` | `1,64 MB` (`42.281` tris) | `0°` | *Unlit* -> PBR |
| `topeng_sempati.glb` | [Topeng Sempati](https://sketchfab.com/3d-models/none-88121e14360346538552685b6df265ad) | `CC-BY 4.0` | `1,74 MB` (`40.371` tris) | `0°` | Hiasan samping lebar alami |
| `topeng_singanane.glb` | [Topeng Singanane](https://sketchfab.com/3d-models/none-b06a5d1f7f6f4404a5d5b864f36e5194) | `CC-BY 4.0` | `1,73 MB` (`40.503` tris) | `0°` | Hiasan kotak emas lebar alami |
| `topeng_sugriwa.glb` | [Topeng Sugriwa](https://sketchfab.com/3d-models/none-78f694bcdbe14d8caf2c712c018dfab7) | `CC-BY 4.0` | `1,75 MB` (`40.539` tris) | `0°` | Hiasan samping lebar alami |
| `topeng_sutasoma.glb` | [Topeng Sutasoma](https://sketchfab.com/3d-models/none-1581f9270b66496da85218a444f0909d) | `CC-BY 4.0` | `1,65 MB` (`41.770` tris) | `-90°` | File asli menghadap `+X`, *Unlit* -> PBR |

**Total katalog aktif:** `26,54 MB` (diunduh satu per satu secara *lazy load*, `1,41-1,88 MB` per topeng; waktu muat + 4 peta detail PBR lokal `40-69 ms`). **1 file dikecualikan:** `topeng_mata_besik.glb` (ornamen vertikal satu mata, bukan penutup wajah).

## Audit 17 File GLB Topeng Bali (Asli di `Downloads`)

Hasil audit dijalankan dengan `python3 scripts/audit-masks.py` dan pemeriksaan visual 3 sudut (`Front +Z`, `Side +X`, `Back -Z`).

Temuan umum lintas semua 17 file:
- **Asal koleksi:** seluruh 17 file teridentifikasi sebagai unggahan **`nusaheritage.id` (`@nusaheritage`)** di Sketchfab (platform dokumentasi warisan budaya 3D Indonesia yang mendokumentasikan koleksi topeng Bali, termasuk koleksi *Rumah Topeng dan Wayang Setia Darma, Bali*).
- **Lisensi terverifikasi lewat Sketchfab API:** `Topeng Rama`, `Topeng Ratu`, dan `Topeng Raja Bedahulu` berlisensi **CC Attribution (`CC-BY`, wajib kredit pembuat)**. 13 file lainnya juga tampil sebagai unggahan `nusaheritage` (`isDownloadable: true`), namun **tetap cek lisensi per model** di halaman Sketchfab sebelum menyalinnya ke `public/masks/`.
- **Field `copyright` internal:** kosong pada file mentah Sketchfab; diisi ulang saat optimasi via `scripts/convert-mask-material.py`.
- **Struktur mesh & rahang:** seluruh 17 file adalah hasil *photogrammetry scan* satu objek yang terpecah menjadi 5 sampai 12 sub-mesh (`Object_0..N`, `materialmerger.gles`). **Tidak ada rahang/mulut terpisah**, sehingga blendshape `jawOpen` hanya ditampilkan di Debug sampai ada topeng berahang terpisah.
- **Lubang mata:** seluruh 16 topeng wajah tampak **tertutup/padat** dari sudut belakang (tekstur bola mata terproyeksi pada mesh padat, tanpa lubang tembus cahaya).
- **Ekstensi material lama:** 13 file memakai **`KHR_materials_pbrSpecularGlossiness`** (sudah dihapus dari `GLTFLoader` Three.js modern `0.188.0`). Saat dipindahkan ke `public/masks/`, wajib dikonversi ke `pbrMetallicRoughness`, tekstur dikecilkan ke maksimal 2K, dan jumlah segitiga diringankan ke bawah ~50 ribu (target beberapa MB per file).
- **Transformasi root:** seluruh file memiliki matriks `Sketchfab_model` rotasi `-90°` pada sumbu X (Z-up ke Y-up). Kolom `Center` dan `Ukuran` di bawah adalah koordinat **world Y-up** setelah matriks root diterapkan; `Skala ~20 cm` adalah perkiraan awal `20 / ukuranY`.

| Nama file | Tokoh (dari nama file, cek narasumber) | Ukuran (MB) | Segitiga | Mesh | Tekstur maks | Ekstensi material | Arah depan | Center world (X, Y, Z) | Ukuran world (X, Y, Z) | Skala ~20 cm | Lubang mata | Rahang terpisah | Kelayakan di wajah & catatan |
| --- | --- | ---: | ---: | ---: | ---: | --- | --- | --- | --- | ---: | --- | --- | --- |
| `topeng_rama.glb` | Rama (belum diverifikasi) | 13,58 | 99.999 | 5 | 4096 px | SpecGloss | `+Z` | `(-0.080, 2.265, 0.234)` | `(0.911, 1.137, 0.629)` | `17,6` | Tidak | Tidak | **Kandidat #1 Fase 2**: paling ringan, bentuk wajah murni melengkung tanpa sayap lebar |
| `topeng_ratu.glb` | Ratu (belum diverifikasi) | 21,44 | 96.566 | 6 | 8192 px | SpecGloss | `+Z` | `(-0.032, 1.912, 0.055)` | `(0.893, 0.995, 0.513)` | `20,1` | Tidak | Tidak | **Kandidat kuat**: ringan, bentuk wajah murni tenang |
| `topeng_patih_manis.glb` | Patih Manis (belum diverifikasi) | 23,30 | 87.897 | 6 | 8192 px | SpecGloss | **`+X`** (`rotY = -90°`) | `(-0.321, 2.306, -0.050)` | `(0.702, 1.442, 1.091)` | `13,9` | Tidak | Tidak | **Kandidat kuat**: segitiga paling sedikit, bentuk wajah murni (perlu putar `-90°` sumbu Y) |
| `topeng_raja_bedahulu.glb` | Raja Bedahulu (belum diverifikasi) | 24,00 | 97.627 | 6 | 8192 px | SpecGloss | `+Z` | `(-0.025, 2.484, 0.015)` | `(1.174, 1.109, 0.623)` | `18,0` | Tidak | Tidak | **Kandidat kuat**: wajah penuh ekspresif tanpa mahkota/sayap lebar |
| `topeng_kumbakarna.glb` | Kumbakarna (belum diverifikasi) | 26,26 | 96.648 | 6 | 8192 px | SpecGloss | `+Z` | `(0.247, 2.975, -0.385)` | `(2.270, 1.277, 0.781)` | `15,7` | Tidak | Tidak | Layak dengan penyesuaian skala: wajah + hiasan samping sangat lebar |
| `topeng_patih_prahasta.glb` | Patih Prahasta (belum diverifikasi) | 26,28 | 93.049 | 6 | 8192 px | SpecGloss | `+Z` | `(-0.060, 2.988, 0.021)` | `(1.810, 1.101, 0.605)` | `18,2` | Tidak | Tidak | Layak dengan penyesuaian skala: wajah + mahkota/hiasan lebar |
| `topeng_kapi_menda.glb` | Kapi Menda (belum diverifikasi) | 26,86 | 96.547 | 6 | 8192 px | SpecGloss | `+Z` | `(0.014, 2.673, 0.161)` | `(1.825, 1.178, 0.792)` | `17,0` | Tidak | Tidak | Layak dengan penyesuaian skala: wajah + hiasan lebar |
| `topeng_merdah.glb` | Merdah (belum diverifikasi) | 27,06 | 100.000 | 5 | 8192 px | SpecGloss | `+Z` | `(-0.067, 2.263, -0.172)` | `(1.551, 1.154, 0.675)` | `17,3` | Tidak | Tidak | Layak: wajah punakawan dengan hiasan samping sedang |
| `topeng_sempati.glb` | Sempati (belum diverifikasi) | 27,33 | 96.140 | 6 | 8192 px | SpecGloss | `+Z` | `(0.089, 2.418, 0.121)` | `(1.988, 1.170, 0.726)` | `17,1` | Tidak | Tidak | Layak dengan penyesuaian skala: wajah + hiasan lebar |
| `topeng_sugriwa.glb` | Sugriwa (belum diverifikasi) | 27,59 | 94.294 | 6 | 8192 px | SpecGloss | `+Z` | `(-0.059, 1.864, 0.054)` | `(1.813, 1.146, 0.677)` | `17,5` | Tidak | Tidak | Layak dengan penyesuaian skala: wajah + hiasan lebar |
| `topeng_singanane.glb` | Singanane (belum diverifikasi) | 28,56 | 101.261 | 6 | 8192 px | SpecGloss | `+Z` | `(-0.010, 1.995, 0.238)` | `(1.949, 1.224, 0.854)` | `16,3` | Tidak | Tidak | Layak dengan penyesuaian skala: wajah + hiasan lebar |
| `topeng_sangsut.glb` | Sangsut (belum diverifikasi) | 29,53 | 128.129 | 6 | 8192 px | Unlit | `+Z` | `(0.041, 2.914, 0.282)` | `(2.249, 1.603, 0.883)` | `12,5` | Tidak | Tidak | Berat: wajah + mahkota emas lebar (perlu decimate besar) |
| `topeng_sutasoma.glb` | Sutasoma (belum diverifikasi) | 31,02 | 144.110 | 8 | 8192 px | Unlit | **`+X`** (`rotY = -90°`) | `(0.315, 2.671, 0.095)` | `(0.628, 1.341, 1.833)` | `14,9` | Tidak | Tidak | Berat: wajah + mahkota emas lebar (putar `-90°` sumbu Y & decimate) |
| `topeng_mata_besik.glb` | Mata Besik (belum diverifikasi) | 31,12 | 151.942 | 8 | 8192 px | Unlit | `+Z` | `(-0.008, 3.107, -0.377)` | `(1.329, 2.404, 0.604)` | n/a | n/a | Tidak | **Tidak cocok sebagai topeng wajah**: ornamen vertikal mata satu (bukan penutup wajah) |
| `topeng_dasa_bahu.glb` | Dasa Bahu (belum diverifikasi) | 32,50 | 172.484 | 9 | 8192 px | Unlit | **`+X`** (`rotY = -90°`) | `(0.154, 2.623, 0.071)` | `(0.703, 1.440, 1.967)` | `13,9` | Tidak | Tidak | Berat: wajah + mahkota emas lebar (putar `-90°` sumbu Y & decimate) |
| `topeng_purusadha.glb` | Purusadha (belum diverifikasi) | 40,27 | 211.669 | 11 | 8192 px | SpecGloss | `+Z` | `(-0.024, 2.934, 0.160)` | `(2.381, 1.465, 0.830)` | `13,7` | Tidak | Tidak | Sangat berat: 211 ribu segitiga (wajib decimate bila dipakai) |
| `topeng_raja_naga.glb` | Raja Naga (belum diverifikasi) | 42,60 | 234.402 | 12 | 8192 px | SpecGloss | `+Z` | `(-1.056, 3.315, -0.068)` | `(2.146, 1.262, 0.874)` | `15,8` | Tidak | Tidak | Paling berat: 234 ribu segitiga (wajib decimate bila dipakai) |

## Yang Wajib Dikonfirmasi Tim Sebelum Fase 2
1. Isi **tautan Sketchfab, nama pembuat, dan lisensi resmi** tiap topeng yang dipilih (utamakan CC0 atau CC-BY; bila non-komersial/dilarang redistribusi, jangan diunggah ke repo publik).
2. Tentukan **1 topeng pertama** (rekomendasi teknis: `topeng_rama.glb`, `topeng_ratu.glb`, atau `topeng_patih_manis.glb`).
3. Konfirmasi apakah ada topeng di atas yang tergolong **sakral** di daerah asal koleksinya dengan guru tari atau budayawan Bali.

## Aset Bingkai Ornamen (`public/frame/`, Buatan Tim via Gemini)

| Aset | Lokasi | Sumber | Ukuran | Catatan |
| --- | --- | --- | ---: | --- |
| `top-border.webp` | `public/frame/top-border.webp` | Digenerate pengguna lewat Gemini (prompt tim), tanpa tanda tangan/watermark | `188 KB` (`2000 x 245`) | Dipotong rapat dari latar chroma `#00FF00`, dipasang `repeat-x` di tepi atas tanpa distorsi |
| `barong-left.webp` | `public/frame/barong-left.webp` | Digenerate pengguna lewat Gemini (prompt tim), tanpa tanda tangan/watermark | `262 KB` (`846 x 920`) | Chroma-key *flood-fill* + *despill* tepi 2 px agar bunga biru-toska tetap utuh; jangkar kiri-bawah |
| `rangda-right.webp` | `public/frame/rangda-right.webp` | Digenerate pengguna lewat Gemini (prompt tim), tanpa tanda tangan/watermark | `219 KB` (`817 x 920`) | Chroma-key *flood-fill* + *despill* tepi 2 px agar bunga biru-toska tetap utuh; jangkar kanan-bawah |

Catatan budaya: Barong dan Rangda merupakan figur sakral dalam tradisi Bali; ditampilkan secara hormat bergaya ilustrasi klasik tanpa efek lucu-lucuan. Tetap disarankan konfirmasi kesesuaian penampilannya ke guru tari atau budayawan Bali.
