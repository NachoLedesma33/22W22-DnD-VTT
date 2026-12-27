from typing import Optional, Union

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession

from auth import AuthSession, require_dm
from database import get_session
from models import Character, Combat, CombatCombatant, NPC, Scene
from schemas import (
    CombatantDeleteIn,
    CombatantIn,
    CombatantOrderIn,
    CombatantUpdate,
    CombatResponse,
    InitiativeRollIn,
)
from routes import ws_manager

router = APIRouter(tags=["combat"])


async def _get_combat(
    db: AsyncSession, campaign_id: str, combat_id: str
) -> Combat:
    result = await db.execute(
        select(Combat).where(
            Combat.id == combat_id,
            Combat.campaign_id == campaign_id,
        )
    )
    combat = result.scalar_one_or_none()
    if not combat:
        raise HTTPException(status_code=404, detail="Combat not found")
    return combat


async def _get_active(db: AsyncSession, campaign_id: str, scene_id: str) -> Optional[Combat]:
    result = await db.execute(
        select(Combat)
        .where(
            Combat.campaign_id == campaign_id,
            Combat.scene_id == scene_id,
            Combat.status == "active",
        )
        .order_by(Combat.created_at.desc())
        .limit(1)
    )
    return result.scalar_one_or_none()


async def _combatants(
    db: AsyncSession, combat_id: str, manual_order: bool = False
) -> list[CombatCombatant]:
    ordering = (
        (CombatCombatant.sort_order.asc(), CombatCombatant.id.asc())
        if manual_order
        else (
            CombatCombatant.initiative.desc().nullslast(),
            CombatCombatant.roll_seq.asc().nullslast(),
            CombatCombatant.sort_order.asc(),
            CombatCombatant.id.asc(),
        )
    )
    result = await db.execute(
        select(CombatCombatant)
        .where(CombatCombatant.combat_id == combat_id)
        .order_by(*ordering)
    )
    return list(result.scalars().all())


async def _reserve_seq(db: AsyncSession, combat_id: str, n: int) -> int:
    """Reserva n slots de roll_seq de forma atómica (cola FIFO por llegada).

    SQLite serializa escritores; el UPDATE+RETURNING lee y escribe el counter en
    una sola transacción, así varias tiradas simultáneas obtienen seqs distintos
    en orden real de llegada. El MAX() con el máximo roll_seq existente protege
    combates creados antes de la migración del counter.
    """
    result = await db.execute(
        text(
            "UPDATE combats SET next_seq = "
            "MAX(next_seq, (SELECT COALESCE(MAX(roll_seq), 0) FROM combat_combatants "
            "WHERE combat_id = combats.id)) + :n "
            "WHERE id = :cid RETURNING next_seq"
        ),
        {"n": n, "cid": combat_id},
    )
    row = result.first()
    return (row[0] if row else 0) - n


def _to_response(
    combat: Combat, combatants: list[CombatCombatant]
) -> CombatResponse:
    n = len(combatants)
    if n == 0:
        round_, current_turn = 1, 0
        current_combatant_id = None
    else:
        round_ = combat.round_number or combat.finished_turns // n + 1
        current_combatant_id = combat.current_combatant_id
        current_turn = next(
            (
                index
                for index, combatant in enumerate(combatants)
                if combatant.id == current_combatant_id
            ),
            combat.finished_turns % n,
        )
        if current_combatant_id is None:
            current_combatant_id = combatants[current_turn].id
    return CombatResponse(
        id=combat.id,
        campaign_id=combat.campaign_id,
        scene_id=combat.scene_id,
        status=combat.status,
        round=round_,
        current_turn=current_turn,
        current_combatant_id=current_combatant_id,
        manual_order=bool(combat.manual_order),
        combatants=combatants,
    )


def _ensure_turn_state(combat: Combat, combatants: list[CombatCombatant]) -> None:
    if not combatants:
        combat.current_combatant_id = None
        return

    by_id = {combatant.id for combatant in combatants}
    if combat.round_number <= 0:
        combat.round_number = combat.finished_turns // len(combatants) + 1
        combat.current_combatant_id = combatants[
            combat.finished_turns % len(combatants)
        ].id
    elif combat.current_combatant_id not in by_id:
        combat.current_combatant_id = combatants[0].id


