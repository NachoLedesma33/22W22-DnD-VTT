"""Assets: dónde viven, cómo viajan en export/import y cómo se guardan o borran.

`ASSETS_DIR` estaba escrito en cinco módulos con dos variantes (una normalizada
y otra no), y el "borrar el archivo viejo antes de guardar el nuevo" repetido en
cada endpoint de upload. Acá vive una sola vez, junto con la traducción entre
la columna (ABSOLUTO) y el JSON de transporte (RELATIVO canónico).

Un path de columna = `ASSETS_DIR/campaña/...` (absoluto).
Un path de JSON = `data/assets/campaña/...` (con `/`, para cruzar SO).
"""

import asyncio
import base64
import hashlib
import hmac
import io
import logging
import ntpath
import os
import secrets
import shutil
import subprocess
import tempfile
import time
from urllib.parse import quote

logger = logging.getLogger("roleito.assets")

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from models import NPC, Asset, Character, Map, Scene

ASSETS_DIR = os.path.normpath(
    os.path.join(os.path.dirname(__file__), "..", "..", "data", "assets")
)

# Tope por archivo en el export: un mapa de 100 MB no va dentro de un JSON de
# campaña. Si lo supera, el asset no viaja (queda fuera del JSON) y la columna
# sigue apuntando al archivo original.
MAX_ASSET_BYTES = 8 * 1024 * 1024

SIGNED_ASSET_TTL = 3600
_PRIVATE_MARKERS = ("/handouts/",)


def signing_secret() -> bytes:
    """Secreto para firmar URLs. Env gana; si no, archivo local bajo `data/`.

    El archivo es persistente: una URL firmada sigue sirviendo después de
    reiniciar el backend (y no se commitea, porque `data/` está ignorado).
    """
    env = os.getenv("ROLEITO_ASSET_SIGNING_SECRET")
    if env:
        return env.encode()
    key_path = os.path.join(os.path.dirname(ASSETS_DIR), "asset_signing.key")
    try:
        with open(key_path, "rb") as fh:
            return fh.read().strip()
    except FileNotFoundError:
        key = secrets.token_hex(32).encode()
        os.makedirs(os.path.dirname(key_path), exist_ok=True)
        with open(key_path, "wb") as fh:
            fh.write(key)
        return key


def _canonical_asset_rel(path: str) -> str:
    norm = path.replace("\\", "/").lstrip("/")
    lowered = norm.lower()
    for prefix in ("api/static/", "data/assets/"):
        idx = lowered.find(prefix)
        if idx != -1:
            return norm[idx + len(prefix) :]
    return norm


def is_private_asset(path: str) -> bool:
    """Handouts = privados. Audio bundled y el resto siguen siendo públicos."""
    normalized = f"/{_canonical_asset_rel(path)}"
    return any(marker in normalized for marker in _PRIVATE_MARKERS)


def signed_asset_url(path: str, ttl: int = SIGNED_ASSET_TTL) -> str | None:
    """URL con `exp`/`sig`. Sirve en `<img>`/`<audio>`: no necesita headers."""
    rel = _canonical_asset_rel(path)
    if not rel:
        return None
    exp = int(time.time()) + ttl
    sig = hmac.new(
        signing_secret(), f"{rel}:{exp}".encode(), hashlib.sha256
    ).hexdigest()
    return f"/api/static/{quote(rel, safe='/')}?exp={exp}&sig={sig}"


def verify_asset_signature(
    path: str, exp: str | None, sig: str | None
) -> bool:
    if not exp or not sig:
        return False
    try:
        exp_i = int(exp)
    except ValueError:
        return False
    if exp_i < int(time.time()):
        return False
    rel = _canonical_asset_rel(path)
    expected = hmac.new(
        signing_secret(), f"{rel}:{exp}".encode(), hashlib.sha256
    ).hexdigest()
    return hmac.compare_digest(expected, sig)


