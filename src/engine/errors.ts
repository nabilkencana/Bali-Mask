import type { EngineErrorInfo } from "./types";

export function createCameraUnsupportedError(): EngineErrorInfo {
  return {
    code: "camera-unsupported",
    title: "Kamera tidak didukung browser ini",
    message: "Browser atau alamat halaman ini tidak mengizinkan akses kamera (getUserMedia).",
    hint: "Buka aplikasi lewat Chrome atau Safari terbaru pada alamat localhost atau HTTPS.",
  };
}

export function createWebglUnavailableError(): EngineErrorInfo {
  return {
    code: "webgl-unavailable",
    title: "WebGL tidak tersedia",
    message: "Browser ini tidak dapat membuat konteks grafis 3D (WebGL) yang dibutuhkan pada tahap pelacakan.",
    hint: "Aktifkan hardware acceleration di pengaturan browser, lalu muat ulang halaman.",
  };
}

export function createCameraEndedError(): EngineErrorInfo {
  return {
    code: "camera-ended",
    title: "Sambungan kamera terputus",
    message: "Aliran video dari kamera berhenti secara tiba-tiba.",
    hint: "Pastikan kamera masih terhubung dan tidak dipakai aplikasi lain, lalu tekan Coba Lagi.",
  };
}

export function createTrackerLoadError(err: unknown): EngineErrorInfo {
  const detail = err instanceof Error && err.message ? err.message : "Gagal memuat runtime pelacakan wajah.";
  return {
    code: "tracker-load-failed",
    title: "Model pelacakan wajah gagal dimuat",
    message: detail,
    hint: "Pastikan npm run setup:mediapipe sudah dijalankan sehingga public/wasm dan public/models tersedia, lalu muat ulang halaman.",
  };
}

export function createHairLoadError(err: unknown): EngineErrorInfo {
  const detail = err instanceof Error && err.message ? err.message : "Gagal memuat tekstur model rambut.";
  return {
    code: "hair-load-failed",
    title: "Aset rambut 3D gagal dimuat",
    message: detail,
    hint: "Pastikan file tekstur rambut tersedia di folder public/hair/ lalu muat ulang halaman.",
  };
}

export function createSegmenterLoadError(err: unknown): EngineErrorInfo {
  const detail = err instanceof Error && err.message ? err.message : "Gagal memuat model segmentasi rambut.";
  return {
    code: "segmenter-load-failed",
    title: "Segmentasi rambut asli gagal dimuat",
    message: detail,
    hint: "Pastikan npm run setup:mediapipe sudah dijalankan sehingga public/models/selfie_multiclass_256x256.tflite tersedia.",
  };
}

export function mapCameraError(err: unknown): EngineErrorInfo {
  const name = err instanceof DOMException ? err.name : err instanceof Error ? err.name : "";

  if (name === "NotAllowedError" || name === "PermissionDeniedError") {
    return {
      code: "camera-denied",
      title: "Izin kamera ditolak",
      message: "Aplikasi belum mendapat izin untuk menggunakan kamera perangkat ini.",
      hint: "Klik ikon gembok atau kamera di bilah alamat browser, ubah izin ke Izinkan, lalu tekan Coba Lagi.",
    };
  }

  if (name === "NotFoundError" || name === "DevicesNotFoundError") {
    return {
      code: "camera-not-found",
      title: "Kamera tidak ditemukan",
      message: "Tidak ada webcam aktif yang terdeteksi pada perangkat ini.",
      hint: "Periksa koneksi webcam (atau izin kamera di Pengaturan Sistem macOS), lalu coba lagi.",
    };
  }

  if (name === "NotReadableError" || name === "TrackStartError") {
    return {
      code: "camera-busy",
      title: "Kamera sedang dipakai aplikasi lain",
      message: "Browser gagal membaca video dari kamera karena perangkat sedang terkunci.",
      hint: "Tutup aplikasi video call atau tab lain yang memakai kamera, lalu tekan Coba Lagi.",
    };
  }

  if (name === "OverconstrainedError") {
    return {
      code: "camera-constraints",
      title: "Resolusi kamera tidak sesuai",
      message: "Kamera tidak mendukung pengaturan resolusi yang diminta.",
      hint: "Coba muat ulang halaman atau gunakan browser lain seperti Chrome atau Safari.",
    };
  }

  return {
    code: "unknown",
    title: "Kamera gagal dinyalakan",
    message: err instanceof Error && err.message ? err.message : "Terjadi kendala yang tidak terduga.",
    hint: "Periksa izin kamera browser dan muat ulang halaman bila masalah berlanjut.",
  };
}
