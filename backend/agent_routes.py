"""Agent routes — API endpoints for AI agents."""

from __future__ import annotations

import sys
import json
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent.parent))

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from pydantic import BaseModel
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select

from database import get_session
from models import Campaign, Session, Character, NPC, Location, Event, Quest, Scene, DMNotebook, Handout, WikiPage
from core.agents.session_processor import SessionProcessor
from core.agents.lore_agent import LoreAgent
from core.agents.narrator import NarratorAgent
from core.agents.recap import RecapAgent
from core.agents.ingestion import IngestionAgent
from core.agents.scene_agent import SceneAgent
from core.agents.world_state import WorldStateAgent
from core.agents.provider import get_provider_for_agent
from core.agents.context_manager import character_for_prompt
from core.agents.proposals import propose_session_events
from core.agents.pending import build_pending_digest
from core.world.engine import WorldStateEngine
from auth import require_dm, AuthSession
from services.budget import campaign_budget

router = APIRouter(tags=["agents"])


class SessionProcessRequest(BaseModel):
    session_id: str


class LoreQueryRequest(BaseModel):
    question: str
    # El hilo de la conversacion (preguntas y respuestas previas). El DM lo
    # mantiene en el panel; el backend lo arma como dato del contexto.
    history: list[dict[str, str]] = []


class LocalSearchRequest(BaseModel):
    query: str
    limit: int = 8
    include_non_canon: bool = False
    setting_preset: str | None = None
    use_neural: bool = True


class WikiPageCreateRequest(BaseModel):
    title: str
    content: str = ""
    category: str = "lore"
    setting_preset: str = "generic"
    source_name: str = "manual"
    status: str = "REFERENCE"


class NarrateRequest(BaseModel):
    scene_description: str = ""
    current_action: str = ""
    characters_present: list[str] | None = None
    mood_hint: str = ""


class RecapRequest(BaseModel):
    session_id: str
    previous_recap: str = ""


class IngestRequest(BaseModel):
    """Texto externo a normalizar. `filename` lo usa para deducir el titulo."""
    text: str = ""
    source: str = "dm-notes"
    title: str = ""
    filename: str = ""


class WorldStateRequest(BaseModel):
    question: str


class SceneRequest(BaseModel):
    scene_description: str = ""
    mood: str = ""
    # Si viene, el backend arma el contexto con la escena real de la campana
    # (nombre + descripcion + notas del DM). El texto libre del body queda
    # como pedido extra, no como reemplazo.
    scene_id: str = ""


@router.post("/campaigns/{campaign_id}/agents/process-session")
async def process_session(
    campaign_id: str,
    body: SessionProcessRequest,
    db: AsyncSession = Depends(get_session),
    _auth: AuthSession = Depends(require_dm),
    _budget: None = Depends(campaign_budget),
):
    """Process session notes into structured data."""
    campaign = (await db.execute(
        select(Campaign).where(Campaign.id == campaign_id)
    )).scalar_one_or_none()
    if not campaign:
        raise HTTPException(status_code=404, detail="Campaign not found")

    session = (await db.execute(
        select(Session).where(
            Session.id == body.session_id,
            Session.campaign_id == campaign_id,
        )
    )).scalar_one_or_none()
    if not session:
        raise HTTPException(status_code=404, detail="Session not found")

    provider = get_provider_for_agent("session-processor")
    agent = SessionProcessor(provider)

    # El flujo del producto (docs/AGENTS.md §104) es Ingestion -> Session
    # Processor: las notas crudas se normalizan y segmentan antes de que el
    # modelo las vea. La ingestion no juzga el canon, solo limpia.
    raw_notes = session.raw_notes or session.summary or ""
    ingestion = IngestionAgent(provider)
    ingested = await ingestion.run(text=raw_notes, source="session-notes")
    ingestion_data = None
    if ingested.status == "success" and ingested.data:
        raw_notes = ingested.data.body
        ingestion_data = {
            "chars": ingested.data.chars,
            "segments": ingested.data.segments,
            "body": ingested.data.body,
        }

    result = await agent.run(
        raw_notes=raw_notes,
        campaign_context=campaign.description or "",
    )

    # La IA no escribe al canon: propone eventos PROPOSED y el DM los aprueba
    # (el mismo camino que /narrative/parse y que usa el orquestador). Antes
    # esto solo devolvia JSON y el DM tenia que copiar los eventos a mano.
    proposals, warnings = await propose_session_events(
        db, campaign_id, session.id, result.data.events if result.data else []
    )
    proposed = [
        {
            "event_id": p.event_id,
            "type": p.type,
            "description": p.description,
            "actor_id": p.actor_id,
            "target_id": p.target_id,
            "location_id": p.location_id,
            "confidence": p.confidence,
            "unresolved_actors": p.unresolved_actors,
            "unresolved_targets": p.unresolved_targets,
        }
        for p in proposals
    ]

    return {
        "agent_id": result.agent_id,
        "status": result.status,
        "data": {
            "summary": result.data.summary if result.data else "",
            "events": result.data.events if result.data else [],
            "entities": result.data.entities if result.data else {},
            "thread_hooks": result.data.thread_hooks if result.data else [],
            "character_changes": result.data.character_changes if result.data else [],
        } if result.data else None,
        # Los eventos propuestos quedan en la DB con status PROPOSED: el DM los
        # revisa y aprueba (PUT /events/{id}).
        "proposed_events": proposed,
        "warnings": warnings,
        # Como quedaron normalizadas las notas antes de procesarlas.
        "ingestion": ingestion_data,
        "error": result.error,
    }


