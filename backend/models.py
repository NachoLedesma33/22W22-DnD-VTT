from sqlalchemy import Column, String, Integer, Float, Text, DateTime, ForeignKey, JSON, Boolean
from sqlalchemy.orm import DeclarativeBase, relationship
from datetime import datetime
import uuid
import json


def gen_id() -> str:
    return str(uuid.uuid4())


DEFAULT_MONTH_NAMES = [
    "Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio",
    "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre",
]


def default_months_json() -> str:
    return json.dumps(DEFAULT_MONTH_NAMES)


class Base(DeclarativeBase):
    pass


class Campaign(Base):
    __tablename__ = "campaigns"

    id = Column(String, primary_key=True, default=gen_id)
    name = Column(String, nullable=False)
    description = Column(Text, default="")
    created_at = Column(DateTime, default=datetime.utcnow)
    updated_at = Column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)
    current_session_id = Column(String, nullable=True)
    current_location_id = Column(String, nullable=True)
    settings_json = Column(JSON, default=dict)
    invite_code = Column(String, nullable=True, unique=True)

    sessions = relationship("Session", back_populates="campaign")
    characters = relationship("Character", back_populates="campaign")
    dice_rolls = relationship("DiceRoll", back_populates="campaign", order_by="DiceRoll.created_at.desc()")


class Session(Base):
    __tablename__ = "sessions"

    id = Column(String, primary_key=True, default=gen_id)
    campaign_id = Column(String, ForeignKey("campaigns.id"), nullable=False)
    number = Column(Integer, nullable=False)
    date = Column(String, nullable=False)
    title = Column(String, default="")
    raw_notes = Column(Text, default="")
    summary = Column(Text, default="")
    status = Column(String, default="DRAFT")
    # El recap que genero el agente, en JSON (recap, highlights, cliffhanger,
    # next_session_hook). Antes vivia solo en el navegador: al recargar se
    # perdia. Es del agente, no del DM: el resumen que escribe a mano el DM
    # vive en `summary`.
    ai_recap_json = Column(Text, default="{}")
    created_at = Column(DateTime, default=datetime.utcnow)
    updated_at = Column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)

    @property
    def ai_recap(self) -> dict | None:
        """El recap del agente, parseado. None si la sesion no tiene."""
        raw = self.ai_recap_json or "{}"
        try:
            data = json.loads(raw)
        except (TypeError, ValueError):
            return None
        return data if isinstance(data, dict) and data else None

    campaign = relationship("Campaign", back_populates="sessions")
    log_entries = relationship("SessionLogEntry", back_populates="session", order_by="SessionLogEntry.created_at")


class SessionLogEntry(Base):
    """Entrada individual de la bitácora de sesión.

    Cada entrada es una nota timestamped que el DM agrega durante la partida.
    A diferencia de `raw_notes` (un bloque de texto), la bitácora es una
    secuencia cronológica de eventos/observaciones que el RAG puede indexar.
    """

    __tablename__ = "session_log_entries"

    id = Column(String, primary_key=True, default=gen_id)
    session_id = Column(String, ForeignKey("sessions.id"), nullable=False)
    text = Column(Text, nullable=False)
    category = Column(String, default="note")  # note, event, decision, combat, roleplay
    importance = Column(Integer, default=0)  # 0=normal, 1=important, 2=critical
    created_at = Column(DateTime, default=datetime.utcnow)
    updated_at = Column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)

    session = relationship("Session", back_populates="log_entries")


class SceneNote(Base):
    """Nota individual de una escena (submapa o mapa principal).

    `Scene.notes` sigue siendo el bloque libre de la escena (alimenta al Scene
    Agent); `SceneNote` es la bitácora rápida del DM: muchas notas cortas con
    timestamp, cada una editable y borrable. El RAG las indexa como `scene_note`.
    """

    __tablename__ = "scene_notes"

    id = Column(String, primary_key=True, default=gen_id)
    scene_id = Column(String, ForeignKey("scenes.id"), nullable=False)
    text = Column(Text, nullable=False)
    created_at = Column(DateTime, default=datetime.utcnow)
    updated_at = Column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)


