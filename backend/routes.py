from fastapi import APIRouter, Body, Depends, Form, HTTPException, UploadFile, File, WebSocket
from pydantic import BaseModel
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import delete, select
from database import get_session, async_session
from models import (
    Campaign,
    Ability,
    CharacterAbility,
    Session,
    Character,
    NPC,
    Location,
    Event,
    Relationship,
    Scene,
    SceneCharacter,
    Player,
    Map,
    Asset,
    MapMarker,
    DMNotebook,
    DMNotebookVersion,
    DiceRoll,
    Combat,
    CombatCombatant,
    Quest,
    Handout,
    CampaignCalendar,
    ProgressClock,
    PlayerFog,
    SceneReveal,
    LightRequest,
)
from services.assets import remove_asset_file, save_campaign_file_async
from base_abilities import seed_base_abilities
from schemas import (
    BulkDeleteRequest,
    BulkExportRequest,
    BulkUpdateRequest,
    CampaignCreate,
    CampaignUpdate,
    CampaignResponse,
    CampaignExport,
    CampaignImport,
    PublicJoinRequest,
    PublicUrlResponse,
)
import secrets
from pathlib import Path
from urllib.parse import urlsplit
import hashlib
import json
import os
import shutil
import base64
import socket
import time
from datetime import datetime, timedelta

from services.assets import (
    asset_abs,
    asset_rel,
    collect_assets,
    import_asset_path,
    rewrite_campaign_prefix,
)
from services.item_validation import validate_scene_items
from services.vida import apply_vida_response
from auth import require_dm, AuthSession


INVITE_TTL_HOURS = float(os.getenv("ROLEITO_INVITE_TTL_HOURS", "12"))


def _invite_alive(campaign: Campaign) -> bool:
    """Un invite sin fecha de expiracion no es valido (codigos legacy)."""
    settings = campaign.settings_json
    if not isinstance(settings, dict):
        return False
    raw = settings.get("invite_expires_at")
    if not raw:
        return False
    try:
        expires = datetime.fromisoformat(str(raw))
    except ValueError:
        return False
    return datetime.utcnow() < expires


async def find_invite_campaign(db: AsyncSession, code: str) -> Campaign | None:
    result = await db.execute(select(Campaign).where(Campaign.invite_code == code))
    campaign = result.scalar_one_or_none()
    if not campaign or not _invite_alive(campaign):
        return None
    return campaign


def _parse_dt(value):
    if value is None or isinstance(value, datetime):
        return value
    try:
        parsed = datetime.fromisoformat(str(value))
    except (ValueError, TypeError):
        return None
    if parsed.tzinfo is not None:
        parsed = parsed.replace(tzinfo=None)
    return parsed


campaigns_router = APIRouter(tags=["campaigns"])


_content_cache: dict[str, tuple[float, str]] = {}
_revision_epoch: dict[str, int] = {}

# La revision es un "cambio algo?" y no un "que hay?". Nadie la lee como dato,
# solo se compara con la anterior. El costo de calcularla es 6 SELECTs + un sha1
# de TODO el estado de la campana (medido: 25 ms), y se pide en cada mutacion y en
# cada sondeo de respaldo.
#
# Se parte en DOS caches con roles distintos porque responden a preguntas distintas:
#
# - `_content_cache`: el hash del contenido. Solo depende de las filas, asi que se
#   cachea un poco mas tiempo. Un sondeo con el WS caido (16 ms antes) lo reutiliza
#   en vez de volver a hashear la campana entera.
# - `_revision_epoch`: un contador que incrementa CADA mutacion. Es lo que hace que
#   la revision cambie al instante sin recalcular nada: `mutacion -> epoch+1`, y
#   el siguiente sondeo pega ese numero al hash cacheado. Si solo se cacheara el
#   contenido, una mutacion nueva tardaria hasta el TTL en verse (y asi rompio
#   `test_quest_mutations_change_revision`).
_CONTENT_TTL_S = 1.0


def _cached_content(campaign_id: str) -> str | None:
    hit = _content_cache.get(campaign_id)
    if hit is None:
        return None
    at, h = hit
    if time.monotonic() - at > _CONTENT_TTL_S:
        return None
    return h


async def compute_player_revision(db: AsyncSession, campaign_id: str) -> str:
    cached = _cached_content(campaign_id)
    if cached is None:
        cached = await _compute_content_hash(db, campaign_id)
        _content_cache[campaign_id] = (time.monotonic(), cached)
    epoch = _revision_epoch.get(campaign_id, 0)
    return hashlib.sha1(f"{cached}:{epoch}".encode()).hexdigest()[:16]


def invalidate_player_revision(campaign_id: str) -> None:
    """Marca que la campana cambio: el proximo puente se ve distinto al instante.

    Se llama en `broadcast_revision`, o sea desde TODAS las mutaciones. El
    contenido hash puede quedar cacheado (el epoch ya lo distingue), pero si la
    fila cambio de forma que el hash no alcance, `_compute_content_hash` se
    refresca solo cuando el TTL vence.
    """
    _revision_epoch[campaign_id] = _revision_epoch.get(campaign_id, 0) + 1


async def _compute_content_hash(db: AsyncSession, campaign_id: str) -> str:
    scenes_r = await db.execute(
        select(
            Scene.id, Scene.name, Scene.status, Scene.background_path,
            Scene.audio_path,
            Scene.weather,
            Scene.weather_intensity,
            Scene.lighting, Scene.updated_at,
            Scene.items_json,
        ).where(Scene.campaign_id == campaign_id).order_by(Scene.id)
    )
    parts = [repr(tuple(r)) for r in scenes_r.all()]

    chars_r = await db.execute(
        select(
            Character.id, Character.name, Character.type, Character.portrait_path,
            Character.current_pv, Character.current_pm,
        ).where(Character.campaign_id == campaign_id).order_by(Character.id)
    )
    parts.extend(repr(tuple(r)) for r in chars_r.all())

    npcs_r = await db.execute(
        select(
            NPC.id, NPC.name, NPC.portrait_path, NPC.current_pv, NPC.current_pm,
        ).where(NPC.campaign_id == campaign_id).order_by(NPC.id)
    )
    parts.extend(repr(tuple(r)) for r in npcs_r.all())

    sc_r = await db.execute(
        select(
            SceneCharacter.id, SceneCharacter.scene_id, SceneCharacter.entity_type,
            SceneCharacter.entity_id, SceneCharacter.x, SceneCharacter.y,
            SceneCharacter.z, SceneCharacter.visible, SceneCharacter.order,
            SceneCharacter.rotation, SceneCharacter.facing_offset,
            SceneCharacter.vision_type, SceneCharacter.vision_range,
            SceneCharacter.updated_at,
        )
        .join(Scene, Scene.id == SceneCharacter.scene_id)
        .where(Scene.campaign_id == campaign_id)
        .order_by(SceneCharacter.id)
    )
    parts.extend(repr(tuple(r)) for r in sc_r.all())

    rolls_r = await db.execute(
        select(DiceRoll.id, DiceRoll.created_at)
        .where(DiceRoll.campaign_id == campaign_id)
        .order_by(DiceRoll.created_at.desc())
        .limit(1)
    )
    last_roll = rolls_r.first()
    if last_roll:
        parts.append(repr(tuple(last_roll)))

    handouts_r = await db.execute(
        select(
            Handout.id, Handout.title, Handout.content, Handout.image_path,
            Handout.visible_to_players, Handout.updated_at,
        ).where(Handout.campaign_id == campaign_id).order_by(Handout.id)
    )
    parts.extend(repr(tuple(r)) for r in handouts_r.all())

    quests_r = await db.execute(
        select(
            Quest.id, Quest.title, Quest.description, Quest.status,
            Quest.visible_to_players, Quest.updated_at,
        ).where(Quest.campaign_id == campaign_id).order_by(Quest.id)
    )
    parts.extend(repr(tuple(r)) for r in quests_r.all())

    return hashlib.sha1("|".join(parts).encode()).hexdigest()[:16]


class CampaignWSManager:
    """Room por campaign_id: broadcast de estados a jugadores conectados."""

    def __init__(self) -> None:
        self._rooms: dict[str, set[WebSocket]] = {}

    async def connect(self, campaign_id: str, ws: WebSocket) -> None:
        await ws.accept()
        self._rooms.setdefault(campaign_id, set()).add(ws)

    def disconnect(self, campaign_id: str, ws: WebSocket) -> None:
        room = self._rooms.get(campaign_id)
        if not room:
            return
        room.discard(ws)
        if not room:
            self._rooms.pop(campaign_id, None)

    async def broadcast(self, campaign_id: str, message: dict) -> None:
        room = self._rooms.get(campaign_id)
        if not room:
            return
        dead: list[WebSocket] = []
        for ws in list(room):
            try:
                await ws.send_json(message)
            except Exception:
                dead.append(ws)
        for ws in dead:
            room.discard(ws)
        if dead and not room:
            self._rooms.pop(campaign_id, None)


ws_manager = CampaignWSManager()

WS_ALLOWED_ORIGINS = [
    o.strip().rstrip("/")
    for o in os.getenv(
        "CORS_ORIGINS", "http://localhost:5173,http://localhost:5174"
    ).split(",")
    if o.strip()
]
WS_MAX_MESSAGE_BYTES = int(os.getenv("ROLEITO_WS_MAX_BYTES", "65536"))
WS_MAX_FRAMES_PER_SEC = int(os.getenv("ROLEITO_WS_MAX_FRAMES", "200"))


def is_ws_origin_allowed(origin: str | None, host: str | None, forwarded_host: str | None = None) -> bool:
    """Browsers mandan Origin en el handshake; los scripts no.

    Detras del tunel el Origin y el Host son el mismo dominio publico, asi que
    ademas de la lista CORS se acepta el mismo origen. Detras de un proxy dev
    (Vite changeOrigin) el Host llega como backend local; se acepta si el Origin
    coincide con X-Forwarded-Host o si ambos extremos son loopback. Cualquier
    otro origen es un sitio ajeno intentando colgarse de la sala.
    """
    if not origin:
        return True
    parsed = urlsplit(origin)
    if parsed.scheme not in ("http", "https") or not parsed.netloc:
        return False
    if origin.rstrip("/") in WS_ALLOWED_ORIGINS:
        return True
    origin_host = (parsed.hostname or "").lower()
    req_host = (host or "").split(":")[0].lower()
    if origin_host in ("localhost", "127.0.0.1", "::1") and req_host in ("localhost", "127.0.0.1", "::1"):
        return True
    if bool(forwarded_host) and parsed.netloc.lower() == forwarded_host.lower():
        return True
    return bool(host) and parsed.netloc.lower() == host.lower()