@router.post("/campaigns/{campaign_id}/agents/lore")
async def query_lore(
    campaign_id: str,
    body: LoreQueryRequest,
    db: AsyncSession = Depends(get_session),
    _auth: AuthSession = Depends(require_dm),
    _budget: None = Depends(campaign_budget),
):
    """Query campaign lore."""
    campaign = (await db.execute(
        select(Campaign).where(Campaign.id == campaign_id)
    )).scalar_one_or_none()
    if not campaign:
        raise HTTPException(status_code=404, detail="Campaign not found")

    chars = (await db.execute(
        select(Character).where(Character.campaign_id == campaign_id)
    )).scalars().all()

    npcs = (await db.execute(
        select(NPC).where(NPC.campaign_id == campaign_id)
    )).scalars().all()

    locs = (await db.execute(
        select(Location).where(Location.campaign_id == campaign_id)
    )).scalars().all()

    events = (await db.execute(
        select(Event).where(
            Event.campaign_id == campaign_id,
            Event.status.in_(["CANON", "APPROVED"]),
        ).order_by(Event.id.desc()).limit(20)
    )).scalars().all()

    # Cuadernos del DM que el DM marco como contexto para la IA (opt-in,
    # default OFF). Contenido recortado por cuaderno: el presupuesto total lo
    # maneja build_context, esto evita que una nota gigante se coma todo.
    notebooks = (await db.execute(
        select(DMNotebook).where(
            DMNotebook.campaign_id == campaign_id,
            DMNotebook.ai_context == 1,
        ).order_by(DMNotebook.pinned.desc(), DMNotebook.updated_at.desc()).limit(10)
    )).scalars().all()

    # Handouts que el DM ya muestra a los jugadores: contenido publico para
    # la mesa, asi que no hay fuga nueva al agente del DM.
    handouts = (await db.execute(
        select(Handout).where(
            Handout.campaign_id == campaign_id,
            Handout.visible_to_players == 1,
        ).order_by(Handout.updated_at.desc()).limit(10)
    )).scalars().all()

    loc_name = {l.id: l.name for l in locs}

    provider = get_provider_for_agent("lore")
    agent = LoreAgent(provider)

    # El estado vivo: determinista (lo arma el World State, no el modelo) y
    # barato, asi que se calcula cuando el DM pregunta.
    from core.agents.campaign_state import build_live_state

    live_state = await build_live_state(db, campaign_id)

    from core.agents.tools import ToolContext

    result = await agent.run(
        question=body.question,
        history=body.history,
        live_state=live_state,
        # El perimetro de las tools: la campana y nada mas.
        tool_context=ToolContext(campaign_id=campaign_id, db=db),
        campaign_context=f"{campaign.name}: {campaign.description or ''}",
        # Lista blanca: del personaje solo el nombre y la descripcion de la
        # ficha. Las notas del jugador (`player_notes`) no llegan al prompt
        # del DM (son texto libre del jugador, no lore).
        characters=[
            {**character_for_prompt(c), "location": loc_name.get(c.current_location_id or "", "")}
            for c in chars
        ],
        npcs=[
            {**character_for_prompt(n), "location": loc_name.get(n.current_location_id or "", "")}
            for n in npcs
        ],
        locations=[{"name": l.name, "description": l.description} for l in locs],
        notebooks=[
            {"title": n.title, "content": (n.content or "")[:1500]}
            for n in notebooks
        ],
        handouts=[
            {"title": h.title, "content": (h.content or "")[:1500]}
            for h in handouts
        ],
        events=[{"type": e.type, "description": e.description, "status": e.status} for e in events],
    )

    return {
        "agent_id": result.agent_id,
        "status": result.status,
        "data": {
            "answer": result.data.answer if result.data else "",
            "entities_mentioned": result.data.entities_mentioned if result.data else [],
            "confidence": result.data.confidence if result.data else 0,
            "related_topics": result.data.related_topics if result.data else [],
            "source_hint": result.data.source_hint if result.data else "",
            # Que vio la IA: el DM necesita poder verificar (o desconfiar) de
            # la respuesta. Sin esto el advisor es una caja negra.
            "context": result.data.context if result.data else "",
            # Otras lecturas validas del mismo canon (vacio si hay una sola).
            "alternative_readings": result.data.alternative_readings if result.data else [],
            # Como esta la campana ahora mismo (lo que vio la IA del estado).
            "live_state": live_state,
        } if result.data else None,
        "error": result.error,
    }


