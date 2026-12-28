from fastapi import APIRouter, Depends, HTTPException, UploadFile, File
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
import os
from database import get_session
from models import Character, NPC
from services.assets import remove_asset_file, save_campaign_file_async, versioned_name
from services.vida import apply_npc_vida_response, apply_vida_response
from auth import require_dm

router = APIRouter(tags=["uploads"], dependencies=[Depends(require_dm)])


async def _get_character(db: AsyncSession, campaign_id: str, character_id: str) -> Character:
    result = await db.execute(
        select(Character).where(
            Character.id == character_id,
            Character.campaign_id == campaign_id,
        )
    )
    char = result.scalar_one_or_none()
    if not char:
        raise HTTPException(status_code=404, detail="Character not found")
    return char


async def _get_npc(db: AsyncSession, campaign_id: str, npc_id: str) -> NPC:
    result = await db.execute(
        select(NPC).where(
            NPC.id == npc_id,
            NPC.campaign_id == campaign_id,
        )
    )
    npc = result.scalar_one_or_none()
    if not npc:
        raise HTTPException(status_code=404, detail="NPC not found")
    return npc


# ── Portrait Upload ─────────────────────────────────────────


@router.post("/campaigns/{campaign_id}/characters/{character_id}/portrait")
async def upload_character_portrait(
    campaign_id: str,
    character_id: str,
    file: UploadFile = File(...),
    db: AsyncSession = Depends(get_session),
):
    char = await _get_character(db, campaign_id, character_id)
    ext = os.path.splitext(file.filename or "portrait.png")[1] or ".png"
    remove_asset_file(char.portrait_path)
    char.portrait_path = await save_campaign_file_async(
        campaign_id,
        "characters",
        character_id,
        filename=versioned_name("portrait", ext),
        content=await file.read(),
        optimize=True,
    )
    await db.commit()
    await db.refresh(char)
    return await apply_vida_response(db, char)


@router.post("/campaigns/{campaign_id}/npcs/{npc_id}/portrait")
async def upload_npc_portrait(
    campaign_id: str,
    npc_id: str,
    file: UploadFile = File(...),
    db: AsyncSession = Depends(get_session),
):
    npc = await _get_npc(db, campaign_id, npc_id)
    ext = os.path.splitext(file.filename or "portrait.png")[1] or ".png"
    remove_asset_file(npc.portrait_path)
    npc.portrait_path = await save_campaign_file_async(
        campaign_id,
        "npcs",
        npc_id,
        filename=versioned_name("portrait", ext),
        content=await file.read(),
        optimize=True,
    )
    await db.commit()
    await db.refresh(npc)
    return await apply_npc_vida_response(db, npc)


# ── 3D Model Upload ────────────────────────────────────────


@router.post("/campaigns/{campaign_id}/characters/{character_id}/model")
async def upload_character_model(
    campaign_id: str,
    character_id: str,
    file: UploadFile = File(...),
    db: AsyncSession = Depends(get_session),
):
    char = await _get_character(db, campaign_id, character_id)
    filename = file.filename or "model.glb"
    ext = os.path.splitext(filename)[1] or ".glb"
    remove_asset_file(char.model_path)
    char.model_path = await save_campaign_file_async(
        campaign_id,
        "characters",
        character_id,
        filename=versioned_name("model", ext),
        content=await file.read(),
        optimize=True,
    )
    await db.commit()
    await db.refresh(char)
    return await apply_vida_response(db, char)


@router.post("/campaigns/{campaign_id}/npcs/{npc_id}/model")
async def upload_npc_model(
    campaign_id: str,
    npc_id: str,
    file: UploadFile = File(...),
    db: AsyncSession = Depends(get_session),
):
    npc = await _get_npc(db, campaign_id, npc_id)
    filename = file.filename or "model.glb"
    ext = os.path.splitext(filename)[1] or ".glb"
    remove_asset_file(npc.model_path)
    npc.model_path = await save_campaign_file_async(
        campaign_id,
        "npcs",
        npc_id,
        filename=versioned_name("model", ext),
        content=await file.read(),
        optimize=True,
    )
    await db.commit()
    await db.refresh(npc)
    return await apply_npc_vida_response(db, npc)