async def drain_ws(websocket: WebSocket, on_message=None) -> None:
    """Lee frames entrantes; opcionalmente despacha mensajes permitidos."""
    window_start = time.monotonic()
    frames = 0
    while True:
        message = await websocket.receive()
        if message["type"] == "websocket.disconnect":
            return
        text = message.get("text") or ""
        raw = message.get("bytes") or b""
        if len(text.encode()) + len(raw) > WS_MAX_MESSAGE_BYTES:
            await websocket.close(code=1009)
            return
        now = time.monotonic()
        if now - window_start >= 1.0:
            window_start, frames = now, 0
        frames += 1
        if frames > WS_MAX_FRAMES_PER_SEC:
            await websocket.close(code=1008)
            return
        if text:
            try:
                payload = json.loads(text)
            except Exception:
                continue
            if isinstance(payload, dict):
                # Heartbeat: el cliente manda ping periodico para que el tunel
                # no corte el socket por inactividad. Respondemos pong para que
                # el cliente sepa que el canal sigue vivo (y pueda reaccionar).
                if payload.get("type") == "ping":
                    try:
                        await websocket.send_json({"type": "pong"})
                    except Exception:
                        return
                    continue
                if on_message:
                    try:
                        await on_message(payload)
                    except Exception:
                        # Never let client message crash WS loop
                        continue


async def broadcast_revision(db: AsyncSession, campaign_id: str) -> None:
    """Empuja la revisi??n actual a los players conectados (wake de snapshot)."""
    # Invalida PRIMERO: esta funcion la llama toda mutacion, y es la que garantiza
    # que la revision que sale por el WS sea la del estado nuevo.
    invalidate_player_revision(campaign_id)
    revision = await compute_player_revision(db, campaign_id)
    await ws_manager.broadcast(campaign_id, {"type": "revision", "revision": revision})


async def broadcast_positions(
    campaign_id: str, scene_id: str, characters: list[dict]
) -> None:
    """Empuja SOLO las posiciones que cambiaron, sin pedir un snapshot.

    Mover un token es la mutacion mas frecuente de todas (cada tecla, cada tick) y
    con `broadcast_revision` cada observador terminaba bajando el snapshot COMPLETO
    de la campana: ~47 KB por cada 15 cm de recorrido. Medido: un token moviendose
    produjo 71 snapshots (3.3 MB) en 9.6 s y el observador cayo a 10 FPS. Con este
    mensaje el observador parchea `characters` en memoria y no descarga nada.

    No bumpa epoch de revision: movimiento no cambia el content-hash del snapshot
    de campaña. Evita que el heartbeat de polling del jugador (WS vivo, 15s)
    descargue snapshot completo por cada movimiento. Clientes WS reciben
    scene_characters; fallback poll-only verá posición en próximo revision real.
    """
    await ws_manager.broadcast(
        campaign_id,
        {"type": "scene_characters", "scene_id": scene_id, "characters": characters},
    )


@campaigns_router.websocket("/ws/invite/{code}")
async def invite_ws(
    websocket: WebSocket,
    code: str,
    db: AsyncSession = Depends(get_session),
):
    if not is_ws_origin_allowed(
        websocket.headers.get("origin"),
        websocket.headers.get("host"),
        websocket.headers.get("x-forwarded-host"),
    ):
        await websocket.close(code=1008)
        return
    campaign = await find_invite_campaign(db, code)
    if not campaign:
        await websocket.close(code=4404)
        return
    await ws_manager.connect(campaign.id, websocket)

    move_window_start = time.monotonic()
    move_count = 0
    max_move_per_sec = int(os.getenv("ROLEITO_WS_MOVE_MAX_PER_SEC", "20"))

    async def on_message(msg: dict) -> None:
        nonlocal move_window_start, move_count
        if msg.get("type") != "player_move":
            return
        now = time.monotonic()
        if now - move_window_start >= 1.0:
            move_window_start, move_count = now, 0
        move_count += 1
        if move_count > max_move_per_sec:
            return
        scene_id = msg.get("scene_id")
        character_id = msg.get("character_id")
        scene_character_id = msg.get("scene_character_id")
        if not isinstance(scene_id, str) or not isinstance(character_id, str):
            return
        if scene_character_id is not None and not isinstance(scene_character_id, str):
            return
        try:
            x = float(msg.get("x", 0.0))
            z = float(msg.get("z", 0.0))
            rotation = float(msg.get("rotation", 0.0))
        except Exception:
            return
        from scene_routes import apply_character_move

        async with async_session() as move_db:
            try:
                await apply_character_move(
                    move_db,
                    campaign_id=campaign.id,
                    scene_id=scene_id,
                    character_id=character_id,
                    scene_character_id=scene_character_id,
                    x=x,
                    z=z,
                    rotation=rotation,
                    source="player",
                )
            except HTTPException:
                return
            except Exception:
                return

    try:
        await drain_ws(websocket, on_message=on_message)
    finally:
        ws_manager.disconnect(campaign.id, websocket)


class ClaimCharacterRequest(BaseModel):
    player_token: str


@campaigns_router.post("/campaigns/{campaign_id}/characters/{character_id}/claim")
async def claim_character(
    campaign_id: str,
    character_id: str,
    data: ClaimCharacterRequest,
    db: AsyncSession = Depends(get_session),
):
    result = await db.execute(
        select(Character).where(
            Character.id == character_id,
            Character.campaign_id == campaign_id,
        )
    )
    ch = result.scalar_one_or_none()
    if not ch:
        raise HTTPException(status_code=404, detail="Character not found")
    # Permitir re-claim: si el personaje está tomado por otro token, el nuevo
    # jugador lo toma (exclusividad = último gana). Evita que personajes queden
    # bloqueados por tokens de sesiones anteriores.
    ch.claimed_by = data.player_token
    await db.commit()
    return {"ok": True, "claimed_by": ch.claimed_by}


@campaigns_router.websocket("/ws/campaigns/{campaign_id}")
async def campaign_ws(
    websocket: WebSocket,
    campaign_id: str,
    db: AsyncSession = Depends(get_session),
):
    if not is_ws_origin_allowed(
        websocket.headers.get("origin"),
        websocket.headers.get("host"),
        websocket.headers.get("x-forwarded-host"),
    ):
        await websocket.close(code=1008)
        return
    result = await db.execute(select(Campaign).where(Campaign.id == campaign_id))
    campaign = result.scalar_one_or_none()
    if not campaign:
        await websocket.close(code=4404)
        return
    await ws_manager.connect(campaign.id, websocket)

    move_window_start = time.monotonic()
    move_count = 0
    max_move_per_sec = int(os.getenv("ROLEITO_WS_MOVE_MAX_PER_SEC", "30"))

    async def on_message(msg: dict) -> None:
        nonlocal move_window_start, move_count
        if msg.get("type") != "dm_move":
            return
        now = time.monotonic()
        if now - move_window_start >= 1.0:
            move_window_start, move_count = now, 0
        move_count += 1
        if move_count > max_move_per_sec:
            return
        scene_id = msg.get("scene_id")
        character_id = msg.get("character_id")
        scene_character_id = msg.get("scene_character_id")
        if not isinstance(scene_id, str) or not isinstance(character_id, str):
            return
        if scene_character_id is not None and not isinstance(scene_character_id, str):
            return
        try:
            x = float(msg.get("x", 0.0))
            z = float(msg.get("z", 0.0))
            rotation = float(msg.get("rotation", 0.0))
        except Exception:
            return
        from scene_routes import apply_character_move

        async with async_session() as move_db:
            try:
                await apply_character_move(
                    move_db,
                    campaign_id=campaign.id,
                    scene_id=scene_id,
                    character_id=character_id,
                    scene_character_id=scene_character_id,
                    x=x,
                    z=z,
                    rotation=rotation,
                    source="dm",
                )
            except Exception:
                return

    try:
        await drain_ws(websocket, on_message=on_message)
    finally:
        ws_manager.disconnect(campaign.id, websocket)


class MarkerRequest(BaseModel):
    x: float
    z: float
    color: str = "#facc15"
    ttl_ms: int = 3000


@campaigns_router.post("/campaigns/{campaign_id}/marker")
async def place_marker(
    campaign_id: str,
    data: MarkerRequest,
    db: AsyncSession = Depends(get_session),
    _auth: AuthSession = Depends(require_dm),
):
    await ws_manager.broadcast(campaign_id, {
        "type": "marker",
        "x": data.x,
        "z": data.z,
        "color": data.color,
        "ttl_ms": data.ttl_ms,
    })
    return {"ok": True}


@campaigns_router.post("/campaigns/invite/{code}/marker")
async def place_marker_invite(
    code: str,
    data: MarkerRequest,
    db: AsyncSession = Depends(get_session),
):
    campaign = await find_invite_campaign(db, code)
    if not campaign:
        raise HTTPException(status_code=404, detail="invite not found")
    await ws_manager.broadcast(campaign.id, {
        "type": "marker",
        "x": data.x,
        "z": data.z,
        "color": data.color,
        "ttl_ms": data.ttl_ms,
    })
    return {"ok": True}


