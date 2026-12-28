from fastapi import APIRouter, Depends, HTTPException
from fastapi import UploadFile, File
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select
from database import get_session
from models import Player, Map, Asset, Campaign, PlayerFog, Scene, LightRequest
from schemas import PlayerCreate, PlayerUpdate, PlayerResponse, MapCreate, MapResponse, AssetResponse, PlayerFogResponse, PlayerFogUpdate, LightRequestCreate, LightRequestResponse
import os
import uuid
import json as _json

from services.assets import ASSETS_DIR
from auth import require_dm, AuthSession
from routes import ws_manager

router = APIRouter(tags=["players", "maps", "assets", "light-requests"])


# ── Player CRUD ─────────────────────────────────────────────


@router.post("/campaigns/{campaign_id}/players", response_model=PlayerResponse)
async def create_player(
    campaign_id: str,
    data: PlayerCreate,
    db: AsyncSession = Depends(get_session),
    _auth: AuthSession = Depends(require_dm),

):
    result = await db.execute(
        select(Campaign).where(Campaign.id == campaign_id)
    )
    if not result.scalar_one_or_none():
        raise HTTPException(status_code=404, detail="Campaign not found")

    player = Player(
        campaign_id=campaign_id,
        name=data.name,
        character_id=data.character_id,
        role=data.role,
        notes=data.notes,
    )
    db.add(player)
    await db.commit()
    await db.refresh(player)
    return player


@router.get("/campaigns/{campaign_id}/players", response_model=list[PlayerResponse])
async def list_players(
    campaign_id: str,
    db: AsyncSession = Depends(get_session),
):
    result = await db.execute(
        select(Player).where(Player.campaign_id == campaign_id)
    )
    return result.scalars().all()


@router.get("/campaigns/{campaign_id}/players/{player_id}", response_model=PlayerResponse)
async def get_player(
    campaign_id: str,
    player_id: str,
    db: AsyncSession = Depends(get_session),
):
    result = await db.execute(
        select(Player).where(
            Player.id == player_id,
            Player.campaign_id == campaign_id,
        )
    )
    player = result.scalar_one_or_none()
    if not player:
        raise HTTPException(status_code=404, detail="Player not found")
    return player


@router.put("/campaigns/{campaign_id}/players/{player_id}", response_model=PlayerResponse)
async def update_player(
    campaign_id: str,
    player_id: str,
    data: PlayerUpdate,
    db: AsyncSession = Depends(get_session),
    _auth: AuthSession = Depends(require_dm),

):
    result = await db.execute(
        select(Player).where(
            Player.id == player_id,
            Player.campaign_id == campaign_id,
        )
    )
    player = result.scalar_one_or_none()
    if not player:
        raise HTTPException(status_code=404, detail="Player not found")

    updates = data.model_dump(exclude_unset=True)
    for field, value in updates.items():
        setattr(player, field, value)

    await db.commit()
    await db.refresh(player)
    return player


@router.delete("/campaigns/{campaign_id}/players/{player_id}")
async def delete_player(
    campaign_id: str,
    player_id: str,
    db: AsyncSession = Depends(get_session),
    _auth: AuthSession = Depends(require_dm),

):
    result = await db.execute(
        select(Player).where(
            Player.id == player_id,
            Player.campaign_id == campaign_id,
        )
    )
    player = result.scalar_one_or_none()
    if not player:
        raise HTTPException(status_code=404, detail="Player not found")

    await db.delete(player)
    await db.commit()
    return {"status": "deleted", "id": player_id}


# ── Per-player Fog (D9 explored) ────────────────────────────


@router.get("/campaigns/{campaign_id}/players/{player_id}/fog/{scene_id}", response_model=PlayerFogResponse)
async def get_player_fog(
    campaign_id: str,
    player_id: str,
    scene_id: str,
    db: AsyncSession = Depends(get_session),
):
    scene_r = await db.execute(
        select(Scene).where(
            Scene.id == scene_id,
            Scene.campaign_id == campaign_id,
        )
    )
    if not scene_r.scalar_one_or_none():
        raise HTTPException(status_code=404, detail="Scene not found")

    result = await db.execute(
        select(PlayerFog).where(
            PlayerFog.campaign_id == campaign_id,
            PlayerFog.player_id == player_id,
            PlayerFog.scene_id == scene_id,
        )
    )
    row = result.scalar_one_or_none()
    if not row:
        return {"player_id": player_id, "scene_id": scene_id, "regions": []}
    regions = _json.loads(row.regions_json) if row.regions_json else []
    return {"player_id": player_id, "scene_id": scene_id, "regions": regions}


