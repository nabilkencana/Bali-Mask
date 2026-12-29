#!/usr/bin/env python3
"""Ekstrak 5 tekstur RGBA transparan (front, left, back, right, top) dari gambar Gemini.

Format input:
- turnaround.jpg: 4 sudut sejajar (front, left, back, right) di atas latar putih (#FFFFFF)
  dengan manekin chroma biru/cyan (#0099FF).
- top.jpg: 1 sudut tampak atas di atas latar putih (#FFFFFF), poni menghadap ke bawah.

Contoh pemakaian:
  python3 scripts/extract-hair-textures.py assets-raw/french-crop public/hair/french-crop
"""

import json
import sys
from pathlib import Path

import numpy as np
from PIL import Image


VIEW_NAMES = ("front", "left", "back", "right")
OUT_SIZE = 512


def find_panel_segments(img: np.ndarray) -> list[tuple[int, int]]:
    nonwhite = img.min(axis=2) < 235
    col_any = nonwhite.any(axis=0)
    segments: list[tuple[int, int]] = []
    start: int | None = None

    for x, active in enumerate(col_any):
        if active and start is None:
            start = x
        elif not active and start is not None:
            if x - start > 30:
                segments.append((start, x))
            start = None
    if start is not None and img.shape[1] - start > 30:
        segments.append((start, img.shape[1]))

    if len(segments) != 4:
        raise ValueError(f"Harus ditemukan tepat 4 panel pada turnaround, ditemukan {len(segments)}: {segments}")
    return segments