@router.post("/campaigns/{campaign_id}/agents/narrate")
async def narrate(
    campaign_id: str,
    body: NarrateRequest,
    db: AsyncSession = Depends(get_session),
    _auth: AuthSession = Depends(require_dm),
    _budget: None = Depends(campaign_budget),
):
    """Generate atmospheric narration for a scene."""
    campaign = (await db.execute(
        select(Campaign).where(Campaign.id == campaign_id)
    )).scalar_one_or_none()
    if not campaign:
        raise HTTPException(status_code=404, detail="Campaign not found")

    provider = get_provider_for_agent("narrator")
    agent = NarratorAgent(provider)

    result = await agent.run(
        scene_description=body.scene_description,
        current_action=body.current_action,
        characters_present=body.characters_present,
        mood_hint=body.mood_hint,
    )

    return {
        "agent_id": result.agent_id,
        "status": result.status,
        "data": {
            "narration": result.data.narration if result.data else "",
            "mood": result.data.mood if result.data else "",
            "environmental_cues": result.data.environmental_cues if result.data else [],
            "suggested_effects": result.data.suggested_effects if result.data else [],
        } if result.data else None,
        "error": result.error,
    }


@router.post("/campaigns/{campaign_id}/agents/recap")
async def recap_session(
    campaign_id: str,
    body: RecapRequest,
    db: AsyncSession = Depends(get_session),
    _auth: AuthSession = Depends(require_dm),
    _budget: None = Depends(campaign_budget),
):
    """Generate a session recap.

    El recap se guarda en la sesion: antes vivia solo en el navegador y se
    perdia al recargar. Si el body no trae `previous_recap`, se usa el recap
    guardado de la sesion ANTERIOR (la continuidad que el agente necesita).
    """
    campaign = (await db.execute(
        select(Campaign).where(Campaign.id == campaign_id)
    )).scalar_one_or_none()
    if not campaign:
        raise HTTPException(status_code=404, detail="Campaign not found")

    session = (await db.execute(
        select(Session).where(
            Session.id == body.session_id,
            Session.campaign_id == campaign_id,
        )
    )).scalar_one_or_none()
    if not session:
        raise HTTPException(status_code=404, detail="Session not found")

    previous_recap = body.previous_recap
    if not previous_recap:
        prev = (await db.execute(
            select(Session).where(
                Session.campaign_id == campaign_id,
                Session.number < session.number,
            ).order_by(Session.number.desc())
        )).scalars().first()
        prev_data = prev.ai_recap if prev else None
        if prev_data:
            previous_recap = prev_data.get("recap", "")

    provider = get_provider_for_agent("recap")
    agent = RecapAgent(provider)

    result = await agent.run(
        session_notes=session.raw_notes or "",
        session_summary=session.summary or "",
        previous_recap=previous_recap,
        campaign_context=campaign.description or "",
    )

    recap_data = None
    if result.data and result.data.recap:
        recap_data = {
            "recap": result.data.recap,
            "highlights": result.data.highlights,
            "cliffhanger": result.data.cliffhanger,
            "next_session_hook": result.data.next_session_hook,
        }
        session.ai_recap_json = json.dumps(recap_data, ensure_ascii=False)
        await db.commit()

    return {
        "agent_id": result.agent_id,
        "status": result.status,
        "data": recap_data,
        "error": result.error,
    }


