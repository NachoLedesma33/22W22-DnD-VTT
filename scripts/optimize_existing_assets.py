"""Optimize existing DB-referenced assets in place.

- Images (png/jpg/jpeg/bmp/tif/tiff/webp-large) -> WebP q82, max 1600px on longest side.
- GLB/GLTF -> gltf-transform optimize --compress draco --texture-compress webp --texture-size 1024.
Updates DB path columns when filename/ext changes. Deletes old file only after DB update+commit.
Creates no backup of files; DB backup should be taken externally.

Usage:
  venv\Scripts\python.exe scripts/optimize_existing_assets.py --db data/roleito.db --dry-run
  venv\Scripts\python.exe scripts/optimize_existing_assets.py --db data/roleito.db
"""
from __future__ import annotations

import argparse
import os
import shutil
import sqlite3
import subprocess
import sys
from pathlib import Path

from PIL import Image, ImageOps

ROOT = Path(__file__).resolve().parents[1]
IMAGE_EXTS = {".png", ".jpg", ".jpeg", ".bmp", ".tif", ".tiff"}
MODEL_EXTS = {".glb", ".gltf"}
DB_REFS = [
    ("characters", "id", "portrait_path"),
    ("characters", "id", "model_path"),
    ("npcs", "id", "portrait_path"),
    ("npcs", "id", "model_path"),
    ("scenes", "id", "background_path"),
    ("maps", "id", "file_path"),
    ("assets", "id", "file_path"),
    ("handouts", "id", "image_path"),
    ("abilities", "id", "icon"),
]


def norm_path(p: str) -> Path:
    pp = Path(p.replace("/", os.sep))
    if not pp.is_absolute():
        pp = (ROOT / pp).resolve()
    else:
        pp = pp.resolve()
    return pp


def encode_webp(src: Path, quality: int, max_dim: int) -> bytes | None:
    with Image.open(src) as img:
        if getattr(img, "n_frames", 1) > 1:
            return None
        img = ImageOps.exif_transpose(img)
        img.thumbnail((max_dim, max_dim), Image.LANCZOS)
        has_alpha = img.mode in ("RGBA", "LA") or (img.mode == "P" and "transparency" in img.info)
        img = img.convert("RGBA" if has_alpha else "RGB")
        from io import BytesIO

        buf = BytesIO()
        img.save(buf, format="WEBP", quality=quality, method=6)
        return buf.getvalue()


def optimize_image(src: Path, quality: int, max_dim: int) -> tuple[Path, bytes] | None:
    ext = src.suffix.lower()
    if ext not in IMAGE_EXTS:
        return None
    out = encode_webp(src, quality, max_dim)
    if not out:
        return None
    dst = src.with_suffix(".webp")
    # accept if smaller, or if same-ext large webp not possible; always prefer webp for jpg/png big
    if dst.exists() and dst.resolve() != src.resolve():
        # avoid overwrite unknown
        dst = src.with_name(src.stem + ".optimized.webp")
    if len(out) >= src.stat().st_size and ext == ".webp":
        return None
    return dst, out


def optimize_model(src: Path) -> tuple[Path, bytes] | None:
    ext = src.suffix.lower()
    if ext not in MODEL_EXTS:
        return None
    npx = shutil.which("npx") or shutil.which("npx.cmd")
    if not npx:
        print("  SKIP model (npx missing):", src)
        return None
    dst = src.with_name(src.stem + ".optimized.glb")
    cmd = [
        npx,
        "-y",
        "@gltf-transform/cli",
        "optimize",
        str(src),
        str(dst),
        "--compress",
        "draco",
        "--texture-compress",
        "webp",
        "--texture-size",
        "1024",
    ]
    try:
        proc = subprocess.run(
            cmd, capture_output=True, text=True, encoding="utf-8", errors="replace",
            timeout=600, check=False, shell=os.name == "nt" and npx.lower().endswith(".cmd"),
        )
    except Exception as e:
        print("  FAIL model run:", src, e)
        return None
    if proc.returncode != 0 or not dst.exists():
        print("  FAIL model:", src)
        outmsg = (proc.stderr or proc.stdout or "")[-500:]
        print(outmsg)
        return None
    out = dst.read_bytes()
    dst.unlink(missing_ok=True)
    if len(out) >= src.stat().st_size:
        return None
    final = src.with_suffix(".glb")
    return final, out


def collect_refs(conn: sqlite3.Connection):
    refs = []  # (table,col,id,old_path_str,resolved)
    for table, idcol, col in DB_REFS:
        try:
            rows = conn.execute(f"SELECT {idcol}, {col} FROM {table} WHERE {col} IS NOT NULL AND {col}!=''").fetchall()
        except Exception:
            continue
        for rid, p in rows:
            rp = norm_path(p)
            refs.append((table, idcol, col, rid, p, rp))
    return refs


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--db", default="data/roleito.db")
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--quality", type=int, default=82)
    ap.add_argument("--max-dim", type=int, default=1600)
    ap.add_argument("--min-bytes", type=int, default=200 * 1024)
    args = ap.parse_args()

    db = (ROOT / args.db).resolve()
    conn = sqlite3.connect(db)
    refs = collect_refs(conn)
    # group by resolved file path
    by_file: dict[Path, list[tuple[str, str, str, str]]] = {}
    for table, idcol, col, rid, old, rp in refs:
        if not rp.exists() or rp.stat().st_size < args.min_bytes:
            continue
        by_file.setdefault(rp, []).append((table, idcol, col, rid, old))

    print(f"candidates: {len(by_file)} files")
    changed = 0
    saved = 0
    for src, uses in sorted(by_file.items(), key=lambda kv: kv[0].stat().st_size, reverse=True):
        ext = src.suffix.lower()
        opt = None
        if ext in IMAGE_EXTS:
            opt = optimize_image(src, args.quality, args.max_dim)
        elif ext in MODEL_EXTS:
            opt = optimize_model(src)
        if not opt:
            continue
        dst, out = opt
        old_size = src.stat().st_size
        new_size = len(out)
        print(f"OPT {old_size/1024/1024:.2f}MB -> {new_size/1024/1024:.2f}MB  {src}")
        if args.dry_run:
            continue
        # write new file
        dst.parent.mkdir(parents=True, exist_ok=True)
        tmp = dst.with_suffix(dst.suffix + ".tmp")
        tmp.write_bytes(out)
        os.replace(tmp, dst)
        # update DB refs (all rows pointing to old path string variants)
        for table, idcol, col, rid, old in uses:
            # preserve style: if old was relative/contained .., write new as absolute normalized? better write canonical path relative to ROOT? Keep simple: use absolute dst.
            new_val = str(dst)
            conn.execute(f"UPDATE {table} SET {col}=? WHERE {idcol}=? AND {col}=?", (new_val, rid, old))
        conn.commit()
        # delete old if different
        if src.resolve() != dst.resolve() and src.exists():
            try:
                src.unlink()
            except Exception as e:
                print("  WARN could not delete old:", src, e)
        changed += 1
        saved += old_size - new_size

    print(f"changed={changed} saved={saved/1024/1024:.2f}MB")
    conn.close()


if __name__ == "__main__":
    main()
