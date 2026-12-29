"""Session log entry routes — CRUD for session journal entries."""

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select
from database import get_session
from models import Session, SessionLogEntry
from schemas import SessionLogEntryCreate, SessionLogEntryUpdate, SessionLogEntryResponse
from auth import require_dm, AuthSession

router = APIRouter(tags=["session-log"])


@router.post(
    "/campaigns/{campaign_id}/sessions/{session_id}/log",
    response_model=SessionLogEntryResponse,
)
async def create_log_entry(
    campaign_id: str,
    session_id: str,
    data: SessionLogEntryCreate,
    db: AsyncSession = Depends(get_session),
    _auth: AuthSession = Depends(require_dm),
):
    """Add a new entry to the session log."""
    result = await db.execute(
        select(Session).where(
            Session.id == session_id,
            Session.campaign_id == campaign_id,
        )
    )
    sess = result.scalar_one_or_none()
    if not sess:
        raise HTTPException(status_code=404, detail="Session not found")

    entry = SessionLogEntry(
        session_id=session_id,
        text=data.text,
        category=data.category,
        importance=data.importance,
    )
    db.add(entry)
    await db.commit()
    await db.refresh(entry)
    return entry


@router.get(
    "/campaigns/{campaign_id}/sessions/{session_id}/log",
    response_model=list[SessionLogEntryResponse],
)
async def list_log_entries(
    campaign_id: str,
    session_id: str,
    db: AsyncSession = Depends(get_session),
):
    """List all log entries for a session."""
    result = await db.execute(
        select(Session).where(
            Session.id == session_id,
            Session.campaign_id == campaign_id,
        )
    )
    sess = result.scalar_one_or_none()
    if not sess:
        raise HTTPException(status_code=404, detail="Session not found")

    entries = await db.execute(
        select(SessionLogEntry)
        .where(SessionLogEntry.session_id == session_id)
        .order_by(SessionLogEntry.created_at)
    )
    return entries.scalars().all()


@router.get(
    "/campaigns/{campaign_id}/sessions/{session_id}/log/{entry_id}",
    response_model=SessionLogEntryResponse,
)
async def get_log_entry(
    campaign_id: str,
    session_id: str,
    entry_id: str,
    db: AsyncSession = Depends(get_session),
):
    """Get a single log entry."""
    result = await db.execute(
        select(SessionLogEntry).where(
            SessionLogEntry.id == entry_id,
            SessionLogEntry.session_id == session_id,
        )
    )
    entry = result.scalar_one_or_none()
    if not entry:
        raise HTTPException(status_code=404, detail="Log entry not found")

    # Verify session belongs to campaign
    sess_result = await db.execute(
        select(Session).where(
            Session.id == session_id,
            Session.campaign_id == campaign_id,
        )
    )
    if not sess_result.scalar_one_or_none():
        raise HTTPException(status_code=404, detail="Session not found")

    return entry


@router.put(
    "/campaigns/{campaign_id}/sessions/{session_id}/log/{entry_id}",
    response_model=SessionLogEntryResponse,
)
async def update_log_entry(
    campaign_id: str,
    session_id: str,
    entry_id: str,
    data: SessionLogEntryUpdate,
    db: AsyncSession = Depends(get_session),
    _auth: AuthSession = Depends(require_dm),
):
    """Update a log entry."""
    result = await db.execute(
        select(SessionLogEntry).where(
            SessionLogEntry.id == entry_id,
            SessionLogEntry.session_id == session_id,
        )
    )
    entry = result.scalar_one_or_none()
    if not entry:
        raise HTTPException(status_code=404, detail="Log entry not found")

    # Verify session belongs to campaign
    sess_result = await db.execute(
        select(Session).where(
            Session.id == session_id,
            Session.campaign_id == campaign_id,
        )
    )
    if not sess_result.scalar_one_or_none():
        raise HTTPException(status_code=404, detail="Session not found")

    updates = data.model_dump(exclude_unset=True)
    for field, value in updates.items():
        setattr(entry, field, value)

    await db.commit()
    await db.refresh(entry)
    return entry


@router.delete(
    "/campaigns/{campaign_id}/sessions/{session_id}/log/{entry_id}",
)
async def delete_log_entry(
    campaign_id: str,
    session_id: str,
    entry_id: str,
    db: AsyncSession = Depends(get_session),
    _auth: AuthSession = Depends(require_dm),
):
    """Delete a log entry."""
    result = await db.execute(
        select(SessionLogEntry).where(
            SessionLogEntry.id == entry_id,
            SessionLogEntry.session_id == session_id,
        )
    )
    entry = result.scalar_one_or_none()
    if not entry:
        raise HTTPException(status_code=404, detail="Log entry not found")

    # Verify session belongs to campaign
    sess_result = await db.execute(
        select(Session).where(
            Session.id == session_id,
            Session.campaign_id == campaign_id,
        )
    )
    if not sess_result.scalar_one_or_none():
        raise HTTPException(status_code=404, detail="Session not found")

    await db.delete(entry)
    await db.commit()
    return {"deleted": True, "id": entry_id}
