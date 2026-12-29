"""Scene note routes — CRUD for per-scene quick notes (bitácora de escena)."""

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select
from database import get_session
from models import Scene, SceneNote
from schemas import SceneNoteCreate, SceneNoteUpdate, SceneNoteResponse
from auth import require_dm, AuthSession

router = APIRouter(tags=["scene-notes"])


async def _get_scene_or_404(db: AsyncSession, campaign_id: str, scene_id: str) -> Scene:
    scene = (await db.execute(
        select(Scene).where(
            Scene.id == scene_id,
            Scene.campaign_id == campaign_id,
        )
    )).scalar_one_or_none()
    if not scene:
        raise HTTPException(status_code=404, detail="Scene not found")
    return scene


async def _get_note_or_404(
    db: AsyncSession, campaign_id: str, scene_id: str, note_id: str
) -> SceneNote:
    await _get_scene_or_404(db, campaign_id, scene_id)
    note = (await db.execute(
        select(SceneNote).where(
            SceneNote.id == note_id,
            SceneNote.scene_id == scene_id,
        )
    )).scalar_one_or_none()
    if not note:
        raise HTTPException(status_code=404, detail="Note not found")
    return note


@router.post(
    "/campaigns/{campaign_id}/scenes/{scene_id}/notes",
    response_model=SceneNoteResponse,
)
async def create_scene_note(
    campaign_id: str,
    scene_id: str,
    data: SceneNoteCreate,
    db: AsyncSession = Depends(get_session),
    _auth: AuthSession = Depends(require_dm),
):
    """Add a new note to the scene."""
    await _get_scene_or_404(db, campaign_id, scene_id)
    text = data.text.strip()
    if not text:
        raise HTTPException(status_code=400, detail="Note text is required")

    note = SceneNote(scene_id=scene_id, text=text[:20_000])
    db.add(note)
    await db.commit()
    await db.refresh(note)
    return note


@router.get(
    "/campaigns/{campaign_id}/scenes/{scene_id}/notes",
    response_model=list[SceneNoteResponse],
)
async def list_scene_notes(
    campaign_id: str,
    scene_id: str,
    db: AsyncSession = Depends(get_session),
):
    """List all notes for a scene, oldest first (chronological journal)."""
    await _get_scene_or_404(db, campaign_id, scene_id)
    notes = await db.execute(
        select(SceneNote)
        .where(SceneNote.scene_id == scene_id)
        .order_by(SceneNote.created_at)
    )
    return notes.scalars().all()


@router.put(
    "/campaigns/{campaign_id}/scenes/{scene_id}/notes/{note_id}",
    response_model=SceneNoteResponse,
)
async def update_scene_note(
    campaign_id: str,
    scene_id: str,
    note_id: str,
    data: SceneNoteUpdate,
    db: AsyncSession = Depends(get_session),
    _auth: AuthSession = Depends(require_dm),
):
    """Update a scene note."""
    note = await _get_note_or_404(db, campaign_id, scene_id, note_id)
    if data.text is not None:
        text = data.text.strip()
        if not text:
            raise HTTPException(status_code=400, detail="Note text is required")
        note.text = text[:20_000]

    await db.commit()
    await db.refresh(note)
    return note


@router.delete(
    "/campaigns/{campaign_id}/scenes/{scene_id}/notes/{note_id}",
)
async def delete_scene_note(
    campaign_id: str,
    scene_id: str,
    note_id: str,
    db: AsyncSession = Depends(get_session),
    _auth: AuthSession = Depends(require_dm),
):
    """Delete a scene note."""
    note = await _get_note_or_404(db, campaign_id, scene_id, note_id)
    await db.delete(note)
    await db.commit()
    return {"deleted": True, "id": note_id}
