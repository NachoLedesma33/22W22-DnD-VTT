
from pydantic import BaseModel, Field, field_serializer
from datetime import datetime
from typing import Literal, Optional

from services.assets import asset_rel

VidaAttr = Literal["+", "/", "-"]


class CampaignCreate(BaseModel):
    name: str
    description: str = ""
    settings_json: dict = {}


class PublicUrlResponse(BaseModel):
    """La URL publica del tunel (si hay tunel)."""

    public_url: Optional[str] = None


class PublicJoinRequest(BaseModel):
    """Abrir (o cerrar) la partida al publico: detras del link fijo `/join`."""

    enabled: bool = False


class CampaignUpdate(BaseModel):
    name: Optional[str] = None
    description: Optional[str] = None
    settings_json: Optional[dict] = None


class CampaignResponse(BaseModel):
    id: str
    name: str
    description: str
    created_at: datetime
    updated_at: datetime
    current_session_id: Optional[str] = None
    current_location_id: Optional[str] = None
    settings_json: dict
    invite_code: Optional[str] = None

    class Config:
        from_attributes = True


class CampaignExport(BaseModel):
    campaign: CampaignResponse
    sessions: list[dict] = []
    characters: list[dict] = []
    npcs: list[dict] = []
    locations: list[dict] = []
    events: list[dict] = []
    relationships: list[dict] = []
    maps: list[dict] = []
    scenes: list[dict] = []
    scene_characters: list[dict] = []
    map_markers: list[dict] = []
    notebooks: list[dict] = []
    notebook_versions: list[dict] = []
    assets: list[dict] = []
    asset_rows: list[dict] = []
    dice_rolls: list[dict] = []
    combats: list[dict] = []
    combat_combatants: list[dict] = []
    quests: list[dict] = []
    campaign_calendars: list[dict] = []
    progress_clocks: list[dict] = []
    abilities: list[dict] = []
    character_abilities: list[dict] = []


class CampaignImport(BaseModel):
    name: Optional[str] = None
    description: Optional[str] = None
    settings_json: dict = {}
    campaign: Optional[CampaignResponse] = None
    sessions: list[dict] = []
    characters: list[dict] = []
    npcs: list[dict] = []
    locations: list[dict] = []
    events: list[dict] = []
    relationships: list[dict] = []
    maps: list[dict] = []
    scenes: list[dict] = []
    scene_characters: list[dict] = []
    map_markers: list[dict] = []
    notebooks: list[dict] = []
    notebook_versions: list[dict] = []
    assets: list[dict] = []
    asset_rows: list[dict] = []
    dice_rolls: list[dict] = []
    combats: list[dict] = []
    combat_combatants: list[dict] = []
    quests: list[dict] = []
    campaign_calendars: list[dict] = []
    progress_clocks: list[dict] = []
    abilities: list[dict] = []
    character_abilities: list[dict] = []


class CharacterCreate(BaseModel):
    name: str
    type: str = "player"
    description: str = ""
    class_name: str = ""
    race: str = ""
    status: str = "alive"
    current_location_id: Optional[str] = None
    visual_config_json: dict = {}
    knowledge_scope: str = "PARTY_KNOWN"
    vigor: VidaAttr = "/"
    intelligence: VidaAttr = "/"
    dexterity: VidaAttr = "/"
    cunning: VidaAttr = "/"
    max_pv: Optional[int] = None
    max_pm: Optional[int] = None
    defense: Optional[int] = None
    current_pv: Optional[int] = None
    current_pm: Optional[int] = None
    inventory_json: list = []
    spells_json: list = []
    player_notes: str = ""
    frame: Optional[str] = None
    can_use_vfx: Optional[bool] = None