@campaigns_router.post("/campaigns/{campaign_id}/assets")
async def upload_asset(
    campaign_id: str,
    file: UploadFile = File(...),
    category: str = Form("general"),
    db: AsyncSession = Depends(get_session),
    _auth: AuthSession = Depends(require_dm),
):
    """Sube un asset (imagen, video, modelo 3D) a la campaña."""
    allowed_exts = {".png", ".jpg", ".jpeg", ".webp", ".gif", ".bmp", ".tiff", ".tif", ".mp4", ".webm", ".glb", ".gltf", ".fbx"}
    ext = os.path.splitext(file.filename or "asset")[1].lower()
    if ext not in allowed_exts:
        raise HTTPException(status_code=400, detail=f"Extensión no permitida: {ext}")

    content = await file.read()
    max_size = 50 * 1024 * 1024  # 50MB
    if len(content) > max_size:
        raise HTTPException(status_code=413, detail="Archivo demasiado grande (max 50MB)")

    import uuid
    asset_id = str(uuid.uuid4())
    filename = f"{asset_id}{ext}"
    file_path = await save_campaign_file_async(campaign_id, "uploads", filename=filename, content=content, optimize=True)
    ext = os.path.splitext(file_path)[1].lower()
    filename = os.path.basename(file_path)

    # Determine type
    if ext in {".png", ".jpg", ".jpeg", ".webp", ".gif"}:
        asset_type = "image"
    elif ext in {".mp4", ".webm"}:
        asset_type = "video"
    else:
        asset_type = "model"

    final_name = os.path.basename(file_path)
    display_name = os.path.splitext(file.filename or final_name)[0] + os.path.splitext(final_name)[1]

    # Create Asset record
    asset = Asset(
        id=asset_id,
        campaign_id=campaign_id,
        name=display_name,
        file_path=file_path,
        asset_type=asset_type,
        category=category,
    )
    db.add(asset)
    await db.commit()

    rel_path = file_path.replace("\\", "/")
    idx = rel_path.find("data/assets")
    url = "/api/static/" + rel_path[idx + len("data/assets/"):].lstrip("/") if idx != -1 else f"/api/static/{campaign_id}/uploads/{final_name}"

    return {
        "asset_id": asset_id,
        "name": display_name,
        "type": asset_type,
        "url": url,
        "size": os.path.getsize(file_path),
    }

@campaigns_router.get("/campaigns/{campaign_id}/assets")
async def list_assets(
    campaign_id: str,
    db: AsyncSession = Depends(get_session),
    _auth: AuthSession = Depends(require_dm),
):
    """Lista los assets de una campaña."""
    result = await db.execute(select(Asset).where(Asset.campaign_id == campaign_id))
    assets = result.scalars().all()
    out = []
    for a in assets:
        rel = a.file_path.replace("\\", "/")
        idx = rel.find("data/assets")
        url = "/api/static/" + rel[idx + len("data/assets/"):].lstrip("/") if idx != -1 else f"/api/static/{campaign_id}/uploads/{os.path.basename(a.file_path)}"
        out.append({
            "asset_id": a.id,
            "name": a.name,
            "type": a.asset_type or "image",
            "url": url,
            "size": 0,
            "favorite": bool(a.favorite),
            "category": a.category or "general",
            "shared_with": a.shared_with,
        })
    return {"assets": out}




@campaigns_router.delete("/campaigns/{campaign_id}/assets/{asset_id}")
async def delete_asset(
    campaign_id: str,
    asset_id: str,
    db: AsyncSession = Depends(get_session),
    _auth: AuthSession = Depends(require_dm),
):
    """Borra un asset (registro + archivo)."""
    result = await db.execute(select(Asset).where(Asset.id == asset_id, Asset.campaign_id == campaign_id))
    asset = result.scalar_one_or_none()
    if not asset:
        raise HTTPException(status_code=404, detail="asset not found")
    remove_asset_file(asset.file_path)
    await db.delete(asset)
    await db.commit()
    return {"ok": True}


@campaigns_router.put("/campaigns/{campaign_id}/assets/{asset_id}/favorite")
async def toggle_favorite(
    campaign_id: str,
    asset_id: str,
    db: AsyncSession = Depends(get_session),
    _auth: AuthSession = Depends(require_dm),
):
    """Toggle favorite flag on an asset."""
    result = await db.execute(select(Asset).where(Asset.id == asset_id, Asset.campaign_id == campaign_id))
    asset = result.scalar_one_or_none()
    if not asset:
        raise HTTPException(status_code=404, detail="asset not found")
    asset.favorite = not asset.favorite
    await db.commit()
    return {"asset_id": asset.id, "favorite": asset.favorite}


@campaigns_router.put("/campaigns/{campaign_id}/assets/{asset_id}/name")
async def rename_asset(
    campaign_id: str,
    asset_id: str,
    body: dict,
    db: AsyncSession = Depends(get_session),
    _auth: AuthSession = Depends(require_dm),
):
    """Renombra un asset."""
    result = await db.execute(select(Asset).where(Asset.id == asset_id, Asset.campaign_id == campaign_id))
    asset = result.scalar_one_or_none()
    if not asset:
        raise HTTPException(status_code=404, detail="asset not found")
    new_name = (body.get("name") or "").strip()
    if not new_name:
        raise HTTPException(status_code=400, detail="name required")
    asset.name = new_name
    await db.commit()
    return {"asset_id": asset.id, "name": asset.name}


@campaigns_router.post("/campaigns/{campaign_id}/assets/{asset_id}/deliver")
async def deliver_asset(
    campaign_id: str,
    asset_id: str,
    body: dict,
    db: AsyncSession = Depends(get_session),
    _auth: AuthSession = Depends(require_dm),
):
    """Entrega un asset a un jugador (crea handout con el asset)."""
    result = await db.execute(select(Asset).where(Asset.id == asset_id, Asset.campaign_id == campaign_id))
    asset = result.scalar_one_or_none()
    if not asset:
        raise HTTPException(status_code=404, detail="asset not found")
    player_id = body.get("player_id")
    if not player_id:
        raise HTTPException(status_code=400, detail="player_id required")
    # Mark asset as shared with the player (not a handout)
    asset.shared_with = player_id
    await db.commit()
    await ws_manager.broadcast(campaign_id, {
        "type": "asset_shared",
        "asset_id": asset.id,
        "player_id": player_id,
    })
    return {"ok": True, "asset_id": asset.id, "shared_with": player_id}


@campaigns_router.get("/campaigns/invite/{code}/assets")
async def list_assets_invite(
    code: str,
    player_id: str = None,
    db: AsyncSession = Depends(get_session),
):
    """Lista los assets de una campaña accesibles por un jugador (shared_with = player_id o null)."""
    campaign = await find_invite_campaign(db, code)
    if not campaign:
        raise HTTPException(status_code=404, detail="invite not found")
    q = select(Asset).where(Asset.campaign_id == campaign.id)
    if player_id:
        q = q.where((Asset.shared_with == player_id) | (Asset.shared_with.is_(None)))
    else:
        q = q.where(Asset.shared_with.is_(None))
    result = await db.execute(q)
    assets = result.scalars().all()
    out = []
    for a in assets:
        rel = a.file_path.replace("\\", "/")
        idx = rel.find("data/assets")
        url = "/api/static/" + rel[idx + len("data/assets/"):].lstrip("/") if idx != -1 else f"/api/static/{campaign.id}/uploads/{os.path.basename(a.file_path)}"
        out.append({
            "asset_id": a.id,
            "name": a.name,
            "type": a.asset_type or "image",
            "url": url,
            "size": 0,
            "favorite": bool(a.favorite),
            "category": a.category or "general",
            "shared_with": a.shared_with,
        })
    return {"assets": out}

class VfxRequest(BaseModel):
    type: str
    from_x: float
    from_z: float
    to_x: float
    to_z: float


@campaigns_router.post("/campaigns/{campaign_id}/vfx")
async def place_vfx(
    campaign_id: str,
    data: VfxRequest,
    db: AsyncSession = Depends(get_session),
    _auth: AuthSession = Depends(require_dm),
):
    await ws_manager.broadcast(campaign_id, {
        "type": "vfx",
        "vfx_type": data.type,
        "from": [data.from_x, 0.6, data.from_z],
        "to": [data.to_x, 0.6, data.to_z],
    })
    return {"ok": True}


@campaigns_router.post("/campaigns/invite/{code}/vfx")
async def place_vfx_invite(
    code: str,
    data: VfxRequest,
    db: AsyncSession = Depends(get_session),
):
    campaign = await find_invite_campaign(db, code)
    if not campaign:
        raise HTTPException(status_code=404, detail="invite not found")
    await ws_manager.broadcast(campaign.id, {
        "type": "vfx",
        "vfx_type": data.type,
        "from": [data.from_x, 0.6, data.from_z],
        "to": [data.to_x, 0.6, data.to_z],
    })
    return {"ok": True}


@campaigns_router.post("/campaigns", response_model=CampaignResponse)
async def create_campaign(
    data: CampaignCreate,
    db: AsyncSession = Depends(get_session),
    _auth: AuthSession = Depends(require_dm),

):
    campaign = Campaign(
        name=data.name,
        description=data.description,
        settings_json=data.settings_json,
    )
    db.add(campaign)
    await db.flush()
    if not os.environ.get("ROLEITO_SKIP_SEEDS"):
        await seed_base_abilities(db, campaign.id)
    await db.commit()
    await db.refresh(campaign)
    return campaign


@campaigns_router.get("/campaigns", response_model=list[CampaignResponse])
async def list_campaigns(db: AsyncSession = Depends(get_session)):
    result = await db.execute(select(Campaign).order_by(Campaign.updated_at.desc()))
    return result.scalars().all()


@campaigns_router.put("/campaigns/{campaign_id}/public-join", response_model=CampaignResponse)
async def set_public_join(
    campaign_id: str,
    data: PublicJoinRequest,
    db: AsyncSession = Depends(get_session),
    _auth: AuthSession = Depends(require_dm),

):
    """Abre (o cierra) la partida al publico: detras del link fijo `/join`.

    Hay UNA sola partida abierta a la vez: al abrir una, las demas se cierran.
    Sin esa regla el link fijo resolveria a la que se abrio ultimo, que no
    siempre es la que se esta jugando.
    """
    result = await db.execute(select(Campaign).where(Campaign.id == campaign_id))
    campaign = result.scalar_one_or_none()
    if not campaign:
        raise HTTPException(status_code=404, detail="Campaign not found")

    settings = dict(campaign.settings_json or {})
    settings["public_join"] = bool(data.enabled)
    campaign.settings_json = settings

    if data.enabled:
        # Las demas se cierran: una mesa abierta a la vez.
        otras = await db.execute(select(Campaign).where(Campaign.id != campaign_id))
        for otra in otras.scalars().all():
            otras_settings = dict(otra.settings_json or {})
            if otras_settings.get("public_join"):
                otras_settings["public_join"] = False
                otra.settings_json = otras_settings

    await db.commit()
    await db.refresh(campaign)
    return campaign