def estimate_colors(img: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    r = img[..., 0].astype(np.float32)
    g = img[..., 1].astype(np.float32)
    b = img[..., 2].astype(np.float32)

    cyan_mask = (b > 170) & (b - r > 100) & (g > 90)
    if not cyan_mask.any():
        raise ValueError("Area manekin cyan tidak ditemukan pada gambar turnaround.")
    cyan_rgb = np.median(img[cyan_mask], axis=0).astype(np.float32)

    hair_mask = (r < 95) & (g < 90) & (b < 85) & (np.abs(b - r) < 25)
    hair_rgb = np.median(img[hair_mask], axis=0).astype(np.float32) if hair_mask.any() else np.array([46.0, 43.0, 39.0], dtype=np.float32)
    return cyan_rgb, hair_rgb


def dilate_mask(mask: np.ndarray, radius: int) -> np.ndarray:
    out = mask.copy()
    for _ in range(radius):
        padded = np.pad(out, 1, mode="constant", constant_values=False)
        out = (
            padded[:-2, :-2]
            | padded[:-2, 1:-1]
            | padded[:-2, 2:]
            | padded[1:-1, :-2]
            | padded[1:-1, 1:-1]
            | padded[1:-1, 2:]
            | padded[2:, :-2]
            | padded[2:, 1:-1]
            | padded[2:, 2:]
        )
    return out


def key_hair_rgba(panel: np.ndarray, cyan_rgb: np.ndarray, hair_rgb: np.ndarray, has_cyan: bool) -> np.ndarray:
    rgb = panel.astype(np.float32)
    r, g, b = rgb[..., 0], rgb[..., 1], rgb[..., 2]
    lum = 0.2126 * r + 0.7152 * g + 0.0722 * b
    hair_lum = float(0.2126 * hair_rgb[0] + 0.7152 * hair_rgb[1] + 0.0722 * hair_rgb[2])

    # Default semua piksel dianggap rambut solid.
    alpha = np.ones(r.shape, dtype=np.float32)
    out_rgb = rgb.copy()

    # Latar putih polos: hitung alpha dari kecerahan dan hapus halo putih.
    max_ch = np.maximum(np.maximum(r, g), b)
    min_ch = np.minimum(np.minimum(r, g), b)
    sat = max_ch - min_ch
    is_white_bg = (min_ch > 140) & (sat < 36)
    if is_white_bg.any():
        white_denom = max(255.0 - hair_lum, 1.0)
        a_white = np.clip((248.0 - lum) / white_denom, 0.0, 1.0)
        a_white = np.where(min_ch > 240, 0.0, a_white)
        alpha = np.where(is_white_bg, a_white, alpha)
        safe_a = np.maximum(a_white[..., None], 0.22)
        unpremult_w = (rgb - (1.0 - a_white[..., None]) * 255.0) / safe_a
        blend = np.clip(a_white / 0.45, 0.0, 1.0)[..., None]
        recovered_w = blend * np.clip(unpremult_w, 0.0, 255.0) + (1.0 - blend) * hair_rgb
        out_rgb = np.where(is_white_bg[..., None], recovered_w, out_rgb)

    if has_cyan:
        cyan_br = float(cyan_rgb[2] - cyan_rgb[0])
        hair_br = float(hair_rgb[2] - hair_rgb[0])
        br = b - r

        # Hapus garis tipis anti-aliasing antara latar putih dan siluet manekin cyan (hidung/telinga/leher).
        pure_white = (min_ch > 235) & (sat < 22)
        pure_cyan = (br > cyan_br * 0.65) & (b > 140)
        white_cyan_border = dilate_mask(pure_white, 3) & dilate_mask(pure_cyan, 3)

        # Manekin cyan: beda (B - R) memisahkan fade tipis rambut dari biru murni.
        is_cyan_blend = (br > 10.0) & (b > g) & (g > r + 2.0)
        if is_cyan_blend.any():
            a_cyan = np.clip((cyan_br - br) / max(cyan_br - hair_br, 1.0), 0.0, 1.0)
            a_cyan = np.where(br > cyan_br * 0.80, 0.0, a_cyan)
            alpha = np.where(is_cyan_blend, np.minimum(alpha, a_cyan), alpha)

            safe_a = np.maximum(a_cyan[..., None], 0.25)
            unpremult_c = (rgb - (1.0 - a_cyan[..., None]) * cyan_rgb) / safe_a
            unpremult_c = np.clip(unpremult_c, 0.0, 255.0)
            blend = np.clip((a_cyan - 0.15) / 0.60, 0.0, 1.0)[..., None]
            recovered_c = blend * unpremult_c + (1.0 - blend) * hair_rgb
            out_rgb = np.where(is_cyan_blend[..., None], recovered_c, out_rgb)

        alpha = np.where(white_cyan_border, 0.0, alpha)

        # Hapus sisa garis tipis terisolasi di sekitar dagu/telinga (hanya pertahankan piksel dekat massa rambut).
        hair_core = alpha > 0.55
        keep_zone = dilate_mask(hair_core, 10)
        alpha = np.where(keep_zone, alpha, 0.0)

        # Despill biru pada seluruh area rambut/fade (rambut cokelat gelap tidak memiliki kanal B > R).
        rr = out_rgb[..., 0]
        gg = out_rgb[..., 1]
        bb = out_rgb[..., 2]
        excess_blue = (bb > rr + 4.0) & (bb > gg)
        despilled_b = np.minimum(bb, np.maximum(rr, gg) * 0.96 + 2.0)
        despilled_g = np.where(excess_blue, np.minimum(gg, rr * 1.02 + 2.0), gg)
        out_rgb[..., 1] = despilled_g
        out_rgb[..., 2] = np.where(excess_blue, despilled_b, bb)

    rgba = np.zeros((*r.shape, 4), dtype=np.uint8)
    rgba[..., :3] = np.clip(np.round(out_rgb), 0, 255).astype(np.uint8)
    rgba[..., 3] = np.clip(np.round(alpha * 255.0), 0, 255).astype(np.uint8)
    return rgba


def crop_and_resize_centered(rgba: np.ndarray, cx: float, cy: float, half_span: float, out_size: int) -> Image.Image:
    h, w, _ = rgba.shape
    side = int(round(half_span * 2.0))
    canvas = np.zeros((side, side, 4), dtype=np.uint8)

    src_x0 = int(round(cx - half_span))
    src_y0 = int(round(cy - half_span))
    src_x1 = src_x0 + side
    src_y1 = src_y0 + side

    dst_x0 = max(0, -src_x0)
    dst_y0 = max(0, -src_y0)
    cl_x0 = max(0, src_x0)
    cl_y0 = max(0, src_y0)
    cl_x1 = min(w, src_x1)
    cl_y1 = min(h, src_y1)

    canvas[dst_y0 : dst_y0 + (cl_y1 - cl_y0), dst_x0 : dst_x0 + (cl_x1 - cl_x0)] = rgba[cl_y0:cl_y1, cl_x0:cl_x1]
    return Image.fromarray(canvas, mode="RGBA").resize((out_size, out_size), Image.Resampling.LANCZOS)


def measure_skull_box(rgba: np.ndarray, panel_rgb: np.ndarray, view_name: str) -> tuple[float, float, float]:
    """Cari pusat dan rentang kepala agar keempat sudut sejajar pada satu ruang 3D."""
    solid = rgba[..., 3] > 60
    ys, xs = np.where(solid)
    hair_top = float(ys.min())
    hair_bot = float(ys.max())

    # Pada profil kiri/kanan, pakai lebar rambut (bukan hidung) agar sumbu tengah jatuh di tengah tengkorak.
    r, g, b = panel_rgb[..., 0].astype(float), panel_rgb[..., 1].astype(float), panel_rgb[..., 2].astype(float)
    non_bg = (panel_rgb.min(axis=2) < 235)
    all_ys, all_xs = np.where(non_bg)
    head_top = min(hair_top, float(all_ys.min()))

    if view_name in ("front", "back"):
        cx = 0.5 * (float(xs.min()) + float(xs.max()))
    else:
        # Ambil massa rambut atas (bukan hidung/poni paling ujung) agar pusat jatuh di tengah tengkorak.
        upper_band = (rgba[..., 3] > 140) & (np.arange(rgba.shape[0])[:, None] < hair_top + 110)
        u_xs = np.where(upper_band)[1]
        cx = 0.5 * (float(u_xs.min()) + float(u_xs.max()))

    # Lebar batok kepala dipakai untuk memperkirakan tinggi vertikal setara radius Y tengkorak.
    is_cyan_or_hair = solid | ((b - r > 100) & (b > 170))
    upper_skull = is_cyan_or_hair & (np.arange(rgba.shape[0])[:, None] < hair_top + 210)
    _, s_xs = np.where(upper_skull)
    skull_w = float(s_xs.max() - s_xs.min())
    return cx, head_top, max(skull_w, hair_bot - hair_top)


def extract_hair_set(in_dir: Path, out_dir: Path) -> None:
    turnaround_path = in_dir / "turnaround.jpg"
    top_path = in_dir / "top.jpg"
    if not turnaround_path.exists() or not top_path.exists():
        raise FileNotFoundError(f"Butuh turnaround.jpg dan top.jpg di {in_dir}")

    out_dir.mkdir(parents=True, exist_ok=True)
    turnaround = np.array(Image.open(turnaround_path).convert("RGB"))
    cyan_rgb, hair_rgb = estimate_colors(turnaround)
    segments = find_panel_segments(turnaround)

    panels: list[tuple[str, np.ndarray, np.ndarray, float, float]] = []
    half_spans: list[float] = []
    top_ys: list[float] = []
    for name, (x0, x1) in zip(VIEW_NAMES, segments):
        pad = 8
        sx0 = max(0, x0 - pad)
        sx1 = min(turnaround.shape[1], x1 + pad)
        panel_rgb = turnaround[:, sx0:sx1]
        rgba = key_hair_rgba(panel_rgb, cyan_rgb, hair_rgb, has_cyan=True)
        cx, head_top, span_est = measure_skull_box(rgba, panel_rgb, name)
        panels.append((name, rgba, panel_rgb, cx, head_top))
        top_ys.append(head_top)
        half_spans.append(span_est)

    # Gunakan skala dan posisi puncak bersama supaya garis fade & mahkota tidak lompat antar sudut.
    shared_top = float(np.median(top_ys))
    # Tinggi dari puncak rambut sampai dagu pada turnaround ~290 px (sekitar 22-24 cm dengan sedikit ruang atas).
    shared_half_span = 165.0
    shared_cy = shared_top + 150.0

    stats: dict[str, dict[str, float | int]] = {}
    uv_boxes: dict[str, dict[str, float]] = {}
    for name, rgba, _, cx, _ in panels:
        img = crop_and_resize_centered(rgba, cx, shared_cy, shared_half_span, OUT_SIZE)
        out_path = out_dir / f"{name}.png"
        img.save(out_path, optimize=True)
        arr = np.array(img)
        opaque_pct = float((arr[..., 3] > 20).mean() * 100.0)
        # Cek sisa piksel kebiruan pekat (indikasi chroma leak).
        blue_leak = int(((arr[..., 3] > 40) & (arr[..., 2].astype(int) - arr[..., 0].astype(int) > 60)).sum())
        ys_uv, xs_uv = np.where(arr[..., 3] > 120)
        u_min, u_max = float(xs_uv.min()) / (OUT_SIZE - 1), float(xs_uv.max()) / (OUT_SIZE - 1)
        v_min, v_max = 1.0 - float(ys_uv.max()) / (OUT_SIZE - 1), 1.0 - float(ys_uv.min()) / (OUT_SIZE - 1)
        uv_boxes[name] = {
            "uCenter": round(0.5 * (u_min + u_max), 4),
            "uHalf": round(0.5 * (u_max - u_min), 4),
            "vMin": round(v_min, 4),
            "vMax": round(v_max, 4),
        }
        stats[name] = {
            "opaquePct": round(opaque_pct, 2),
            "blueLeakPx": blue_leak,
            "centerX": round(cx, 1),
        }

    # Ekstrak tampak atas (tanpa manekin cyan).
    top_rgb = np.array(Image.open(top_path).convert("RGB"))
    top_rgba = key_hair_rgba(top_rgb, cyan_rgb, hair_rgb, has_cyan=False)
    t_solid = top_rgba[..., 3] > 40
    ty, tx = np.where(t_solid)
    t_cx = 0.5 * (float(tx.min()) + float(tx.max()))
    t_cy = 0.5 * (float(ty.min()) + float(ty.max()))
    t_half = max(float(tx.max() - tx.min()), float(ty.max() - ty.min())) * 0.54
    top_img = crop_and_resize_centered(top_rgba, t_cx, t_cy, t_half, OUT_SIZE)
    top_img.save(out_dir / "top.png", optimize=True)
    t_arr = np.array(top_img)
    tys_uv, txs_uv = np.where(t_arr[..., 3] > 120)
    tu_min, tu_max = float(txs_uv.min()) / (OUT_SIZE - 1), float(txs_uv.max()) / (OUT_SIZE - 1)
    tv_min, tv_max = 1.0 - float(tys_uv.max()) / (OUT_SIZE - 1), 1.0 - float(tys_uv.min()) / (OUT_SIZE - 1)
    uv_boxes["top"] = {
        "uCenter": round(0.5 * (tu_min + tu_max), 4),
        "uHalf": round(0.5 * (tu_max - tu_min), 4),
        "vCenter": round(0.5 * (tv_min + tv_max), 4),
        "vHalf": round(0.5 * (tv_max - tv_min), 4),
    }
    stats["top"] = {
        "opaquePct": round(float((t_arr[..., 3] > 20).mean() * 100.0), 2),
        "blueLeakPx": 0,
    }

    side_v_min = min(uv_boxes["left"]["vMin"], uv_boxes["right"]["vMin"])
    side_v_max = float(np.median([uv_boxes[n]["vMax"] for n in VIEW_NAMES]))

    metadata = {
        "id": out_dir.name,
        "textureSize": OUT_SIZE,
        "sharedTopY": round(shared_top, 1),
        "sharedCenterY": round(shared_cy, 1),
        "sharedHalfSpan": shared_half_span,
        "hairMedianRgb": [int(round(v)) for v in hair_rgb],
        "cyanMedianRgb": [int(round(v)) for v in cyan_rgb],
        "views": {
            "front": "front.png",
            "left": "left.png",
            "back": "back.png",
            "right": "right.png",
            "top": "top.png",
        },
        "uvBounds": {
            "sideVCenter": round(0.5 * (side_v_min + side_v_max), 4),
            "sideVHalf": round(0.5 * (side_v_max - side_v_min), 4),
            "front": {"uCenter": uv_boxes["front"]["uCenter"], "uHalf": uv_boxes["front"]["uHalf"]},
            "back": {"uCenter": uv_boxes["back"]["uCenter"], "uHalf": uv_boxes["back"]["uHalf"]},
            "left": {"uCenter": uv_boxes["left"]["uCenter"], "uHalf": uv_boxes["left"]["uHalf"]},
            "right": {"uCenter": uv_boxes["right"]["uCenter"], "uHalf": uv_boxes["right"]["uHalf"]},
            "top": uv_boxes["top"],
        },
        # Dimensi awal shell rambut dalam satuan cm relatif terhadap pusat kepala MediaPipe.
        "shellFit": {
            "rx": 9.25,
            "ry": 10.85,
            "rz": 10.85,
            "centerY": 3.55,
            "centerZ": -3.95,
        },
        "stats": stats,
    }
    (out_dir / "metadata.json").write_text(json.dumps(metadata, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(metadata, indent=2))


if __name__ == "__main__":
    if len(sys.argv) != 3:
        print("Pemakaian: python3 scripts/extract-hair-textures.py <folder_raw> <folder_output>")
        sys.exit(1)
    extract_hair_set(Path(sys.argv[1]), Path(sys.argv[2]))