IMAGE_EXTS = {".png", ".jpg", ".jpeg", ".gif", ".bmp", ".tiff", ".tif", ".webp"}
MODEL_EXTS = {".glb", ".gltf"}


def _safe_stem(filename: str) -> str:
    stem = os.path.splitext(os.path.basename(filename))[0].strip(". ")
    return stem or "asset"


def _convert_image_to_webp(content: bytes, source_ext: str) -> tuple[bytes, str] | None:
    ext = source_ext.lower()
    if ext not in IMAGE_EXTS or ext == ".webp":
        return None
    try:
        from PIL import Image, ImageSequence

        with Image.open(io.BytesIO(content)) as img:
            is_animated = bool(getattr(img, "is_animated", False) and getattr(img, "n_frames", 1) > 1)
            buf = io.BytesIO()
            if is_animated:
                frames = []
                durations = []
                for frame in ImageSequence.Iterator(img):
                    frames.append(frame.convert("RGBA"))
                    durations.append(frame.info.get("duration", img.info.get("duration", 80)))
                frames[0].save(
                    buf,
                    format="WEBP",
                    save_all=True,
                    append_images=frames[1:],
                    duration=durations,
                    loop=img.info.get("loop", 0),
                    quality=82,
                    method=6,
                )
            else:
                target = "RGBA" if ("A" in img.getbands() or img.mode == "P" and "transparency" in img.info) else "RGB"
                img.convert(target).save(buf, format="WEBP", quality=82, method=6)
            out = buf.getvalue()
            if not out:
                return None
            return out, ".webp"
    except Exception:
        logger.warning("image->webp conversion failed for ext=%s", ext, exc_info=True)
        return None


def _gltf_transform_bin() -> str | None:
    """El CLI local del repo (`@gltf-transform/cli` es devDependency).

    Correr el binario de `node_modules` evita la resolucion de `npx -y`
    (que puede salir a la red y tarda segundos antes de empezar). Si el
    deploy no tiene node_modules, se cae al npx de siempre.
    """
    root = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
    bindir = os.path.join(root, "node_modules", ".bin")
    for name in ("gltf-transform.cmd", "gltf-transform.exe", "gltf-transform"):
        path = os.path.join(bindir, name)
        if os.path.isfile(path):
            return path
    return None


def _convert_model_to_glb(content: bytes, source_ext: str, filename: str) -> tuple[bytes, str] | None:
    ext = source_ext.lower()
    if ext not in MODEL_EXTS:
        return None
    # Skip if already small-ish; still try for big glb where savings likely.
    local_bin = _gltf_transform_bin()
    npx = shutil.which("npx") or shutil.which("npx.cmd")
    if local_bin:
        cmd_prefix = [local_bin]
    elif npx:
        cmd_prefix = [npx, "-y", "@gltf-transform/cli"]
    else:
        return None
    with tempfile.TemporaryDirectory(prefix="roleito-glb-") as tmp:
        src = os.path.join(tmp, _safe_stem(filename) + ext)
        dst = os.path.join(tmp, _safe_stem(filename) + ".optimized.glb")
        with open(src, "wb") as f:
            f.write(content)
        cmd = [
            *cmd_prefix, "optimize", src, dst,
            "--compress", "draco", "--texture-compress", "webp", "--texture-size", "1024",
        ]
        try:
            proc = subprocess.run(
                cmd,
                capture_output=True,
                text=True,
                timeout=180,
                check=False,
                shell=os.name == "nt" and cmd_prefix[0].lower().endswith((".cmd", ".bat")),
            )
        except Exception:
            logger.warning("glb optimize failed to run", exc_info=True)
            return None
        if proc.returncode != 0 or not os.path.isfile(dst):
            logger.warning("glb optimize failed rc=%s err=%s", proc.returncode, (proc.stderr or proc.stdout)[-400:])
            return None
        with open(dst, "rb") as f:
            out = f.read()
        if not out or len(out) >= len(content):
            return None
        return out, ".glb"