@router.put("/campaigns/{campaign_id}/players/{player_id}/fog/{scene_id}", response_model=PlayerFogResponse)
async def put_player_fog(
    campaign_id: str,
    player_id: str,
    scene_id: str,
    data: PlayerFogUpdate,
    db: AsyncSession = Depends(get_session),
    _auth: AuthSession = Depends(require_dm),

):
    scene_r = await db.execute(
        select(Scene).where(
            Scene.id == scene_id,
            Scene.campaign_id == campaign_id,
        )
    )
    if not scene_r.scalar_one_or_none():
        raise HTTPException(status_code=404, detail="Scene not found")

    result = await db.execute(
        select(PlayerFog).where(
            PlayerFog.campaign_id == campaign_id,
            PlayerFog.player_id == player_id,
            PlayerFog.scene_id == scene_id,
        )
    )
    row = result.scalar_one_or_none()
    if not row:
        row = PlayerFog(
            campaign_id=campaign_id,
            player_id=player_id,
            scene_id=scene_id,
        )
        db.add(row)
    row.regions_json = _json.dumps([r.model_dump() for r in data.regions])
    await db.commit()
    await db.refresh(row)
    return {
        "player_id": player_id,
        "scene_id": scene_id,
        "regions": _json.loads(row.regions_json) if row.regions_json else [],
    }


# ── Light requests (player -> DM) ───────────────────────────

@router.post("/campaigns/{campaign_id}/light-requests", response_model=LightRequestResponse)
async def create_light_request(
    campaign_id: str,
    data: LightRequestCreate,
    db: AsyncSession = Depends(get_session),
):
    scene_r = await db.execute(
        select(Scene).where(
            Scene.id == data.scene_id,
            Scene.campaign_id == campaign_id,
        )
    )
    if not scene_r.scalar_one_or_none():
        raise HTTPException(status_code=404, detail="Scene not found")

    req = LightRequest(
        campaign_id=campaign_id,
        player_id=data.player_id,
        character_name=data.character_name,
        scene_id=data.scene_id,
        token_id=data.token_id,
    )
    db.add(req)
    await db.commit()
    await db.refresh(req)
    # Push en vivo al DM: la peticion de luz llega sin esperar el proximo poll.
    await ws_manager.broadcast(campaign_id, {
        "type": "light_request",
        "request": LightRequestResponse.model_validate(req).model_dump(mode="json"),
    })
    return req


@router.get("/campaigns/{campaign_id}/light-requests", response_model=list[LightRequestResponse])
async def list_light_requests(
    campaign_id: str,
    status_filter: str | None = None,
    db: AsyncSession = Depends(get_session),
):
    query = select(LightRequest).where(LightRequest.campaign_id == campaign_id)
    if status_filter:
        query = query.where(LightRequest.status == status_filter)
    result = await db.execute(query.order_by(LightRequest.created_at.asc()))
    return result.scalars().all()


@router.post("/campaigns/{campaign_id}/light-requests/{request_id}/resolve", response_model=LightRequestResponse)
async def resolve_light_request(
    campaign_id: str,
    request_id: str,
    db: AsyncSession = Depends(get_session),
    _auth: AuthSession = Depends(require_dm),

):
    result = await db.execute(
        select(LightRequest).where(
            LightRequest.id == request_id,
            LightRequest.campaign_id == campaign_id,
        )
    )
    req = result.scalar_one_or_none()
    if not req:
        raise HTTPException(status_code=404, detail="Light request not found")

    req.status = "granted"
    await db.commit()
    await db.refresh(req)
    return req


# ── Map CRUD ────────────────────────────────────────────────


@router.post("/campaigns/{campaign_id}/maps", response_model=MapResponse)
async def create_map(
    campaign_id: str,
    data: MapCreate,
    db: AsyncSession = Depends(get_session),
    _auth: AuthSession = Depends(require_dm),

):
    campaign_r = await db.execute(
        select(Campaign).where(Campaign.id == campaign_id)
    )
    if not campaign_r.scalar_one_or_none():
        raise HTTPException(status_code=404, detail="Campaign not found")

    map_id = str(uuid.uuid4())
    campaign_dir = os.path.join(ASSETS_DIR, campaign_id, "maps", map_id)
    os.makedirs(campaign_dir, exist_ok=True)

    map_record = Map(
        id=map_id,
        campaign_id=campaign_id,
        name=data.name,
        description=data.description,
        file_path="",
        map_type=data.map_type,
    )
    db.add(map_record)
    await db.commit()
    await db.refresh(map_record)
    return map_record


