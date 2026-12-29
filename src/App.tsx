import { useEffect, useRef, useState } from "react";
import { DebugPanel } from "./components/DebugPanel";
import { HAIR_CATALOG } from "./data/hairCatalog";
import {
  DEFAULT_HAIR_APPEARANCE,
  DEFAULT_HAIR_CALIBRATION,
  type HairAppearanceOptions,
  type HairCalibration,
} from "./engine/hair/types";
import { MirrorEngine } from "./engine/loop";
import type { DebugFlags, EngineTelemetry } from "./engine/types";

const INITIAL_TELEMETRY: EngineTelemetry = {
  status: "idle",
  trackingStatus: "idle",
  trackingDelegate: null,
  segmenterStatus: "idle",
  segmenterDelegate: null,
  segmenterDurationMs: null,
  hasBackgroundSnapshot: false,
  hairStatus: "idle",
  activeHairId: HAIR_CATALOG[0].id,
  faceDetected: false,
  poseHolding: false,
  hairOpacity: 0,
  headPose: null,
  skullCoverage: null,
  fps: null,
  frameTimeMs: null,
  videoWidth: 0,
  videoHeight: 0,
  brightness: null,
  isLowLight: false,
  webglSupport: null,
  debug: {
    mirror: true,
    showHair: true,
    removeOriginalHair: true,
    showHairMask: false,
    showAxes: false,
    showWireframe: false,
    showOccluder: false,
    showEarGuide: false,
    showDepthArc: false,
  },
  calibration: DEFAULT_HAIR_CALIBRATION,
  appearance: DEFAULT_HAIR_APPEARANCE,
  smoothingStrength: 0.55,
  error: null,
};