def _select_initial_turn_when_ready(
    combat: Combat,
    combatants: list[CombatCombatant],
) -> None:
    if (
        combatants
        and not combat.manual_order
        and combat.finished_turns == 0
        and all(
            combatant.initiative is not None and not combatant.pending_roll
            for combatant in combatants
        )
    ):
        combat.current_combatant_id = combatants[0].id


async def _entity(
    db: AsyncSession, campaign_id: str, entity_type: str, entity_id: str
) -> Union[Character, NPC]:
    model = Character if entity_type == "character" else NPC
    result = await db.execute(
        select(model).where(
            model.id == entity_id,
            model.campaign_id == campaign_id,
        )
    )
    entity = result.scalar_one_or_none()
    if not entity:
        raise HTTPException(status_code=404, detail="Combatant source not found")
    return entity


def _effective_stats(
    combatant: Optional[CombatCombatant], entity: Union[Character, NPC]
) -> tuple[int, int, int, int]:
    max_pv = combatant.max_pv_override if combatant else None
    if max_pv is None:
        max_pv = entity.max_pv or 10
    max_pm = combatant.max_pm_override if combatant else None
    if max_pm is None:
        max_pm = entity.max_pm or 10
    current_pv = combatant.current_pv_override if combatant else None
    if current_pv is None:
        current_pv = entity.current_pv if entity.current_pv is not None else max_pv
    current_pm = combatant.current_pm_override if combatant else None
    if current_pm is None:
        current_pm = entity.current_pm if entity.current_pm is not None else max_pm
    return current_pv, max_pv, current_pm, max_pm


async def _pending_for_character(
    db: AsyncSession, combat: Combat, character_id: str
) -> list[dict]:
    result = await db.execute(
        select(CombatCombatant)
        .where(
            CombatCombatant.combat_id == combat.id,
            CombatCombatant.entity_type == "character",
            CombatCombatant.entity_id == character_id,
            CombatCombatant.pending_roll == 1,
        )
        .order_by(CombatCombatant.sort_order.asc(), CombatCombatant.id.asc())
    )
    return [
        {
            "combatant_id": combatant.id,
            "combat_id": combat.id,
            "campaign_id": combat.campaign_id,
            "scene_id": combat.scene_id,
            "entity_type": combatant.entity_type,
            "entity_id": combatant.entity_id,
            "instance_name": combatant.instance_name,
        }
        for combatant in result.scalars().all()
    ]


async def _broadcast_pending(
    db: AsyncSession, combat: Combat, character_id: str
) -> None:
    pending = await _pending_for_character(db, combat, character_id)
    await ws_manager.broadcast(combat.campaign_id, {
        "type": "combat_pending",
        "scene_id": combat.scene_id,
        "character_id": character_id,
        "pending": pending,
    })


def _ready_turn_combatant(
    combat: Combat, combatants: list[CombatCombatant]
) -> Optional[CombatCombatant]:
    """Combatiente en turno, o None si el combate no esta listo.

    Mismo criterio que el tracker del DM: no hay turno visible hasta que TODOS
    tiraron iniciativa. Evita que el POV remarque un token antes de tiempo.
    """
    if combat.status != "active" or not combatants:
        return None
    if any(c.initiative is None or c.pending_roll for c in combatants):
        return None
    return next(
        (c for c in combatants if c.id == combat.current_combatant_id), None
    )


async def _broadcast_turn(
    combat: Combat, combatants: list[CombatCombatant]
) -> None:
    """Empuja el turno actual a todos los POV.

    El POV remarca el token en turno y avisa "es tu turno" cuando el combatiente
    pertenece al personaje del jugador. `combatant: None` limpia el marcador
    (combate terminado o aun sin tirar todas las iniciativas).
    """
    current = _ready_turn_combatant(combat, combatants)
    await ws_manager.broadcast(combat.campaign_id, {
        "type": "combat_turn",
        "scene_id": combat.scene_id,
        "combat_id": combat.id,
        "status": combat.status,
        "combatant": None if current is None else {
            "combatant_id": current.id,
            "entity_type": current.entity_type,
            "entity_id": current.entity_id,
            "scene_char_id": current.scene_char_id,
            "instance_name": current.instance_name,
        },
    })