class CharacterUpdate(BaseModel):
    name: Optional[str] = None
    type: Optional[str] = None
    description: Optional[str] = None
    class_name: Optional[str] = None
    race: Optional[str] = None
    status: Optional[str] = None
    current_location_id: Optional[str] = None
    visual_config_json: Optional[dict] = None
    knowledge_scope: Optional[str] = None
    vigor: Optional[VidaAttr] = None
    intelligence: Optional[VidaAttr] = None
    dexterity: Optional[VidaAttr] = None
    cunning: Optional[VidaAttr] = None
    max_pv: Optional[int] = None
    max_pm: Optional[int] = None
    defense: Optional[int] = None
    current_pv: Optional[int] = None
    current_pm: Optional[int] = None
    inventory_json: Optional[list] = None
    spells_json: Optional[list] = None
    player_notes: Optional[str] = None
    frame: Optional[str] = None
    can_use_vfx: Optional[bool] = None


class CharacterResponse(BaseModel):
    id: str
    campaign_id: str
    name: str
    type: str
    description: str
    class_: str
    race: str
    status: str
    current_location_id: Optional[str] = None
    visual_config_json: dict
    knowledge_scope: str
    portrait_path: Optional[str] = None
    model_path: Optional[str] = None
    frame: Optional[str] = None
    claimed_by: Optional[str] = None
    can_use_vfx: bool = False
    vigor: VidaAttr
    intelligence: VidaAttr
    dexterity: VidaAttr
    cunning: VidaAttr
    max_pv: int
    max_pm: int
    defense: int
    current_pv: Optional[int] = None
    current_pm: Optional[int] = None
    inventory_json: list = []
    spells_json: list = []
    player_notes: str = ""

    @field_serializer("portrait_path", "model_path")
    def _public_asset_paths(self, value: Optional[str]) -> Optional[str]:
        return asset_rel(value) if value else value

    class Config:
        from_attributes = True


class NPCCreate(BaseModel):
    name: str
    description: str = ""
    status: str = "alive"
    current_location_id: Optional[str] = None
    faction_id: Optional[str] = None
    knowledge_scope: str = "PARTY_KNOWN"
    visual_config_json: dict = {}
    vigor: VidaAttr = "/"
    intelligence: VidaAttr = "/"
    dexterity: VidaAttr = "/"
    cunning: VidaAttr = "/"
    max_pv: Optional[int] = None
    max_pm: Optional[int] = None
    defense: Optional[int] = None
    current_pv: Optional[int] = None
    current_pm: Optional[int] = None
    inventory_json: list = []
    spells_json: list = []


class NPCUpdate(BaseModel):
    name: Optional[str] = None
    description: Optional[str] = None
    status: Optional[str] = None
    current_location_id: Optional[str] = None
    faction_id: Optional[str] = None
    knowledge_scope: Optional[str] = None
    visual_config_json: Optional[dict] = None
    vigor: Optional[VidaAttr] = None
    intelligence: Optional[VidaAttr] = None
    dexterity: Optional[VidaAttr] = None
    cunning: Optional[VidaAttr] = None
    max_pv: Optional[int] = None
    max_pm: Optional[int] = None
    defense: Optional[int] = None
    current_pv: Optional[int] = None
    current_pm: Optional[int] = None
    inventory_json: Optional[list] = None
    spells_json: Optional[list] = None


class NPCResponse(BaseModel):
    id: str
    campaign_id: str
    name: str
    description: str
    status: str
    current_location_id: Optional[str] = None
    faction_id: Optional[str] = None
    knowledge_scope: str
    visual_config_json: dict
    portrait_path: Optional[str] = None
    model_path: Optional[str] = None
    frame: Optional[str] = None
    vigor: VidaAttr
    intelligence: VidaAttr
    dexterity: VidaAttr
    cunning: VidaAttr
    max_pv: int
    max_pm: int
    defense: int
    current_pv: Optional[int] = None
    current_pm: Optional[int] = None
    inventory_json: list = []
    spells_json: list = []

    @field_serializer("portrait_path", "model_path")
    def _public_asset_paths(self, value: Optional[str]) -> Optional[str]:
        return asset_rel(value) if value else value

    class Config:
        from_attributes = True


class SessionCreate(BaseModel):
    number: int
    date: str
    title: str = ""
    raw_notes: str = ""
    summary: str = ""