class Character(Base):
    __tablename__ = "characters"

    id = Column(String, primary_key=True, default=gen_id)
    campaign_id = Column(String, ForeignKey("campaigns.id"), nullable=False)
    name = Column(String, nullable=False)
    type = Column(String, default="player")
    description = Column(Text, default="")
    class_ = Column("class", String, default="")
    race = Column(String, default="")
    status = Column(String, default="alive")
    current_location_id = Column(String, nullable=True)
    visual_config_json = Column(JSON, default=dict)
    knowledge_scope = Column(String, default="PARTY_KNOWN")
    portrait_path = Column(String, nullable=True)
    model_path = Column(String, nullable=True)
    frame = Column(String, nullable=True)
    claimed_by = Column(String, nullable=True)
    can_use_vfx = Column(Boolean, default=False)

    vigor = Column(String, default="/")
    intelligence = Column(String, default="/")
    dexterity = Column(String, default="/")
    cunning = Column(String, default="/")
    max_pv = Column(Integer, default=10)
    max_pm = Column(Integer, default=10)
    defense = Column(Integer, default=5)
    current_pv = Column(Integer, nullable=True)
    current_pm = Column(Integer, nullable=True)
    inventory_json = Column(JSON, default=list)
    spells_json = Column(JSON, default=list)
    player_notes = Column(Text, default="")

    updated_at = Column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)

    campaign = relationship("Campaign", back_populates="characters")


class NPC(Base):
    __tablename__ = "npcs"

    id = Column(String, primary_key=True, default=gen_id)
    campaign_id = Column(String, ForeignKey("campaigns.id"), nullable=False)
    name = Column(String, nullable=False)
    description = Column(Text, default="")
    status = Column(String, default="alive")
    current_location_id = Column(String, nullable=True)
    faction_id = Column(String, nullable=True)
    knowledge_scope = Column(String, default="PARTY_KNOWN")
    visual_config_json = Column(JSON, default=dict)
    portrait_path = Column(String, nullable=True)
    model_path = Column(String, nullable=True)

    vigor = Column(String, default="/")
    intelligence = Column(String, default="/")
    dexterity = Column(String, default="/")
    cunning = Column(String, default="/")
    max_pv = Column(Integer, default=10)
    max_pm = Column(Integer, default=10)
    defense = Column(Integer, default=5)
    current_pv = Column(Integer, nullable=True)
    current_pm = Column(Integer, nullable=True)
    inventory_json = Column(JSON, default=list)
    spells_json = Column(JSON, default=list)

    updated_at = Column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)


class Ability(Base):
    """Catálogo de habilidades/hechizos de la campaña.

    Una habilidad definida una sola vez y los personajes la "saben" vía
    CharacterAbility. Antes era un blob JSON por personaje (spells_json), que
    duplicaba la misma habilidad en cada ficha y no tenía FK para colgarle
    icono ni efecto.
    """

    __tablename__ = "abilities"

    id = Column(String, primary_key=True, default=gen_id)
    campaign_id = Column(String, ForeignKey("campaigns.id"), nullable=False)
    name = Column(String, nullable=False)
    description = Column(Text, default="")
    level = Column(Integer, default=1)
    cost_pm = Column(Integer, default=1)
    # slug de la paleta precargada (lib/abilityIcons.ts) o path absoluto de
    # asset subido, el mismo convenio que Character.portrait_path.
    icon = Column(String, nullable=True)
    # path absoluto del sonido de la habilidad (lo reproduce el botón Usar).
    audio_path = Column(String, nullable=True)
    # slug de VfxType (apps/dm/src/lib/vfxParticles.ts); null = sin efecto.
    vfx_type = Column(String, nullable=True)


class CharacterAbility(Base):
    """Quién sabe qué. entity_type/entity_id igual que SceneCharacter y DiceRoll."""

    __tablename__ = "character_abilities"

    entity_type = Column(String, primary_key=True)  # character | npc
    entity_id = Column(String, primary_key=True)
    ability_id = Column(String, ForeignKey("abilities.id"), primary_key=True)