@router.post(
    "/campaigns/{campaign_id}/scenes/{scene_id}/combat",
    response_model=CombatResponse,
)
async def start_combat(
    campaign_id: str,
    scene_id: str,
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

    existing = await _get_active(db, campaign_id, scene_id)
    if existing:
        raise HTTPException(status_code=400, detail="Combat already active on this scene")

    combat = Combat(
        campaign_id=campaign_id,
        scene_id=scene_id,
        status="active",
        finished_turns=0,
        next_seq=0,
        round_number=1,
        manual_order=False,
    )
    db.add(combat)
    await db.commit()
    await db.refresh(combat)
    await _broadcast_turn(combat, [])
    return _to_response(combat, [])


@router.get(
    "/campaigns/{campaign_id}/scenes/{scene_id}/combat",
    response_model=Optional[CombatResponse],
)
async def get_active_combat(
    campaign_id: str,
    scene_id: str,
    db: AsyncSession = Depends(get_session),
):
    combat = await _get_active(db, campaign_id, scene_id)
    if not combat:
        return None
    combatants = await _combatants(db, combat.id, bool(combat.manual_order))
    return _to_response(combat, combatants)


@router.post(
    "/campaigns/{campaign_id}/combat/{combat_id}/combatants",
    response_model=CombatResponse,
)
async def add_combatants(
    campaign_id: str,
    combat_id: str,
    data: list[CombatantIn],
    db: AsyncSession = Depends(get_session),
    _auth: AuthSession = Depends(require_dm),
):
    combat = await _get_combat(db, campaign_id, combat_id)
    if combat.status != "active":
        raise HTTPException(status_code=400, detail="Combat is not active")

    combatants = await _combatants(db, combat_id, bool(combat.manual_order))
    _ensure_turn_state(combat, combatants)
    existing_by_id = {combatant.id: combatant for combatant in combatants}
    source_rows: dict[tuple[str, str], list[CombatCombatant]] = {}
    for combatant in combatants:
        source_rows.setdefault(
            (combatant.entity_type, combatant.entity_id), []
        ).append(combatant)

    roll_count = sum(
        1 if item.combatant_id else item.quantity
        for item in data
        if item.initiative is not None
    )
    seq_base = await _reserve_seq(db, combat_id, roll_count) if roll_count else 0
    affected_characters: set[str] = set()
    sort_order = max((c.sort_order or 0 for c in combatants), default=-1) + 1

    for item in data:
        if item.combatant_id:
            if item.quantity != 1:
                raise HTTPException(
                    status_code=422,
                    detail="A combatant update cannot create multiple copies",
                )
            cc = existing_by_id.get(item.combatant_id)
            if not cc:
                raise HTTPException(status_code=404, detail="Combatant not found")
            if (cc.entity_type, cc.entity_id) != (item.entity_type, item.entity_id):
                raise HTTPException(status_code=400, detail="Combatant source mismatch")
            if item.initiative is not None:
                cc.initiative = item.initiative
                seq_base += 1
                cc.roll_seq = seq_base
                cc.pending_roll = 0
                if cc.entity_type == "character":
                    affected_characters.add(cc.entity_id)
            continue

        entity = await _entity(db, campaign_id, item.entity_type, item.entity_id)
        key = (item.entity_type, item.entity_id)
        instances = source_rows.setdefault(key, [])
        for _ in range(item.quantity):
            is_copy = bool(instances)
            stats = _effective_stats(None, entity) if is_copy else None
            cc = CombatCombatant(
                combat_id=combat_id,
                entity_type=item.entity_type,
                entity_id=item.entity_id,
                initiative=item.initiative,
                roll_seq=None,
                pending_roll=(
                    1 if item.entity_type == "character" and item.initiative is None else 0
                ),
                instance_name=f"{entity.name}-{len(instances) + 1}" if is_copy else None,
                scene_char_id=item.scene_char_id,
                current_pv_override=stats[0] if stats else None,
                max_pv_override=stats[1] if stats else None,
                current_pm_override=stats[2] if stats else None,
                max_pm_override=stats[3] if stats else None,
                sort_order=sort_order,
            )
            sort_order += 1
            if item.initiative is not None:
                seq_base += 1
                cc.roll_seq = seq_base
            db.add(cc)
            instances.append(cc)
            if item.entity_type == "character" and cc.pending_roll:
                affected_characters.add(cc.entity_id)

    await db.flush()
    updated_combatants = await _combatants(db, combat_id, bool(combat.manual_order))
    _ensure_turn_state(combat, updated_combatants)
    _select_initial_turn_when_ready(combat, updated_combatants)
    await db.commit()
    for character_id in affected_characters:
        await _broadcast_pending(db, combat, character_id)
    await _broadcast_turn(combat, updated_combatants)
    return _to_response(combat, updated_combatants)


@router.post(
    "/campaigns/{campaign_id}/combat/{combat_id}/initiative-roll",
    response_model=CombatResponse,
)
async def initiative_roll(
    campaign_id: str,
    combat_id: str,
    data: InitiativeRollIn,
    db: AsyncSession = Depends(get_session),
):
    """Tirada de iniciativa desde el POV del jugador. Cola FIFO por llegada."""
    combat = await _get_combat(db, campaign_id, combat_id)
    if combat.status != "active":
        raise HTTPException(status_code=400, detail="Combat is not active")

    if data.combatant_id:
        result = await db.execute(
            select(CombatCombatant).where(
                CombatCombatant.id == data.combatant_id,
                CombatCombatant.combat_id == combat_id,
                CombatCombatant.entity_type == "character",
            )
        )
        cc = result.scalar_one_or_none()
        if not cc:
            raise HTTPException(status_code=404, detail="Combatant not found")
        if data.entity_id and data.entity_id != cc.entity_id:
            raise HTTPException(status_code=400, detail="Combatant source mismatch")
        if not cc.pending_roll:
            raise HTTPException(status_code=400, detail="No pending initiative roll for this combatant")
    else:
        if data.entity_type != "character" or not data.entity_id:
            raise HTTPException(status_code=400, detail="Player character required")
        result = await db.execute(
            select(CombatCombatant).where(
                CombatCombatant.combat_id == combat_id,
                CombatCombatant.entity_type == "character",
                CombatCombatant.entity_id == data.entity_id,
                CombatCombatant.pending_roll == 1,
            )
        )
        pending = list(result.scalars().all())
        if not pending:
            raise HTTPException(status_code=400, detail="No pending initiative roll for this combatant")
        if len(pending) > 1:
            raise HTTPException(
                status_code=409,
                detail="Combatant instance required when multiple rolls are pending",
            )
        cc = pending[0]

    seq_base = await _reserve_seq(db, combat_id, 1)
    cc.initiative = data.initiative
    cc.roll_seq = seq_base + 1
    cc.pending_roll = 0

    combatants = await _combatants(db, combat_id, bool(combat.manual_order))
    _ensure_turn_state(combat, combatants)
    _select_initial_turn_when_ready(combat, combatants)
    await db.commit()
    combatants = await _combatants(db, combat_id, bool(combat.manual_order))
    await _broadcast_pending(db, combat, cc.entity_id)
    await _broadcast_turn(combat, combatants)
    return _to_response(combat, combatants)


@router.get(
    "/campaigns/{campaign_id}/scenes/{scene_id}/combat/pending/{character_id}",
)
async def get_pending_roll(
    campaign_id: str,
    scene_id: str,
    character_id: str,
    db: AsyncSession = Depends(get_session),
):
    """Lista de iniciativas pendientes para las instancias de este personaje."""
    combat = await _get_active(db, campaign_id, scene_id)
    if not combat or combat.status != "active":
        return None

    pending = await _pending_for_character(db, combat, character_id)
    if not pending:
        return None
    return {
        "combat_id": combat.id,
        "campaign_id": combat.campaign_id,
        "scene_id": combat.scene_id,
        "combatants": pending,
    }


@router.patch(
    "/campaigns/{campaign_id}/combat/{combat_id}/combatants/{combatant_id}",
    response_model=CombatResponse,
)
async def update_combatant(
    campaign_id: str,
    combat_id: str,
    combatant_id: str,
    data: CombatantUpdate,
    db: AsyncSession = Depends(get_session),
    _auth: AuthSession = Depends(require_dm),
):
    combat = await _get_combat(db, campaign_id, combat_id)
    if combat.status != "active":
        raise HTTPException(status_code=400, detail="Combat is not active")

    result = await db.execute(
        select(CombatCombatant).where(
            CombatCombatant.id == combatant_id,
            CombatCombatant.combat_id == combat_id,
        )
    )
    combatant = result.scalar_one_or_none()
    if not combatant:
        raise HTTPException(status_code=404, detail="Combatant not found")
    if not data.model_fields_set:
        raise HTTPException(status_code=422, detail="At least one field is required")

    if data.initiative is not None:
        seq_base = await _reserve_seq(db, combat_id, 1)
        combatant.initiative = data.initiative
        combatant.roll_seq = seq_base + 1
        combatant.pending_roll = 0

    has_stat_update = data.current_pv is not None or data.current_pm is not None
    if has_stat_update:
        if not combatant.instance_name:
            raise HTTPException(
                status_code=400,
                detail="Only duplicated combatants have independent stats",
            )
        entity = await _entity(
            db, campaign_id, combatant.entity_type, combatant.entity_id
        )
        _, max_pv, _, max_pm = _effective_stats(combatant, entity)
        if data.current_pv is not None:
            if data.current_pv > max_pv:
                raise HTTPException(status_code=422, detail="Current PV exceeds maximum PV")
            combatant.current_pv_override = data.current_pv
        if data.current_pm is not None:
            if data.current_pm > max_pm:
                raise HTTPException(status_code=422, detail="Current PM exceeds maximum PM")
            combatant.current_pm_override = data.current_pm

    combatants = await _combatants(db, combat_id, bool(combat.manual_order))
    _ensure_turn_state(combat, combatants)
    _select_initial_turn_when_ready(combat, combatants)
    await db.commit()
    combatants = await _combatants(db, combat_id, bool(combat.manual_order))
    if combatant.entity_type == "character" and data.initiative is not None:
        await _broadcast_pending(db, combat, combatant.entity_id)
    await _broadcast_turn(combat, combatants)
    return _to_response(combat, combatants)


@router.put(
    "/campaigns/{campaign_id}/combat/{combat_id}/order",
    response_model=CombatResponse,
)
async def update_combat_order(
    campaign_id: str,
    combat_id: str,
    data: CombatantOrderIn,
    db: AsyncSession = Depends(get_session),
    _auth: AuthSession = Depends(require_dm),
):
    combat = await _get_combat(db, campaign_id, combat_id)
    if combat.status != "active":
        raise HTTPException(status_code=400, detail="Combat is not active")
    combatants = await _combatants(db, combat_id, bool(combat.manual_order))
    _ensure_turn_state(combat, combatants)

    if data.manual_order:
        requested = data.combatant_ids
        actual_ids = {combatant.id for combatant in combatants}
        if len(requested) != len(actual_ids) or set(requested) != actual_ids:
            raise HTTPException(
                status_code=422,
                detail="Manual order must contain every combatant exactly once",
            )
        by_id = {combatant.id: combatant for combatant in combatants}
        for index, combatant_id in enumerate(requested):
            by_id[combatant_id].sort_order = index
        combat.manual_order = True
    else:
        combat.manual_order = False

    await db.commit()
    combatants = await _combatants(db, combat_id, bool(combat.manual_order))
    await _broadcast_turn(combat, combatants)
    return _to_response(combat, combatants)


@router.delete(
    "/campaigns/{campaign_id}/combat/{combat_id}/combatants",
    response_model=CombatResponse,
)
async def remove_combatants(
    campaign_id: str,
    combat_id: str,
    data: CombatantDeleteIn,
    db: AsyncSession = Depends(get_session),
    _auth: AuthSession = Depends(require_dm),
):
    combat = await _get_combat(db, campaign_id, combat_id)
    if combat.status != "active":
        raise HTTPException(status_code=400, detail="Combat is not active")
    if not data.combatant_ids:
        raise HTTPException(status_code=422, detail="Select at least one combatant")

    combatants = await _combatants(db, combat_id, bool(combat.manual_order))
    _ensure_turn_state(combat, combatants)
    requested = set(data.combatant_ids)
    by_id = {combatant.id: combatant for combatant in combatants}
    if not requested.issubset(by_id):
        raise HTTPException(status_code=404, detail="Combatant not found")
    affected_characters = {
        by_id[combatant_id].entity_id
        for combatant_id in requested
        if by_id[combatant_id].entity_type == "character"
        and by_id[combatant_id].pending_roll
    }

    current_id = combat.current_combatant_id
    if current_id in requested:
        current_index = next(
            index
            for index, combatant in enumerate(combatants)
            if combatant.id == current_id
        )
        survivors = [
            combatant for combatant in combatants if combatant.id not in requested
        ]
        next_combatant = None
        wrapped = False
        for offset in range(1, len(combatants) + 1):
            index = current_index + offset
            candidate = combatants[index % len(combatants)]
            if candidate.id not in requested:
                next_combatant = candidate
                wrapped = index >= len(combatants)
                break
        combat.current_combatant_id = next_combatant.id if next_combatant else None
        if wrapped and survivors:
            combat.round_number = (combat.round_number or 1) + 1

    for combatant_id in requested:
        await db.delete(by_id[combatant_id])

    await db.commit()
    updated = await _combatants(db, combat_id, bool(combat.manual_order))
    _ensure_turn_state(combat, updated)
    await db.commit()
    for character_id in affected_characters:
        await _broadcast_pending(db, combat, character_id)
    await _broadcast_turn(combat, updated)
    return _to_response(combat, updated)


@router.post(
    "/campaigns/{campaign_id}/combat/{combat_id}/next",
    response_model=CombatResponse,
)
async def next_turn(
    campaign_id: str,
    combat_id: str,
    db: AsyncSession = Depends(get_session),
    _auth: AuthSession = Depends(require_dm),
):
    combat = await _get_combat(db, campaign_id, combat_id)
    if combat.status != "active":
        raise HTTPException(status_code=400, detail="Combat is not active")

    combatants = await _combatants(db, combat_id, bool(combat.manual_order))
    if not combatants:
        raise HTTPException(status_code=400, detail="No combatants in combat")

    _ensure_turn_state(combat, combatants)
    current_index = next(
        index
        for index, combatant in enumerate(combatants)
        if combatant.id == combat.current_combatant_id
    )
    next_index = (current_index + 1) % len(combatants)
    if next_index == 0:
        combat.round_number = (combat.round_number or 1) + 1
    combat.current_combatant_id = combatants[next_index].id
    combat.finished_turns += 1
    await db.commit()
    combatants = await _combatants(db, combat_id, bool(combat.manual_order))
    await _broadcast_turn(combat, combatants)
    return _to_response(combat, combatants)


@router.post(
    "/campaigns/{campaign_id}/combat/{combat_id}/end",
    response_model=CombatResponse,
)
async def end_combat(
    campaign_id: str,
    combat_id: str,
    db: AsyncSession = Depends(get_session),
    _auth: AuthSession = Depends(require_dm),
):
    combat = await _get_combat(db, campaign_id, combat_id)
    if combat.status != "active":
        raise HTTPException(status_code=400, detail="Combat is not active")

    combatants = await _combatants(db, combat_id, bool(combat.manual_order))
    affected_characters = {
        combatant.entity_id
        for combatant in combatants
        if combatant.entity_type == "character" and combatant.pending_roll
    }
    for combatant in combatants:
        combatant.pending_roll = 0
    combat.status = "ended"
    await db.commit()
    combatants = await _combatants(db, combat_id, bool(combat.manual_order))
    for character_id in affected_characters:
        await _broadcast_pending(db, combat, character_id)
    await _broadcast_turn(combat, combatants)
    return _to_response(combat, combatants)