@router.post("/campaigns/{campaign_id}/agents/ingest")
async def ingest_notes(
    campaign_id: str,
    body: IngestRequest,
    db: AsyncSession = Depends(get_session),
    _auth: AuthSession = Depends(require_dm),
    _budget: None = Depends(campaign_budget),
):
    """Normaliza texto externo (notas del DM, documentos) en una sesion cruda.

    El agente de ingestion NO juzga el canon: solo limpia y segmenta. El
    Session Processor y el DM son los que deciden despues.
    """
    campaign = (await db.execute(
        select(Campaign).where(Campaign.id == campaign_id)
    )).scalar_one_or_none()
    if not campaign:
        raise HTTPException(status_code=404, detail="Campaign not found")

    agent = IngestionAgent(get_provider_for_agent("ingestion"))
    result = await agent.run(
        text=body.text,
        source=body.source,
        title=body.title,
        filename=body.filename,
    )

    return {
        "agent_id": result.agent_id,
        "status": result.status,
        "data": result.data.to_dict() if result.data else None,
        "error": result.error,
    }


@router.post("/campaigns/{campaign_id}/agents/world-state")
async def query_world_state(
    campaign_id: str,
    body: WorldStateRequest,
    db: AsyncSession = Depends(get_session),
    _auth: AuthSession = Depends(require_dm),
    _budget: None = Depends(campaign_budget),
):
    """Responde con el estado ACTUAL de la campana (posiciones, misiones, NPCs).

    El estado sale del World State Engine (los eventos aprobados). El agente
    solo puede usar el estado que se le pasa: nunca inventa entidades.
    """
    campaign = (await db.execute(
        select(Campaign).where(Campaign.id == campaign_id)
    )).scalar_one_or_none()
    if not campaign:
        raise HTTPException(status_code=404, detail="Campaign not found")

    state = await WorldStateEngine(db).compute(campaign_id)

    def location_name(entity) -> str:
        loc = state.locations.get(entity.current_location_id or "")
        return loc.name if loc else "unknown"

    quests = (await db.execute(
        select(Quest).where(Quest.campaign_id == campaign_id)
    )).scalars().all()

    characters = [
        {"name": c.name, "location": location_name(c)}
        for c in state.characters.values()
    ]
    npcs = [
        {"name": n.name, "location": location_name(n)}
        for n in state.npcs.values()
    ]
    locations = [{"name": l.name, "description": l.status} for l in state.locations.values()]
    quest_list = [{"title": q.title, "status": q.status} for q in quests]

    agent = WorldStateAgent(get_provider_for_agent("world-state"))
    result = await agent.run(
        question=body.question,
        characters=characters,
        npcs=npcs,
        locations=locations,
        quests=quest_list,
    )

    return {
        "agent_id": result.agent_id,
        "status": result.status,
        "data": {
            "answer": result.data.answer if result.data else "",
            "positions": result.data.positions if result.data else [],
            "active_quests": result.data.active_quests if result.data else [],
            "confidence": result.data.confidence if result.data else 0,
        } if result.data else None,
        # El estado sobre el que respondio: para que el DM vea de donde salio
        # la respuesta y no la tome por un dato inventado.
        "state": {
            "characters": characters,
            "npcs": npcs,
            "locations": locations,
            "quests": quest_list,
        },
        "error": result.error,
    }


@router.post("/campaigns/{campaign_id}/agents/scene")
async def design_scene(
    campaign_id: str,
    body: SceneRequest,
    db: AsyncSession = Depends(get_session),
    _auth: AuthSession = Depends(require_dm),
    _budget: None = Depends(campaign_budget),
):
    """Propone la configuracion visual de una escena a partir de su descripcion.

    No escribe nada: devuelve environment, lighting, atmosphere, structures y
    mood para que el DM lo use o lo descarte.
    """
    campaign = (await db.execute(
        select(Campaign).where(Campaign.id == campaign_id)
    )).scalar_one_or_none()
    if not campaign:
        raise HTTPException(status_code=404, detail="Campaign not found")

    scene_ctx = ""
    if body.scene_id:
        scene = (await db.execute(
            select(Scene).where(
                Scene.id == body.scene_id,
                Scene.campaign_id == campaign_id,
            )
        )).scalar_one_or_none()
        if not scene:
            raise HTTPException(status_code=404, detail="Scene not found")
        parts = [f"Escena: {scene.name}"]
        if scene.description:
            parts.append(scene.description)
        if scene.notes:
            parts.append(f"Notas del DM: {scene.notes}")
        scene_ctx = "\n".join(parts)

    if scene_ctx and body.scene_description.strip():
        scene_description = f"{scene_ctx}\n\nPedido del DM: {body.scene_description}"
    else:
        scene_description = body.scene_description or scene_ctx

    agent = SceneAgent(get_provider_for_agent("scene"))
    result = await agent.run(
        scene_description=scene_description,
        mood=body.mood,
    )

    return {
        "agent_id": result.agent_id,
        "status": result.status,
        "data": {
            "environment": result.data.environment if result.data else "",
            "lighting": result.data.lighting if result.data else "",
            "atmosphere": result.data.atmosphere if result.data else {},
            "structures": result.data.structures if result.data else [],
            "mood": result.data.mood if result.data else "",
        } if result.data else None,
        "error": result.error,
    }