def optimize_asset_upload(filename: str, content: bytes) -> tuple[str, bytes]:
    """Auto-convert heavy assets. Returns (filename, content). Never raises."""
    ext = os.path.splitext(filename or "asset")[1].lower()
    stem = _safe_stem(filename or "asset")
    converted = _convert_image_to_webp(content, ext)
    if converted is None:
        converted = _convert_model_to_glb(content, ext, filename)
    if converted is None:
        return filename, content
    out_content, out_ext = converted
    logger.info("asset optimized %s %s->%s bytes %s->%s", filename, ext, out_ext, len(content), len(out_content))
    return f"{stem}{out_ext}", out_content


def versioned_name(stem: str, ext: str) -> str:
    """`portrait-a1b2c3d4.png`: nombre unico por upload.

    Sin el sufijo, reemplazar un asset deja la MISMA url: el cache de
    GLTFLoader (`useGLTF`) y el del navegador sirven la version vieja y el
    cambio del DM nunca llega al render. Con nombre unico la url cambia y
    el cache falla solo (el archivo viejo lo borra `remove_asset_file`).
    """
    return f"{_safe_stem(stem)}-{secrets.token_hex(4)}{ext}"


def _write_campaign_file(
    campaign_id: str, *parts: str, filename: str, content: bytes
) -> str:
    target_dir = os.path.join(ASSETS_DIR, campaign_id, *parts)
    os.makedirs(target_dir, exist_ok=True)
    file_path = os.path.join(target_dir, filename)
    with open(file_path, "wb") as f:
        f.write(content)
    return file_path


def save_campaign_file(
    campaign_id: str, *parts: str, filename: str, content: bytes, optimize: bool = True
) -> str:
    """Escribe un archivo bajo `data/assets/<campaña>/<parts...>` y devuelve el absoluto."""
    if optimize:
        filename, content = optimize_asset_upload(filename, content)
    return _write_campaign_file(campaign_id, *parts, filename=filename, content=content)


async def save_campaign_file_async(
    campaign_id: str, *parts: str, filename: str, content: bytes, optimize: bool = True
) -> str:
    """Igual que `save_campaign_file`, pero la optimizacion corre en un thread.

    PIL (WebP method=6) y el CLI de gltf-transform son CPU/subproceso: en el
    event loop congelan TODO el backend durante la subida — el POV, el WS y
    el polling de los jugadores se quedan sin responder. Los endpoints async
    tienen que usar esta version.
    """
    if optimize:
        filename, content = await asyncio.to_thread(
            optimize_asset_upload, filename, content
        )
    return _write_campaign_file(campaign_id, *parts, filename=filename, content=content)


def remove_asset_file(path: str | None) -> None:
    """Borra el archivo solo si vive bajo `data/assets`.

    El path viene de la base, que puede apuntar a cualquier lado: el prefijo es
    la garantía de que no vamos a borrar un archivo de afuera.
    """
    if not path:
        return
    root = os.path.realpath(ASSETS_DIR)
    real = os.path.realpath(path)
    if real.startswith(root + os.sep) and os.path.isfile(real):
        os.remove(real)


def asset_rel(path: str | None) -> str | None:
    """Reduce un path de columna a la forma relativa canónica `data/assets/...`.

    El JSON de import es datos del usuario: un `data/assets/../../x` no es un
    asset, es un intento de salir del árbol. Se rechaza en la frontera para que
    `asset_abs()` nunca pueda escribir afuera. Un absoluto solo se acepta si
    vive bajo `ASSETS_DIR`; así funciona igual en Windows y en Linux.
    """
    if not path:
        return None
    norm = path.replace("\\", "/")
    if ntpath.isabs(path):
        native = path.replace("/", os.sep).replace("\\", os.sep)
        root = os.path.realpath(ASSETS_DIR)
        try:
            suffix = os.path.relpath(os.path.realpath(native), root)
        except ValueError:
            return None
        if suffix == os.pardir or suffix.startswith(os.pardir + os.sep):
            return None
        rel = "data/assets/" + suffix.replace(os.sep, "/")
    else:
        idx = norm.find("data/assets")
        if idx == -1 or (idx > 0 and norm[idx - 1] != "/"):
            return None
        rel = norm[idx:]
    if ".." in rel.split("/"):
        return None
    return rel


