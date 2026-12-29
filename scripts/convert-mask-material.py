"""Konversi dan optimasi GLB topeng Sketchfab untuk web (glTF 2.0 standar).

Langkah yang dilakukan:
1. Ubah ekstensi lama KHR_materials_pbrSpecularGlossiness ke pbrMetallicRoughness.
2. Perkecil tekstur JPEG ke maksimal maxTex (bawaan 2048 px).
3. Gabungkan sub-mesh bermaterial sama, weld vertex duplikat (pos + uv), dan hitung
   ulang normal halus berbobot luas agar ukuran file turun drastis sekaligus siap
   disederhanakan oleh gltf-transform simplify.
4. Simpan metadata copyright bila diberikan.
"""

from __future__ import annotations

import io
import json
import struct
import sys
from pathlib import Path

import numpy as np
from PIL import Image


COMPONENT_DTYPE = {
    5120: np.int8,
    5121: np.uint8,
    5122: np.int16,
    5123: np.uint16,
    5125: np.uint32,
    5126: np.float32,
}

TYPE_COMPONENTS = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4}


def read_glb(path: Path) -> tuple[dict, bytes]:
    with path.open("rb") as f:
        magic, version, _length = struct.unpack("<III", f.read(12))
        if magic != 0x46546C67 or version != 2:
            raise ValueError(f"File bukan GLB v2 yang valid: {path}")
        clen, ctype = struct.unpack("<II", f.read(8))
        if ctype != 0x4E4F534A:
            raise ValueError("Chunk JSON tidak ditemukan di awal GLB.")
        gltf = json.loads(f.read(clen).decode("utf-8"))
        blen, btype = struct.unpack("<II", f.read(8))
        if btype != 0x004E4942:
            raise ValueError("Chunk BIN tidak ditemukan di GLB.")
        blob = f.read(blen)
    return gltf, blob


def write_glb(path: Path, gltf: dict, blob: bytes) -> None:
    json_bytes = json.dumps(gltf, separators=(",", ":")).encode("utf-8")
    json_bytes += b" " * ((4 - len(json_bytes) % 4) % 4)
    blob_padded = blob + b"\x00" * ((4 - len(blob) % 4) % 4)
    total = 12 + 8 + len(json_bytes) + 8 + len(blob_padded)
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("wb") as f:
        f.write(struct.pack("<III", 0x46546C67, 2, total))
        f.write(struct.pack("<II", len(json_bytes), 0x4E4F534A))
        f.write(json_bytes)
        f.write(struct.pack("<II", len(blob_padded), 0x004E4942))
        f.write(blob_padded)


def read_accessor(gltf: dict, blob: bytes, acc_idx: int) -> np.ndarray:
    acc = gltf["accessors"][acc_idx]
    bv = gltf["bufferViews"][acc["bufferView"]]
    offset = bv.get("byteOffset", 0) + acc.get("byteOffset", 0)
    dtype = COMPONENT_DTYPE[acc["componentType"]]
    comps = TYPE_COMPONENTS[acc["type"]]
    count = int(acc["count"])
    stride = bv.get("byteStride")
    if stride and stride != np.dtype(dtype).itemsize * comps:
        raw = np.frombuffer(blob, dtype=np.uint8, count=count * stride, offset=offset).reshape(count, stride)
        return raw[:, : np.dtype(dtype).itemsize * comps].copy().view(dtype).reshape(count, comps)
    return np.frombuffer(blob, dtype=dtype, count=count * comps, offset=offset).reshape(count, comps).copy()


def append_bytes(buf: bytearray, data: bytes) -> tuple[int, int]:
    pad = (4 - len(buf) % 4) % 4
    if pad:
        buf.extend(b"\x00" * pad)
    offset = len(buf)
    buf.extend(data)
    return offset, len(data)