class Location(Base):
    __tablename__ = "locations"

    id = Column(String, primary_key=True, default=gen_id)
    campaign_id = Column(String, ForeignKey("campaigns.id"), nullable=False)
    name = Column(String, nullable=False)
    type = Column(String, default="custom")
    description = Column(Text, default="")
    parent_location_id = Column(String, nullable=True)
    status = Column(String, default="ACTIVE")
    coordinates_json = Column(JSON, default=dict)
    scene_id = Column(String, nullable=True)


class Event(Base):
    __tablename__ = "events"

    id = Column(String, primary_key=True, default=gen_id)
    campaign_id = Column(String, ForeignKey("campaigns.id"), nullable=False)
    session_id = Column(String, ForeignKey("sessions.id"), nullable=False)
    type = Column(String, nullable=False)
    actor_id = Column(String, nullable=False)
    target_id = Column(String, nullable=True)
    location_id = Column(String, nullable=True)
    description = Column(Text, default="")
    confidence = Column(Float, default=1.0)
    status = Column(String, default="PROPOSED")
    source_id = Column(String, nullable=True)


class Relationship(Base):
    __tablename__ = "relationships"

    id = Column(String, primary_key=True, default=gen_id)
    campaign_id = Column(String, ForeignKey("campaigns.id"), nullable=False)
    source_entity_id = Column(String, nullable=False)
    target_entity_id = Column(String, nullable=False)
    type = Column(String, nullable=False)
    strength = Column(Float, default=1.0)
    status = Column(String, default="active")
    source_event_id = Column(String, nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow)
    updated_at = Column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)


class Player(Base):
    __tablename__ = "players"

    id = Column(String, primary_key=True, default=gen_id)
    campaign_id = Column(String, ForeignKey("campaigns.id"), nullable=False)
    name = Column(String, nullable=False)
    character_id = Column(String, ForeignKey("characters.id"), nullable=True)
    role = Column(String, default="player")
    notes = Column(Text, default="")
    created_at = Column(DateTime, default=datetime.utcnow)


class PlayerFog(Base):
    __tablename__ = "player_fog"

    id = Column(String, primary_key=True, default=gen_id)
    campaign_id = Column(String, ForeignKey("campaigns.id"), nullable=False)
    player_id = Column(String, nullable=False)
    scene_id = Column(String, ForeignKey("scenes.id"), nullable=False)
    regions_json = Column(Text, default="[]")
    created_at = Column(DateTime, default=datetime.utcnow)
    updated_at = Column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)


class Map(Base):
    __tablename__ = "maps"

    id = Column(String, primary_key=True, default=gen_id)
    campaign_id = Column(String, ForeignKey("campaigns.id"), nullable=False)
    name = Column(String, nullable=False)
    description = Column(Text, default="")
    file_path = Column(String, nullable=False)
    thumbnail_path = Column(String, nullable=True)
    map_type = Column(String, default="world")
    created_at = Column(DateTime, default=datetime.utcnow)


class Asset(Base):
    __tablename__ = "assets"

    id = Column(String, primary_key=True, default=gen_id)
    campaign_id = Column(String, ForeignKey("campaigns.id"), nullable=False)
    name = Column(String, nullable=False)
    file_path = Column(String, nullable=False)
    asset_type = Column(String, default="image")
    favorite = Column(Boolean, default=False)
    category = Column(String, default="general")
    shared_with = Column(String, nullable=True)  # player_id que puede usar este asset
    entity_type = Column(String, nullable=True)
    entity_id = Column(String, nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow)