def asset_abs(rel: str) -> str:
    """El absoluto de un path relativo canónico, confinado a `ASSETS_DIR`."""
    suffix = rel[len("data/assets"):].lstrip("/").replace("/", os.sep)
    target = os.path.join(ASSETS_DIR, suffix)
    root = os.path.realpath(ASSETS_DIR)
    if os.path.commonpath([root, os.path.realpath(target)]) != root:
        raise ValueError("asset path outside data/assets")
    return target


def rewrite_campaign_prefix(rel: str, campaign_id: str) -> str:
    """Cambia la campaña de un path relativo canónico `data/assets/...`.

    Export e import viajan con la campaña de origen en el path. Al importar los
    bytes se escriben en la carpeta de la campaña **destino**: si no, la campaña
    importada queda apuntando a los archivos de la otra y borrar la de origen
    rompería la copia.
    """
    if asset_rel(rel) != rel:
        raise ValueError("invalid canonical asset path")
    parts = rel[len("data/assets/"):].split("/", 1)
    tail = parts[1] if len(parts) > 1 else ""
    new_rel = f"data/assets/{campaign_id}/{tail}"
    asset_abs(new_rel)  # valida que el resultado siga confinado
    return new_rel


def import_asset_path(value: str | None) -> str | None:
    """Re-absolutiza un path que venía en el JSON. Sin cambio si no es de assets."""
    rel = asset_rel(value)
    if not rel:
        return value
    return asset_abs(rel)


def embed_asset(path: str | None) -> dict | None:
    """El asset como base64 para el JSON de export, o None si no se puede."""
    rel = asset_rel(path)
    if not rel:
        return None
    try:
        size = os.path.getsize(path)
    except OSError:
        return None
    if size > MAX_ASSET_BYTES:
        return None
    try:
        with open(path, "rb") as f:
            data = base64.b64encode(f.read()).decode("ascii")
    except OSError:
        return None
    return {"path": rel, "data_base64": data}


async def collect_assets(db: AsyncSession, campaign_id: str) -> list[dict]:
    """Todos los archivos de una campaña, deduplicados y embebidos.

    El dedupe es por path, así que un mismo archivo referenciado por un mapa y
    por una escena viaja una sola vez.
    """
    refs: dict[str, str] = {}

    maps_r = await db.execute(select(Map).where(Map.campaign_id == campaign_id))
    for m in maps_r.scalars().all():
        refs[m.file_path] = m.file_path
        if m.thumbnail_path:
            refs[m.thumbnail_path] = m.thumbnail_path

    scenes_r = await db.execute(select(Scene).where(Scene.campaign_id == campaign_id))
    for s in scenes_r.scalars().all():
        if s.background_path:
            refs[s.background_path] = s.background_path
        if s.audio_path:
            refs[s.audio_path] = s.audio_path

    chars_r = await db.execute(select(Character).where(Character.campaign_id == campaign_id))
    for c in chars_r.scalars().all():
        for p in (c.portrait_path, c.model_path):
            if p:
                refs[p] = p

    npcs_r = await db.execute(select(NPC).where(NPC.campaign_id == campaign_id))
    for n in npcs_r.scalars().all():
        for p in (n.portrait_path, n.model_path):
            if p:
                refs[p] = p

    assets_r = await db.execute(select(Asset).where(Asset.campaign_id == campaign_id))
    for a in assets_r.scalars().all():
        refs[a.file_path] = a.file_path

    out = []
    for p in refs.values():
        emb = embed_asset(p)
        if emb:
            out.append(emb)
    return out