@campaigns_router.get("/network/public-url", response_model=PublicUrlResponse)
async def network_public_url(
    _auth: AuthSession = Depends(require_dm),
):
    """La URL publica del tunel (la que el DM tiene abierta).

    El script del tunel (`npm run tunnel`) deja esa URL en
    `data/tunnel_url.txt`: la app la lee por aca y asi el menu de
    invitacion ofrece SOLO el link que llega a los jugadores (el del tunel),
    sin que el DM tenga que pegarla a mano cada vez.

    Si no hay tunel, no hay URL (el menu ofrece los links de la LAN).
    """
    archivo = Path(__file__).resolve().parent.parent / "data" / "tunnel_url.txt"
    url = ""
    try:
        if archivo.exists():
            url = archivo.read_text(encoding="utf-8").strip()
    except OSError:
        url = ""
    return {"public_url": url or None}


@campaigns_router.get("/campaigns/active-invite")
async def active_invite(db: AsyncSession = Depends(get_session)):
    """El codigo de la campa??a que esta ABIERTA al p??blico.

    Es lo que hay detras del link fijo del playtest remoto
    (`https://<tu-dominio>/join`): el host no cambia nunca, asi que el link se
    pega una vez en el Discord de la mesa, pero el codigo de la campa??a cambia
    (es lo que mantiene el invite como secreto).

    Solo responde si el DM abrio la partida al p??blico (`public_join` en los
    settings de la campa??a). Si no hay ninguna abierta, 404: el link fijo no
    es una puerta abierta.
    """
    # La mas tocada ultimamente: el DM abre la partida justo antes de jugar, asi
    # que esa es la que esta en juego.
    result = await db.execute(
        select(Campaign).order_by(Campaign.updated_at.desc()).limit(50)
    )
    for campaign in result.scalars().all():
        settings = campaign.settings_json or {}
        if not isinstance(settings, dict):
            continue
        if settings.get("public_join") and campaign.invite_code and _invite_alive(campaign):
            return {
                "invite_code": campaign.invite_code,
                "campaign_id": campaign.id,
                "campaign_name": campaign.name,
            }
    raise HTTPException(status_code=404, detail="No hay ninguna partida abierta")


@campaigns_router.get("/campaigns/{campaign_id}", response_model=CampaignResponse)
async def get_campaign(
    campaign_id: str,
    db: AsyncSession = Depends(get_session),
):
    result = await db.execute(
        select(Campaign).where(Campaign.id == campaign_id)
    )
    campaign = result.scalar_one_or_none()
    if not campaign:
        raise HTTPException(status_code=404, detail="Campaign not found")
    return campaign


@campaigns_router.put("/campaigns/{campaign_id}", response_model=CampaignResponse)
async def update_campaign(
    campaign_id: str,
    data: CampaignUpdate,
    db: AsyncSession = Depends(get_session),
    _auth: AuthSession = Depends(require_dm),

):
    result = await db.execute(
        select(Campaign).where(Campaign.id == campaign_id)
    )
    campaign = result.scalar_one_or_none()
    if not campaign:
        raise HTTPException(status_code=404, detail="Campaign not found")

    if data.name is not None:
        campaign.name = data.name
    if data.description is not None:
        campaign.description = data.description
    if data.settings_json is not None:
        campaign.settings_json = data.settings_json

    await db.commit()
    await db.refresh(campaign)
    await broadcast_revision(db, campaign_id)
    return campaign


@campaigns_router.post("/campaigns/{campaign_id}/audio/tracks")
async def upload_audio_track(
    campaign_id: str,
    file: UploadFile = File(...),
    name: str = "",
    db: AsyncSession = Depends(get_session),
    _auth: AuthSession = Depends(require_dm),
):
    """Guarda una pista subida por el DM y la publica en `settings_json.audio`."""
    result = await db.execute(select(Campaign).where(Campaign.id == campaign_id))
    campaign = result.scalar_one_or_none()
    if not campaign:
        raise HTTPException(status_code=404, detail="Campaign not found")

    ext = os.path.splitext(file.filename or "")[1].lower()
    if ext not in {".mp3", ".ogg", ".wav", ".m4a", ".flac"}:
        raise HTTPException(status_code=400, detail="Unsupported audio format")

    track_id = secrets.token_hex(8)
    filename = f"{track_id}{ext}"
    file_path = await save_campaign_file_async(
        campaign_id, "audio", "tracks", filename=filename, content=await file.read(), optimize=False,
    )
    filename = os.path.basename(file_path)
    settings = dict(campaign.settings_json or {})
    audio = dict(settings.get("audio") or {})
    tracks = list(audio.get("custom_tracks") or [])
    tracks.append(
        {
            "id": track_id,
            "name": name or file.filename or "Pista",
            "src": f"/api/static/{campaign_id}/audio/tracks/{filename}",
            "path": file_path,
        }
    )
    audio["custom_tracks"] = tracks
    settings["audio"] = audio
    campaign.settings_json = settings
    await db.commit()
    await broadcast_revision(db, campaign_id)
    return {"tracks": tracks}


@campaigns_router.delete("/campaigns/{campaign_id}/audio/tracks/{track_id}")
async def delete_audio_track(
    campaign_id: str,
    track_id: str,
    db: AsyncSession = Depends(get_session),
    _auth: AuthSession = Depends(require_dm),
):
    result = await db.execute(select(Campaign).where(Campaign.id == campaign_id))
    campaign = result.scalar_one_or_none()
    if not campaign:
        raise HTTPException(status_code=404, detail="Campaign not found")

    settings = dict(campaign.settings_json or {})
    audio = dict(settings.get("audio") or {})
    tracks = list(audio.get("custom_tracks") or [])
    track = next((t for t in tracks if t.get("id") == track_id), None)
    if not track:
        raise HTTPException(status_code=404, detail="Track not found")
    remove_asset_file(track.get("path"))
    tracks = [t for t in tracks if t.get("id") != track_id]
    audio["custom_tracks"] = tracks
    settings["audio"] = audio
    campaign.settings_json = settings
    await db.commit()
    await broadcast_revision(db, campaign_id)
    return {"tracks": tracks}


@campaigns_router.delete("/campaigns/{campaign_id}")
async def delete_campaign(
    campaign_id: str,
    db: AsyncSession = Depends(get_session),
    _auth: AuthSession = Depends(require_dm),

):
    result = await db.execute(
        select(Campaign).where(Campaign.id == campaign_id)
    )
    campaign = result.scalar_one_or_none()
    if not campaign:
        raise HTTPException(status_code=404, detail="Campaign not found")

    notebooks_r = await db.execute(
        select(DMNotebook).where(DMNotebook.campaign_id == campaign_id)
    )
    for nb in notebooks_r.scalars().all():
        versions_r = await db.execute(
            select(DMNotebookVersion).where(DMNotebookVersion.notebook_id == nb.id)
        )
        for version in versions_r.scalars().all():
            await db.delete(version)
        await db.delete(nb)

    scenes_r = await db.execute(select(Scene).where(Scene.campaign_id == campaign_id))
    for scene in scenes_r.scalars().all():
        scene_chars_r = await db.execute(
            select(SceneCharacter).where(SceneCharacter.scene_id == scene.id)
        )
        for scene_char in scene_chars_r.scalars().all():
            await db.delete(scene_char)
        await db.delete(scene)

    maps_r = await db.execute(select(Map).where(Map.campaign_id == campaign_id))
    for map_ in maps_r.scalars().all():
        markers_r = await db.execute(
            select(MapMarker).where(MapMarker.map_id == map_.id)
        )
        for marker in markers_r.scalars().all():
            await db.delete(marker)
        await db.delete(map_)

    combats_r = await db.execute(select(Combat).where(Combat.campaign_id == campaign_id))
    for combat in combats_r.scalars().all():
        combatants_r = await db.execute(
            select(CombatCombatant).where(CombatCombatant.combat_id == combat.id)
        )
        for combatant in combatants_r.scalars().all():
            await db.delete(combatant)
        await db.delete(combat)

    # Primero los enlaces y despues el catalogo: character_abilities no tiene
    # campaign_id, se resuelve por las abilities de esta campana.
    await db.execute(
        delete(CharacterAbility).where(
            CharacterAbility.ability_id.in_(
                select(Ability.id).where(Ability.campaign_id == campaign_id)
            )
        )
    )

    for model in (
        Event, Relationship, Location, NPC, Character, Player, Session, Asset, DiceRoll,
        Quest, Handout, CampaignCalendar, ProgressClock, PlayerFog, LightRequest, Ability,
    ):
        rows_r = await db.execute(
            select(model).where(model.campaign_id == campaign_id)
        )
        for row in rows_r.scalars().all():
            await db.delete(row)

    await db.delete(campaign)
    await db.commit()
    return {"status": "deleted", "id": campaign_id}