@router.post("/campaigns/{campaign_id}/maps/{map_id}/upload", response_model=MapResponse)
async def upload_map_image(
    campaign_id: str,
    map_id: str,
    file: UploadFile = File(...),
    db: AsyncSession = Depends(get_session),
    _auth: AuthSession = Depends(require_dm),

):
    result = await db.execute(
        select(Map).where(
            Map.id == map_id,
            Map.campaign_id == campaign_id,
        )
    )
    map_record = result.scalar_one_or_none()
    if not map_record:
        raise HTTPException(status_code=404, detail="Map not found")

    from services.assets import remove_asset_file, save_campaign_file_async, versioned_name

    ext = os.path.splitext(file.filename or "map.png")[1] or ".png"
    remove_asset_file(map_record.file_path)
    file_path = await save_campaign_file_async(
        campaign_id, "maps", map_id,
        filename=versioned_name("map", ext), content=await file.read(), optimize=True,
    )
    map_record.file_path = file_path
    await db.commit()
    await db.refresh(map_record)
    return map_record


@router.get("/campaigns/{campaign_id}/maps", response_model=list[MapResponse])
async def list_maps(
    campaign_id: str,
    db: AsyncSession = Depends(get_session),
):
    result = await db.execute(
        select(Map).where(Map.campaign_id == campaign_id)
    )
    return result.scalars().all()


@router.delete("/campaigns/{campaign_id}/maps/{map_id}")
async def delete_map(
    campaign_id: str,
    map_id: str,
    db: AsyncSession = Depends(get_session),
    _auth: AuthSession = Depends(require_dm),

):
    result = await db.execute(
        select(Map).where(
            Map.id == map_id,
            Map.campaign_id == campaign_id,
        )
    )
    map_record = result.scalar_one_or_none()
    if not map_record:
        raise HTTPException(status_code=404, detail="Map not found")

    if map_record.file_path and os.path.exists(map_record.file_path):
        os.remove(map_record.file_path)

    await db.delete(map_record)
    await db.commit()
    return {"status": "deleted", "id": map_id}


# ── Asset Upload ────────────────────────────────────────────


@router.post("/campaigns/{campaign_id}/assets/upload", response_model=AssetResponse)
async def upload_asset(
    campaign_id: str,
    file: UploadFile = File(...),
    name: str = "",
    asset_type: str = "image",
    entity_type: str | None = None,
    entity_id: str | None = None,
    db: AsyncSession = Depends(get_session),
    _auth: AuthSession = Depends(require_dm),

):
    campaign_r = await db.execute(
        select(Campaign).where(Campaign.id == campaign_id)
    )
    if not campaign_r.scalar_one_or_none():
        raise HTTPException(status_code=404, detail="Campaign not found")

    from services.assets import save_campaign_file_async

    asset_id = str(uuid.uuid4())
    raw_name = file.filename or "asset"
    ext = os.path.splitext(raw_name)[1] or ".png"
    content = await file.read()
    file_path = await save_campaign_file_async(
        campaign_id, "assets", filename=f"{asset_id}{ext}", content=content, optimize=True,
    )
    final_name = os.path.basename(file_path)
    final_ext = os.path.splitext(final_name)[1].lower()
    display_name = os.path.splitext(name or raw_name)[0] + final_ext
    if final_ext in {".png", ".jpg", ".jpeg", ".webp", ".gif"}:
        resolved_type = "image"
    elif final_ext in {".glb", ".gltf", ".fbx"}:
        resolved_type = "model"
    elif final_ext in {".mp4", ".webm"}:
        resolved_type = "video"
    else:
        resolved_type = asset_type

    asset = Asset(
        id=asset_id,
        campaign_id=campaign_id,
        name=display_name,
        file_path=file_path,
        asset_type=resolved_type,
        entity_type=entity_type,
        entity_id=entity_id,
    )
    db.add(asset)
    await db.commit()
    await db.refresh(asset)
    return asset


@router.get("/campaigns/{campaign_id}/assets", response_model=list[AssetResponse])
async def list_assets(
    campaign_id: str,
    db: AsyncSession = Depends(get_session),
):
    result = await db.execute(
        select(Asset).where(Asset.campaign_id == campaign_id)
    )
    return result.scalars().all()


@router.delete("/campaigns/{campaign_id}/assets/{asset_id}")
async def delete_asset(
    campaign_id: str,
    asset_id: str,
    db: AsyncSession = Depends(get_session),
    _auth: AuthSession = Depends(require_dm),

):
    result = await db.execute(
        select(Asset).where(
            Asset.id == asset_id,
            Asset.campaign_id == campaign_id,
        )
    )
    asset = result.scalar_one_or_none()
    if not asset:
        raise HTTPException(status_code=404, detail="Asset not found")

    if asset.file_path and os.path.exists(asset.file_path):
        os.remove(asset.file_path)

    await db.delete(asset)
    await db.commit()
    return {"status": "deleted", "id": asset_id}
