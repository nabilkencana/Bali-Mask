import { useEffect, useRef, useState } from "react";
import type { MaskCatalogEntry } from "../engine/maskLoader";
import { MaskPreviewStage } from "../engine/maskPreview";

interface MaskPickerModalProps {
  open: boolean;
  catalog: MaskCatalogEntry[];
  activeMaskId: string | null;
  onSelect: (maskId: string) => void;
  onClose: () => void;
}

export function MaskPickerModal({ open, catalog, activeMaskId, onSelect, onClose }: MaskPickerModalProps) {
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<MaskPreviewStage | null>(null);
  const tileCanvasRefs = useRef<Map<string, HTMLCanvasElement>>(new Map());
  const tileBtnRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const [stageError, setStageError] = useState(false);

  // Tutup dengan tombol Escape dan arahkan fokus awal ke tombol tutup saat popup dibuka.
  useEffect(() => {
    if (!open) return;
    closeBtnRef.current?.focus();

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, onClose]);

  useEffect(() => {
    if (!open || catalog.length === 0) return;

    let stage: MaskPreviewStage;
    try {
      stage = new MaskPreviewStage(240);
      setStageError(false);
    } catch {
      setStageError(true);
      return;
    }
    stageRef.current = stage;

    catalog.forEach((entry, idx) => {
      const canvas = tileCanvasRefs.current.get(entry.id);
      if (canvas) {
        stage.registerTile(entry, canvas, idx);
      }
    });

    const observer = new IntersectionObserver(
      (entries) => {
        for (const item of entries) {
          const id = (item.target as HTMLElement).dataset.maskId;
          if (!id) continue;
          stage.setTileVisible(id, item.isIntersecting);
        }
      },
      { root: scrollRef.current, rootMargin: "120px 0px" },
    );

    for (const entry of catalog) {
      const btn = tileBtnRefs.current.get(entry.id);
      if (btn) observer.observe(btn);
    }

    stage.start();

    return () => {
      observer.disconnect();
      stage.dispose();
      stageRef.current = null;
    };
  }, [open, catalog]);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="mask-picker-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm sm:p-6"
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <div className="flex max-h-[86dvh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-white/12 bg-[#111317]/95 shadow-2xl">
        <div className="flex items-center justify-between border-b border-white/10 px-5 py-4">
          <h2 id="mask-picker-title" className="text-base font-medium tracking-tight text-[var(--text-primary)]">
            Pilih Topeng
          </h2>
          <button
            ref={closeBtnRef}
            type="button"
            onClick={onClose}
            aria-label="Tutup pemilih topeng"
            className="flex h-11 w-11 items-center justify-center rounded-full border border-white/12 bg-white/5 text-[var(--text-primary)] transition-colors hover:border-white/30 hover:bg-white/10"
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path d="M6 6l12 12M18 6L6 18" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
            </svg>
          </button>
        </div>

        <div ref={scrollRef} className="flex-1 overflow-y-auto p-4 sm:p-5">
          {stageError && (
            <p className="mb-3 text-center text-xs text-[var(--warning)]">
              Pratinjau 3D tidak tersedia pada browser ini. Kamu tetap dapat memilih topeng di bawah.
            </p>
          )}

          {catalog.length === 0 ? (
            <p className="py-12 text-center text-sm text-[var(--text-secondary)]">Memuat daftar topeng...</p>
          ) : (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 md:grid-cols-4">
              {catalog.map((entry) => {
                const isActive = entry.id === activeMaskId;
                const shortName = entry.name.replace(/^Topeng\s+/, "");
                return (
                  <button
                    key={entry.id}
                    type="button"
                    data-mask-id={entry.id}
                    aria-pressed={isActive}
                    ref={(el) => {
                      if (el) tileBtnRefs.current.set(entry.id, el);
                      else tileBtnRefs.current.delete(entry.id);
                    }}
                    onClick={() => {
                      onSelect(entry.id);
                      onClose();
                    }}
                    className={`group flex flex-col items-center rounded-xl border p-2.5 text-center transition-colors ${
                      isActive
                        ? "border-[var(--accent)] bg-[var(--accent)]/10"
                        : "border-white/10 bg-white/[0.03] hover:border-white/25 hover:bg-white/[0.06]"
                    }`}
                  >
                    <div className="relative aspect-square w-full overflow-hidden rounded-lg bg-[#0a0c0f]">
                      <canvas
                        width={240}
                        height={240}
                        aria-hidden="true"
                        ref={(el) => {
                          if (el) tileCanvasRefs.current.set(entry.id, el);
                          else tileCanvasRefs.current.delete(entry.id);
                        }}
                        className="h-full w-full object-contain"
                      />
                    </div>
                    <span
                      className={`mt-2 w-full truncate text-xs font-medium sm:text-sm ${
                        isActive ? "text-[var(--accent)]" : "text-[var(--text-primary)]"
                      }`}
                    >
                      {shortName}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <div className="border-t border-white/10 px-5 py-2.5 text-center">
          <p className="text-[11px] text-[var(--text-secondary)]">
            Koleksi 3D:{" "}
            <a
              href="https://sketchfab.com/nusaheritage"
              target="_blank"
              rel="noreferrer"
              className="underline hover:text-[var(--text-primary)]"
            >
              nusaheritage.id
            </a>{" "}
            (CC-BY 4.0)
          </p>
        </div>
      </div>
    </div>
  );
}
