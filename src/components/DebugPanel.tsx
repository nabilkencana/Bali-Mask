import type { DebugFlags, EngineStatus, EngineTelemetry, TrackingStatus } from "../engine/types";

interface DebugPanelProps {
  telemetry: EngineTelemetry;
  onToggleDebug: <K extends keyof DebugFlags>(key: K, value: DebugFlags[K]) => void;
}

const STATUS_LABEL: Record<EngineStatus, string> = {
  idle: "Belum aktif",
  starting: "Menghubungkan kamera",
  running: "Kamera aktif",
  error: "Gagal",
};

const TRACKING_LABEL: Record<TrackingStatus, string> = {
  idle: "Menunggu kamera",
  loading: "Memuat model lokal...",
  ready: "Aktif",
  error: "Gagal dimuat",
};

const DEBUG_TOGGLES: ReadonlyArray<{
  key: keyof DebugFlags;
  label: string;
  hint: string;
}> = [
  {
    key: "mirror",
    label: "Cermin horizontal (akhir)",
    hint: "Flip hanya di tahap gambar akhir agar koordinat pelacakan 3D tidak terbalik.",
  },
  {
    key: "showWireframe",
    label: "Wireframe wajah",
    hint: "Garis jaring dari 478 titik MediaPipe untuk cek apakah tracking menempel.",
  },
  {
    key: "showAxes",
    label: "Sumbu XYZ (pusat wajah)",
    hint: "X merah (kanan), Y hijau (atas), Z biru (maju ke arah kamera).",
  },
  {
    key: "showOccluder",
    label: "Tampilkan head occluder",
    hint: "Saat aktif terlihat biru transparan; saat mati tetap menyembunyikan objek di belakang kepala.",
  },
  {
    key: "showDepthArc",
    label: "Benda uji kedalaman",
    hint: "Busur emas dan titik merah di belakang kepala; wajib tertutup occluder saat menghadap depan.",
  },
];

export function DebugPanel({ telemetry, onToggleDebug }: DebugPanelProps) {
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
      aria-label="Panel debug pelacakan kepala"
      className="w-full shrink-0 border border-[var(--border-subtle)] bg-[var(--surface-panel)] p-3.5 lg:w-80"
    >
      <h2 className="text-sm font-semibold text-[var(--text-primary)]">Panel Debug</h2>
      <p className="mt-0.5 text-xs leading-snug text-[var(--text-secondary)]">
        Data dibaca sekitar 4 kali per detik agar tidak mengganggu loop render WebGL.
      </p>

      <dl className="mt-3 divide-y divide-[var(--border-subtle)] text-xs sm:text-sm">
        <div className="flex items-center justify-between gap-3 py-1.5">
          <dt className="text-[var(--text-secondary)]">Kamera</dt>
          <dd className="font-medium text-[var(--text-primary)]">{STATUS_LABEL[telemetry.status]}</dd>
        </div>
        <div className="flex items-center justify-between gap-3 py-1.5">
          <dt className="text-[var(--text-secondary)]">Pelacak wajah</dt>
          <dd
            className={`text-right font-medium ${
              telemetry.trackingStatus === "error"
                ? "text-[var(--danger)]"
                : "text-[var(--text-primary)]"
            }`}
          >
            {delegateText}
          </dd>
        </div>
        <div className="flex items-center justify-between gap-3 py-1.5">
          <dt className="text-[var(--text-secondary)]">Wajah</dt>
          <dd
            className={`font-medium ${
              telemetry.trackingStatus === "ready" && telemetry.status === "running" && !telemetry.faceDetected
                ? "text-[var(--warning)]"
                : "text-[var(--text-primary)]"
            }`}
          >
            {telemetry.status === "running" && telemetry.trackingStatus === "ready"
              ? telemetry.faceDetected
                ? "Terdeteksi"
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
          <dd
            className={`tabular-nums text-right font-medium ${
              telemetry.isLowLight ? "text-[var(--warning)]" : "text-[var(--text-primary)]"
            }`}
          >
            {lightStatus}
          </dd>
        </div>
        <div className="flex items-center justify-between gap-3 py-1.5">
          <dt className="text-[var(--text-secondary)]">WebGL</dt>
          <dd
            className={`font-medium ${
              telemetry.webglSupport ? "text-[var(--text-primary)]" : "text-[var(--danger)]"
            }`}
          >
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
    </aside>
  );
}