@campaigns_router.post("/campaigns/bulk-delete")
async def bulk_delete_campaigns(
    body: BulkDeleteRequest,
    db: AsyncSession = Depends(get_session),
    _auth: AuthSession = Depends(require_dm),

):
    deleted = []
    for cid in body.ids:
        result = await db.execute(
            select(Campaign).where(Campaign.id == cid)
        )
        campaign = result.scalar_one_or_none()
        if not campaign:
            continue

        notebooks_r = await db.execute(
            select(DMNotebook).where(DMNotebook.campaign_id == cid)
        )
        for nb in notebooks_r.scalars().all():
            versions_r = await db.execute(
                select(DMNotebookVersion).where(DMNotebookVersion.notebook_id == nb.id)
            )
            for version in versions_r.scalars().all():
                await db.delete(version)
            await db.delete(nb)

        scenes_r = await db.execute(select(Scene).where(Scene.campaign_id == cid))
        for scene in scenes_r.scalars().all():
            scene_chars_r = await db.execute(
                select(SceneCharacter).where(SceneCharacter.scene_id == scene.id)
            )
            for scene_char in scene_chars_r.scalars().all():
                await db.delete(scene_char)
            await db.delete(scene)

        maps_r = await db.execute(select(Map).where(Map.campaign_id == cid))
        for map_ in maps_r.scalars().all():
            markers_r = await db.execute(
                select(MapMarker).where(MapMarker.map_id == map_.id)
            )
            for marker in markers_r.scalars().all():
                await db.delete(marker)
            await db.delete(map_)

        combats_r = await db.execute(select(Combat).where(Combat.campaign_id == cid))
        for combat in combats_r.scalars().all():
            combatants_r = await db.execute(
                select(CombatCombatant).where(CombatCombatant.combat_id == combat.id)
            )
            for combatant in combatants_r.scalars().all():
                await db.delete(combatant)
            await db.delete(combat)

        for model in (
            Event, Relationship, Location, NPC, Character, Player, Session, Asset, DiceRoll,
            Quest, Handout, CampaignCalendar, ProgressClock, PlayerFog, LightRequest,
        ):
            rows_r = await db.execute(
                select(model).where(model.campaign_id == cid)
            )
            for row in rows_r.scalars().all():
                await db.delete(row)

        await db.delete(campaign)
        deleted.append(cid)

    await db.commit()
    return {"deleted": deleted}


@campaigns_router.post("/campaigns/bulk-update")
async def bulk_update_campaigns(
    body: BulkUpdateRequest,
    db: AsyncSession = Depends(get_session),
    _auth: AuthSession = Depends(require_dm),

):
    updated = []
    for cid in body.ids:
        result = await db.execute(
            select(Campaign).where(Campaign.id == cid)
        )
        campaign = result.scalar_one_or_none()
        if not campaign:
            continue
        if body.name is not None:
            campaign.name = body.name
        if body.description is not None:
            campaign.description = body.description
        updated.append(cid)

    await db.commit()
    return {"updated": updated}


@campaigns_router.post("/campaigns/bulk-export")
async def bulk_export_campaigns(
    body: BulkExportRequest,
    db: AsyncSession = Depends(get_session),
    _auth: AuthSession = Depends(require_dm),

):
    exports = []
    for cid in body.ids:
        result = await db.execute(
            select(Campaign).where(Campaign.id == cid)
        )
        campaign = result.scalar_one_or_none()
        if not campaign:
            continue

        sessions_r = await db.execute(
            select(Session).where(Session.campaign_id == cid)
        )
        characters_r = await db.execute(
            select(Character).where(Character.campaign_id == cid)
        )
        npcs_r = await db.execute(
            select(NPC).where(NPC.campaign_id == cid)
        )
        locations_r = await db.execute(
            select(Location).where(Location.campaign_id == cid)
        )
        events_r = await db.execute(
            select(Event).where(Event.campaign_id == cid)
        )
        relationships_r = await db.execute(
            select(Relationship).where(Relationship.campaign_id == cid)
        )
        maps_r = await db.execute(select(Map).where(Map.campaign_id == cid))
        map_rows = maps_r.all()
        scenes_r = await db.execute(select(Scene).where(Scene.campaign_id == cid))
        scene_rows = scenes_r.all()
        scene_chars_r = await db.execute(
            select(SceneCharacter).where(
                SceneCharacter.scene_id.in_([s._mapping["id"] for s in scene_rows])
            )
        )
        markers_r = await db.execute(
            select(MapMarker).where(
                MapMarker.map_id.in_([m._mapping["id"] for m in map_rows])
            )
        )
        notebooks_r = await db.execute(
            select(DMNotebook).where(DMNotebook.campaign_id == cid)
        )
        notebook_rows = notebooks_r.all()
        versions_r = await db.execute(
            select(DMNotebookVersion).where(
                DMNotebookVersion.notebook_id.in_(
                    [n._mapping["id"] for n in notebook_rows]
                )
            )
        )

        exports.append({
            "campaign": CampaignResponse.model_validate(campaign).model_dump(mode="json"),
            "sessions": [dict(r._mapping) for r in sessions_r.all()],
            "characters": [dict(r._mapping) for r in characters_r.all()],
            "npcs": [dict(r._mapping) for r in npcs_r.all()],
            "locations": [dict(r._mapping) for r in locations_r.all()],
            "events": [dict(r._mapping) for r in events_r.all()],
            "relationships": [dict(r._mapping) for r in relationships_r.all()],
            "maps": [dict(r._mapping) for r in map_rows],
            "scenes": [dict(r._mapping) for r in scene_rows],
            "scene_characters": [dict(r._mapping) for r in scene_chars_r.all()],
            "map_markers": [dict(r._mapping) for r in markers_r.all()],
            "notebooks": [dict(r._mapping) for r in notebook_rows],
            "notebook_versions": [dict(r._mapping) for r in versions_r.all()],
            "assets": await collect_assets(db, cid),
        })

    return {"campaigns": exports}


@campaigns_router.get("/campaigns/{campaign_id}/export")
async def export_campaign(
    campaign_id: str,
    db: AsyncSession = Depends(get_session),
):
    result = await db.execute(
        select(Campaign).where(Campaign.id == campaign_id)
    )
    campaign = result.scalar_one_or_none()
    if not campaign:
        raise HTTPException(status_code=404, detail="Campaign not found")

    sessions_r = await db.execute(
        select(Session).where(Session.campaign_id == campaign_id)
    )
    characters_r = await db.execute(
        select(Character).where(Character.campaign_id == campaign_id)
    )
    npcs_r = await db.execute(
        select(NPC).where(NPC.campaign_id == campaign_id)
    )
    locations_r = await db.execute(
        select(Location).where(Location.campaign_id == campaign_id)
    )
    events_r = await db.execute(
        select(Event).where(Event.campaign_id == campaign_id)
    )
    relationships_r = await db.execute(
        select(Relationship).where(Relationship.campaign_id == campaign_id)
    )

    def to_dict(obj):
        return {k: v for k, v in vars(obj).items() if not k.startswith("_sa_")}

    maps_r = await db.execute(select(Map).where(Map.campaign_id == campaign_id))
    maps = maps_r.scalars().all()
    scenes_r = await db.execute(select(Scene).where(Scene.campaign_id == campaign_id))
    scenes = scenes_r.scalars().all()
    scene_chars_r = await db.execute(
        select(SceneCharacter).where(
            SceneCharacter.scene_id.in_([s.id for s in scenes])
        )
    )
    markers_r = await db.execute(
        select(MapMarker).where(MapMarker.map_id.in_([m.id for m in maps]))
    )
    notebooks_r = await db.execute(
        select(DMNotebook).where(DMNotebook.campaign_id == campaign_id)
    )
    notebooks = notebooks_r.scalars().all()
    versions_r = await db.execute(
        select(DMNotebookVersion).where(
            DMNotebookVersion.notebook_id.in_([n.id for n in notebooks])
        )
    )

    assets = await collect_assets(db, campaign_id)

    dice_rolls_r = await db.execute(
        select(DiceRoll).where(DiceRoll.campaign_id == campaign_id)
    )
    combats_r = await db.execute(
        select(Combat).where(Combat.campaign_id == campaign_id)
    )
    combats = combats_r.scalars().all()
    combatants_r = await db.execute(
        select(CombatCombatant).where(
            CombatCombatant.combat_id.in_([c.id for c in combats])
        )
    )
    quests_r = await db.execute(
        select(Quest).where(Quest.campaign_id == campaign_id)
    )
    calendars_r = await db.execute(
        select(CampaignCalendar).where(CampaignCalendar.campaign_id == campaign_id)
    )
    clocks_r = await db.execute(
        select(ProgressClock).where(ProgressClock.campaign_id == campaign_id)
    )
    asset_rows_r = await db.execute(
        select(Asset).where(Asset.campaign_id == campaign_id)
    )
    abilities = (await db.execute(
        select(Ability).where(Ability.campaign_id == campaign_id)
    )).scalars().all()
    character_abilities_r = await db.execute(
        select(CharacterAbility).where(
            CharacterAbility.ability_id.in_([a.id for a in abilities])
        )
    )

    return CampaignExport(
        campaign=CampaignResponse.model_validate(campaign),
        sessions=[to_dict(s) for s in sessions_r.scalars().all()],
        characters=[to_dict(c) for c in characters_r.scalars().all()],
        npcs=[to_dict(n) for n in npcs_r.scalars().all()],
        locations=[to_dict(l) for l in locations_r.scalars().all()],
        events=[to_dict(e) for e in events_r.scalars().all()],
        relationships=[to_dict(r) for r in relationships_r.scalars().all()],
        maps=[to_dict(m) for m in maps],
        scenes=[to_dict(s) for s in scenes],
        scene_characters=[to_dict(sc) for sc in scene_chars_r.scalars().all()],
        map_markers=[to_dict(mk) for mk in markers_r.scalars().all()],
        notebooks=[to_dict(n) for n in notebooks],
        notebook_versions=[to_dict(v) for v in versions_r.scalars().all()],
        assets=assets,
        asset_rows=[to_dict(a) for a in asset_rows_r.scalars().all()],
        dice_rolls=[to_dict(d) for d in dice_rolls_r.scalars().all()],
        combats=[to_dict(c) for c in combats],
        combat_combatants=[to_dict(cc) for cc in combatants_r.scalars().all()],
        quests=[to_dict(q) for q in quests_r.scalars().all()],
        campaign_calendars=[to_dict(ca) for ca in calendars_r.scalars().all()],
        progress_clocks=[to_dict(pc) for pc in clocks_r.scalars().all()],
        abilities=[to_dict(a) for a in abilities],
        character_abilities=[to_dict(link) for link in character_abilities_r.scalars().all()],
    )


