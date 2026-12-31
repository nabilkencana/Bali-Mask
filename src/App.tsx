import { useEffect, useRef, useState } from "react";
import { MaskPickerModal } from "./components/MaskPickerModal";
import { MirrorEngine } from "./engine/loop";
import { loadMaskCatalog, type MaskCatalogEntry } from "./engine/maskLoader";
import type { EngineTelemetry } from "./engine/types";

const INITIAL_TELEMETRY: EngineTelemetry = {
  status: "idle",
  trackingStatus: "idle",
  trackingDelegate: null,
  handStatus: "idle",
  handDelegate: null,
  handsDetected: 0,
  handOccluding: false,
  gestureState: "TERLIHAT",
  coverProgress: 0,
  gestureCount: 0,
  maskRevealed: true,
  maskStatus: "idle",
  maskCatalog: [],
  activeMask: null,
  activeMaskIndex: 0,
  lastSnapshotName: null,
  autoFit: null,
  faceDetected: false,
  poseHolding: false,
  poseOpacity: 0,
  headPose: null,
  jawOpen: 0,
  fps: null,
  frameTimeMs: null,
  videoWidth: 0,
  videoHeight: 0,
  brightness: null,
  isLowLight: false,
  webglSupport: null,
  debug: {
    mirror: true,
    showMask: true,
    autoLight: true,
    handOcclusion: true,
    showHandDebug: false,
    showWireframe: false,
    showAxes: false,
    showOccluder: false,
    showDepthArc: false,
  },
  error: null,
};