class Scene(Base):
    __tablename__ = "scenes"

    id = Column(String, primary_key=True, default=gen_id)
    campaign_id = Column(String, ForeignKey("campaigns.id"), nullable=False)
    name = Column(String, nullable=False)
    description = Column(Text, default="")
    background_path = Column(String, nullable=True)
    map_id = Column(String, ForeignKey("maps.id"), nullable=True)
    lighting = Column(String, default="neutral")
    audio_path = Column(String, nullable=True)
    weather = Column(String, nullable=True)
    weather_intensity = Column(Float, default=1.0)
    status = Column(String, default="inactive")
    notes = Column(Text, default="")
    entrance_x = Column(Float, default=0.0)
    entrance_z = Column(Float, default=0.0)
    map_scale = Column(Float, default=1.0)
    model_y_offset = Column(Float, default=0.0)
    room_skin = Column(String, default='')
    grid_size = Column(Float, default=0.0)
    grid_snap = Column(Integer, default=0)
    items_json = Column(Text, default="[]")
    # Política de mesa, la enciende el DM por escena: si está, el jugador
    # recuerda lo que ya exploró (PLAN-VISION-PERCEPCION.md, paso 6). Default 0
    # = recalcular desde cero, que es lo que se hacía siempre.
    remember_explored = Column(Integer, default=0)
    created_at = Column(DateTime, default=datetime.utcnow)
    updated_at = Column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)


class SceneCharacter(Base):
    __tablename__ = "scene_characters"

    id = Column(String, primary_key=True, default=gen_id)
    scene_id = Column(String, ForeignKey("scenes.id"), nullable=False)
    entity_type = Column(String, nullable=False)
    entity_id = Column(String, nullable=False)
    x = Column(Float, default=0.0)
    y = Column(Float, default=0.0)
    z = Column(Float, default=0.0)
    visible = Column(Integer, default=1)
    order = Column(Integer, default=0)
    rotation = Column(Float, default=0.0)
    token_scale = Column(Float, default=1.0)
    move_speed = Column(Float, default=1.0)
    brightness = Column(Float, default=0.0)
    vx = Column(Float, default=0.0)
    vz = Column(Float, default=0.0)
    vrot = Column(Float, default=0.0)
    last_move_at = Column(Float, default=0.0)
    facing_offset = Column(Float, default=0.0)
    vision_type = Column(String, default="normal")
    vision_range = Column(Float, default=6.0)
    statuses_json = Column(Text, default="[]")  # ["poisoned", "concentrating", ...]
    updated_at = Column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)


class SceneReveal(Base):
    """
    Que esta viendo un jugador AHORA, en una escena.

    Es lo que permite el N3 del plan de niebla y luces: el DM ve a un jugador
    sin luz solo si el jugador esta en lo revelado. El jugador publica su
    mascara de percepcion (la que ya calcula para pintar la niebla) y el DM la
    consulta.

    `bits` es la mascara empaquetada: 1 bit por celda, en base64. La celda
    (col, row) cubre x = -map_width/2 + (col+0.5)*res, z = -map_height/2 +
    (row+0.5)*res (el mismo centro que `playerPerception.cellCenterX/Z`).
    """

    __tablename__ = "scene_reveals"

    id = Column(String, primary_key=True, default=gen_id)
    campaign_id = Column(String, ForeignKey("campaigns.id"), nullable=False)
    scene_id = Column(String, ForeignKey("scenes.id"), nullable=False)
    # El personaje del jugador (characters.id), no el de la escena.
    player_id = Column(String, nullable=False)
    cols = Column(Integer, default=0)
    rows = Column(Integer, default=0)
    res = Column(Float, default=0.08)
    map_width = Column(Float, default=0.0)
    map_height = Column(Float, default=0.0)
    bits = Column(Text, default="")
    updated_at = Column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)


class MapMarker(Base):
    __tablename__ = "map_markers"

    id = Column(String, primary_key=True, default=gen_id)
    map_id = Column(String, ForeignKey("maps.id"), nullable=False)
    label = Column(String, default="")
    marker_type = Column(String, default="poi")
    target_scene_id = Column(String, nullable=True)
    x = Column(Float, default=0.5)
    y = Column(Float, default=0.5)
    color = Column(String, default="#60a5fa")
    description = Column(Text, default="")
    created_at = Column(DateTime, default=datetime.utcnow)