@campaigns_router.post("/campaigns/import", response_model=CampaignResponse)
async def import_campaign(
    data: CampaignImport,
    db: AsyncSession = Depends(get_session),
    _auth: AuthSession = Depends(require_dm),

):
    src = data.campaign
    campaign = Campaign(
        name=(data.name or (src.name if src else None)) or "Imported Campaign",
        description=(data.description or (src.description if src else None)) or "",
        settings_json=data.settings_json or (src.settings_json if src else {}),
    )
    db.add(campaign)
    await db.flush()

    # Los assets viajan con la campa??a de ORIGEN en el path. Los bytes se
    # escriben en la carpeta de la campa??a destino y `asset_rewrites` deja el
    # equivalencia para que las columnas (retratos, fondos, mapas) apunten a la
    # copia y no a los archivos de la campa??a de la que vinieron.
    asset_rewrites: dict[str, str] = {}
    for asset in data.assets:
        rel = asset.get("path", "")
        if not rel.startswith("data/assets"):
            continue
        try:
            content = base64.b64decode(asset.get("data_base64", ""))
        except ValueError:
            continue
        try:
            new_rel = rewrite_campaign_prefix(rel, campaign.id)
            target = asset_abs(new_rel)
        except ValueError:
            continue  # path no canónico: se ignora el asset, nunca se escribe afuera
        os.makedirs(os.path.dirname(target), exist_ok=True)
        with open(target, "wb") as f:
            f.write(content)
        asset_rewrites[rel] = new_rel

    def imported_path(value: str | None) -> str | None:
        """Path de un asset importado: el de la campa??a destino si se import??."""
        rel = asset_rel(value) if value else None
        if rel and rel in asset_rewrites:
            return asset_abs(asset_rewrites[rel])
        # No viaj?? en el bundle (pesa m??s que MAX_ASSET_BYTES): si el archivo
        # sigue en el disco de esta m??quina, se copia a la campa??a destino.
        # Sin eso la columna quedaba apuntando a la campa??a de origen y borrarla
        # romp??a la importada.
        if rel:
            source = asset_abs(rel)
            if os.path.isfile(source):
                new_rel = rewrite_campaign_prefix(rel, campaign.id)
                target = asset_abs(new_rel)
                os.makedirs(os.path.dirname(target), exist_ok=True)
                shutil.copyfile(source, target)
                asset_rewrites[rel] = new_rel
                return target
        return import_asset_path(value)

    id_map: dict[str, str] = {}
    scene_items_for_remap: list[tuple["Scene", str]] = []

    for s in data.sessions:
        old_id = s.get("id", "")
        new_session = Session(
            campaign_id=campaign.id,
            number=s.get("number", 0),
            date=s.get("date", ""),
            title=s.get("title", ""),
            raw_notes=s.get("raw_notes", ""),
            summary=s.get("summary", ""),
            status=s.get("status", "DRAFT"),
        )
        db.add(new_session)
        await db.flush()
        id_map[old_id] = new_session.id

    for c in data.characters:
        old_id = c.get("id", "")
        new_char = Character(
            campaign_id=campaign.id,
            name=c.get("name", ""),
            type=c.get("type", "player"),
            description=c.get("description", ""),
            class_=c.get("class_", c.get("class", "")),
            race=c.get("race", ""),
            status=c.get("status", "alive"),
            current_location_id=c.get("current_location_id"),
            visual_config_json=c.get("visual_config_json", {}),
            knowledge_scope=c.get("knowledge_scope", "PARTY_KNOWN"),
            vigor=c.get("vigor", "/"),
            intelligence=c.get("intelligence", "/"),
            dexterity=c.get("dexterity", "/"),
            cunning=c.get("cunning", "/"),
            max_pv=c.get("max_pv", 10),
            max_pm=c.get("max_pm", 10),
            defense=c.get("defense", 5),
            current_pv=c.get("current_pv"),
            current_pm=c.get("current_pm"),
            portrait_path=imported_path(c.get("portrait_path")),
            model_path=imported_path(c.get("model_path")),
        )
        db.add(new_char)
        await db.flush()
        id_map[old_id] = new_char.id

    for n in data.npcs:
        old_id = n.get("id", "")
        new_npc = NPC(
            campaign_id=campaign.id,
            name=n.get("name", ""),
            description=n.get("description", ""),
            status=n.get("status", "alive"),
            current_location_id=n.get("current_location_id"),
            faction_id=n.get("faction_id"),
            knowledge_scope=n.get("knowledge_scope", "PARTY_KNOWN"),
            visual_config_json=n.get("visual_config_json", {}),
            vigor=n.get("vigor", "/"),
            intelligence=n.get("intelligence", "/"),
            dexterity=n.get("dexterity", "/"),
            cunning=n.get("cunning", "/"),
            max_pv=n.get("max_pv", 10),
            max_pm=n.get("max_pm", 10),
            defense=n.get("defense", 5),
            current_pv=n.get("current_pv"),
            current_pm=n.get("current_pm"),
            portrait_path=imported_path(n.get("portrait_path")),
            model_path=imported_path(n.get("model_path")),
        )
        db.add(new_npc)
        await db.flush()
        id_map[old_id] = new_npc.id

    ability_map: dict[str, str] = {}
    for a in data.abilities:
        old_id = a.get("id", "")
        new_ability = Ability(
            campaign_id=campaign.id,
            name=a.get("name", ""),
            description=a.get("description", ""),
            level=a.get("level") or 1,
            cost_pm=a.get("cost_pm") or 1,
            icon=imported_path(a.get("icon")),
            audio_path=imported_path(a.get("audio_path")),
            vfx_type=a.get("vfx_type") or None,
        )
        db.add(new_ability)
        await db.flush()
        ability_map[old_id] = new_ability.id

    for link in data.character_abilities:
        entity_id = id_map.get(link.get("entity_id", ""))
        ability_id = ability_map.get(link.get("ability_id", ""))
        if not entity_id or not ability_id:
            continue
        db.add(
            CharacterAbility(
                entity_type=link.get("entity_type", "character"),
                entity_id=entity_id,
                ability_id=ability_id,
            )
        )

    for loc in data.locations:
        old_id = loc.get("id", "")
        parent = loc.get("parent_location_id")
        new_loc = Location(
            campaign_id=campaign.id,
            name=loc.get("name", ""),
            type=loc.get("type", "custom"),
            description=loc.get("description", ""),
            parent_location_id=id_map.get(parent, parent),
            status=loc.get("status", "ACTIVE"),
            coordinates_json=loc.get("coordinates_json", {}),
            scene_id=loc.get("scene_id"),
        )
        db.add(new_loc)
        await db.flush()
        id_map[old_id] = new_loc.id

    for e in data.events:
        new_event = Event(
            campaign_id=campaign.id,
            session_id=id_map.get(e.get("session_id", ""), e.get("session_id", "")),
            type=e.get("type", ""),
            actor_id=id_map.get(e.get("actor_id", ""), e.get("actor_id", "")),
            target_id=id_map.get(e.get("target_id", ""), e.get("target_id")),
            location_id=id_map.get(e.get("location_id", ""), e.get("location_id")),
            description=e.get("description", ""),
            confidence=e.get("confidence", 1.0),
            status=e.get("status", "PROPOSED"),
            source_id=id_map.get(e.get("source_id", ""), e.get("source_id")),
        )
        db.add(new_event)
        await db.flush()
        id_map[e.get("id", "")] = new_event.id

    for r in data.relationships:
        new_rel = Relationship(
            campaign_id=campaign.id,
            source_entity_id=id_map.get(
                r.get("source_entity_id", ""),
                r.get("source_entity_id", ""),
            ),
            target_entity_id=id_map.get(
                r.get("target_entity_id", ""),
                r.get("target_entity_id", ""),
            ),
            type=r.get("type", ""),
            strength=r.get("strength", 1.0),
            status=r.get("status", "active"),
            source_event_id=id_map.get(
                r.get("source_event_id", ""),
                r.get("source_event_id"),
            ),
        )
        db.add(new_rel)

    for m in data.maps:
        old_id = m.get("id", "")
        new_map = Map(
            campaign_id=campaign.id,
            name=m.get("name", "Mapa importado"),
            description=m.get("description", ""),
            file_path=imported_path(m.get("file_path", "")),
            thumbnail_path=imported_path(m.get("thumbnail_path")),
            map_type=m.get("map_type", "world"),
        )
        db.add(new_map)
        await db.flush()
        id_map[old_id] = new_map.id

    for s in data.scenes:
        old_id = s.get("id", "")
        # Los items del bundle pasan por los mismos limites que el PUT: un NaN
        # rompe el snapshot del jugador (el JSON.parse del navegador lo
        # rechaza) y una URL absoluta hace que el navegador del DM cargue un
        # host ajeno.
        raw_items = s.get("items_json", "[]")
        try:
            parsed_items = json.loads(raw_items) if isinstance(raw_items, str) else (raw_items or [])
        except (TypeError, ValueError):
            parsed_items = []
        item_errors = validate_scene_items(parsed_items)
        if item_errors:
            raise HTTPException(
                status_code=422,
                detail=f"la escena '{s.get('name', '?')}' tiene items invalidos: "
                + "; ".join(item_errors[:5]),
            )
        new_scene = Scene(
            campaign_id=campaign.id,
            name=s.get("name", "Escena importada"),
            description=s.get("description", ""),
            background_path=imported_path(s.get("background_path")),
            map_id=id_map.get(s.get("map_id", ""), s.get("map_id")),
            lighting=s.get("lighting", "neutral"),
            audio_path=imported_path(s.get("audio_path")),
            weather=s.get("weather"),
            weather_intensity=s.get("weather_intensity", 1.0),
            status=s.get("status", "inactive"),
            notes=s.get("notes", ""),
            entrance_x=s.get("entrance_x", 0.0),
            entrance_z=s.get("entrance_z", 0.0),
            map_scale=s.get("map_scale", 1.0),
            model_y_offset=s.get("model_y_offset", 0.0),
            grid_size=s.get("grid_size", 0.0),
            grid_snap=s.get("grid_snap", 0),
            items_json=s.get("items_json", "[]"),
            remember_explored=s.get("remember_explored", 0),
        )
        db.add(new_scene)
        await db.flush()
        id_map[old_id] = new_scene.id
        scene_items_for_remap.append((new_scene, s.get("items_json", "[]")))

    for sc in data.scene_characters:
        new_sc = SceneCharacter(
            scene_id=id_map.get(sc.get("scene_id", ""), sc.get("scene_id")),
            entity_type=sc.get("entity_type", "character"),
            entity_id=id_map.get(sc.get("entity_id", ""), sc.get("entity_id")),
            x=sc.get("x", 0.0),
            y=sc.get("y", 0.0),
            z=sc.get("z", 0.0),
            visible=sc.get("visible", 1),
            order=sc.get("order", 0),
            rotation=sc.get("rotation", 0.0),
            token_scale=sc.get("token_scale", 1.0),
            move_speed=sc.get("move_speed", 1.0),
            brightness=sc.get("brightness", 0.0),
            vx=sc.get("vx", 0.0),
            vz=sc.get("vz", 0.0),
            vrot=sc.get("vrot", 0.0),
            last_move_at=sc.get("last_move_at", 0.0),
            facing_offset=sc.get("facing_offset", 0.0),
            vision_type=sc.get("vision_type", "normal"),
            vision_range=sc.get("vision_range", 6.0),
            statuses_json=sc.get("statuses_json", "[]"),
        )
        db.add(new_sc)
        await db.flush()
        id_map[sc.get("id", "")] = new_sc.id

    for mk in data.map_markers:
        new_mk = MapMarker(
            map_id=id_map.get(mk.get("map_id", ""), mk.get("map_id")),
            label=mk.get("label", ""),
            marker_type=mk.get("marker_type", "poi"),
            target_scene_id=id_map.get(
                mk.get("target_scene_id", ""), mk.get("target_scene_id")
            ),
            x=mk.get("x", 0.5),
            y=mk.get("y", 0.5),
            color=mk.get("color", "#60a5fa"),
            description=mk.get("description", ""),
        )
        db.add(new_mk)
        await db.flush()
        id_map[mk.get("id", "")] = new_mk.id

    for nb in data.notebooks:
        old_id = nb.get("id", "")
        new_nb = DMNotebook(
            campaign_id=campaign.id,
            title=nb.get("title", ""),
            content=nb.get("content", ""),
            category=nb.get("category", "notes"),
            pinned=nb.get("pinned", 0),
        )
        db.add(new_nb)
        await db.flush()
        id_map[old_id] = new_nb.id

    for nv in data.notebook_versions:
        new_nv = DMNotebookVersion(
            notebook_id=id_map.get(
                nv.get("notebook_id", ""), nv.get("notebook_id")
            ),
            title=nv.get("title", ""),
            content=nv.get("content", ""),
            version_number=nv.get("version_number", 1),
        )
        db.add(new_nv)
        await db.flush()
        id_map[nv.get("id", "")] = new_nv.id

    # Refs internos de items_json: luces attachadas a scene_characters ??? id nuevo
    for scene_obj, raw_items in scene_items_for_remap:
        try:
            items = json.loads(raw_items)
        except (ValueError, TypeError):
            continue
        if not isinstance(items, list):
            continue
        changed = False
        for it in items:
            meta = it.get("metadata") if isinstance(it, dict) else None
            if not isinstance(meta, dict) or meta.get("type") != "light":
                continue
            attached = meta.get("attachedTo")
            if isinstance(attached, str) and attached in id_map:
                meta["attachedTo"] = id_map[attached]
                changed = True
        if changed:
            scene_obj.items_json = json.dumps(items, ensure_ascii=False)

    for q in data.quests:
        db.add(Quest(
            campaign_id=campaign.id,
            title=q.get("title", ""),
            description=q.get("description", ""),
            status=q.get("status", "active"),
            objectives_json=q.get("objectives_json", "[]"),
            reward=q.get("reward", ""),
            visible_to_players=q.get("visible_to_players", 1),
        ))

    for cal in data.campaign_calendars:
        db.add(CampaignCalendar(
            campaign_id=campaign.id,
            year=cal.get("year", 1),
            month=cal.get("month", 1),
            day=cal.get("day", 1),
            month_names_json=cal.get("month_names_json"),
        ))

    for pc in data.progress_clocks:
        db.add(ProgressClock(
            campaign_id=campaign.id,
            title=pc.get("title", ""),
            segments_total=pc.get("segments_total", 4),
            segments_filled=pc.get("segments_filled", 0),
            visible_to_players=pc.get("visible_to_players", 1),
        ))

    for d in data.dice_rolls:
        db.add(DiceRoll(
            campaign_id=campaign.id,
            entity_type=d.get("entity_type"),
            entity_id=id_map.get(d.get("entity_id", ""), d.get("entity_id")),
            entity_name=d.get("entity_name"),
            roller_name=d.get("roller_name", ""),
            dice_type=d.get("dice_type", 6),
            count=d.get("count", 1),
            results=d.get("results", []),
            total=d.get("total", 0),
            label=d.get("label"),
            created_at=_parse_dt(d.get("created_at")),
        ))

    for cbt in data.combats:
        old_cbt_id = cbt.get("id", "")
        new_cbt = Combat(
            campaign_id=campaign.id,
            scene_id=id_map.get(cbt.get("scene_id", ""), cbt.get("scene_id")),
            status=cbt.get("status", "active"),
            finished_turns=cbt.get("finished_turns", 0),
            next_seq=cbt.get("next_seq", 0),
            created_at=_parse_dt(cbt.get("created_at")),
        )
        db.add(new_cbt)
        await db.flush()
        id_map[old_cbt_id] = new_cbt.id

    for cc in data.combat_combatants:
        db.add(CombatCombatant(
            combat_id=id_map.get(cc.get("combat_id", ""), cc.get("combat_id")),
            entity_type=cc.get("entity_type", "character"),
            entity_id=id_map.get(cc.get("entity_id", ""), cc.get("entity_id")),
            initiative=cc.get("initiative"),
            roll_seq=cc.get("roll_seq"),
            pending_roll=cc.get("pending_roll", 0),
        ))

    for a in data.asset_rows:
        db.add(Asset(
            campaign_id=campaign.id,
            name=a.get("name", "Importado"),
            file_path=imported_path(a.get("file_path")),
            asset_type=a.get("asset_type", "image"),
            entity_type=a.get("entity_type"),
            entity_id=id_map.get(a.get("entity_id", ""), a.get("entity_id")),
        ))

    await db.commit()
    await db.refresh(campaign)
    return campaign