export function App() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const engineRef = useRef<MirrorEngine | null>(null);

  const [telemetry, setTelemetry] = useState<EngineTelemetry>(INITIAL_TELEMETRY);
  const [fallbackCatalog, setFallbackCatalog] = useState<MaskCatalogEntry[]>([]);
  const [pickerOpen, setPickerOpen] = useState(false);

  // Muat daftar topeng sejak awal agar popup 3D tetap terisi meski kamera belum aktif atau ditolak.
  useEffect(() => {
    let active = true;
    void loadMaskCatalog()
      .then((list) => {
        if (active) setFallbackCatalog(list);
      })
      .catch(() => {
        // Error katalog utama tetap ditangani oleh MirrorEngine saat kamera berjalan.
      });
    return () => {
      active = false;
    };
  }, []);

  // Buka kamera secara otomatis begitu halaman dimuat agar cermin langsung siap dipakai.
  useEffect(() => {
    const canvas = canvasRef.current;
    const video = videoRef.current;
    if (!canvas || !video) return;

    const engine = new MirrorEngine({
      canvas,
      video,
      onTelemetry: setTelemetry,
    });
    engineRef.current = engine;
    void engine.start();

    return () => {
      engine.dispose();
      engineRef.current = null;
    };
  }, []);

  const handleRetryCamera = () => {
    void engineRef.current?.start();
  };

  const handleSelectMask = (maskId: string) => {
    void engineRef.current?.selectMask(maskId);
  };

  const isRunning = telemetry.status === "running";
  const activeMaskName = telemetry.activeMask?.name ?? "Topeng Bali";

  return (
    <main className="relative h-dvh w-screen overflow-hidden bg-black text-[var(--text-primary)]">
      <h1 className="sr-only">Cermin Topeng Bali</h1>

      {/* Elemen video tetap berada di DOM agar Safari memutar stream kamera dengan stabil. */}
      <video
        ref={videoRef}
        playsInline
        muted
        autoPlay
        className="pointer-events-none fixed h-px w-px opacity-0"
        aria-hidden="true"
      />

      <canvas
        ref={canvasRef}
        width={1280}
        height={720}
        aria-label={`Cermin kamera dengan ${activeMaskName} 3D`}
        className={`block h-full w-full object-cover transition-opacity duration-300 ${
          isRunning ? "opacity-100" : "opacity-0"
        }`}
      />

      {/* Bingkai ornamen Bali: motif atas berulang rapi tanpa distorsi, Barong kiri bawah, Rangda kanan bawah. */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-x-0 top-0 z-10 h-11 select-none border-b border-[#d4a64a]/35 bg-[#0e1320] bg-[url('/frame/top-border.webp')] bg-[length:auto_100%] bg-center bg-repeat-x shadow-md sm:h-14 md:h-16"
      />
      <img
        src="/frame/barong-left.webp"
        alt=""
        width={846}
        height={920}
        aria-hidden="true"
        draggable={false}
        className="pointer-events-none fixed bottom-0 left-0 z-10 w-[30vw] max-w-[280px] min-w-[116px] select-none sm:w-[25vw] lg:w-[21vw]"
      />
      <img
        src="/frame/rangda-right.webp"
        alt=""
        width={817}
        height={920}
        aria-hidden="true"
        draggable={false}
        className="pointer-events-none fixed right-0 bottom-0 z-10 w-[30vw] max-w-[280px] min-w-[116px] select-none sm:w-[25vw] lg:w-[21vw]"
      />

      {/* Satu tombol bulat minimalis di kanan atas (di bawah pita motif) untuk membuka galeri 3D pemilih topeng. */}
      <button
        type="button"
        onClick={() => setPickerOpen(true)}
        aria-label="Pilih topeng Bali"
        aria-haspopup="dialog"
        aria-expanded={pickerOpen}
        className="fixed top-14 right-4 z-30 flex h-12 w-12 items-center justify-center rounded-full border border-white/25 bg-[#0f1113]/70 text-[var(--text-primary)] backdrop-blur-md transition-colors hover:border-[var(--accent)] hover:bg-[#0f1113]/90 sm:top-[4.5rem] sm:right-5 md:top-[5rem]"
      >
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path
            d="M12 3c4.2 0 7.2 2.9 7.2 7.2 0 4.8-3.1 9.6-7.2 10.8-4.1-1.2-7.2-6-7.2-10.8C4.8 5.9 7.8 3 12 3Z"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinejoin="round"
          />
          <path
            d="M8.5 10.6c.7-.6 1.7-.6 2.4 0M13.1 10.6c.7-.6 1.7-.6 2.4 0M9.8 15.2c1.3.9 3.1.9 4.4 0"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
          />
        </svg>
      </button>

      {(telemetry.status === "idle" || telemetry.status === "starting") && (
        <div
          role="status"
          aria-live="polite"
          className="fixed inset-0 z-20 flex flex-col items-center justify-center gap-3 bg-black px-6 text-center"
        >
          <span
            aria-hidden="true"
            className="h-8 w-8 animate-spin rounded-full border-2 border-white/15 border-t-[var(--accent)] motion-reduce:animate-none"
          />
          <p className="text-sm font-medium text-[var(--text-secondary)]">Membuka kamera...</p>
        </div>
      )}

      {telemetry.status === "error" && telemetry.error && (
        <div
          role="alert"
          className="fixed inset-0 z-20 flex flex-col items-center justify-center gap-4 bg-[#0f1113] px-6 text-center"
        >
          <div className="max-w-sm">
            <p className="text-base font-medium text-[var(--text-primary)]">{telemetry.error.title}</p>
            <p className="mt-1.5 text-sm leading-relaxed text-[var(--text-secondary)]">
              {telemetry.error.hint}
            </p>
          </div>
          <button
            type="button"
            onClick={handleRetryCamera}
            className="min-h-11 rounded-full bg-[var(--accent)] px-6 py-2.5 text-sm font-semibold text-[var(--accent-ink)] transition-colors hover:bg-[var(--accent-hover)]"
          >
            Coba Lagi
          </button>
        </div>
      )}

      <MaskPickerModal
        open={pickerOpen}
        catalog={telemetry.maskCatalog.length > 0 ? telemetry.maskCatalog : fallbackCatalog}
        activeMaskId={telemetry.activeMask?.id ?? null}
        onSelect={handleSelectMask}
        onClose={() => setPickerOpen(false)}
      />
    </main>
  );
}