class SessionUpdate(BaseModel):
    number: Optional[int] = None
    date: Optional[str] = None
    title: Optional[str] = None
    raw_notes: Optional[str] = None
    summary: Optional[str] = None
    status: Optional[str] = None


class SessionResponse(BaseModel):
    id: str
    campaign_id: str
    number: int
    date: str
    title: str
    raw_notes: str
    summary: str
    status: str
    # El recap que genero el agente, ya parseado. None si no hay.
    ai_recap: Optional[dict] = None
    created_at: datetime
    updated_at: datetime

    class Config:
        from_attributes = True


class SessionLogEntryCreate(BaseModel):
    text: str
    category: str = "note"
    importance: int = 0


class SessionLogEntryUpdate(BaseModel):
    text: Optional[str] = None
    category: Optional[str] = None
    importance: Optional[int] = None


class SessionLogEntryResponse(BaseModel):
    id: str
    session_id: str
    text: str
    category: str
    importance: int
    created_at: datetime
    updated_at: datetime

    class Config:
        from_attributes = True


class SceneNoteCreate(BaseModel):
    text: str


class SceneNoteUpdate(BaseModel):
    text: Optional[str] = None


class SceneNoteResponse(BaseModel):
    id: str
    scene_id: str
    text: str
    created_at: datetime
    updated_at: datetime

    class Config:
        from_attributes = True


class EventCreate(BaseModel):
    session_id: str
    type: str
    actor_id: str
    target_id: Optional[str] = None
    location_id: Optional[str] = None
    description: str = ""
    confidence: float = 1.0
    source_id: Optional[str] = None


class EventUpdate(BaseModel):
    type: Optional[str] = None
    actor_id: Optional[str] = None
    target_id: Optional[str] = None
    location_id: Optional[str] = None
    description: Optional[str] = None
    confidence: Optional[float] = None
    status: Optional[str] = None


class EventResponse(BaseModel):
    id: str
    campaign_id: str
    session_id: str
    type: str
    actor_id: str
    target_id: Optional[str] = None
    location_id: Optional[str] = None
    description: str
    confidence: float
    status: str
    source_id: Optional[str] = None

    class Config:
        from_attributes = True


class PlayerCreate(BaseModel):
    name: str
    character_id: Optional[str] = None
    role: str = "player"
    notes: str = ""


class PlayerUpdate(BaseModel):
    name: Optional[str] = None
    character_id: Optional[str] = None
    role: Optional[str] = None
    notes: Optional[str] = None


class PlayerResponse(BaseModel):
    id: str
    campaign_id: str
    name: str
    character_id: Optional[str] = None
    role: str
    notes: str
    created_at: datetime

    class Config:
        from_attributes = True


class PlayerFogRegion(BaseModel):
    points: list[float]
    revealed: bool = True


class PlayerFogResponse(BaseModel):
    player_id: str
    scene_id: str
    regions: list[PlayerFogRegion] = []


class PlayerFogUpdate(BaseModel):
    regions: list[PlayerFogRegion] = []


class LightRequestCreate(BaseModel):
    player_id: str
    character_name: str
    scene_id: str
    token_id: str


class LightRequestResponse(BaseModel):
    id: str
    campaign_id: str
    player_id: str
    character_name: str
    scene_id: str
    token_id: str
    status: str
    created_at: datetime

    class Config:
        from_attributes = True


class MapCreate(BaseModel):
    name: str
    description: str = ""
    map_type: str = "world"


class MapResponse(BaseModel):
    id: str
    campaign_id: str
    name: str
    description: str
    file_path: str
    thumbnail_path: Optional[str] = None
    map_type: str
    created_at: datetime

    @field_serializer("file_path", "thumbnail_path")
    def _public_asset_paths(self, value: Optional[str]) -> Optional[str]:
        return asset_rel(value) if value else value

    class Config:
        from_attributes = True


class AssetResponse(BaseModel):
    id: str
    campaign_id: str
    name: str
    file_path: str
    asset_type: str
    entity_type: Optional[str] = None
    entity_id: Optional[str] = None
    created_at: datetime

    @field_serializer("file_path")
    def _public_asset_paths(self, value: Optional[str]) -> Optional[str]:
        return asset_rel(value) if value else value

    class Config:
        from_attributes = True