@campaigns_router.get("/network/ips")
async def network_ips(_auth: AuthSession = Depends(require_dm)):
    """Las IPs de la maquina del DM: para compartir el invite en la LAN.

    El invite se copia con `window.location.origin`: si el DM abrio la app en
    localhost, los jugadores de la mesa no pueden entrar (localhost es la
    maquina de cada uno). Con esta lista el DM ve las URLs que si les sirven
    desde el celular o la laptop de al lado.
    """
    ips: set[str] = set()
    try:
        _host, _aliases, addrlist = socket.gethostbyname_ex(socket.gethostname())
        ips.update(addrlist)
    except (OSError, socket.gaierror):
        pass
    try:
        for info in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET):
            ips.add(info[4][0])
    except (OSError, socket.gaierror):
        pass
    return {"ips": sorted(ip for ip in ips if not ip.startswith("127."))}


@campaigns_router.post("/campaigns/{campaign_id}/invite-code", response_model=CampaignResponse)
async def generate_invite_code(
    campaign_id: str,
    db: AsyncSession = Depends(get_session),
    _auth: AuthSession = Depends(require_dm),

):
    result = await db.execute(
        select(Campaign).where(Campaign.id == campaign_id)
    )
    campaign = result.scalar_one_or_none()
    if not campaign:
        raise HTTPException(status_code=404, detail="Campaign not found")

    campaign.invite_code = secrets.token_urlsafe(8)
    settings = dict(campaign.settings_json or {})
    settings["invite_expires_at"] = (
        datetime.utcnow() + timedelta(hours=INVITE_TTL_HOURS)
    ).isoformat()
    campaign.settings_json = settings
    await db.commit()
    await db.refresh(campaign)
    return campaign


@campaigns_router.delete("/campaigns/{campaign_id}/invite-code", response_model=CampaignResponse)
async def revoke_invite_code(
    campaign_id: str,
    db: AsyncSession = Depends(get_session),
    _auth: AuthSession = Depends(require_dm),
):
    """Revoca el codigo: el link viejo deja de abrir y el fijo se cierra."""
    result = await db.execute(
        select(Campaign).where(Campaign.id == campaign_id)
    )
    campaign = result.scalar_one_or_none()
    if not campaign:
        raise HTTPException(status_code=404, detail="Campaign not found")
    campaign.invite_code = None
    settings = dict(campaign.settings_json or {})
    settings.pop("invite_expires_at", None)
    settings["public_join"] = False
    campaign.settings_json = settings
    await db.commit()
    await db.refresh(campaign)
    return campaign


@campaigns_router.get("/campaigns/invite/{code}/revision")
async def invite_revision(
    code: str,
    db: AsyncSession = Depends(get_session),
):
    campaign = await find_invite_campaign(db, code)
    if not campaign:
        raise HTTPException(status_code=404, detail="Invalid invite code")

    return {"revision": await compute_player_revision(db, campaign.id)}


# ?????? N3: que esta viendo cada jugador ahora ??????????????????????????????????????????????????????????????????
#
# El jugador publica su mascara de percepcion (la que ya usa para pintar la
# niebla) y el DM la consulta: asi el DM ve a un jugador sin luz solo si el
# jugador esta en lo revelado (PLAN-NIEBLA-Y-LUCES.md, N3).
#
# El POST es publico como el resto de las rutas de /invite/{code}: el jugador
# se autentica con el codigo de invitacion, no con un token.


@campaigns_router.post("/campaigns/invite/{code}/reveals")
async def publish_reveal(
    code: str,
    payload: dict = Body(...),
    db: AsyncSession = Depends(get_session),
):
    campaign = await find_invite_campaign(db, code)
    if not campaign:
        raise HTTPException(status_code=404, detail="Invalid invite code")

    player_id = str(payload.get("player_id") or "")
    if not player_id:
        raise HTTPException(status_code=400, detail="player_id required")

    scenes_r = await db.execute(
        select(Scene).where(
            Scene.campaign_id == campaign.id,
            Scene.status == "active",
        )
    )
    scenes = scenes_r.scalars().all()
    scene = scenes[0] if scenes else None
    if not scene:
        # Sin escena activa no hay nada que revelar.
        return {"ok": True}

    existing_r = await db.execute(
        select(SceneReveal).where(
            SceneReveal.scene_id == scene.id,
            SceneReveal.player_id == player_id,
        )
    )
    row = existing_r.scalar_one_or_none()
    if row is None:
        row = SceneReveal(
            campaign_id=campaign.id,
            scene_id=scene.id,
            player_id=player_id,
        )
        db.add(row)

    row.cols = int(payload.get("cols") or 0)
    row.rows = int(payload.get("rows") or 0)
    row.res = float(payload.get("res") or 0.08)
    row.map_width = float(payload.get("map_width") or 0.0)
    row.map_height = float(payload.get("map_height") or 0.0)
    row.bits = str(payload.get("bits") or "")
    await db.commit()
    return {"ok": True}