@router.get("/campaigns/{campaign_id}/agents/digest")
async def agents_digest(
    campaign_id: str,
    db: AsyncSession = Depends(get_session),
    _auth: AuthSession = Depends(require_dm),
):
    """Lo que espera la decision del DM: propuestas de evento y canon en revision.

    **Determinista**: lo cuenta el codigo, no el modelo. Por eso NO lleva
    `campaign_budget` (el presupuesto protege la API key: aqui no hay llamada
    al proveedor, asi que no hay nada que proteger).

    Es el "push" del advisor: el DM se entera de que algo cambio sin que
    nadie llame al modelo.
    """
    return await build_pending_digest(db, campaign_id)


@router.post("/campaigns/{campaign_id}/agents/search")
async def local_search(
    campaign_id: str,
    body: LocalSearchRequest,
    db: AsyncSession = Depends(get_session),
    _auth: AuthSession = Depends(require_dm),
):
    """Busqueda RAG local (SQLite FTS5 + BM25 + enlaces entre entidades).

    **100% determinista, sin API key y sin gasto**: no lleva `campaign_budget`.
    Respeta los mismos invariantes de canon/seguridad (`player_notes` nunca se
    indexa; eventos `PROPOSED`/`REJECTED` quedan afuera salvo opt-in).
    """
    campaign = (await db.execute(
        select(Campaign).where(Campaign.id == campaign_id)
    )).scalar_one_or_none()
    if not campaign:
        raise HTTPException(status_code=404, detail="Campaign not found")

    from core.agents.retrieval import search_campaign

    preset = body.setting_preset
    if not preset and isinstance(campaign.settings_json, dict):
        preset = campaign.settings_json.get("setting_preset")

    result = await search_campaign(
        db,
        campaign_id,
        body.query,
        limit=body.limit,
        include_non_canon=body.include_non_canon,
        setting_preset=preset,
        use_neural=body.use_neural,
    )
    return {
        "agent_id": "local-search",
        "status": "success",
        "data": result.to_dict(),
        "error": None,
    }


@router.get("/campaigns/{campaign_id}/agents/search/capabilities")
async def local_search_capabilities(
    campaign_id: str,
    db: AsyncSession = Depends(get_session),
    _auth: AuthSession = Depends(require_dm),
):
    """Report which local RAG accelerators are installed in this backend."""
    campaign = (await db.execute(
        select(Campaign).where(Campaign.id == campaign_id)
    )).scalar_one_or_none()
    if not campaign:
        raise HTTPException(status_code=404, detail="Campaign not found")

    from core.agents.retrieval_semantic import rag_capabilities

    return rag_capabilities()


def _serialize_wiki_page(page: WikiPage) -> dict:
    return {
        "id": page.id,
        "campaign_id": page.campaign_id,
        "title": page.title,
        "slug": page.slug,
        "category": page.category,
        "setting_preset": page.setting_preset,
        "content": page.content,
        "source_name": page.source_name,
        "status": page.status,
        "created_at": page.created_at.isoformat() if page.created_at else None,
        "updated_at": page.updated_at.isoformat() if page.updated_at else None,
    }


def _convert_uploaded_to_markdown(filename: str, raw: bytes) -> str:
    """Convert uploaded doc to Markdown using MarkItDown when available."""
    import tempfile

    ext = Path(filename).suffix.lower() or ".txt"
    if ext in (".md", ".markdown", ".txt", ".csv", ".json"):
        return raw.decode("utf-8", errors="replace").strip()

    try:
        from markitdown import MarkItDown

        with tempfile.NamedTemporaryFile(suffix=ext, delete=False) as tmp:
            tmp.write(raw)
            tmp_path = Path(tmp.name)
        try:
            md = MarkItDown()
            converted = md.convert(str(tmp_path))
            text = (getattr(converted, "text_content", "") or "").strip()
            if text:
                return text
        finally:
            tmp_path.unlink(missing_ok=True)
    except Exception:  # noqa: BLE001
        pass

    return raw.decode("utf-8", errors="replace").strip()