class SceneCreate(BaseModel):
    name: str
    description: str = ""
    lighting: str = "neutral"
    weather: Optional[str] = None
    weather_intensity: float = 1.0


class SceneUpdate(BaseModel):
    name: Optional[str] = None
    description: Optional[str] = None
    lighting: Optional[str] = None
    weather: Optional[str] = None
    weather_intensity: Optional[float] = None
    status: Optional[str] = None
    notes: Optional[str] = None
    entrance_x: Optional[float] = None
    entrance_z: Optional[float] = None
    map_id: Optional[str] = None
    map_scale: Optional[float] = None
    model_y_offset: Optional[float] = None
    room_skin: Optional[str] = None
    grid_size: Optional[float] = None
    grid_snap: Optional[bool] = None
    items_json: Optional[str] = None
    remember_explored: Optional[bool] = None


class SceneCharacterPosition(BaseModel):
    id: Optional[str] = None
    entity_type: str
    entity_id: str
    x: float = 0.0
    y: float = 0.0
    z: float = 0.0
    visible: bool = True
    order: int = 0
    rotation: float = 0.0
    token_scale: float = 1.0
    move_speed: float = 1.0
    brightness: float = 0.0
    facing_offset: float = 0.0
    vision_type: str = "normal"
    vision_range: float = 6.0
    statuses: list[str] = []


class SceneResponse(BaseModel):
    id: str
    campaign_id: str
    name: str
    description: str
    background_path: Optional[str] = None
    map_id: Optional[str] = None
    lighting: str
    audio_path: Optional[str] = None
    weather: Optional[str] = None
    weather_intensity: float = 1.0
    status: str
    notes: str = ""
    entrance_x: float = 0.0
    entrance_z: float = 0.0
    map_scale: float = 1.0
    model_y_offset: float = 0.0
    room_skin: str = ""
    grid_size: float = 0.0
    grid_snap: bool = False
    items_json: str = "[]"
    remember_explored: bool = False
    created_at: datetime
    updated_at: datetime

    @field_serializer("background_path", "audio_path")
    def _public_asset_paths(self, value: Optional[str]) -> Optional[str]:
        return asset_rel(value) if value else value

    class Config:
        from_attributes = True


class SceneCharacterResponse(BaseModel):
    id: str
    scene_id: str
    entity_type: str
    entity_id: str
    x: float
    y: float
    z: float
    visible: bool
    order: int
    rotation: float = 0.0
    token_scale: float = 1.0
    move_speed: float = 1.0
    brightness: float = 0.0
    vx: float = 0.0
    vz: float = 0.0
    vrot: float = 0.0
    last_move_at: float = 0.0
    facing_offset: float = 0.0
    vision_type: str = "normal"
    vision_range: float = 6.0
    statuses: list[str] = []

    class Config:
        from_attributes = True


class CombatantIn(BaseModel):
    entity_type: Literal["character", "npc"]
    entity_id: str
    initiative: Optional[int] = Field(default=None, ge=1, le=6)
    quantity: int = Field(default=1, ge=1, le=20)
    combatant_id: Optional[str] = None
    # Token del mapa que origina el combatiente. Las copias de una misma ficha son
    # tokens distintos: este id permite agregarlas por separado y sin dedupe.
    scene_char_id: Optional[str] = None


class CombatantUpdate(BaseModel):
    initiative: Optional[int] = Field(default=None, ge=1, le=6)
    current_pv: Optional[int] = Field(default=None, ge=0)
    current_pm: Optional[int] = Field(default=None, ge=0)


class CombatantOrderIn(BaseModel):
    combatant_ids: list[str] = Field(default_factory=list)
    manual_order: bool = True


class CombatantDeleteIn(BaseModel):
    combatant_ids: list[str]


class InitiativeRollIn(BaseModel):
    dice_type: Literal[6]
    initiative: int = Field(ge=1, le=6)
    combatant_id: Optional[str] = None
    entity_type: Optional[str] = None
    entity_id: Optional[str] = None