export function App() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const engineRef = useRef<MirrorEngine | null>(null);
  const countdownTimerRef = useRef<number | null>(null);

  const [telemetry, setTelemetry] = useState<EngineTelemetry>(INITIAL_TELEMETRY);
  const [panelOpen, setPanelOpen] = useState<boolean>(true);
  const [captureCountdown, setCaptureCountdown] = useState<number | null>(null);

  const cancelCaptureCountdown = () => {
    if (countdownTimerRef.current !== null) {
      window.clearInterval(countdownTimerRef.current);
      countdownTimerRef.current = null;
    }
    setCaptureCountdown(null);
  };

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
      cancelCaptureCountdown();
      engine.dispose();
      engineRef.current = null;
    };
  }, []);

  const handleStart = () => {
    void engineRef.current?.start();
  };

  const handleStop = () => {
    cancelCaptureCountdown();
    engineRef.current?.stop();
  };

  const handleStartCaptureBg = () => {
    if (countdownTimerRef.current !== null) return;
    let remaining = 3;
    setCaptureCountdown(remaining);
    countdownTimerRef.current = window.setInterval(() => {
      remaining -= 1;
      if (remaining <= 0) {
        cancelCaptureCountdown();
        engineRef.current?.captureBackground();
      } else {
        setCaptureCountdown(remaining);
      }
    }, 1000);
  };

  const handleClearBg = () => {
    engineRef.current?.clearBackground();
  };

  const handleToggleDebug = <K extends keyof DebugFlags>(key: K, value: DebugFlags[K]) => {
    engineRef.current?.setDebugFlag(key, value);
  };

  const handleChangeCalibration = (patch: Partial<HairCalibration>) => {
    engineRef.current?.setCalibration(patch);
  };

  const handleChangeAppearance = (patch: Partial<HairAppearanceOptions>) => {
    engineRef.current?.setAppearance(patch);
  };

  const handleResetCalibration = () => {
    engineRef.current?.resetCalibration();
  };

  const handleChangeSmoothing = (strength: number) => {
    engineRef.current?.setSmoothingStrength(strength);
  };

  const handleSelectHair = (hairId: string) => {
    void engineRef.current?.selectHair(hairId);
  };

  const activeModel = HAIR_CATALOG.find((item) => item.id === telemetry.activeHairId) ?? HAIR_CATALOG[0];
  const isRunning = telemetry.status === "running";
  const isStarting = telemetry.status === "starting";
  const hasAspect = telemetry.videoWidth > 0 && telemetry.videoHeight > 0;

  let statusBanner: { tone: "warning" | "info"; text: string } | null = null;
  if (isRunning && captureCountdown !== null) {
    statusBanner = {
      tone: "info",
      text: `Geser badan dari kamera untuk merekam latar kosong... ${captureCountdown}`,
    };
  } else if (isRunning && !telemetry.error) {
    if (
      telemetry.trackingStatus === "loading" ||
      telemetry.segmenterStatus === "loading" ||
      telemetry.hairStatus === "loading"
    ) {
      statusBanner = {
        tone: "info",
        text: "Memuat model pelacakan, segmentasi rambut asli, dan tekstur 3D lokal...",
      };
    } else if (telemetry.trackingStatus === "ready" && !telemetry.faceDetected && !telemetry.poseHolding) {
      statusBanner = { tone: "warning", text: "Wajah tidak terdeteksi. Posisikan wajah menghadap kamera." };
    } else if (telemetry.isLowLight) {
      statusBanner = {
        tone: "warning",
        text: "Cahaya ruangan terasa kurang. Tambahkan cahaya dari depan agar pelacakan kepala lebih stabil.",
      };
    }
  }

  return (
    <div className="min-h-screen bg-[var(--surface-canvas)] text-[var(--text-primary)]">
      <header className="border-b border-[var(--border-subtle)] px-4 py-4 sm:px-6">
        <div className="mx-auto flex max-w-6xl flex-col gap-1 sm:flex-row sm:items-baseline sm:justify-between">
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <h1 className="text-lg font-semibold tracking-tight text-[var(--text-primary)]">
              Cermin Gaya Rambut
            </h1>
            <span className="text-xs text-[var(--text-secondary)]">
              Fase 2.5: Preview Rambut 3D, Ear Occluder &amp; Cahaya
            </span>
          </div>
          <p className="text-xs text-[var(--text-secondary)]">
            Video diproses lokal di browser, tidak disimpan dan tidak dikirim ke server.
          </p>
        </div>
      </header>

      <main className="mx-auto flex max-w-6xl flex-col gap-4 px-4 py-4 sm:px-6 sm:py-6 lg:flex-row lg:items-start">
        <section aria-label="Area preview rambut 3D real-time" className="min-w-0 flex-1">
          <div
            className="relative w-full overflow-hidden border border-[var(--border-subtle)] bg-black"
            style={{
              aspectRatio: hasAspect ? `${telemetry.videoWidth} / ${telemetry.videoHeight}` : "16 / 9",
            }}
          >
            {/* Elemen video tetap ada di DOM agar Safari memutar stream kamera dengan stabil. */}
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
              aria-label={`Preview cermin kamera dengan model rambut ${activeModel.name}`}
              className={`block h-full w-full object-contain ${isRunning ? "opacity-100" : "opacity-0"}`}
            />

            {telemetry.status === "idle" && (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-4 px-6 text-center">
                <div className="max-w-md">
                  <p className="text-base font-medium text-[var(--text-primary)]">Kamera belum dinyalakan</p>
                  <p className="mt-1 text-sm leading-relaxed text-[var(--text-secondary)]">
                    Tahap ini menambahkan segmentasi rambut asli, penutup depth telinga, serta penyesuaian warna
                    dan arah cahaya ruangan otomatis.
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
                  Pilih Izinkan pada jendela konfirmasi browser agar preview bisa berjalan.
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
              {isRunning && telemetry.fps !== null ? `${telemetry.fps} FPS` : "Siap untuk uji rambut 3D"}
            </p>
          </div>
        </section>

        {panelOpen && (
          <DebugPanel
            telemetry={telemetry}
            captureCountdown={captureCountdown}
            onStartCaptureBg={handleStartCaptureBg}
            onCancelCaptureBg={cancelCaptureCountdown}
            onClearBg={handleClearBg}
            onToggleDebug={handleToggleDebug}
            onChangeCalibration={handleChangeCalibration}
            onChangeAppearance={handleChangeAppearance}
            onResetCalibration={handleResetCalibration}
            onChangeSmoothing={handleChangeSmoothing}
            onSelectHair={handleSelectHair}
          />
        )}
      </main>
    </div>
  );
}