class DMNotebook(Base):
    __tablename__ = "dm_notebooks"

    id = Column(String, primary_key=True, default=gen_id)
    campaign_id = Column(String, ForeignKey("campaigns.id"), nullable=False)
    title = Column(String, nullable=False)
    content = Column(Text, default="")
    category = Column(String, default="notes")
    pinned = Column(Integer, default=0)
    # Opt-in del DM: 1 = el contenido entra al contexto del Lore Agent.
    # Default 0: el cuaderno es scratch privado hasta que el DM lo marque.
    ai_context = Column(Integer, default=0)
    created_at = Column(DateTime, default=datetime.utcnow)
    updated_at = Column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)


class DMNotebookVersion(Base):
    __tablename__ = "dm_notebook_versions"

    id = Column(String, primary_key=True, default=gen_id)
    notebook_id = Column(String, ForeignKey("dm_notebooks.id"), nullable=False)
    title = Column(String, nullable=False)
    content = Column(Text, default="")
    version_number = Column(Integer, nullable=False)
    created_at = Column(DateTime, default=datetime.utcnow)


class DiceRoll(Base):
    __tablename__ = "dice_rolls"

    id = Column(String, primary_key=True, default=gen_id)
    campaign_id = Column(String, ForeignKey("campaigns.id"), nullable=False)
    entity_type = Column(String, nullable=True)
    entity_id = Column(String, nullable=True)
    entity_name = Column(String, nullable=True)
    roller_name = Column(String, nullable=False)
    dice_type = Column(Integer, nullable=False)
    count = Column(Integer, nullable=False)
    results = Column(JSON, nullable=False)
    total = Column(Integer, nullable=False)
    label = Column(String, nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow)

    campaign = relationship("Campaign", back_populates="dice_rolls")


class Combat(Base):
    __tablename__ = "combats"

    id = Column(String, primary_key=True, default=gen_id)
    campaign_id = Column(String, ForeignKey("campaigns.id"), nullable=False)
    scene_id = Column(String, ForeignKey("scenes.id"), nullable=False)
    status = Column(String, default="active")  # active | ended
    finished_turns = Column(Integer, default=0)
    next_seq = Column(Integer, default=0)  # cola de tiradas: seq atómico por roll
    current_combatant_id = Column(String, nullable=True)
    round_number = Column(Integer, default=1)
    manual_order = Column(Boolean, default=False)
    created_at = Column(DateTime, default=datetime.utcnow)


class CombatCombatant(Base):
    __tablename__ = "combat_combatants"

    id = Column(String, primary_key=True, default=gen_id)
    combat_id = Column(String, ForeignKey("combats.id"), nullable=False)
    entity_type = Column(String, nullable=False)  # character | npc
    entity_id = Column(String, nullable=False)
    initiative = Column(Integer, nullable=True)  # 1-6; None = sin tirar
    roll_seq = Column(Integer, nullable=True)  # orden global de tirada
    pending_roll = Column(Integer, default=0)  # 1 = jugador debe tirar iniciativa
    instance_name = Column(String, nullable=True)
    # Token del mapa (SceneCharacter) que representa a este combatiente. Las copias
    # de la misma ficha son tokens distintos, asi que este id los distingue en la
    # pelea y ancla el marcador de turno al token exacto.
    scene_char_id = Column(String, nullable=True)
    current_pv_override = Column(Integer, nullable=True)
    max_pv_override = Column(Integer, nullable=True)
    current_pm_override = Column(Integer, nullable=True)
    max_pm_override = Column(Integer, nullable=True)
    sort_order = Column(Integer, default=0)


class Quest(Base):
    __tablename__ = "quests"

    id = Column(String, primary_key=True, default=gen_id)
    campaign_id = Column(String, ForeignKey("campaigns.id"), nullable=False)
    title = Column(String, nullable=False)
    description = Column(Text, default="")
    status = Column(String, default="active")  # draft | active | completed | failed
    objectives_json = Column(Text, default="[]")  # [{"label": str, "done": bool}]
    reward = Column(String, default="")
    visible_to_players = Column(Integer, default=1)
    created_at = Column(DateTime, default=datetime.utcnow)
    updated_at = Column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)