class CombatantResponse(BaseModel):
    id: str
    combat_id: str
    entity_type: str
    entity_id: str
    initiative: Optional[int] = None
    roll_seq: Optional[int] = None
    pending_roll: int = 0
    instance_name: Optional[str] = None
    scene_char_id: Optional[str] = None
    current_pv_override: Optional[int] = None
    max_pv_override: Optional[int] = None
    current_pm_override: Optional[int] = None
    max_pm_override: Optional[int] = None
    sort_order: int = 0

    class Config:
        from_attributes = True


class CombatResponse(BaseModel):
    id: str
    campaign_id: str
    scene_id: str
    status: str
    round: int
    current_turn: int
    current_combatant_id: Optional[str] = None
    manual_order: bool = False
    combatants: list[CombatantResponse]


class ObjectiveItem(BaseModel):
    label: str
    done: bool = False


class QuestIn(BaseModel):
    title: str
    description: str = ""
    status: str = "active"
    objectives: list[ObjectiveItem] = []
    reward: str = ""
    visible_to_players: bool = True


class QuestOut(BaseModel):
    id: str
    campaign_id: str
    title: str
    description: str
    status: str
    objectives: list[ObjectiveItem]
    reward: str
    visible_to_players: bool
    created_at: datetime
    updated_at: datetime

    class Config:
        from_attributes = True


class HandoutIn(BaseModel):
    title: str
    content: str = ""
    image_path: str | None = None
    visible_to_players: bool = True


class HandoutOut(BaseModel):
    id: str
    campaign_id: str
    title: str
    content: str
    image_path: str | None
    image_url: str | None = None
    visible_to_players: bool
    created_at: datetime
    updated_at: datetime

    class Config:
        from_attributes = True


class CalendarUpdate(BaseModel):
    add_days: int = Field(default=0, ge=-366, le=366)


class ProgressClockIn(BaseModel):
    title: str
    segments_total: int = Field(default=4, ge=2, le=12)
    visible_to_players: bool = True


class ProgressClockUpdate(BaseModel):
    title: Optional[str] = None
    segments_total: Optional[int] = Field(default=None, ge=2, le=12)
    segments_filled: Optional[int] = Field(default=None, ge=0, le=12)
    visible_to_players: Optional[bool] = None


class ProgressClockOut(BaseModel):
    id: str
    campaign_id: str
    title: str
    segments_total: int
    segments_filled: int
    visible_to_players: bool
    created_at: datetime

    class Config:
        from_attributes = True


class CalendarState(BaseModel):
    year: int
    month: int
    day: int
    month_names: list[str]
    clocks: list[ProgressClockOut]


class MapMarkerCreate(BaseModel):
    label: str = ""
    marker_type: str = "poi"
    target_scene_id: Optional[str] = None
    x: float = 0.5
    y: float = 0.5
    color: str = "#60a5fa"
    description: str = ""


class MapMarkerUpdate(BaseModel):
    label: Optional[str] = None
    marker_type: Optional[str] = None
    target_scene_id: Optional[str] = None
    x: Optional[float] = None
    y: Optional[float] = None
    color: Optional[str] = None
    description: Optional[str] = None


class MapMarkerResponse(BaseModel):
    id: str
    map_id: str
    label: str
    marker_type: str
    target_scene_id: Optional[str] = None
    x: float
    y: float
    color: str
    description: str
    created_at: datetime

    class Config:
        from_attributes = True


class DMNotebookCreate(BaseModel):
    title: str
    content: str = ""
    category: str = "notes"
    ai_context: int = 0


class DMNotebookUpdate(BaseModel):
    title: Optional[str] = None
    content: Optional[str] = None
    category: Optional[str] = None
    pinned: Optional[int] = None
    ai_context: Optional[int] = None


class DMNotebookResponse(BaseModel):
    id: str
    campaign_id: str
    title: str
    content: str
    category: str
    pinned: int
    ai_context: int
    created_at: datetime
    updated_at: datetime

    class Config:
        from_attributes = True


