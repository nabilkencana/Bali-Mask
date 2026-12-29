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
  { key: "handOcclusion", label: "Oklusi tangan", hint: "Gambar tangan asli di depan topeng saat mendekati wajah." },
  { key: "showHandDebug", label: "Panduan tangan & area wajah", hint: "Tampilkan kotak deteksi wajah dan garis jari MediaPipe." },
  { key: "autoLight", label: "Cahaya kamera otomatis", hint: "Sesuaikan terang dan warna cahaya PBR ke frame webcam." },
  { key: "mirror", label: "Cermin horizontal (akhir)", hint: "Flip hanya di komposit akhir agar koordinat 3D tidak terbalik." },
  { key: "showWireframe", label: "Wireframe wajah", hint: "Jaring titik MediaPipe pada wajah." },
  { key: "showAxes", label: "Sumbu XYZ", hint: "X merah (kanan), Y hijau (atas), Z biru (maju)." },
  { key: "showOccluder", label: "Head occluder", hint: "Biru: penutup kepala dan leher untuk uji kedalaman." },
  { key: "showDepthArc", label: "Benda uji kedalaman", hint: "Busur emas dan titik merah di belakang kepala." },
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
  const handDelegateText =
    telemetry.handStatus === "ready" && telemetry.handDelegate
      ? `${TRACKING_LABEL[telemetry.handStatus]} (${telemetry.handDelegate})`
      : TRACKING_LABEL[telemetry.handStatus];
  const coverPct = Math.round(telemetry.coverProgress * 100);
  const pose = telemetry.headPose;
  const jawPct = Math.round(telemetry.jawOpen * 100);
  const mask = telemetry.activeMask;
  const fit = telemetry.autoFit;
  const orderText = telemetry.maskCatalog.length > 0 ? `${telemetry.activeMaskIndex + 1} / ${telemetry.maskCatalog.length}` : "-";

  return (
    <aside
      id="debug-panel"
      aria-label="Panel informasi dan debug topeng"
      className="w-full shrink-0 border border-[var(--border-subtle)] bg-[var(--surface-panel)] p-3.5 lg:max-h-[calc(100vh-7rem)] lg:w-80 lg:overflow-y-auto"
    >
      <div className="border-b border-[var(--border-subtle)] pb-2.5">
        <p className="text-xs text-[var(--text-secondary)]">
          Topeng aktif ({MASK_STATUS_LABEL[telemetry.maskStatus]} | {orderText})
        </p>
        <p className="mt-0.5 text-sm font-semibold text-[var(--text-primary)]">
          {mask ? mask.name : "Topeng Rama"}
        </p>
        <p className="mt-1 text-xs leading-snug text-[var(--text-secondary)]">
          {mask
            ? mask.storyStatus
            : "Tutup wajah sekitar 0,3 detik lalu buka tangan untuk berganti ke topeng berikutnya."}
        </p>
        {mask && (
          <p className="mt-1.5 text-xs leading-snug text-[var(--text-secondary)]">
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
          <dt className="text-[var(--text-secondary)]">Pelacak tangan</dt>
          <dd className={telemetry.handStatus === "error" ? "font-medium text-[var(--danger)]" : "font-medium text-[var(--text-primary)]"}>
            {handDelegateText}
          </dd>
        </div>
        <div className="flex items-center justify-between gap-3 py-1.5">
          <dt className="text-[var(--text-secondary)]">Tangan / Oklusi</dt>
          <dd className="tabular-nums text-right font-medium text-[var(--text-primary)]">
            {telemetry.handStatus === "ready"
              ? `${telemetry.handsDetected} (${telemetry.handOccluding ? "di depan" : "tidak"})`
              : "-"}
          </dd>
        </div>
        <div className="py-2">
          <div className="flex items-center justify-between gap-3">
            <dt className="text-[var(--text-secondary)]">Gestur tutup-buka</dt>
            <dd className={telemetry.gestureState === "TERTUTUP" || telemetry.gestureState === "BUKA" ? "font-medium text-[var(--accent)]" : "font-medium text-[var(--text-primary)]"}>
              {telemetry.gestureState} ({telemetry.gestureCount}x)
            </dd>
          </div>
          <div
            role="meter"
            aria-label="Progres gestur tutup wajah 0,3 detik"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={coverPct}
            className="mt-1.5 h-2 w-full overflow-hidden rounded bg-[var(--surface-control)]"
          >
            <div className="h-full bg-[var(--accent)] transition-[width] duration-75" style={{ width: `${coverPct}%` }} />
          </div>
        </div>
        <div className="flex items-center justify-between gap-3 py-1.5">
          <dt className="text-[var(--text-secondary)]">Status topeng</dt>
          <dd className="font-medium text-[var(--text-primary)]">
            {telemetry.handOccluding ? "Tertutup tangan" : "Terpasang"}
          </dd>
        </div>
        <div className="flex items-center justify-between gap-3 py-1.5">
          <dt className="text-[var(--text-secondary)]">Fit otomatis</dt>
          <dd className="tabular-nums text-right font-medium text-[var(--text-primary)]">
            {fit
              ? `${fit.faceWidthCm.toFixed(1)} x ${fit.faceHeightCm.toFixed(1)} cm${fit.locked ? " (kunci)" : ""}`
              : "-"}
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
    </aside>
  );
}