class Handout(Base):
    __tablename__ = "handouts"

    id = Column(String, primary_key=True, default=gen_id)
    campaign_id = Column(String, ForeignKey("campaigns.id"), nullable=False)
    title = Column(String, nullable=False)
    content = Column(Text, default="")  # texto del handout (notas, pista, documento)
    image_path = Column(String, nullable=True)  # ABSOLUTO bajo ASSETS_DIR, como Scene.background_path
    visible_to_players = Column(Integer, default=1)
    created_at = Column(DateTime, default=datetime.utcnow)
    updated_at = Column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)


class CampaignCalendar(Base):
    __tablename__ = "campaign_calendars"

    id = Column(String, primary_key=True, default=gen_id)
    campaign_id = Column(String, ForeignKey("campaigns.id"), nullable=False, unique=True)
    year = Column(Integer, default=1)
    month = Column(Integer, default=1)
    day = Column(Integer, default=1)
    month_names_json = Column(Text, default=default_months_json)
    created_at = Column(DateTime, default=datetime.utcnow)
    updated_at = Column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)


class ProgressClock(Base):
    __tablename__ = "progress_clocks"

    id = Column(String, primary_key=True, default=gen_id)
    campaign_id = Column(String, ForeignKey("campaigns.id"), nullable=False)
    title = Column(String, nullable=False)
    segments_total = Column(Integer, default=4)
    segments_filled = Column(Integer, default=0)
    visible_to_players = Column(Integer, default=1)
    created_at = Column(DateTime, default=datetime.utcnow)


class DM(Base):
    __tablename__ = "dms"

    id = Column(String, primary_key=True, default=gen_id)
    name = Column(String, nullable=False)
    pin_hash = Column(String, nullable=False)
    created_at = Column(DateTime, default=datetime.utcnow)


class AuthSession(Base):
    __tablename__ = "auth_sessions"

    id = Column(String, primary_key=True, default=gen_id)
    token = Column(String, nullable=False, unique=True)
    dm_id = Column(String, ForeignKey("dms.id"), nullable=False)
    role = Column(String, default="dm")
    created_at = Column(DateTime, default=datetime.utcnow)
    last_seen = Column(DateTime, default=datetime.utcnow)
    campaign_id = Column(String, nullable=True)


class ContactMessage(Base):
    """Mensaje del formulario publico. Se poda solo: 90 dias, 30 si se respondio."""

    __tablename__ = "contact_messages"

    id = Column(String, primary_key=True, default=gen_id)
    ticket = Column(String, nullable=False, unique=True)
    name = Column(String, nullable=False)
    email = Column(String, nullable=False)
    subject = Column(String, nullable=False)
    body = Column(Text, nullable=False)
    consent = Column(Boolean, nullable=False, default=False)
    consent_version = Column(String, nullable=False, default="2026-11-27")
    created_at = Column(DateTime, default=datetime.utcnow)
    answered_at = Column(DateTime, nullable=True)


class LightRequest(Base):
    __tablename__ = "light_requests"

    id = Column(String, primary_key=True, default=gen_id)
    campaign_id = Column(String, ForeignKey("campaigns.id"), nullable=False)
    player_id = Column(String, nullable=False)
    character_name = Column(String, nullable=False)
    scene_id = Column(String, ForeignKey("scenes.id"), nullable=False)
    token_id = Column(String, nullable=False)
    status = Column(String, default="pending")  # pending | granted | ignored
    created_at = Column(DateTime, default=datetime.utcnow)


class WikiPage(Base):
    """Reference world wiki page (explicitly separated from campaign CANON).

    Follows `docs/SETTING-INGESTION.md`: external/imported lore lives as
    `REFERENCE` unless the DM promotes facts into campaign canon.
    """

    __tablename__ = "wiki_pages"

    id = Column(String, primary_key=True, default=gen_id)
    campaign_id = Column(String, ForeignKey("campaigns.id"), nullable=False)
    title = Column(String, nullable=False)
    slug = Column(String, default="")
    category = Column(String, default="lore")
    setting_preset = Column(String, default="generic")
    content = Column(Text, default="")
    source_name = Column(String, default="manual")  # filename / URL / manual
    status = Column(String, default="REFERENCE")  # REFERENCE | CANON_REF
    created_at = Column(DateTime, default=datetime.utcnow)
    updated_at = Column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)