class DMNotebookVersionResponse(BaseModel):
    id: str
    notebook_id: str
    title: str
    content: str
    version_number: int
    created_at: datetime

    class Config:
        from_attributes = True


class AISettingsUpdate(BaseModel):
    provider: Literal["mock", "local", "remote"] = "mock"
    local_base_url: str = "http://localhost:11434"
    remote_base_url: str = "https://api.groq.com/openai/v1"
    model: Optional[str] = None
    max_tokens: int = Field(default=512, ge=1, le=8192)
    temperature: float = Field(default=0.7, ge=0.0, le=2.0)
    # Tope diario de requests a la IA por campaña (C8). 0 = sin tope.
    # Protege la API key del DM: no es cobrarle al jugador.
    daily_call_limit: int = Field(default=0, ge=0, le=100000)


class AISettingsResponse(AISettingsUpdate):
    pass


class AITestRequest(BaseModel):
    prompt: str = "Responde con OK si me estas leyendo."
    profile: Optional[str] = None
    # Borrador sin guardar: probar la conexion ANTES de persistir nada.
    # `api_key` viaja solo en esta request; nunca se guarda ni vuelve.
    adapter: Optional[str] = None
    base_url: Optional[str] = None
    model: Optional[str] = None
    key_ref: Optional[str] = None
    api_key: Optional[str] = None


class AIProfileCreate(BaseModel):
    id: str = Field(pattern=r"^[a-z0-9_-]{1,64}$")
    adapter: str = "openai_compatible"
    base_url: str = ""
    model: Optional[str] = None
    label: str = ""
    key_ref: Optional[str] = None


class AIProfileUpdate(BaseModel):
    adapter: Optional[str] = None
    base_url: Optional[str] = None
    model: Optional[str] = None
    label: Optional[str] = None
    key_ref: Optional[str] = None


class AIProfileResponse(BaseModel):
    id: str
    adapter: str
    base_url: str
    model: Optional[str] = None
    label: str
    key_ref: Optional[str] = None
    has_key: bool = False
    external: bool = True
    supports_vision: bool = False


class AIAgentModels(BaseModel):
    """Que perfil usa cada agente (vacio = el default)."""

    agents: dict[str, str] = Field(default_factory=dict)
    default_profile: Optional[str] = None


class AIBillingUpdate(BaseModel):
    """La monetizacion (M0). Apagada por default: es el candado."""

    enabled: bool = False
    currency: Optional[str] = None
    plans: Optional[dict] = None


class AIBillingPlan(BaseModel):
    campaign_id: str
    plan: str = "free"


class AIBillingCheckout(BaseModel):
    plan: str = "free"


class TokenUsage(BaseModel):
    prompt_tokens: int = 0
    completion_tokens: int = 0
    total_tokens: int = 0


class AITestResponse(BaseModel):
    ok: bool
    provider: str
    model: Optional[str] = None
    response: Optional[str] = None
    latency_ms: Optional[int] = None
    error: Optional[str] = None
    usage: Optional[TokenUsage] = None


class DiceRollCreate(BaseModel):
    entity_type: Optional[str] = None
    entity_id: Optional[str] = None
    entity_name: Optional[str] = None
    roller_name: str
    dice_type: int = Field(ge=4, le=20)
    count: int = Field(ge=1, le=15)
    results: list[int]
    total: int
    label: Optional[str] = None


class DiceRollResponse(BaseModel):
    id: str
    campaign_id: str
    entity_type: Optional[str] = None
    entity_id: Optional[str] = None
    entity_name: Optional[str] = None
    roller_name: str
    dice_type: int
    count: int
    results: list[int]
    total: int
    label: Optional[str] = None
    created_at: datetime

    class Config:
        from_attributes = True


class BulkDeleteRequest(BaseModel):
    ids: list[str] = Field(..., min_length=1)


class BulkUpdateRequest(BaseModel):
    ids: list[str] = Field(..., min_length=1)
    name: Optional[str] = None
    description: Optional[str] = None


class BulkExportRequest(BaseModel):
    ids: list[str] = Field(..., min_length=1)
