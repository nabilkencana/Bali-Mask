import { useState } from "react";
import type { MaskCalibration } from "../engine/maskLoader";
import type {
  DebugFlags,
  EngineStatus,
  EngineTelemetry,
  MaskLoadStatus,
  TrackingStatus,
} from "../engine/types";

interface DebugPanelProps {
  telemetry: EngineTelemetry;
  onToggleDebug: <K extends keyof DebugFlags>(key: K, value: DebugFlags[K]) => void;
  onChangeCalibration: (patch: Partial<MaskCalibration>) => void;
  onSaveCalibration: () => boolean;
  onResetCalibration: () => void;
  onChangeSmoothing: (strength: number) => void;
}

const STATUS_LABEL: Record<EngineStatus, string> = {
  idle: "Belum aktif",
  starting: "Menghubungkan",
  running: "Aktif",
  error: "Gagal",
};

const TRACKING_LABEL: Record<TrackingStatus, string> = {
  idle: "Menunggu",
  loading: "Memuat...",
  ready: "Aktif",
  error: "Gagal",
};

const MASK_STATUS_LABEL: Record<MaskLoadStatus, string> = {
  idle: "Menunggu",
  loading: "Memuat...",
  ready: "Siap",
  error: "Gagal",
};

const DEBUG_TOGGLES: ReadonlyArray<{
  key: keyof DebugFlags;
  label: string;
  hint: string;
}> = [
  { key: "showMask", label: "Topeng 3D", hint: "Tampilkan atau sembunyikan topeng aktif." },
  { key: "autoLight", label: "Cahaya kamera otomatis", hint: "Sesuaikan terang dan warna cahaya PBR ke frame webcam." },
  { key: "mirror", label: "Cermin horizontal (akhir)", hint: "Flip hanya di komposit akhir agar koordinat 3D tidak terbalik." },
  { key: "showWireframe", label: "Wireframe wajah", hint: "Jaring titik MediaPipe pada wajah." },
  { key: "showAxes", label: "Sumbu XYZ", hint: "X merah (kanan), Y hijau (atas), Z biru (maju)." },
  { key: "showOccluder", label: "Head occluder", hint: "Biru: penutup kepala dan leher untuk uji kedalaman." },
  { key: "showDepthArc", label: "Benda uji kedalaman", hint: "Busur emas dan titik merah di belakang kepala." },
];

const CALIBRATION_SLIDERS: ReadonlyArray<{
  key: keyof MaskCalibration;
  label: string;
  min: number;
  max: number;
  step: number;
  format: (v: number) => string;
}> = [
  { key: "scale", label: "Skala", min: 0.7, max: 1.5, step: 0.01, format: (v) => `${v.toFixed(2)}x` },
  { key: "offsetX", label: "Geser kiri / kanan (X)", min: -5, max: 5, step: 0.1, format: (v) => `${v >= 0 ? "+" : ""}${v.toFixed(1)} cm` },
  { key: "offsetY", label: "Geser naik / turun (Y)", min: -6, max: 6, step: 0.1, format: (v) => `${v >= 0 ? "+" : ""}${v.toFixed(1)} cm` },
  { key: "offsetZ", label: "Maju / mundur (Z)", min: -6, max: 8, step: 0.1, format: (v) => `${v >= 0 ? "+" : ""}${v.toFixed(1)} cm` },
  { key: "rotXDeg", label: "Kemiringan atas/bawah", min: -25, max: 25, step: 1, format: (v) => `${v >= 0 ? "+" : ""}${v}°` },
  { key: "rotYDeg", label: "Putar kiri / kanan", min: -25, max: 25, step: 1, format: (v) => `${v >= 0 ? "+" : ""}${v}°` },
  { key: "rotZDeg", label: "Miring samping", min: -25, max: 25, step: 1, format: (v) => `${v >= 0 ? "+" : ""}${v}°` },
];

