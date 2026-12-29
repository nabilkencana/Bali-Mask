import { useEffect, useRef, useState } from "react";
import { DebugPanel } from "./components/DebugPanel";
import { MirrorEngine } from "./engine/loop";
import type { DebugFlags, EngineTelemetry } from "./engine/types";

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
  const [panelOpen, setPanelOpen] = useState<boolean>(true);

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

    return () => {
      engine.dispose();
      engineRef.current = null;
    };
  }, []);

  const handleStart = () => {
    void engineRef.current?.start();
  };

  const handleStop = () => {
    engineRef.current?.stop();
  };

  const handleToggleDebug = <K extends keyof DebugFlags>(key: K, value: DebugFlags[K]) => {
    engineRef.current?.setDebugFlag(key, value);
  };

  const handleSelectMask = (maskId: string) => {
    void engineRef.current?.selectMask(maskId);
  };

  const handlePrevMask = () => {
    void engineRef.current?.prevMask();
  };

  const handleNextMask = () => {
    void engineRef.current?.nextMask();
  };

  const handleCapturePhoto = () => {
    engineRef.current?.captureSnapshot();
  };

  const isRunning = telemetry.status === "running";
  const isStarting = telemetry.status === "starting";
  const hasAspect = telemetry.videoWidth > 0 && telemetry.videoHeight > 0;
  const activeMaskName = telemetry.activeMask?.name ?? "Topeng Rama";

  let statusBanner: { tone: "warning" | "info"; text: string } | null = null;
  if (isRunning && !telemetry.error) {
    if (telemetry.trackingStatus === "loading" || telemetry.handStatus === "loading" || telemetry.maskStatus === "loading") {
      statusBanner = {
        tone: "info",
        text: "Memuat model pelacakan wajah, tangan, dan aset topeng 3D lokal...",
      };
    } else if (telemetry.handStatus === "error") {
      statusBanner = {
        tone: "warning",
        text: "Pelacak tangan gagal dimuat. Pelacakan wajah dan topeng tetap aktif.",
      };
    } else if (telemetry.gestureState === "TERTUTUP") {
      statusBanner = {
        tone: "info",
        text: "Tangan menutup wajah. Topeng tetap terpasang di belakang tangan dan oklusi dipertahankan.",
      };
    } else if (telemetry.trackingStatus === "ready" && !telemetry.faceDetected && !telemetry.poseHolding) {
      statusBanner = {
        tone: "warning",
        text: "Wajah tidak terdeteksi. Posisikan wajah menghadap kamera.",
      };
    } else if (telemetry.isLowLight) {
      statusBanner = {
        tone: "warning",
        text: "Cahaya ruangan terasa kurang. Tambahkan cahaya dari depan agar pelacakan lebih stabil.",
      };
    }
  }

  return (
    <div className="min-h-screen bg-[var(--surface-canvas)] text-[var(--text-primary)]">
      <header className="border-b border-[var(--border-subtle)] px-4 py-4 sm:px-6">
        <div className="mx-auto flex max-w-6xl flex-col gap-1 sm:flex-row sm:items-baseline sm:justify-between">
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <h1 className="text-lg font-semibold tracking-tight text-[var(--text-primary)]">
              Cermin Topeng Bali
            </h1>
            <span className="text-xs text-[var(--text-secondary)]">
              {telemetry.maskCatalog.length || 16} Topeng Bali 3D
            </span>
          </div>
          <p className="text-xs text-[var(--text-secondary)]">
            Video diproses lokal di browser, tidak disimpan dan tidak dikirim ke server.
          </p>
        </div>
      </header>

      <main className="mx-auto flex max-w-6xl flex-col gap-4 px-4 py-4 sm:px-6 sm:py-6 lg:flex-row lg:items-start">
        <section aria-label="Area kamera dan uji topeng Bali 3D" className="min-w-0 flex-1">
          <div
            className="relative w-full overflow-hidden border border-[var(--border-subtle)] bg-black"
            style={{
              aspectRatio: hasAspect ? `${telemetry.videoWidth} / ${telemetry.videoHeight}` : "16 / 9",
            }}
          >
            {/* Elemen video tetap berada di DOM agar Safari memutar stream kamera dengan stabil. */}
            <video
              ref={videoRef}
              playsInline
              muted
              autoPlay
              className="pointer-events-none absolute h-px w-px opacity-0"
              aria-hidden="true"
            />

            <canvas
              ref={canvasRef}
              width={1280}
              height={720}
              aria-label={`Preview kamera dengan ${activeMaskName} 3D otomatis pas di wajah`}
              className={`block h-full w-full object-contain ${isRunning ? "opacity-100" : "opacity-0"}`}
            />

            {telemetry.status === "idle" && (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-4 px-6 text-center">
                <div className="max-w-md">
                  <p className="text-base font-medium text-[var(--text-primary)]">Kamera belum dinyalakan</p>
                  <p className="mt-1 text-sm leading-relaxed text-[var(--text-secondary)]">
                    Nyalakan kamera untuk mencoba {activeMaskName} secara real-time. Ukuran dan posisi topeng
                    menyesuaikan wajahmu secara otomatis tanpa kalibrasi manual.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleStart}
                  className="min-h-11 rounded bg-[var(--accent)] px-5 py-2.5 text-sm font-semibold text-[var(--accent-ink)] transition-colors hover:bg-[var(--accent-hover)]"
                >
                  Nyalakan Kamera
                </button>
              </div>
            )}

            {telemetry.status === "starting" && (
              <div
                role="status"
                aria-live="polite"
                className="absolute inset-0 flex flex-col items-center justify-center gap-2 px-6 text-center"
              >
                <p className="text-base font-medium text-[var(--text-primary)]">Meminta izin kamera...</p>
                <p className="max-w-sm text-sm text-[var(--text-secondary)]">
                  Pilih Izinkan pada jendela konfirmasi browser agar uji topeng bisa berjalan.
                </p>
              </div>
            )}

            {telemetry.status === "error" && telemetry.error && (
              <div
                role="alert"
                className="absolute inset-0 flex flex-col items-center justify-center gap-4 bg-[var(--danger-bg)] px-6 text-center"
              >
                <div className="max-w-md">
                  <p className="text-base font-semibold text-[var(--danger)]">{telemetry.error.title}</p>
                  <p className="mt-1 text-sm leading-relaxed text-[var(--text-primary)]">
                    {telemetry.error.message}
                  </p>
                  <p className="mt-2 text-xs leading-relaxed text-[var(--text-secondary)]">
                    {telemetry.error.hint}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleStart}
                  className="min-h-11 rounded bg-[var(--accent)] px-5 py-2.5 text-sm font-semibold text-[var(--accent-ink)] transition-colors hover:bg-[var(--accent-hover)]"
                >
                  Coba Lagi
                </button>
              </div>
            )}

            {isRunning && telemetry.error && (
              <div
                role="alert"
                className="absolute inset-x-0 bottom-0 border-t border-[var(--danger)] bg-[var(--danger-bg)] px-4 py-2 text-xs text-[var(--danger)]"
              >
                {telemetry.error.title}: {telemetry.error.hint}
              </div>
            )}

            {statusBanner && (
              <div
                role="status"
                aria-live="polite"
                className={`absolute inset-x-0 bottom-0 border-t bg-[var(--surface-panel)] px-4 py-2 text-xs ${
                  statusBanner.tone === "warning"
                    ? "border-[var(--warning)] text-[var(--warning)]"
                    : "border-[var(--border-subtle)] text-[var(--text-primary)]"
                }`}
              >
                {statusBanner.text}
              </div>
            )}
          </div>

          <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              {isRunning ? (
                <button
                  type="button"
                  onClick={handleStop}
                  className="min-h-11 rounded border border-[var(--border-subtle)] bg-[var(--surface-control)] px-4 py-2 text-sm font-medium text-[var(--text-primary)] transition-colors hover:bg-[#2c3139]"
                >
                  Hentikan Kamera
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleStart}
                  disabled={isStarting}
                  className="min-h-11 rounded bg-[var(--accent)] px-4 py-2 text-sm font-semibold text-[var(--accent-ink)] transition-colors hover:bg-[var(--accent-hover)] disabled:opacity-60"
                >
                  {isStarting ? "Menghubungkan..." : "Nyalakan Kamera"}
                </button>
              )}

              {isRunning && telemetry.maskCatalog.length > 1 && (
                <>
                  <button
                    type="button"
                    onClick={handlePrevMask}
                    disabled={telemetry.maskStatus === "loading"}
                    className="min-h-11 rounded border border-[var(--border-subtle)] bg-[var(--surface-panel)] px-3 py-2 text-sm font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--surface-control)] disabled:opacity-60"
                  >
                    Sebelumnya
                  </button>
                  <button
                    type="button"
                    onClick={handleNextMask}
                    disabled={telemetry.maskStatus === "loading"}
                    className="min-h-11 rounded border border-[var(--accent)] bg-[var(--surface-panel)] px-4 py-2 text-sm font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--surface-control)] disabled:opacity-60"
                  >
                    Ganti Topeng
                  </button>
                </>
              )}

              {isRunning && (
                <button
                  type="button"
                  onClick={handleCapturePhoto}
                  className="min-h-11 rounded border border-[var(--border-subtle)] bg-[var(--surface-panel)] px-4 py-2 text-sm font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--surface-control)]"
                >
                  Ambil Foto
                </button>
              )}

              <button
                type="button"
                aria-expanded={panelOpen}
                aria-controls="debug-panel"
                onClick={() => setPanelOpen((prev) => !prev)}
                className="min-h-11 rounded border border-[var(--border-subtle)] bg-[var(--surface-panel)] px-4 py-2 text-sm font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--surface-control)]"
              >
                {panelOpen ? "Sembunyikan Panel" : "Tampilkan Panel"}
              </button>
            </div>

            <p className="tabular-nums text-xs text-[var(--text-secondary)]">
              {isRunning && telemetry.fps !== null ? `${telemetry.fps} FPS` : "Siap untuk mencoba 16 topeng Bali 3D"}
            </p>
          </div>

          {isRunning && telemetry.maskCatalog.length > 0 && (
            <div
              role="group"
              aria-label="Pilih topeng Bali 3D"
              className="mt-3 flex gap-2 overflow-x-auto pb-1 sm:flex-wrap sm:overflow-visible sm:pb-0"
            >
              {telemetry.maskCatalog.map((entry, idx) => {
                const isActive = idx === telemetry.activeMaskIndex;
                return (
                  <button
                    key={entry.id}
                    type="button"
                    aria-pressed={isActive}
                    onClick={() => handleSelectMask(entry.id)}
                    className={`min-h-11 shrink-0 rounded border px-3 py-2 text-xs font-medium whitespace-nowrap transition-colors sm:text-sm ${
                      isActive
                        ? "border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-ink)]"
                        : "border-[var(--border-subtle)] bg-[var(--surface-panel)] text-[var(--text-primary)] hover:bg-[var(--surface-control)]"
                    }`}
                  >
                    {entry.name.replace(/^Topeng\s+/, "")}
                  </button>
                );
              })}
            </div>
          )}

          {telemetry.lastSnapshotName && (
            <p role="status" aria-live="polite" className="mt-2 text-xs text-[var(--text-secondary)]">
              Foto disimpan lokal: {telemetry.lastSnapshotName}
            </p>
          )}
        </section>

        {panelOpen && <DebugPanel telemetry={telemetry} onToggleDebug={handleToggleDebug} />}
      </main>
    </div>
  );
}
