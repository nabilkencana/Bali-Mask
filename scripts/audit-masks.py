"""Audit metadata file GLB topeng Bali (read-only).

Menampilkan informasi ukuran file, segitiga, node/mesh, tekstur,
bounding box, serta field copyright/generator glTF tanpa mengubah file asli.
"""

from __future__ import annotations

import io
import json
import os
import struct
import sys
from pathlib import Path
from PIL import Image


def parse_glb(path: Path) -> tuple[dict, bytes]:
    with path.open("rb") as f:
        header = f.read(12)
        if len(header) < 12:
            raise ValueError("File terlalu pendek untuk header GLB.")
        magic, version, _length = struct.unpack("<III", header)
        if magic != 0x46546C67:
            raise ValueError(f"Magic GLB tidak valid: {hex(magic)}")

        json_chunk = b""
        bin_chunk = b""
        while True:
            chunk_header = f.read(8)
            if len(chunk_header) < 8:
                break
            chunk_len, chunk_type = struct.unpack("<II", chunk_header)
            chunk_data = f.read(chunk_len)
            if chunk_type == 0x4E4F534A:
                json_chunk = chunk_data
            elif chunk_type == 0x004E4942:
                bin_chunk = chunk_data

    gltf = json.loads(json_chunk.decode("utf-8"))
    return gltf, bin_chunk


def audit_file(path: Path) -> dict:
    size_bytes = path.stat().st_size
    gltf, blob = parse_glb(path)

    asset = gltf.get("asset", {})
    nodes = gltf.get("nodes", [])
    meshes = gltf.get("meshes", [])
    accessors = gltf.get("accessors", [])
    buffer_views = gltf.get("bufferViews", [])
    images = gltf.get("images", [])
    materials = gltf.get("materials", [])

    total_tris = 0
    total_verts = 0
    mins = [float("inf"), float("inf"), float("inf")]
    maxs = [float("-inf"), float("-inf"), float("-inf")]
    mesh_names: list[str] = []

    for mesh in meshes:
        mesh_names.append(mesh.get("name", "(unnamed)"))
        for prim in mesh.get("primitives", []):
            attrs = prim.get("attributes", {})
            if "POSITION" in attrs:
                pa = accessors[attrs["POSITION"]]
                total_verts += int(pa.get("count", 0))
                if "min" in pa and "max" in pa:
                    for i in range(3):
                        mins[i] = min(mins[i], float(pa["min"][i]))
                        maxs[i] = max(maxs[i], float(pa["max"][i]))
            if "indices" in prim:
                total_tris += int(accessors[prim["indices"]]["count"]) // 3
            elif "POSITION" in attrs:
                total_tris += int(accessors[attrs["POSITION"]]["count"]) // 3

    tex_sizes: list[str] = []
    tex_mimes: set[str] = set()
    max_tex_dim = 0
    for img in images:
        mime = img.get("mimeType", "?")
        tex_mimes.add(mime)
        if "bufferView" in img:
            bv = buffer_views[img["bufferView"]]
            off = bv.get("byteOffset", 0)
            length = bv["byteLength"]
            raw = blob[off : off + length]
            try:
                im = Image.open(io.BytesIO(raw))
                w, h = im.size
                max_tex_dim = max(max_tex_dim, w, h)
                tex_sizes.append(f"{w}x{h}")
            except Exception:
                tex_sizes.append("unknown")

    if mins[0] == float("inf"):
        bbox_size = [0.0, 0.0, 0.0]
        bbox_center = [0.0, 0.0, 0.0]
    else:
        bbox_size = [round(maxs[i] - mins[i], 4) for i in range(3)]
        bbox_center = [round((mins[i] + maxs[i]) / 2, 4) for i in range(3)]

    node_names = [n.get("name", "(unnamed)") for n in nodes]

    return {
        "file": path.name,
        "sizeMB": round(size_bytes / (1024 * 1024), 2),
        "gltfVersion": asset.get("version"),
        "generator": asset.get("generator"),
        "copyright": asset.get("copyright"),
        "extensionsUsed": gltf.get("extensionsUsed", []),
        "nodeCount": len(nodes),
        "nodeNames": node_names[:12],
        "meshCount": len(meshes),
        "meshNames": mesh_names[:12],
        "materialCount": len(materials),
        "tris": total_tris,
        "verts": total_verts,
        "textureCount": len(images),
        "textureMimes": sorted(tex_mimes),
        "textureSizes": tex_sizes,
        "maxTextureDim": max_tex_dim,
        "bboxMin": [round(x, 4) for x in mins] if mins[0] != float("inf") else None,
        "bboxMax": [round(x, 4) for x in maxs] if maxs[0] != float("-inf") else None,
        "bboxCenter": bbox_center,
        "bboxSize": bbox_size,
    }


def main() -> None:
    if len(sys.argv) < 2:
        print("Pemakaian: python3 scripts/audit-masks.py <folder-glb> [output-json]", file=sys.stderr)
        sys.exit(1)

    target_dir = Path(sys.argv[1])
    out_json = Path(sys.argv[2]) if len(sys.argv) >= 3 else None

    files = sorted(target_dir.glob("*.glb"))
    if not files:
        print(f"Tidak ada file .glb di {target_dir}", file=sys.stderr)
        sys.exit(1)

    results = [audit_file(p) for p in files]
    print(f"{'File':28s} {'MB':>6s} {'Tris':>9s} {'Mesh':>4s} {'TexMax':>6s} {'TexFmt':>10s} {'Size (X, Y, Z)':>24s} {'Copyright'}")
    print("-" * 115)
    for r in results:
        sz = f"({r['bboxSize'][0]:.3f}, {r['bboxSize'][1]:.3f}, {r['bboxSize'][2]:.3f})"
        fmts = ",".join(m.replace("image/", "") for m in r["textureMimes"])
        cp = r["copyright"] or "(kosong)"
        print(f"{r['file']:28s} {r['sizeMB']:6.2f} {r['tris']:9,d} {r['meshCount']:4d} {r['maxTextureDim']:6d} {fmts:>10s} {sz:>24s} {cp}")

    gen_set = sorted({str(r["generator"]) for r in results})
    ext_set = sorted({e for r in results for e in r["extensionsUsed"]})
    multi_mesh = [r["file"] for r in results if r["meshCount"] > 1]
    print("\nGenerator:", gen_set)
    print("Extensions:", ext_set)
    print("File dengan >1 mesh (potensi rahang/bagian terpisah):", multi_mesh or "tidak ada")

    if out_json:
        os.makedirs(out_json.parent, exist_ok=True)
        out_json.write_text(json.dumps(results, indent=2, ensure_ascii=False), encoding="utf-8")
        print(f"Laporan JSON disimpan ke {out_json}")


if __name__ == "__main__":
    main()