export function DebugPanel({
  telemetry,
  onToggleDebug,
  onChangeCalibration,
  onSaveCalibration,
  onResetCalibration,
  onChangeSmoothing,
}: DebugPanelProps) {
  const [tab, setTab] = useState<"calibration" | "debug">("calibration");
  const [feedback, setFeedback] = useState<string | null>(null);

  const showTempFeedback = (text: string) => {
    setFeedback(text);
    window.setTimeout(() => setFeedback((curr) => (curr === text ? null : curr)), 2400);
  };

  const handleSave = () => {
    const ok = onSaveCalibration();
    showTempFeedback(ok ? "Tersimpan di browser." : "Gagal menyimpan lokal.");
  };

  const handleCopyJson = async () => {
    const payload = JSON.stringify(telemetry.calibration, null, 2);
    try {
      await navigator.clipboard.writeText(payload);
      showTempFeedback("JSON kalibrasi disalin.");
    } catch {
      showTempFeedback("Gagal menyalin ke clipboard.");
    }
  };

  const resolution =
    telemetry.videoWidth > 0 && telemetry.videoHeight > 0
      ? `${telemetry.videoWidth} x ${telemetry.videoHeight}`
      : "-";
  const lightStatus =
    telemetry.brightness === null
      ? "-"
      : telemetry.isLowLight
        ? `${telemetry.brightness}/255 (kurang)`
        : `${telemetry.brightness}/255 (cukup)`;
  const delegateText =
    telemetry.trackingStatus === "ready" && telemetry.trackingDelegate
      ? `${TRACKING_LABEL[telemetry.trackingStatus]} (${telemetry.trackingDelegate})`
      : TRACKING_LABEL[telemetry.trackingStatus];
  const pose = telemetry.headPose;
  const jawPct = Math.round(telemetry.jawOpen * 100);
  const mask = telemetry.activeMask;

  return (
    <aside
      id="debug-panel"
      aria-label="Panel kalibrasi dan debug topeng"
      className="w-full shrink-0 border border-[var(--border-subtle)] bg-[var(--surface-panel)] lg:max-h-[calc(100vh-7rem)] lg:w-80 lg:overflow-y-auto"
    >
      <div role="tablist" aria-label="Kategori panel" className="grid grid-cols-2 border-b border-[var(--border-subtle)]">
        <button
          type="button"
          role="tab"
          id="tab-calibration"
          aria-selected={tab === "calibration"}
          aria-controls="panel-calibration"
          onClick={() => setTab("calibration")}
          className={`min-h-11 px-3 text-sm font-medium transition-colors ${
            tab === "calibration"
              ? "border-b-2 border-[var(--accent)] bg-[var(--surface-control)] text-[var(--text-primary)]"
              : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          }`}
        >
          Kalibrasi
        </button>
        <button
          type="button"
          role="tab"
          id="tab-debug"
          aria-selected={tab === "debug"}
          aria-controls="panel-debug"
          onClick={() => setTab("debug")}
          className={`min-h-11 px-3 text-sm font-medium transition-colors ${
            tab === "debug"
              ? "border-b-2 border-[var(--accent)] bg-[var(--surface-control)] text-[var(--text-primary)]"
              : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          }`}
        >
          Debug
        </button>
      </div>

      {tab === "calibration" && (
        <div id="panel-calibration" role="tabpanel" aria-labelledby="tab-calibration" className="p-3.5">
          <div className="border-b border-[var(--border-subtle)] pb-2.5">
            <p className="text-xs text-[var(--text-secondary)]">
              Topeng aktif ({MASK_STATUS_LABEL[telemetry.maskStatus]})
            </p>
            <p className="mt-0.5 text-sm font-semibold text-[var(--text-primary)]">
              {mask ? mask.name : "Topeng Rama"}
            </p>
            {mask && (
              <p className="mt-1 text-xs leading-snug text-[var(--text-secondary)]">
                Model 3D:{" "}
                <a
                  href={mask.sourceUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="underline hover:text-[var(--text-primary)]"
                >
                  {mask.credit}
                </a>{" "}
                ({mask.license}). Status sakral: {mask.sacredStatus}.
              </p>
            )}
          </div>

          <section aria-label="Tampilan dan kehalusan gerak" className="border-b border-[var(--border-subtle)] py-2">
            <label
              htmlFor="cal-show-mask"
              className="flex min-h-11 items-center justify-between gap-3 text-sm text-[var(--text-primary)]"
            >
              <span>Tampilkan topeng 3D</span>
              <input
                id="cal-show-mask"
                type="checkbox"
                checked={telemetry.debug.showMask}
                onChange={(event) => onToggleDebug("showMask", event.target.checked)}
                className="h-5 w-5 shrink-0 accent-[var(--accent)]"
              />
            </label>
            <label
              htmlFor="cal-auto-light"
              className="flex min-h-11 items-center justify-between gap-3 text-sm text-[var(--text-primary)]"
            >
              <span>Cahaya kamera otomatis</span>
              <input
                id="cal-auto-light"
                type="checkbox"
                checked={telemetry.debug.autoLight}
                onChange={(event) => onToggleDebug("autoLight", event.target.checked)}
                className="h-5 w-5 shrink-0 accent-[var(--accent)]"
              />
            </label>
            <div className="mt-1 pb-1">
              <div className="flex items-center justify-between gap-2 text-xs">
                <label htmlFor="slider-smoothing" className="text-[var(--text-primary)]">
                  Kehalusan gerak (One Euro)
                </label>
                <span className="tabular-nums text-[var(--text-secondary)]">
                  {Math.round(telemetry.smoothingStrength * 100)}%
                </span>
              </div>
              <input
                id="slider-smoothing"
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={telemetry.smoothingStrength}
                onChange={(event) => onChangeSmoothing(Number(event.target.value))}
                className="mt-1 h-2 w-full accent-[var(--accent)]"
              />
            </div>
          </section>

          <section aria-label="Posisi, skala, dan rotasi topeng" className="pt-2.5">
            <div className="space-y-2">
              {CALIBRATION_SLIDERS.map((slider) => (
                <div key={slider.key}>
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <label htmlFor={`slider-${slider.key}`} className="text-[var(--text-primary)]">
                      {slider.label}
                    </label>
                    <span className="tabular-nums text-[var(--text-secondary)]">
                      {slider.format(telemetry.calibration[slider.key])}
                    </span>
                  </div>
                  <input
                    id={`slider-${slider.key}`}
                    type="range"
                    min={slider.min}
                    max={slider.max}
                    step={slider.step}
                    value={telemetry.calibration[slider.key]}
                    onChange={(event) => onChangeCalibration({ [slider.key]: Number(event.target.value) })}
                    className="mt-1 h-2 w-full accent-[var(--accent)]"
                  />
                </div>
              ))}
            </div>

            <div className="mt-3.5 grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={!mask}
                onClick={handleSave}
                className="min-h-11 rounded bg-[var(--accent)] px-3 py-2 text-xs font-semibold text-[var(--accent-ink)] transition-colors hover:bg-[var(--accent-hover)] disabled:opacity-50"
              >
                Simpan Kalibrasi
              </button>
              <button
                type="button"
                onClick={handleCopyJson}
                className="min-h-11 rounded border border-[var(--border-subtle)] bg-[var(--surface-control)] px-3 py-2 text-xs font-medium text-[var(--text-primary)] transition-colors hover:bg-[#2c3139]"
              >
                Salin JSON
              </button>
            </div>
            <button
              type="button"
              onClick={onResetCalibration}
              className="mt-2 min-h-11 w-full rounded border border-[var(--border-subtle)] bg-[var(--surface-control)] px-3 py-2 text-xs font-medium text-[var(--text-primary)] transition-colors hover:bg-[#2c3139]"
            >
              Reset Default
            </button>
            {feedback && (
              <p role="status" aria-live="polite" className="mt-2 text-xs text-[var(--accent)]">
                {feedback}
              </p>
            )}
          </section>
        </div>
      )}

      {tab === "debug" && (
        <div id="panel-debug" role="tabpanel" aria-labelledby="tab-debug" className="p-3.5">
          <dl className="divide-y divide-[var(--border-subtle)] text-xs sm:text-sm">
            <div className="flex items-center justify-between gap-3 py-1.5">
              <dt className="text-[var(--text-secondary)]">Kamera</dt>
              <dd className="font-medium text-[var(--text-primary)]">{STATUS_LABEL[telemetry.status]}</dd>
            </div>
            <div className="flex items-center justify-between gap-3 py-1.5">
              <dt className="text-[var(--text-secondary)]">Pelacak wajah</dt>
              <dd className={telemetry.trackingStatus === "error" ? "font-medium text-[var(--danger)]" : "font-medium text-[var(--text-primary)]"}>
                {delegateText}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-3 py-1.5">
              <dt className="text-[var(--text-secondary)]">Aset topeng</dt>
              <dd className={telemetry.maskStatus === "error" ? "font-medium text-[var(--danger)]" : "font-medium text-[var(--text-primary)]"}>
                {MASK_STATUS_LABEL[telemetry.maskStatus]}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-3 py-1.5">
              <dt className="text-[var(--text-secondary)]">Wajah / Pose</dt>
              <dd className={telemetry.poseHolding ? "font-medium text-[var(--warning)]" : "font-medium text-[var(--text-primary)]"}>
                {telemetry.status === "running" && telemetry.trackingStatus === "ready"
                  ? telemetry.faceDetected
                    ? "Terdeteksi"
                    : telemetry.poseHolding
                      ? `Tahan (${Math.round(telemetry.poseOpacity * 100)}%)`
                      : "Tidak terlihat"
                  : "-"}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-3 py-1.5">
              <dt className="text-[var(--text-secondary)]">Sudut (Y/P/R)</dt>
              <dd className="tabular-nums font-medium text-[var(--text-primary)]">
                {pose ? `${pose.yaw}° / ${pose.pitch}° / ${pose.roll}°` : "-"}
              </dd>
            </div>
            <div className="py-2">
              <div className="flex items-center justify-between gap-3">
                <dt className="text-[var(--text-secondary)]">Blendshape jawOpen</dt>
                <dd className="tabular-nums font-medium text-[var(--text-primary)]">{jawPct}%</dd>
              </div>
              <div
                role="meter"
                aria-label="Nilai bukaan rahang jawOpen"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={jawPct}
                className="mt-1.5 h-2 w-full overflow-hidden rounded bg-[var(--surface-control)]"
              >
                <div className="h-full bg-[var(--accent)] transition-[width] duration-75" style={{ width: `${jawPct}%` }} />
              </div>
            </div>
            <div className="flex items-center justify-between gap-3 py-1.5">
              <dt className="text-[var(--text-secondary)]">FPS</dt>
              <dd className="tabular-nums font-medium text-[var(--text-primary)]">
                {telemetry.fps !== null ? telemetry.fps : "-"}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-3 py-1.5">
              <dt className="text-[var(--text-secondary)]">Waktu frame</dt>
              <dd className="tabular-nums font-medium text-[var(--text-primary)]">
                {telemetry.frameTimeMs !== null ? `${telemetry.frameTimeMs} ms` : "-"}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-3 py-1.5">
              <dt className="text-[var(--text-secondary)]">Resolusi</dt>
              <dd className="tabular-nums font-medium text-[var(--text-primary)]">{resolution}</dd>
            </div>
            <div className="flex items-center justify-between gap-3 py-1.5">
              <dt className="text-[var(--text-secondary)]">Cahaya</dt>
              <dd className={`tabular-nums text-right font-medium ${telemetry.isLowLight ? "text-[var(--warning)]" : "text-[var(--text-primary)]"}`}>
                {lightStatus}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-3 py-1.5">
              <dt className="text-[var(--text-secondary)]">WebGL</dt>
              <dd className={telemetry.webglSupport ? "font-medium text-[var(--text-primary)]" : "font-medium text-[var(--danger)]"}>
                {telemetry.webglSupport ?? "Tidak tersedia"}
              </dd>
            </div>
          </dl>

          <fieldset className="mt-3 space-y-1 border-t border-[var(--border-subtle)] pt-3">
            <legend className="sr-only">Kontrol tampilan debug</legend>
            {DEBUG_TOGGLES.map((item) => (
              <div key={item.key}>
                <label
                  htmlFor={`toggle-${item.key}`}
                  className="flex min-h-11 items-center justify-between gap-3 text-sm text-[var(--text-primary)]"
                >
                  <span>{item.label}</span>
                  <input
                    id={`toggle-${item.key}`}
                    type="checkbox"
                    checked={telemetry.debug[item.key]}
                    onChange={(event) => onToggleDebug(item.key, event.target.checked)}
                    className="h-5 w-5 shrink-0 accent-[var(--accent)]"
                  />
                </label>
                <p className="text-xs leading-snug text-[var(--text-secondary)]">{item.hint}</p>
              </div>
            ))}
          </fieldset>
        </div>
      )}
    </aside>
  );
}
