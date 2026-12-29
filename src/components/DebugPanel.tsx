import { useState } from "react";
import { HAIR_CATALOG } from "../data/hairCatalog";
import type { HairCalibration } from "../engine/hair/types";
import type {
  DebugFlags,
  EngineStatus,
  EngineTelemetry,
  HairLoadStatus,
  TrackingStatus,
} from "../engine/types";

interface DebugPanelProps {
  telemetry: EngineTelemetry;
  onToggleDebug: <K extends keyof DebugFlags>(key: K, value: DebugFlags[K]) => void;
  onChangeCalibration: (patch: Partial<HairCalibration>) => void;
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

const HAIR_STATUS_LABEL: Record<HairLoadStatus, string> = {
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
  {
    key: "showHair",
    label: "Rambut 3D",
    hint: "Tampilkan atau sembunyikan model rambut untuk membandingkan pas di kepala.",
  },
  {
    key: "mirror",
    label: "Cermin horizontal (akhir)",
    hint: "Flip hanya di tahap gambar akhir agar koordinat pelacakan tidak terbalik.",
  },
  {
    key: "showWireframe",
    label: "Wireframe wajah",
    hint: "Garis jaring 478 titik MediaPipe.",
  },
  {
    key: "showAxes",
    label: "Sumbu XYZ",
    hint: "X merah (kanan), Y hijau (atas), Z biru (maju).",
  },
  {
    key: "showOccluder",
    label: "Tampilkan head occluder",
    hint: "Saat mati tetap menyembunyikan bagian belakang rambut.",
  },
  {
    key: "showDepthArc",
    label: "Benda uji kedalaman",
    hint: "Busur emas dan titik merah di belakang kepala.",
  },
];

const CALIBRATION_SLIDERS: ReadonlyArray<{
  key: keyof HairCalibration;
  label: string;
  min: number;
  max: number;
  step: number;
  format: (v: number) => string;
}> = [
  { key: "scale", label: "Skala umum", min: 0.75, max: 1.35, step: 0.01, format: (v) => `${v.toFixed(2)}x` },
  { key: "widthScale", label: "Lebar samping", min: 0.8, max: 1.3, step: 0.01, format: (v) => `${v.toFixed(2)}x` },
  { key: "heightScale", label: "Tinggi atas", min: 0.8, max: 1.3, step: 0.01, format: (v) => `${v.toFixed(2)}x` },
  { key: "depthScale", label: "Kedalaman kepala", min: 0.8, max: 1.3, step: 0.01, format: (v) => `${v.toFixed(2)}x` },
  { key: "offsetY", label: "Naik / turun", min: -4, max: 4, step: 0.1, format: (v) => `${v >= 0 ? "+" : ""}${v.toFixed(1)} cm` },
  { key: "offsetZ", label: "Maju / mundur", min: -4, max: 4, step: 0.1, format: (v) => `${v >= 0 ? "+" : ""}${v.toFixed(1)} cm` },
];

export function DebugPanel({
  telemetry,
  onToggleDebug,
  onChangeCalibration,
  onResetCalibration,
  onChangeSmoothing,
}: DebugPanelProps) {
  const [tab, setTab] = useState<"calibration" | "debug">("calibration");

  const activeModel = HAIR_CATALOG.find((item) => item.id === telemetry.activeHairId) ?? HAIR_CATALOG[0];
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

  return (
    <aside
      id="debug-panel"
      aria-label="Panel kalibrasi dan debug"
      className="w-full shrink-0 border border-[var(--border-subtle)] bg-[var(--surface-panel)] lg:w-80"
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
          <div className="border-b border-[var(--border-subtle)] pb-3">
            <p className="text-xs text-[var(--text-secondary)]">Model aktif ({HAIR_STATUS_LABEL[telemetry.hairStatus]})</p>
            <p className="mt-0.5 text-sm font-semibold text-[var(--text-primary)]">{activeModel.name}</p>
            <p className="mt-1 text-xs leading-snug text-[var(--text-secondary)]">{activeModel.summary}</p>
          </div>

          <label
            htmlFor="cal-show-hair"
            className="mt-2 flex min-h-11 items-center justify-between gap-3 text-sm text-[var(--text-primary)]"
          >
            <span>Tampilkan rambut 3D</span>
            <input
              id="cal-show-hair"
              type="checkbox"
              checked={telemetry.debug.showHair}
              onChange={(event) => onToggleDebug("showHair", event.target.checked)}
              className="h-5 w-5 shrink-0 accent-[var(--accent)]"
            />
          </label>

          <div className="mt-2 space-y-2.5 border-t border-[var(--border-subtle)] pt-3">
            <div>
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
                className="mt-1.5 h-2 w-full accent-[var(--accent)]"
              />
            </div>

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
                  onChange={(event) =>
                    onChangeCalibration({ [slider.key]: Number(event.target.value) })
                  }
                  className="mt-1.5 h-2 w-full accent-[var(--accent)]"
                />
              </div>
            ))}
          </div>

          <button
            type="button"
            onClick={onResetCalibration}
            className="mt-4 min-h-11 w-full rounded border border-[var(--border-subtle)] bg-[var(--surface-control)] px-3 py-2 text-sm font-medium text-[var(--text-primary)] transition-colors hover:bg-[#2c3139]"
          >
            Reset Kalibrasi
          </button>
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
              <dt className="text-[var(--text-secondary)]">Aset rambut</dt>
              <dd className={telemetry.hairStatus === "error" ? "font-medium text-[var(--danger)]" : "font-medium text-[var(--text-primary)]"}>
                {HAIR_STATUS_LABEL[telemetry.hairStatus]}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-3 py-1.5">
              <dt className="text-[var(--text-secondary)]">Wajah / Pose</dt>
              <dd
                className={`font-medium ${
                  telemetry.poseHolding
                    ? "text-[var(--warning)]"
                    : "text-[var(--text-primary)]"
                }`}
              >
                {telemetry.status === "running" && telemetry.trackingStatus === "ready"
                  ? telemetry.faceDetected
                    ? "Terdeteksi"
                    : telemetry.poseHolding
                      ? `Tahan (${Math.round(telemetry.hairOpacity * 100)}%)`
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