def convert(src: Path, dst: Path, max_tex: int, quality: int, copyright_text: str | None) -> None:
    gltf, blob = read_glb(src)

    # Kumpulkan semua segitiga dari scene (dengan transformasi node Sketchfab bila sederhana).
    positions_all: list[np.ndarray] = []
    uvs_all: list[np.ndarray] = []
    indices_all: list[np.ndarray] = []
    vert_offset = 0
    material_set: set[int] = set()

    for mesh in gltf.get("meshes", []):
        for prim in mesh.get("primitives", []):
            # Lewati primitif non-segitiga (misal garis liar mode=1 pada ekspor Sketchfab).
            if prim.get("mode", 4) != 4:
                continue
            attrs = prim.get("attributes", {})
            if "POSITION" not in attrs:
                continue
            pos = read_accessor(gltf, blob, attrs["POSITION"]).astype(np.float32)
            if "TEXCOORD_0" in attrs:
                uv = read_accessor(gltf, blob, attrs["TEXCOORD_0"]).astype(np.float32)
            else:
                uv = np.zeros((len(pos), 2), dtype=np.float32)
            if "indices" in prim:
                idx = read_accessor(gltf, blob, prim["indices"]).reshape(-1).astype(np.uint32)
            else:
                idx = np.arange(len(pos), dtype=np.uint32)
            positions_all.append(pos)
            uvs_all.append(uv)
            indices_all.append(idx + vert_offset)
            vert_offset += len(pos)
            if "material" in prim:
                material_set.add(int(prim["material"]))

    if len(material_set) > 1:
        raise ValueError(f"Model memiliki {len(material_set)} material; gabung manual diperlukan.")

    pos_raw = np.vstack(positions_all)
    uv_raw = np.vstack(uvs_all)
    idx_raw = np.concatenate(indices_all)

    # Weld vertex berdasarkan (posisi, uv) agar triangle soup Sketchfab bisa disederhanakan.
    keys = np.hstack([
        np.round(pos_raw * 100000.0).astype(np.int64),
        np.round(uv_raw * 10000.0).astype(np.int64),
    ])
    key_view = np.ascontiguousarray(keys).view(np.dtype((np.void, keys.dtype.itemsize * keys.shape[1]))).ravel()
    _uniq, first_idx, inv_idx = np.unique(key_view, return_index=True, return_inverse=True)

    pos_w = pos_raw[first_idx].astype(np.float32)
    uv_w = uv_raw[first_idx].astype(np.float32)
    tris = inv_idx[idx_raw].reshape(-1, 3).astype(np.uint32)

    # Buang segitiga degenerasi setelah welding.
    valid = (tris[:, 0] != tris[:, 1]) & (tris[:, 1] != tris[:, 2]) & (tris[:, 0] != tris[:, 2])
    tris = tris[valid]

    # Hitung ulang normal halus berbobot luas.
    v0 = pos_w[tris[:, 0]]
    v1 = pos_w[tris[:, 1]]
    v2 = pos_w[tris[:, 2]]
    face_n = np.cross(v1 - v0, v2 - v0)
    norms = np.zeros_like(pos_w, dtype=np.float32)
    np.add.at(norms, tris[:, 0], face_n)
    np.add.at(norms, tris[:, 1], face_n)
    np.add.at(norms, tris[:, 2], face_n)
    lengths = np.linalg.norm(norms, axis=1, keepdims=True)
    norms = np.where(lengths > 1e-8, norms / np.maximum(lengths, 1e-8), np.array([0.0, 1.0, 0.0], dtype=np.float32))

    # Ambil gambar diffuse dan konversi material lama ke pbrMetallicRoughness.
    mat_idx = next(iter(material_set), 0)
    src_mat = gltf.get("materials", [{}])[mat_idx]
    exts = src_mat.get("extensions", {})
    sg = exts.get("KHR_materials_pbrSpecularGlossiness")
    pbr_in = src_mat.get("pbrMetallicRoughness", {})
    tex_ref = (sg or {}).get("diffuseTexture") or pbr_in.get("baseColorTexture")

    if tex_ref is None:
        raise ValueError("Tekstur diffuse/baseColor tidak ditemukan pada material.")

    img_idx = gltf["textures"][tex_ref["index"]]["source"]
    src_img = gltf["images"][img_idx]
    img_bv = gltf["bufferViews"][src_img["bufferView"]]
    img_raw = blob[img_bv.get("byteOffset", 0) : img_bv.get("byteOffset", 0) + img_bv["byteLength"]]
    im = Image.open(io.BytesIO(img_raw)).convert("RGB")
    im.thumbnail((max_tex, max_tex), Image.Resampling.LANCZOS)
    img_buf = io.BytesIO()
    im.save(img_buf, format="JPEG", quality=quality, optimize=True)
    img_bytes = img_buf.getvalue()

    # Susun GLB baru yang ringkas dengan satu mesh tunggal dan mempertahankan matriks root Sketchfab.
    out_blob = bytearray()
    pos_off, pos_len = append_bytes(out_blob, pos_w.tobytes())
    norm_off, norm_len = append_bytes(out_blob, norms.tobytes())
    uv_off, uv_len = append_bytes(out_blob, uv_w.tobytes())
    idx_flat = tris.reshape(-1)
    idx_dtype = np.uint16 if len(pos_w) <= 65535 else np.uint32
    idx_comp = 5123 if idx_dtype is np.uint16 else 5125
    idx_arr = idx_flat.astype(idx_dtype)
    idx_off, idx_len = append_bytes(out_blob, idx_arr.tobytes())
    img_off, img_len = append_bytes(out_blob, img_bytes)

    root_matrix = gltf["nodes"][0].get("matrix")
    root_node: dict = {"name": "mask_root", "mesh": 0}
    if root_matrix:
        root_node["matrix"] = root_matrix

    asset_info: dict = {"version": "2.0", "generator": "scripts/convert-mask-material.py"}
    if copyright_text:
        asset_info["copyright"] = copyright_text

    out_gltf = {
        "asset": asset_info,
        "scene": 0,
        "scenes": [{"nodes": [0]}],
        "nodes": [root_node],
        "buffers": [{"byteLength": len(out_blob)}],
        "bufferViews": [
            {"buffer": 0, "byteOffset": pos_off, "byteLength": pos_len, "target": 34962},
            {"buffer": 0, "byteOffset": norm_off, "byteLength": norm_len, "target": 34962},
            {"buffer": 0, "byteOffset": uv_off, "byteLength": uv_len, "target": 34962},
            {"buffer": 0, "byteOffset": idx_off, "byteLength": idx_len, "target": 34963},
            {"buffer": 0, "byteOffset": img_off, "byteLength": img_len},
        ],
        "accessors": [
            {
                "bufferView": 0,
                "componentType": 5126,
                "count": int(len(pos_w)),
                "type": "VEC3",
                "min": [float(x) for x in pos_w.min(axis=0)],
                "max": [float(x) for x in pos_w.max(axis=0)],
            },
            {"bufferView": 1, "componentType": 5126, "count": int(len(norms)), "type": "VEC3"},
            {"bufferView": 2, "componentType": 5126, "count": int(len(uv_w)), "type": "VEC2"},
            {"bufferView": 3, "componentType": idx_comp, "count": int(len(idx_arr)), "type": "SCALAR"},
        ],
        "images": [{"bufferView": 4, "mimeType": "image/jpeg"}],
        "samplers": [{"magFilter": 9729, "minFilter": 9987, "wrapS": 10497, "wrapT": 10497}],
        "textures": [{"source": 0, "sampler": 0}],
        "materials": [
            {
                "name": src_mat.get("name", "mask_pbr"),
                "doubleSided": True,
                "pbrMetallicRoughness": {
                    "baseColorTexture": {"index": 0},
                    "metallicFactor": 0.0,
                    "roughnessFactor": 0.62,
                },
            }
        ],
        "meshes": [
            {
                "name": "mask_mesh",
                "primitives": [
                    {
                        "attributes": {"POSITION": 0, "NORMAL": 1, "TEXCOORD_0": 2},
                        "indices": 3,
                        "material": 0,
                    }
                ],
            }
        ],
    }

    write_glb(dst, out_gltf, bytes(out_blob))
    raw_mb = src.stat().st_size / 1_048_576
    out_mb = dst.stat().st_size / 1_048_576
    print(
        f"[convert] {src.name}: {raw_mb:.2f} MB -> {out_mb:.2f} MB | "
        f"verts {len(pos_raw):,} -> {len(pos_w):,} | tris {len(tris):,} | tex {im.size[0]}x{im.size[1]}"
    )


def main() -> None:
    if len(sys.argv) < 3:
        print("Pemakaian: python3 scripts/convert-mask-material.py <input.glb> <output.glb> [maxTex=2048] [copyright]", file=sys.stderr)
        sys.exit(1)
    src = Path(sys.argv[1])
    dst = Path(sys.argv[2])
    max_tex = int(sys.argv[3]) if len(sys.argv) >= 4 else 2048
    cp = sys.argv[4] if len(sys.argv) >= 5 else None
    convert(src, dst, max_tex, 84, cp)


if __name__ == "__main__":
    main()