@router.get("/campaigns/{campaign_id}/wiki")
async def list_wiki_pages(
    campaign_id: str,
    db: AsyncSession = Depends(get_session),
    _auth: AuthSession = Depends(require_dm),
):
    rows = (await db.execute(
        select(WikiPage)
        .where(WikiPage.campaign_id == campaign_id)
        .order_by(WikiPage.updated_at.desc())
    )).scalars().all()
    return [_serialize_wiki_page(r) for r in rows]


@router.post("/campaigns/{campaign_id}/wiki")
async def create_wiki_page(
    campaign_id: str,
    body: WikiPageCreateRequest,
    db: AsyncSession = Depends(get_session),
    _auth: AuthSession = Depends(require_dm),
):
    campaign = (await db.execute(
        select(Campaign).where(Campaign.id == campaign_id)
    )).scalar_one_or_none()
    if not campaign:
        raise HTTPException(status_code=404, detail="Campaign not found")
    title = body.title.strip()
    if not title:
        raise HTTPException(status_code=400, detail="Title is required")

    safe_status = body.status.upper() if body.status.upper() in ("REFERENCE", "CANON_REF") else "REFERENCE"
    slug = "".join(ch.lower() if ch.isalnum() else "-" for ch in title).strip("-")
    page = WikiPage(
        campaign_id=campaign_id,
        title=title[:200],
        slug=slug[:120],
        category=body.category.strip()[:60] or "lore",
        setting_preset=body.setting_preset.strip()[:40] or "generic",
        content=body.content[:200_000],
        source_name=body.source_name.strip()[:200] or "manual",
        status=safe_status,
    )
    db.add(page)
    await db.commit()
    await db.refresh(page)
    return _serialize_wiki_page(page)


@router.post("/campaigns/{campaign_id}/wiki/import")
async def import_wiki_file(
    campaign_id: str,
    file: UploadFile = File(...),
    category: str = Form("lore"),
    setting_preset: str = Form("generic"),
    db: AsyncSession = Depends(get_session),
    _auth: AuthSession = Depends(require_dm),
):
    """Import a Markdown, TXT, HTML, DOCX, or PDF file as a REFERENCE WikiPage."""
    campaign = (await db.execute(
        select(Campaign).where(Campaign.id == campaign_id)
    )).scalar_one_or_none()
    if not campaign:
        raise HTTPException(status_code=404, detail="Campaign not found")

    filename = Path(file.filename or "wiki.md").name
    raw = await file.read(10 * 1024 * 1024 + 1)
    if len(raw) > 10 * 1024 * 1024:
        raise HTTPException(status_code=413, detail="Archivo demasiado grande (máximo 10 MB)")
    if not raw:
        raise HTTPException(status_code=400, detail="El archivo está vacío")

    content = _convert_uploaded_to_markdown(filename, raw)
    if not content:
        raise HTTPException(status_code=400, detail="No se pudo extraer texto del archivo")

    title = Path(filename).stem.replace("_", " ").replace("-", " ").strip() or "Página Wiki"
    slug = "".join(ch.lower() if ch.isalnum() else "-" for ch in title).strip("-")
    page = WikiPage(
        campaign_id=campaign_id,
        title=title[:200],
        slug=slug[:120],
        category=category.strip()[:60] or "lore",
        setting_preset=setting_preset.strip()[:40] or "generic",
        content=content[:200_000],
        source_name=filename[:200],
        status="REFERENCE",
    )
    db.add(page)
    await db.commit()
    await db.refresh(page)
    return _serialize_wiki_page(page)


@router.delete("/campaigns/{campaign_id}/wiki/{page_id}")
async def delete_wiki_page(
    campaign_id: str,
    page_id: str,
    db: AsyncSession = Depends(get_session),
    _auth: AuthSession = Depends(require_dm),
):
    page = (await db.execute(
        select(WikiPage).where(WikiPage.id == page_id, WikiPage.campaign_id == campaign_id)
    )).scalar_one_or_none()
    if not page:
        raise HTTPException(status_code=404, detail="Wiki page not found")
    await db.delete(page)
    await db.commit()
    return {"deleted": True, "id": page_id}