@campaigns_router.get("/campaigns/{campaign_id}/scenes/{scene_id}/reveals")
async def get_reveals(
    campaign_id: str,
    scene_id: str,
    db: AsyncSession = Depends(get_session),
    _auth: AuthSession = Depends(require_dm),
):
    result = await db.execute(
        select(SceneReveal).where(
            SceneReveal.campaign_id == campaign_id,
            SceneReveal.scene_id == scene_id,
        )
    )
    rows = result.scalars().all()
    return [
        {
            "player_id": r.player_id,
            "cols": r.cols,
            "rows": r.rows,
            "res": r.res,
            "map_width": r.map_width,
            "map_height": r.map_height,
            "bits": r.bits,
            "updated_at": r.updated_at.isoformat() if r.updated_at else None,
        }
        for r in rows
    ]



@campaigns_router.get("/campaigns/invite/{code}")
async def join_by_invite_code(
    code: str,
    pick: str | None = None,
    db: AsyncSession = Depends(get_session),
):
    campaign = await find_invite_campaign(db, code)
    if not campaign:
        raise HTTPException(status_code=404, detail="Invalid invite code")

    scenes_r = await db.execute(
        select(Scene).where(Scene.campaign_id == campaign.id)
    )
    scenes = scenes_r.scalars().all()
    active_scene = next((s for s in scenes if s.status == "active"), scenes[0] if scenes else None)

    characters_r = await db.execute(
        select(Character).where(Character.campaign_id == campaign.id)
    )
    all_chars = characters_r.scalars().all()
    npcs_r = await db.execute(
        select(NPC).where(NPC.campaign_id == campaign.id)
    )
    all_entities = {
        **{c.id: c for c in all_chars},
        **{n.id: n for n in npcs_r.scalars().all()},
    }
    assets_r = await db.execute(select(Asset).where(Asset.campaign_id == campaign.id))
    assets_by_id = {a.id: a for a in assets_r.scalars().all()}

    player_characters = [
        {
            "id": c.id,
            "name": c.name,
            "race": c.race,
            "class_name": c.class_,
            "portrait_path": asset_rel(c.portrait_path) if c.portrait_path else c.portrait_path,
            "model_path": asset_rel(c.model_path) if c.model_path else c.model_path,
            "can_use_vfx": bool(getattr(c, "can_use_vfx", False)),
        }
        for c in all_chars
        if c.type == "player"
    ]

    scene_chars = []
    scene_name = ""
    background_path = None
    lighting = "neutral"
    if active_scene:
        scene_name = active_scene.name
        background_path = asset_rel(active_scene.background_path) if active_scene.background_path else active_scene.background_path
        lighting = active_scene.lighting
        sc_r = await db.execute(
            select(SceneCharacter).where(
                SceneCharacter.scene_id == active_scene.id,
                SceneCharacter.visible == 1,
            )
        )
        for sc in sc_r.scalars().all():
            ent = all_entities.get(sc.entity_id)
            if ent:
                frame = getattr(ent, 'frame', None)
                frame_url = None
                frame_scale = 1.0
                if frame and frame != 'none':
                    frame_cfg = ((getattr(ent, 'visual_config_json', None) or {}).get('frame') or {})
                    if not isinstance(frame_cfg, dict):
                        frame_cfg = {}
                    if frame != 'custom':
                        frame_url = f"/frames/{frame}.{'webp' if frame.isdigit() else 'svg'}"
                    else:
                        asset = assets_by_id.get(frame_cfg.get('assetId'))
                        if asset and (asset.asset_type or 'image') not in ('video', 'model'):
                            rel = (asset.file_path or '').replace('\\', '/')
                            idx = rel.find('data/assets')
                            frame_url = (
                                '/api/static/' + rel[idx + len('data/assets/'):].lstrip('/')
                                if idx != -1
                                else f"/api/static/{campaign.id}/uploads/{os.path.basename(asset.file_path)}"
                            )
                    scale = frame_cfg.get('scale')
                    if isinstance(scale, (int, float)) and not isinstance(scale, bool):
                        frame_scale = float(scale)
                scene_chars.append({
                    "id": sc.id,
                    "entity_id": sc.entity_id,
                    "name": ent.name,
                    "type": "character" if isinstance(ent, Character) else "npc",
                    "x": sc.x,
                    "y": sc.y,
                    "z": sc.z,
                    "rotation": getattr(sc, 'rotation', 0.0),
                    "portrait_path": asset_rel(ent.portrait_path) if ent.portrait_path else ent.portrait_path,
                    "model_path": asset_rel(getattr(ent, 'model_path', None)) if getattr(ent, 'model_path', None) else getattr(ent, 'model_path', None),
                    "frame_url": frame_url,
                    "frame_scale": frame_scale,
                    "move_speed": getattr(sc, 'move_speed', 1.0),
                    "token_scale": getattr(sc, 'token_scale', 1.0),
                    "brightness": getattr(sc, 'brightness', 0.0),
                    "facing_offset": getattr(sc, 'facing_offset', 0.0),
                    "vision_type": sc.vision_type,
                    "vision_range": sc.vision_range,
                    "statuses": json.loads(getattr(sc, 'statuses_json', '[]') or '[]'),
                    "vx": getattr(sc, 'vx', 0.0),
                    "vz": getattr(sc, 'vz', 0.0),
                    "vrot": getattr(sc, 'vrot', 0.0),
                    "last_move_at": getattr(sc, 'last_move_at', 0.0),
                })

    # `pick` = id del personaje que el cliente ya eligió (localStorage). Si es
    # un player character válido se embebe la ficha completa: ahorra un RTT
    # entero en el arranque del POV (snapshot -> GET character -> render).
    picked_character = None
    if pick:
        picked = next(
            (c for c in all_chars if c.id == pick and c.type == "player"), None
        )
        if picked:
            picked_character = await apply_vida_response(db, picked)

    return {
        "campaign_id": campaign.id,
        "campaign_name": campaign.name,
        "picked_character": picked_character,
        "scene_id": active_scene.id if active_scene else None,
        "scene_name": scene_name,
        "background_path": background_path,
        "audio_path": (asset_rel(active_scene.audio_path) if active_scene.audio_path else active_scene.audio_path) if active_scene else None,
        "weather": active_scene.weather if active_scene else None,
        "weather_intensity": getattr(active_scene, 'weather_intensity', 1.0) if active_scene else 1.0,
        "audio": (campaign.settings_json or {}).get("audio"),
        "lighting": lighting,
        "map_scale": getattr(active_scene, 'map_scale', 1.0) if active_scene else 1.0,
        "model_y_offset": getattr(active_scene, 'model_y_offset', 0.0) if active_scene else 0.0,
        "room_skin": getattr(active_scene, 'room_skin', '') if active_scene else '',
        "background_offset_x": getattr(active_scene, 'background_offset_x', 0.0) if active_scene else 0.0,
        "background_offset_z": getattr(active_scene, 'background_offset_z', 0.0) if active_scene else 0.0,
        "grid_size": getattr(active_scene, 'grid_size', 0.0) if active_scene else 0.0,
        "grid_snap": bool(getattr(active_scene, 'grid_snap', 0)) if active_scene else False,
        # Pol??tica de mesa del DM: con esto el jugador recuerda lo explorado
        # (PLAN-VISION-PERCEPCION.md, paso 6).
        "remember_explored": bool(getattr(active_scene, 'remember_explored', 0)) if active_scene else False,
        "characters": _round_geometry(scene_chars),
        "player_characters": player_characters,
        # La geometria pendiente de revision no le llega al jugador: es una
        # propuesta del DM, todavia no aprobada.
        "items": _round_geometry(_approved_items(active_scene)) if active_scene else [],
    }


def _round_geometry(value):
    """Redondea floats a 3 decimales (0.001 unidad) en todo el arbol.

    Invisible en 3D (1 mm a escala de mundo) y recorta el JSON del invite ~8%
    gzipeado: los decimales largos de x/y/z/rotation/velocidades son casi todo
    el peso variable del snapshot. Solo toca floats; strings/ints/bools pasan
    intactos, asi que ids y flags no cambian.
    """
    if isinstance(value, float):
        return round(value, 3)
    if isinstance(value, dict):
        return {k: _round_geometry(v) for k, v in value.items()}
    if isinstance(value, list):
        return [_round_geometry(v) for v in value]
    return value


def _approved_items(scene) -> list:
    """Los items de la escena que ya afectan al juego (los aprobados).

    Un item con `pendingReview` salio de una deteccion y el DM todavia no lo
    aprobo: el jugador no lo ve ni lo choca.
    """
    try:
        items = json.loads(scene.items_json) if scene.items_json else []
    except (TypeError, ValueError):
        return []
    if not isinstance(items, list):
        return []
    return [i for i in items if not (isinstance(i, dict) and i.get("pendingReview") is True)]


@campaigns_router.post("/campaigns/{campaign_id}/locations")
async def create_location(
    campaign_id: str,
    data: dict,
    db: AsyncSession = Depends(get_session),
    _auth: AuthSession = Depends(require_dm),

):
    campaign = (await db.execute(
        select(Campaign).where(Campaign.id == campaign_id)
    )).scalar_one_or_none()
    if not campaign:
        raise HTTPException(status_code=404, detail="Campaign not found")

    loc = Location(
        campaign_id=campaign_id,
        name=data.get("name", ""),
        type=data.get("type", "custom"),
        description=data.get("description", ""),
    )
    db.add(loc)
    await db.commit()
    return {"id": loc.id, "name": loc.name}
