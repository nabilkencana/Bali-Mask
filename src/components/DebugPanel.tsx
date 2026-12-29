import type { EngineStatus, EngineTelemetry } from "../engine/types";

interface DebugPanelProps {
  telemetry: EngineTelemetry;
  onToggleMirror: (enabled: boolean) => void;
}

const STATUS_LABEL: Record<EngineStatus, string> = {
  idle: "Belum aktif",
  starting: "Menghubungkan kamera",
  running: "Kamera aktif",
  error: "Gagal",
};

export function DebugPanel({ telemetry, onToggleMirror }: DebugPanelProps) {
  const resolution =
    telemetry.videoWidth > 0 && telemetry.videoHeight > 0
      ? `${telemetry.videoWidth} x ${telemetry.videoHeight}`
      : "-";

  const lightStatus =
    telemetry.brightness === null
      ? "-"
      : telemetry.isLowLight
        ? `${telemetry.brightness}/255 (kurang cahaya)`
        : `${telemetry.brightness}/255 (cukup)`;

  return (
    <aside
      id="debug-panel"
      aria-label="Panel debug kamera"
      className="w-full shrink-0 border border-[var(--border-subtle)] bg-[var(--surface-panel)] p-4 lg:w-72"
    >
      <h2 className="text-sm font-semibold text-[var(--text-primary)]">Panel Debug</h2>
      <p className="mt-1 text-xs leading-relaxed text-[var(--text-secondary)]">
        Data dibaca berkala sekitar 4 kali per detik agar tidak mengganggu loop render.
      </p>

      <dl className="mt-4 divide-y divide-[var(--border-subtle)] text-sm">
        <div className="flex items-center justify-between gap-3 py-2">
          <dt className="text-[var(--text-secondary)]">Status</dt>
          <dd className="font-medium text-[var(--text-primary)]">{STATUS_LABEL[telemetry.status]}</dd>
        </div>
        <div className="flex items-center justify-between gap-3 py-2">
          <dt className="text-[var(--text-secondary)]">FPS</dt>
          <dd className="tabular-nums font-medium text-[var(--text-primary)]">
            {telemetry.fps !== null ? telemetry.fps : "-"}
          </dd>
        </div>
        <div className="flex items-center justify-between gap-3 py-2">
          <dt className="text-[var(--text-secondary)]">Waktu frame</dt>
          <dd className="tabular-nums font-medium text-[var(--text-primary)]">
            {telemetry.frameTimeMs !== null ? `${telemetry.frameTimeMs} ms` : "-"}
          </dd>
        </div>
        <div className="flex items-center justify-between gap-3 py-2">
          <dt className="text-[var(--text-secondary)]">Resolusi</dt>
          <dd className="tabular-nums font-medium text-[var(--text-primary)]">{resolution}</dd>
        </div>
        <div className="flex items-center justify-between gap-3 py-2">
          <dt className="text-[var(--text-secondary)]">Cahaya</dt>
          <dd
            className={`tabular-nums text-right font-medium ${
              telemetry.isLowLight ? "text-[var(--warning)]" : "text-[var(--text-primary)]"
            }`}
          >
            {lightStatus}
          </dd>
        </div>
        <div className="flex items-center justify-between gap-3 py-2">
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

      <div className="mt-4 border-t border-[var(--border-subtle)] pt-4">
        <label
          htmlFor="toggle-mirror"
          className="flex min-h-11 items-center justify-between gap-3 text-sm text-[var(--text-primary)]"
        >
          <span>Cermin horizontal (akhir)</span>
          <input
            id="toggle-mirror"
            type="checkbox"
            checked={telemetry.mirror}
            onChange={(event) => onToggleMirror(event.target.checked)}
            className="h-5 w-5 accent-[var(--accent)]"
          />
        </label>
        <p className="mt-1 text-xs leading-relaxed text-[var(--text-secondary)]">
          Flip hanya dilakukan saat menggambar hasil akhir agar koordinat pelacakan 3D tidak terbalik.
        </p>
      </div>

      <p className="mt-4 border-t border-[var(--border-subtle)] pt-3 text-xs leading-relaxed text-[var(--text-secondary)]">
        Kontrol sumbu XYZ, wireframe wajah, dan head occluder masuk pada Fase 1 setelah uji kamera ini lolos.
      </p>
    </aside>
  );
}
