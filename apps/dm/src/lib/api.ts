import type { GridMetadata, SceneItem } from '@core/domain/types';

const API_BASE = '/api';

function authHeaders(): Record<string, string> {
  const token = sessionStorage.getItem('roleito:auth:token');
  if (token) {
    return { Authorization: `Bearer ${token}` };
  }
  return {};
}

export type VidaAttr = '+' | '/' | '-';

export interface AISettings {
  provider: 'mock' | 'local' | 'remote';
  local_base_url: string;
  remote_base_url: string;
  model: string | null;
  max_tokens: number;
  temperature: number;
  /** Tope diario de requests a la IA por campaña. 0 = sin tope. */
  daily_call_limit: number;
}

export interface AITestResult {
  ok: boolean;
  provider: string;
  model: string | null;
  response: string | null;
  latency_ms: number | null;
  error: string | null;
  usage: {
    prompt_tokens: number;
    completion_tokens: number;
    total_tokens: number;
  } | null;
}

/** Un perfil de proveedor. La key nunca viaja: solo el `key_ref`. */
export interface AIProfile {
  id: string;
  adapter: string;
  base_url: string;
  model: string | null;
  label: string;
  key_ref: string | null;
  has_key: boolean;
  external: boolean;
  supports_vision: boolean;
}

export interface AIAdapter {
  id: string;
  label: string;
  covers: string;
  vision: boolean;
  external: boolean;
}

export interface AIModel {
  id: string;
  display_name: string;
  context_length: number | null;
}

/** La monetizacion (M0): apagada por default (es el candado). */
export interface AIBilling {
  enabled: boolean;
  currency: string;
  plans: Record<string, { label?: string; calls_per_day?: number; price?: number }>;
  plan: string | null;
  quota: number | null;
  usage: { calls: number; attempts: number } | null;
}

/** El consumo de IA de hoy y el tope vigente (protege la API key del DM). */
export interface AIUsage {
  usage: { calls: number; attempts: number; campaigns?: number };
  limit: number;
  campaign_id: string | null;
}

/** Una llamada a la IA en el log de auditoria. El prompt no se guarda: solo su hash. */
export interface AIAuditEntry {
  ts: string;
  agent: string;
  provider: string;
  model: string | null;
  status: string;
  latency_ms: number;
  prompt_sha: string;
  prompt_chars: number;
  usage?: Record<string, number>;
  error?: string;
}

export interface NarrativeEvent {
  event_id: string;
  type: string;
  description: string;
  actor_id: string | null;
  target_id: string | null;
  location_id: string | null;
  confidence: number;
  unresolved_actors: string[];
  unresolved_targets: string[];
}

export interface ParseResponse {
  events: NarrativeEvent[];
  warnings: string[];
  raw_count: number;
}

export interface Campaign {
  id: string;
  name: string;
  description: string;
  created_at: string;
  updated_at: string;
  current_session_id: string | null;
  current_location_id: string | null;
  settings_json: Record<string, unknown>;
  invite_code: string | null;
}

export interface CampaignExport {
  campaign: Campaign;
  sessions: Record<string, unknown>[];
  characters: Record<string, unknown>[];
  npcs: Record<string, unknown>[];
  locations: Record<string, unknown>[];
  events: Record<string, unknown>[];
  relationships: Record<string, unknown>[];
  abilities?: Record<string, unknown>[];
  character_abilities?: Record<string, unknown>[];
}

export interface Character {
  id: string;
  campaign_id: string;
  name: string;
  type: string;
  description: string;
  class_: string;
  race: string;
  status: string;
  current_location_id: string | null;
  visual_config_json: Record<string, unknown>;
  knowledge_scope: string;
  portrait_path: string | null;
  model_path: string | null;
  frame: string | null;
  can_use_vfx?: boolean;
  vigor: VidaAttr;
  intelligence: VidaAttr;
  dexterity: VidaAttr;
  cunning: VidaAttr;
  max_pv: number;
  max_pm: number;
  defense: number;
  current_pv: number | null;
  current_pm: number | null;
  inventory_json: InventoryItem[];
  spells_json: Spell[];
  player_notes: string;
}

export interface InventoryItem {
  id: string;
  name: string;
  description: string;
  quantity: number;
  weight?: number;
  equipped?: boolean;
}

export interface Spell {
  id: string;
  name: string;
  description: string;
  level: number;
  cost_pm: number;
  /** slug de lib/abilityIcons.ts, path absoluto de asset subido, o null. */
  icon: string | null;
  /** path absoluto del sonido que reproduce el botón Usar, o null. */
  audio_path: string | null;
  /** slug de VfxType; null = la habilidad no dispara efecto visual. */
  vfx_type?: string | null;
}

/** Habilidad del catálogo de campaña. `owners` = cuántas fichas la saben. */
export interface CampaignAbility extends Spell {
  owners: number;
}

export interface NPC {
  id: string;
  campaign_id: string;
  name: string;
  description: string;
  status: string;
  current_location_id: string | null;
  faction_id: string | null;
  knowledge_scope: string;
  visual_config_json: Record<string, unknown>;
  portrait_path: string | null;
  model_path: string | null;
  frame: string | null;
  vigor: VidaAttr;
  intelligence: VidaAttr;
  dexterity: VidaAttr;
  cunning: VidaAttr;
  max_pv: number;
  max_pm: number;
  defense: number;
  current_pv: number | null;
  current_pm: number | null;
  inventory_json: InventoryItem[];
  spells_json: Spell[];
}

type CharacterCreateFields = {
  name: string;
  type?: string;
  description?: string;
  class_name?: string;
  race?: string;
  status?: string;
  knowledge_scope?: string;
  vigor?: VidaAttr;
  intelligence?: VidaAttr;
  dexterity?: VidaAttr;
  cunning?: VidaAttr;
  max_pv?: number;
  max_pm?: number;
  defense?: number;
  current_pv?: number;
  current_pm?: number;
  inventory_json?: InventoryItem[];
  spells_json?: Spell[];
  player_notes?: string;
  frame?: string | null;
};

type CharacterUpdateFields = Partial<CharacterCreateFields>;

type NPCCreateFields = {
  name: string;
  description?: string;
  status?: string;
  knowledge_scope?: string;
  vigor?: VidaAttr;
  intelligence?: VidaAttr;
  dexterity?: VidaAttr;
  cunning?: VidaAttr;
  max_pv?: number;
  max_pm?: number;
  defense?: number;
  current_pv?: number;
  current_pm?: number;
  inventory_json?: InventoryItem[];
  spells_json?: Spell[];
};

type NPCUpdateFields = Partial<NPCCreateFields>;

/** El recap que genero el agente para la sesion (null si no lo hay). */
export interface AIRecap {
  recap: string;
  highlights: string[];
  cliffhanger: string;
  next_session_hook: string;
}

export interface Session {
  id: string;
  campaign_id: string;
  number: number;
  date: string;
  title: string;
  raw_notes: string;
  summary: string;
  status: string;
  ai_recap?: AIRecap | null;
  created_at: string;
  updated_at: string;
}

type SessionCreateFields = {
  number: number;
  date: string;
  title?: string;
  raw_notes?: string;
  summary?: string;
};

type SessionUpdateFields = Partial<SessionCreateFields> & { status?: string };

export interface SessionLogEntry {
  id: string;
  session_id: string;
  text: string;
  category: "note" | "event" | "decision" | "combat" | "roleplay";
  importance: number;
  created_at: string;
  updated_at: string;
}

type SessionLogEntryCreateFields = {
  text: string;
  category?: "note" | "event" | "decision" | "combat" | "roleplay";
  importance?: number;
};

type SessionLogEntryUpdateFields = Partial<SessionLogEntryCreateFields>;

export interface SceneNote {
  id: string;
  scene_id: string;
  text: string;
  created_at: string;
  updated_at: string;
}


export interface Event {
  id: string;
  campaign_id: string;
  session_id: string;
  type: string;
  actor_id: string;
  target_id: string | null;
  location_id: string | null;
  description: string;
  confidence: number;
  status: string;
  source_id: string | null;
}

export interface WorldState {
  campaign_id: string;
  current_session_id: string | null;
  current_location_id: string | null;
  characters: { id: string; name: string; type: string; status: string; current_location_id: string | null }[];
  npcs: { id: string; name: string; status: string; current_location_id: string | null }[];
  events: { id: string; type: string; actor_id: string; target_id: string | null; location_id: string | null; description: string; session_id: string }[];
  total_sessions: number;
  total_canon_events: number;
}

export interface Player {
  id: string;
  campaign_id: string;
  name: string;
  character_id: string | null;
  role: string;
  notes: string;
  created_at: string;
}

/**
 * Que esta viendo un jugador ahora en una escena (N3).
 *
 * `bits` es la mascara de percepcion empaquetada a 1 bit por celda, en base64
 * (ver `lib/revealMask.ts`).
 */
export interface SceneReveal {
  player_id: string;
  cols: number;
  rows: number;
  res: number;
  map_width: number;
  map_height: number;
  bits: string;
  updated_at: string | null;
}

export interface PlayerFogRegion {
  points: number[];
  revealed: boolean;
}

export interface Map {
  id: string;
  campaign_id: string;
  name: string;
  description: string;
  file_path: string;
  thumbnail_path: string | null;
  map_type: string;
  created_at: string;
}

export interface MapMarker {
  id: string;
  map_id: string;
  label: string;
  marker_type: string;
  target_scene_id: string | null;
  x: number;
  y: number;
  color: string;
  description: string;
  created_at: string;
}

export interface DMNotebook {
  id: string;
  campaign_id: string;
  title: string;
  content: string;
  category: string;
  pinned: number;
  /** 1 = el contenido entra al contexto del Lore Agent (opt-in del DM). */
  ai_context: number;
  created_at: string;
  updated_at: string;
}

export interface DMNotebookVersion {
  id: string;
  notebook_id: string;
  title: string;
  content: string;
  version_number: number;
  created_at: string;
}

export interface LightRequest {
  id: string;
  campaign_id: string;
  player_id: string;
  character_name: string;
  scene_id: string;
  token_id: string;
  status: string;
  created_at: string;
}

export interface DiceRollResponse {
  id: string;
  campaign_id: string;
  entity_type: string | null;
  entity_id: string | null;
  entity_name: string | null;
  roller_name: string;
  dice_type: number;
  count: number;
  results: number[];
  total: number;
  label: string | null;
  created_at: string;
}

export interface CombatantResponse {
  id: string;
  combat_id: string;
  entity_type: 'character' | 'npc';
  entity_id: string;
  initiative: number | null;
  roll_seq: number | null;
  pending_roll: number;
  instance_name: string | null;
  scene_char_id: string | null;
  current_pv_override: number | null;
  max_pv_override: number | null;
  current_pm_override: number | null;
  max_pm_override: number | null;
  sort_order: number;
}

export interface CombatResponse {
  id: string;
  campaign_id: string;
  scene_id: string;
  status: string;
  round: number;
  current_turn: number;
  current_combatant_id: string | null;
  manual_order: boolean;
  combatants: CombatantResponse[];
}

export interface PendingInitiativeResponse {
  combat_id: string;
  campaign_id: string;
  scene_id: string;
  combatants: Array<{
    combatant_id: string;
    combat_id: string;
    campaign_id: string;
    scene_id: string;
    entity_type: 'character';
    entity_id: string;
    instance_name: string | null;
  }>;
}

export interface QuestObjective {
  label: string;
  done: boolean;
}

export interface QuestResponse {
  id: string;
  campaign_id: string;
  title: string;
  description: string;
  status: string;
  objectives: QuestObjective[];
  reward: string;
  visible_to_players: boolean;
  created_at: string;
  updated_at: string;
}

export interface ProgressClock {
  id: string;
  campaign_id: string;
  title: string;
  segments_total: number;
  segments_filled: number;
  visible_to_players: boolean;
  created_at: string;
}

export interface CalendarState {
  year: number;
  month: number;
  day: number;
  month_names: string[];
  clocks: ProgressClock[];
}

export interface QuestInput {
  title: string;
  description: string;
  status: string;
  objectives: QuestObjective[];
  reward: string;
  visible_to_players: boolean;
}

export interface HandoutResponse {
  id: string;
  campaign_id: string;
  title: string;
  content: string;
  image_path: string | null;
  image_url: string | null;
  visible_to_players: boolean;
  created_at: string;
  updated_at: string;
}

export interface HandoutInput {
  title: string;
  content: string;
  image_path: string | null;
  visible_to_players: boolean;
}

export interface Asset {
  id: string;
  campaign_id: string;
  name: string;
  file_path: string;
  asset_type: string;
  entity_type: string | null;
  entity_id: string | null;
  created_at: string;
}

export interface Scene {
  id: string;
  campaign_id: string;
  name: string;
  description: string;
  background_path: string | null;
  map_id: string | null;
  lighting: string;
  audio_path: string | null;
  weather: string | null;
  weather_intensity: number;
  status: string;
  notes: string;
  entrance_x: number;
  entrance_z: number;
  map_scale: number;
  model_y_offset: number;
  room_skin: string;
  grid_size: number;
  grid_snap: boolean;
  items_json: string;
  created_at: string;
  updated_at: string;
}

export interface SceneCharacter {
  id: string;
  scene_id: string;
  entity_type: string;
  entity_id: string;
  x: number;
  y: number;
  z: number;
  visible: boolean;
  order: number;
  rotation: number;
  token_scale: number;
  move_speed: number;
  brightness: number;
  facing_offset: number;
  vx?: number;
  vz?: number;
  vrot?: number;
  last_move_at?: number;
  vision_type?: string;
  vision_range?: number;
  statuses: string[];
}

/**
 * Token de escena tal como lo publica el snapshot del jugador
 * (`GET /campaigns/invite/{code}`): la colocación de `SceneCharacter` más los
 * campos de la entidad que el join resuelve en el backend. No trae
 * `scene_id`/`entity_type`/`visible`/`order` porque el endpoint no los
 * serializa, y por eso no es un `SceneCharacter`.
 */
export type PlayerSceneToken = Pick<
  SceneCharacter,
  | 'id'
  | 'entity_id'
  | 'x'
  | 'y'
  | 'z'
  | 'rotation'
  | 'move_speed'
  | 'token_scale'
  | 'brightness'
  | 'facing_offset'
  | 'statuses'
  | 'vx'
  | 'vz'
  | 'vrot'
  | 'last_move_at'
  | 'vision_type'
  | 'vision_range'
> &
  Pick<Character, 'name' | 'type' | 'portrait_path' | 'model_path'> & {
    frame_url?: string | null;
    frame_scale?: number;
  };

export const CONTACT_CONSENT_VERSION = '2026-11-27';

export interface ContactInput {
  name: string;
  email: string;
  subject: string;
  message: string;
  consent: true;
  consent_version: typeof CONTACT_CONSENT_VERSION;
  website: string;
}

export interface ContactReceipt {
  ok: boolean;
  stored: boolean;
  ticket: string | null;
  email_sent: boolean;
}

type EventCreateFields = {
  session_id: string;
  type: string;
  actor_id: string;
  target_id?: string;
  location_id?: string;
  description?: string;
  confidence?: number;
  source_id?: string;
};

type EventUpdateFields = Partial<Omit<EventCreateFields, 'session_id'>> & { status?: string };

async function request<T>(path: string, options?: RequestInit): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    headers: { 'Content-Type': 'application/json', ...authHeaders(), ...options?.headers },
    ...options,
  });
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`${res.status}: ${body}`);
  }
  return res.json();
}

export async function apiFetch(path: string, init?: RequestInit): Promise<Response> {
  return fetch(`${API_BASE}${path}`, {
    ...init,
    headers: { ...authHeaders(), ...init?.headers },
  });
}

export async function apiPost<T>(path: string, body?: unknown): Promise<T> {
  const res = await apiFetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: 'Request failed' }));
    throw new Error(err.detail || 'Request failed');
  }
  return res.json();
}

export interface SharedAudioTrack {
  id: string;
  name: string;
  src: string;
  path?: string;
}

export const api = {
  campaigns: {
    /**
     * Abre (o cierra) la partida al público: lo que está detrás del link fijo
     * `/join`. El backend deja una sola partida abierta a la vez.
     */
    setPublicJoin: (id: string, enabled: boolean) =>
      request<Campaign>(`/campaigns/${id}/public-join`, {
        method: 'PUT',
        body: JSON.stringify({ enabled }),
      }),
    /**
     * Publica que esta viendo el jugador ahora (N3).
     *
     * Publica como las rutas de /invite: el jugador se autentica con el
     * codigo, no con un token.
     */
    publishReveal: (
      code: string,
      data: {
        player_id: string;
        cols: number;
        rows: number;
        res: number;
        map_width: number;
        map_height: number;
        bits: string;
      },
    ) =>
      request<{ ok: boolean }>(`/campaigns/invite/${code}/reveals`, {
        method: 'POST',
        body: JSON.stringify(data),
      }),
    placeMarker: (campaignId: string, data: { x: number; z: number; color?: string; ttl_ms?: number }) =>
      request<{ ok: boolean }>(`/campaigns/${campaignId}/marker`, { method: 'POST', body: JSON.stringify(data) }),
    uploadAudioTrack: async (campaignId: string, file: File, name?: string) => {
      const form = new FormData();
      form.append('file', file);
      const query = name ? `?name=${encodeURIComponent(name)}` : '';
      const res = await apiFetch(`/campaigns/${campaignId}/audio/tracks${query}`, { method: 'POST', body: form });
      if (!res.ok) throw new Error(`${res.status}: ${await res.text()}`);
      return res.json() as Promise<{ tracks: SharedAudioTrack[] }>;
    },
    deleteAudioTrack: (campaignId: string, trackId: string) =>
      request<{ tracks: SharedAudioTrack[] }>(`/campaigns/${campaignId}/audio/tracks/${trackId}`, { method: 'DELETE' }),
    uploadAsset: (campaignId: string, file: File, category?: string) => {
      const form = new FormData();
      form.append('file', file);
      if (category) form.append('category', category);
      return apiFetch(`/campaigns/${campaignId}/assets`, { method: 'POST', body: form }).then(async (res) => {
        if (!res.ok) {
          const body = await res.text();
          throw new Error(`${res.status}: ${body}`);
        }
        return res.json();
      });
    },
    listAssets: (campaignId: string) =>
      request<{ assets: Array<{ asset_id: string; name: string; type: string; url: string; size: number; favorite?: boolean; category?: string }> }>(`/campaigns/${campaignId}/assets`),
    listAssetsByInvite: (code: string, playerId?: string) =>
      request<{ assets: Array<{ asset_id: string; name: string; type: string; url: string; size: number; favorite?: boolean; category?: string; shared_with?: string | null }> }>(`/campaigns/invite/${code}/assets${playerId ? '?player_id=' + playerId : ''}`),
    deleteAsset: (campaignId: string, assetId: string) =>
      request<{ ok: boolean }>(`/campaigns/${campaignId}/assets/${assetId}`, { method: 'DELETE' }),
    toggleFavorite: (campaignId: string, assetId: string) =>
      request<{ asset_id: string; favorite: boolean }>(`/campaigns/${campaignId}/assets/${assetId}/favorite`, { method: 'PUT' }),
    renameAsset: (campaignId: string, assetId: string, name: string) =>
      request<{ asset_id: string; name: string }>(`/campaigns/${campaignId}/assets/${assetId}/name`, { method: 'PUT', body: JSON.stringify({ name }) }),
    deliverAsset: (campaignId: string, assetId: string, playerId: string) =>
      request<{ ok: boolean; handout_id: string }>(`/campaigns/${campaignId}/assets/${assetId}/deliver`, { method: 'POST', body: JSON.stringify({ player_id: playerId }) }),
    placeMarkerByInvite: (code: string, data: { x: number; z: number; color?: string; ttl_ms?: number }) =>
      request<{ ok: boolean }>(`/campaigns/invite/${code}/marker`, { method: 'POST', body: JSON.stringify(data) }),
    placeVfx: (campaignId: string, data: { type: string; from_x: number; from_z: number; to_x: number; to_z: number }) =>
      request<{ ok: boolean }>(`/campaigns/${campaignId}/vfx`, { method: 'POST', body: JSON.stringify(data) }),
    placeVfxByInvite: (code: string, data: { type: string; from_x: number; from_z: number; to_x: number; to_z: number }) =>
      request<{ ok: boolean }>(`/campaigns/invite/${code}/vfx`, { method: 'POST', body: JSON.stringify(data) }),
    claimCharacter: (campaignId: string, characterId: string, playerToken: string) =>
      request<{ ok: boolean; claimed_by: string }>(`/campaigns/${campaignId}/characters/${characterId}/claim`, { method: 'POST', body: JSON.stringify({ player_token: playerToken }) }),

    /** Que esta viendo cada jugador en la escena (lo consulta el DM). */
    reveals: (campaignId: string, sceneId: string) =>
      request<SceneReveal[]>(`/campaigns/${campaignId}/scenes/${sceneId}/reveals`),

    /** La campaña abierta al público: detras del link fijo `/join`. */
    activeInvite: () =>
      request<{ invite_code: string; campaign_id: string; campaign_name: string }>(
        '/campaigns/active-invite',
      ),
    list: () => request<Campaign[]>('/campaigns'),
    get: (id: string) => request<Campaign>(`/campaigns/${id}`),
    create: (data: { name: string; description?: string }) =>
      request<Campaign>('/campaigns', { method: 'POST', body: JSON.stringify(data) }),
    update: (id: string, data: Partial<Pick<Campaign, 'name' | 'description' | 'settings_json'>>) =>
      request<Campaign>(`/campaigns/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
    delete: (id: string) =>
      request<{ status: string; id: string }>(`/campaigns/${id}`, { method: 'DELETE' }),
    export: (id: string) => request<CampaignExport>(`/campaigns/${id}/export`),
    import: (data: Record<string, unknown>) =>
      request<Campaign>('/campaigns/import', { method: 'POST', body: JSON.stringify(data) }),
    generateInviteCode: (id: string) =>
      request<Campaign>(`/campaigns/${id}/invite-code`, { method: 'POST' }),
    bulkDelete: (ids: string[]) =>
      request<{ deleted: string[] }>('/campaigns/bulk-delete', {
        method: 'POST',
        body: JSON.stringify({ ids }),
      }),
    bulkUpdate: (ids: string[], data: { name?: string; description?: string }) =>
      request<{ updated: string[] }>('/campaigns/bulk-update', {
        method: 'POST',
        body: JSON.stringify({ ids, ...data }),
      }),
    bulkExport: (ids: string[]) =>
      request<{ campaigns: CampaignExport[] }>('/campaigns/bulk-export', {
        method: 'POST',
        body: JSON.stringify({ ids }),
      }),
  },

  abilities: {
    list: (campaignId: string) => request<CampaignAbility[]>(`/campaigns/${campaignId}/abilities`),
    addBasePack: (campaignId: string) =>
      request<{ added: number }>(`/campaigns/${campaignId}/abilities/base-pack`, {
        method: 'POST',
      }),
    setIcon: (campaignId: string, abilityId: string, slug: string) =>
      request<Spell>(`/campaigns/${campaignId}/abilities/${abilityId}/icon/${encodeURIComponent(slug)}`, {
        method: 'PUT',
      }),
    uploadIcon: async (campaignId: string, abilityId: string, file: File) => {
      const form = new FormData();
      form.append('file', file);
      const res = await fetch(`${API_BASE}/campaigns/${campaignId}/abilities/${abilityId}/icon`, {
        method: 'POST',
        headers: authHeaders(),
        body: form,
      });
      if (!res.ok) throw new Error(`${res.status}: ${await res.text()}`);
      return res.json() as Promise<Spell>;
    },
    clearIcon: (campaignId: string, abilityId: string) =>
      request<Spell>(`/campaigns/${campaignId}/abilities/${abilityId}/icon`, { method: 'DELETE' }),
    uploadAudio: async (campaignId: string, abilityId: string, file: File) => {
      const form = new FormData();
      form.append('file', file);
      const res = await fetch(`${API_BASE}/campaigns/${campaignId}/abilities/${abilityId}/audio`, {
        method: 'POST',
        headers: authHeaders(),
        body: form,
      });
      if (!res.ok) throw new Error(`${res.status}: ${await res.text()}`);
      return res.json() as Promise<Spell>;
    },
    clearAudio: (campaignId: string, abilityId: string) =>
      request<Spell>(`/campaigns/${campaignId}/abilities/${abilityId}/audio`, { method: 'DELETE' }),
    use: (
      campaignId: string,
      abilityId: string,
      characterId: string,
      pos?: { from: [number, number, number]; to: [number, number, number] },
    ) =>
      request<{ character: Character; event_id: string | null }>(
        `/campaigns/${campaignId}/abilities/${abilityId}/use`,
        {
          method: 'POST',
          body: JSON.stringify({
            character_id: characterId,
            from_pos: pos?.from,
            to_pos: pos?.to,
          }),
        },
      ),
    remove: (campaignId: string, abilityId: string) =>
      request<{ status: string; id: string }>(`/campaigns/${campaignId}/abilities/${abilityId}`, {
        method: 'DELETE',
      }),
  },

  characters: {
    list: (campaignId: string) => request<Character[]>(`/campaigns/${campaignId}/characters`),
    get: (campaignId: string, id: string) => request<Character>(`/campaigns/${campaignId}/characters/${id}`),
    create: (campaignId: string, data: CharacterCreateFields) =>
      request<Character>(`/campaigns/${campaignId}/characters`, { method: 'POST', body: JSON.stringify(data) }),
    update: (campaignId: string, id: string, data: CharacterUpdateFields) =>
      request<Character>(`/campaigns/${campaignId}/characters/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
    delete: (campaignId: string, id: string) =>
      request<{ status: string; id: string }>(`/campaigns/${campaignId}/characters/${id}`, { method: 'DELETE' }),
    uploadPortrait: async (campaignId: string, characterId: string, file: File) => {
      const form = new FormData();
      form.append('file', file);
      const res = await fetch(`${API_BASE}/campaigns/${campaignId}/characters/${characterId}/portrait`, {
        method: 'POST',
        headers: authHeaders(),
        body: form,
      });
      if (!res.ok) throw new Error(`${res.status}: ${await res.text()}`);
      return res.json() as Promise<Character>;
    },
    uploadModel: async (campaignId: string, characterId: string, file: File) => {
      const form = new FormData();
      form.append('file', file);
      const res = await fetch(`${API_BASE}/campaigns/${campaignId}/characters/${characterId}/model`, {
        method: 'POST',
        headers: authHeaders(),
        body: form,
      });
      if (!res.ok) throw new Error(`${res.status}: ${await res.text()}`);
      return res.json() as Promise<Character>;
    },
  },

  npcs: {
    list: (campaignId: string) => request<NPC[]>(`/campaigns/${campaignId}/npcs`),
    get: (campaignId: string, id: string) => request<NPC>(`/campaigns/${campaignId}/npcs/${id}`),
    create: (campaignId: string, data: NPCCreateFields) =>
      request<NPC>(`/campaigns/${campaignId}/npcs`, { method: 'POST', body: JSON.stringify(data) }),
    update: (campaignId: string, id: string, data: NPCUpdateFields) =>
      request<NPC>(`/campaigns/${campaignId}/npcs/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
    delete: (campaignId: string, id: string) =>
      request<{ status: string; id: string }>(`/campaigns/${campaignId}/npcs/${id}`, { method: 'DELETE' }),
    uploadPortrait: async (campaignId: string, npcId: string, file: File) => {
      const form = new FormData();
      form.append('file', file);
      const res = await fetch(`${API_BASE}/campaigns/${campaignId}/npcs/${npcId}/portrait`, {
        method: 'POST',
        headers: authHeaders(),
        body: form,
      });
      if (!res.ok) throw new Error(`${res.status}: ${await res.text()}`);
      return res.json() as Promise<NPC>;
    },
    uploadModel: async (campaignId: string, npcId: string, file: File) => {
      const form = new FormData();
      form.append('file', file);
      const res = await fetch(`${API_BASE}/campaigns/${campaignId}/npcs/${npcId}/model`, {
        method: 'POST',
        headers: authHeaders(),
        body: form,
      });
      if (!res.ok) throw new Error(`${res.status}: ${await res.text()}`);
      return res.json() as Promise<NPC>;
    },
  },

  sessions: {
    list: (campaignId: string) => request<Session[]>(`/campaigns/${campaignId}/sessions`),
    get: (campaignId: string, id: string) => request<Session>(`/campaigns/${campaignId}/sessions/${id}`),
    getCurrent: (campaignId: string) => request<Session>(`/campaigns/${campaignId}/sessions/current`),
    create: (campaignId: string, data: SessionCreateFields) =>
      request<Session>(`/campaigns/${campaignId}/sessions`, { method: 'POST', body: JSON.stringify(data) }),
    update: (campaignId: string, id: string, data: SessionUpdateFields) =>
      request<Session>(`/campaigns/${campaignId}/sessions/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
    delete: (campaignId: string, id: string) =>
      request<{ status: string; id: string }>(`/campaigns/${campaignId}/sessions/${id}`, { method: 'DELETE' }),
    start: (campaignId: string, id: string) =>
      request<Session>(`/campaigns/${campaignId}/sessions/${id}/start`, { method: 'POST' }),
    end: (campaignId: string, id: string) =>
      request<Session>(`/campaigns/${campaignId}/sessions/${id}/end`, { method: 'POST' }),
  },

  sessionLog: {
    list: (campaignId: string, sessionId: string) =>
      request<SessionLogEntry[]>(`/campaigns/${campaignId}/sessions/${sessionId}/log`),
    get: (campaignId: string, sessionId: string, entryId: string) =>
      request<SessionLogEntry>(`/campaigns/${campaignId}/sessions/${sessionId}/log/${entryId}`),
    create: (campaignId: string, sessionId: string, data: SessionLogEntryCreateFields) =>
      request<SessionLogEntry>(`/campaigns/${campaignId}/sessions/${sessionId}/log`, {
        method: 'POST',
        body: JSON.stringify(data),
      }),
    update: (campaignId: string, sessionId: string, entryId: string, data: SessionLogEntryUpdateFields) =>
      request<SessionLogEntry>(`/campaigns/${campaignId}/sessions/${sessionId}/log/${entryId}`, {
        method: 'PUT',
        body: JSON.stringify(data),
      }),
    delete: (campaignId: string, sessionId: string, entryId: string) =>
      request<{ deleted: boolean; id: string }>(`/campaigns/${campaignId}/sessions/${sessionId}/log/${entryId}`, {
        method: 'DELETE',
      }),
  },

  sceneNotes: {
    list: (campaignId: string, sceneId: string) =>
      request<SceneNote[]>(`/campaigns/${campaignId}/scenes/${sceneId}/notes`),
    create: (campaignId: string, sceneId: string, text: string) =>
      request<SceneNote>(`/campaigns/${campaignId}/scenes/${sceneId}/notes`, {
        method: 'POST',
        body: JSON.stringify({ text }),
      }),
    update: (campaignId: string, sceneId: string, noteId: string, text: string) =>
      request<SceneNote>(`/campaigns/${campaignId}/scenes/${sceneId}/notes/${noteId}`, {
        method: 'PUT',
        body: JSON.stringify({ text }),
      }),
    delete: (campaignId: string, sceneId: string, noteId: string) =>
      request<{ deleted: boolean; id: string }>(`/campaigns/${campaignId}/scenes/${sceneId}/notes/${noteId}`, {
        method: 'DELETE',
      }),
  },

  events: {
    listBySession: (campaignId: string, sessionId: string) =>
      request<Event[]>(`/campaigns/${campaignId}/sessions/${sessionId}/events`),
    listByCampaign: (campaignId: string) =>
      request<Event[]>(`/campaigns/${campaignId}/events`),
    get: (eventId: string) =>
      request<Event>(`/events/${eventId}`),
    create: (campaignId: string, sessionId: string, data: EventCreateFields) =>
      request<Event>(`/campaigns/${campaignId}/sessions/${sessionId}/events`, {
        method: 'POST',
        body: JSON.stringify(data),
      }),
    update: (eventId: string, data: EventUpdateFields) =>
      request<Event>(`/events/${eventId}`, {
        method: 'PUT',
        body: JSON.stringify(data),
      }),
    approve: (eventId: string) =>
      request<Event>(`/events/${eventId}/approve`, { method: 'PUT' }),
    reject: (eventId: string) =>
      request<Event>(`/events/${eventId}/reject`, { method: 'PUT' }),
    delete: (eventId: string) =>
      request<{ status: string; id: string }>(`/events/${eventId}`, { method: 'DELETE' }),
  },

  players: {
    list: (campaignId: string) =>
      request<Player[]>(`/campaigns/${campaignId}/players`),
    get: (campaignId: string, id: string) =>
      request<Player>(`/campaigns/${campaignId}/players/${id}`),
    create: (campaignId: string, data: { name: string; character_id?: string; role?: string; notes?: string }) =>
      request<Player>(`/campaigns/${campaignId}/players`, { method: 'POST', body: JSON.stringify(data) }),
    update: (campaignId: string, id: string, data: { name?: string; character_id?: string; role?: string; notes?: string }) =>
      request<Player>(`/campaigns/${campaignId}/players/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
    delete: (campaignId: string, id: string) =>
      request<{ status: string; id: string }>(`/campaigns/${campaignId}/players/${id}`, { method: 'DELETE' }),
    fog: {
      get: (campaignId: string, playerId: string, sceneId: string) =>
        request<{ player_id: string; scene_id: string; regions: PlayerFogRegion[] }>(
          `/campaigns/${campaignId}/players/${playerId}/fog/${sceneId}`,
        ),
      update: (campaignId: string, playerId: string, sceneId: string, regions: PlayerFogRegion[]) =>
        request<{ player_id: string; scene_id: string; regions: PlayerFogRegion[] }>(
          `/campaigns/${campaignId}/players/${playerId}/fog/${sceneId}`,
          { method: 'PUT', body: JSON.stringify({ regions }) },
        ),
    },
  },

  lightRequests: {
    list: (campaignId: string) =>
      request<LightRequest[]>(`/campaigns/${campaignId}/light-requests`),
    create: (campaignId: string, data: { player_id: string; character_name: string; scene_id: string; token_id: string }) =>
      request<LightRequest>(`/campaigns/${campaignId}/light-requests`, { method: 'POST', body: JSON.stringify(data) }),
    resolve: (campaignId: string, requestId: string) =>
      request<LightRequest>(`/campaigns/${campaignId}/light-requests/${requestId}/resolve`, { method: 'POST' }),
  },

  maps: {
    list: (campaignId: string) =>
      request<Map[]>(`/campaigns/${campaignId}/maps`),
    get: (campaignId: string, id: string) =>
      request<Map>(`/campaigns/${campaignId}/maps/${id}`),
    create: (campaignId: string, data: { name: string; description?: string; map_type?: string }) =>
      request<Map>(`/campaigns/${campaignId}/maps`, { method: 'POST', body: JSON.stringify(data) }),
    upload: async (campaignId: string, mapId: string, file: File) => {
      const form = new FormData();
      form.append('file', file);
      const res = await fetch(`${API_BASE}/campaigns/${campaignId}/maps/${mapId}/upload`, {
        method: 'POST',
        headers: authHeaders(),
        body: form,
      });
      if (!res.ok) throw new Error(`${res.status}: ${await res.text()}`);
      return res.json() as Promise<Map>;
    },
    delete: (campaignId: string, id: string) =>
      request<{ status: string; id: string }>(`/campaigns/${campaignId}/maps/${id}`, { method: 'DELETE' }),
  },

  mapMarkers: {
    list: (mapId: string) =>
      request<MapMarker[]>(`/maps/${mapId}/markers`),
    create: (mapId: string, data: { label?: string; marker_type?: string; target_scene_id?: string; x?: number; y?: number; color?: string; description?: string }) =>
      request<MapMarker>(`/maps/${mapId}/markers`, { method: 'POST', body: JSON.stringify(data) }),
    update: (markerId: string, data: { label?: string; marker_type?: string; target_scene_id?: string | null; x?: number; y?: number; color?: string; description?: string }) =>
      request<MapMarker>(`/markers/${markerId}`, { method: 'PUT', body: JSON.stringify(data) }),
    delete: (markerId: string) =>
      request<{ status: string; id: string }>(`/markers/${markerId}`, { method: 'DELETE' }),
  },

  assets: {
    list: (campaignId: string) =>
      request<Asset[]>(`/campaigns/${campaignId}/assets`),
    upload: async (campaignId: string, file: File, name?: string) => {
      const form = new FormData();
      form.append('file', file);
      if (name) form.append('name', name);
      const res = await fetch(`${API_BASE}/campaigns/${campaignId}/assets/upload`, {
        method: 'POST',
        headers: authHeaders(),
        body: form,
      });
      if (!res.ok) throw new Error(`${res.status}: ${await res.text()}`);
      return res.json() as Promise<Asset>;
    },
    delete: (campaignId: string, id: string) =>
      request<{ status: string; id: string }>(`/campaigns/${campaignId}/assets/${id}`, { method: 'DELETE' }),
  },

  scenes: {
    list: (campaignId: string) =>
      request<Scene[]>(`/campaigns/${campaignId}/scenes`),
    get: (campaignId: string, id: string) =>
      request<Scene>(`/campaigns/${campaignId}/scenes/${id}`),
    create: (campaignId: string, data: { name: string; description?: string; lighting?: string; weather?: string | null; weather_intensity?: number }) =>
      request<Scene>(`/campaigns/${campaignId}/scenes`, { method: 'POST', body: JSON.stringify(data) }),
    update: (campaignId: string, id: string, data: { name?: string; description?: string; lighting?: string; weather?: string | null; weather_intensity?: number; status?: string; notes?: string; entrance_x?: number; entrance_z?: number; map_id?: string | null; map_scale?: number; model_y_offset?: number; room_skin?: string; grid_size?: number; grid_snap?: boolean }) =>
      request<Scene>(`/campaigns/${campaignId}/scenes/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
    delete: (campaignId: string, id: string) =>
      request<{ status: string; id: string }>(`/campaigns/${campaignId}/scenes/${id}`, { method: 'DELETE' }),
    sync: (campaignId: string, id: string) =>
      request<Scene>(`/campaigns/${campaignId}/scenes/${id}/sync`, { method: 'POST' }),
    uploadBackground: async (campaignId: string, sceneId: string, file: File) => {
      const form = new FormData();
      form.append('file', file);
      const res = await fetch(`${API_BASE}/campaigns/${campaignId}/scenes/${sceneId}/upload-background`, {
        method: 'POST',
        headers: authHeaders(),
        body: form,
      });
      if (!res.ok) throw new Error(`${res.status}: ${await res.text()}`);
      return res.json() as Promise<Scene>;
    },
    uploadAudio: async (campaignId: string, sceneId: string, file: File) => {
      const form = new FormData();
      form.append('file', file);
      const res = await fetch(`${API_BASE}/campaigns/${campaignId}/scenes/${sceneId}/upload-audio`, {
        method: 'POST',
        headers: authHeaders(),
        body: form,
      });
      if (!res.ok) throw new Error(`${res.status}: ${await res.text()}`);
      return res.json() as Promise<Scene>;
    },
    clearAudio: (campaignId: string, sceneId: string) =>
      request<Scene>(`/campaigns/${campaignId}/scenes/${sceneId}/audio`, { method: 'DELETE' }),
    getCharacters: (campaignId: string, sceneId: string) =>
      request<SceneCharacter[]>(`/campaigns/${campaignId}/scenes/${sceneId}/characters`),
    updateCharacters: (campaignId: string, sceneId: string, characters: { id?: string; entity_type: string; entity_id: string; x: number; y: number; z: number; visible: boolean; order: number; rotation?: number; token_scale?: number; move_speed?: number; brightness?: number; facing_offset?: number; vision_type?: string; vision_range?: number; statuses?: string[] }[]) =>
      request<SceneCharacter[]>(`/campaigns/${campaignId}/scenes/${sceneId}/characters`, {
        method: 'PUT',
        body: JSON.stringify(characters),
      }),
    moveCharacter: (campaignId: string, sceneId: string, data: { character_id: string; scene_character_id?: string; x: number; z: number; rotation: number; source?: string }) =>
      request<SceneCharacter>(`/campaigns/${campaignId}/scenes/${sceneId}/move`, {
        method: 'PATCH',
        body: JSON.stringify(data),
      }),
    getItems: (campaignId: string, sceneId: string) =>
      request<{ items: SceneItem[] }>(`/campaigns/${campaignId}/scenes/${sceneId}/items`),
    /** La grilla regular del fondo, en pixeles de la imagen. */
    detectGrid: (campaignId: string, sceneId: string) =>
      request<{ grid: GridMetadata; image_size: { width: number; height: number } }>(
        `/campaigns/${campaignId}/scenes/${sceneId}/detect-grid`,
        { method: 'POST' },
      ),
    saveItems: (campaignId: string, sceneId: string, items: SceneItem[]) =>
      request<Scene>(`/campaigns/${campaignId}/scenes/${sceneId}/items`, {
        method: 'PUT',
        body: JSON.stringify({ items }),
      }),
    detectWalls: (campaignId: string, sceneId: string, mode: string = 'blueprint') =>
      request<{
        items: SceneItem[];
        wall_count: number;
        door_count: number;
        /** False = la propuesta la hizo OpenCV, no la IA. */
        ai_used?: boolean;
        /** Las salas que encontró la detección (aún no son entidades). */
        rooms?: { id: string; label: string; area: number; polygon: { x: number; y: number }[] }[];
        image_size: { width: number; height: number };
      }>(
        `/campaigns/${campaignId}/scenes/${sceneId}/detect-walls?mode=${mode}`,
        { method: 'POST' }
      ),
    classify: (campaignId: string, sceneId: string) =>
      request<{ scene_type: string; confidence: number; dominant_colors: string[]; suggested_backgrounds: { id: string; name: string; style: string; colors: string[] }[] }>(
        `/campaigns/${campaignId}/scenes/${sceneId}/classify`,
        { method: 'POST' }
      ),
  },

  notebooks: {
    list: (campaignId: string) =>
      request<DMNotebook[]>(`/campaigns/${campaignId}/notebooks`),
    get: (campaignId: string, id: string) =>
      request<DMNotebook>(`/campaigns/${campaignId}/notebooks/${id}`),
    create: (campaignId: string, data: { title: string; content?: string; category?: string }) =>
      request<DMNotebook>(`/campaigns/${campaignId}/notebooks`, { method: 'POST', body: JSON.stringify(data) }),
    update: (campaignId: string, id: string, data: { title?: string; content?: string; category?: string; pinned?: number; ai_context?: number }) =>
      request<DMNotebook>(`/campaigns/${campaignId}/notebooks/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
    delete: (campaignId: string, id: string) =>
      request<{ status: string; id: string }>(`/campaigns/${campaignId}/notebooks/${id}`, { method: 'DELETE' }),
    versions: (notebookId: string) =>
      request<DMNotebookVersion[]>(`/notebooks/${notebookId}/versions`),
    restoreVersion: (notebookId: string, versionId: string) =>
      request<DMNotebook>(`/notebooks/${notebookId}/restore/${versionId}`, { method: 'POST' }),
  },

  ai: {
    getConfig: () => request<AISettings>('/ai/config'),
    updateConfig: (data: Partial<AISettings>) =>
      request<AISettings>('/ai/config', { method: 'PUT', body: JSON.stringify(data) }),
    test: (
      prompt?: string,
      profile?: string,
      draft?: {
        adapter: string;
        base_url?: string;
        model?: string | null;
        key_ref?: string;
        /** Key sin guardar: viaja solo en esta request, nunca se persiste. */
        api_key?: string;
      },
    ) =>
      request<AITestResult>('/ai/test', {
        method: 'POST',
        body: JSON.stringify({
          ...(prompt ? { prompt } : {}),
          ...(profile ? { profile } : {}),
          ...(draft ? { adapter: draft.adapter } : {}),
          ...(draft?.base_url ? { base_url: draft.base_url } : {}),
          ...(draft?.model ? { model: draft.model } : {}),
          ...(draft?.key_ref ? { key_ref: draft.key_ref } : {}),
          ...(draft?.api_key ? { api_key: draft.api_key } : {}),
        }),
      }),
    audit: (limit?: number) =>
      request<{ entries: AIAuditEntry[] }>(`/ai/audit?limit=${limit ?? 50}`),
    usage: (campaignId?: string) =>
      request<AIUsage>(`/ai/usage${campaignId ? `?campaign_id=${campaignId}` : ''}`),
    adapters: () => request<{ adapters: AIAdapter[] }>('/ai/adapters'),
    profiles: () => request<{ profiles: AIProfile[]; default_profile: string }>('/ai/profiles'),
    createProfile: (data: Partial<AIProfile>) =>
      request<{ status: string; id: string }>('/ai/profiles', {
        method: 'POST',
        body: JSON.stringify(data),
      }),
    updateProfile: (id: string, data: Partial<AIProfile>) =>
      request<{ status: string; id: string }>(`/ai/profiles/${id}`, {
        method: 'PUT',
        body: JSON.stringify(data),
      }),
    deleteProfile: (id: string) =>
      request<{ status: string; id: string }>(`/ai/profiles/${id}`, { method: 'DELETE' }),
    models: (profile?: string) =>
      request<{ models: AIModel[]; source: 'discovered' | 'manual' }>(
        `/ai/models${profile ? `?profile=${profile}` : ''}`,
      ),
    agentModels: () =>
      request<{ default_profile: string; agents: Record<string, string | null> }>(
        '/ai/agent-models',
      ),
    setAgentModels: (agents: Record<string, string>, defaultProfile?: string) =>
      request<{ status: string }>('/ai/agent-models', {
        method: 'PUT',
        body: JSON.stringify({
          agents,
          ...(defaultProfile ? { default_profile: defaultProfile } : {}),
        }),
      }),
    billing: (campaignId?: string) =>
      request<AIBilling>(`/ai/billing${campaignId ? `?campaign_id=${campaignId}` : ''}`),
    setBilling: (data: { enabled: boolean; currency?: string; plans?: Record<string, unknown> }) =>
      request<{ status: string; enabled: boolean }>('/ai/billing', {
        method: 'PUT',
        body: JSON.stringify(data),
      }),
  },

  vault: {
    status: () => request<Record<string, boolean>>('/vault/status'),
    store: (provider: string, apiKey: string) =>
      apiPost<{ status: string; provider: string }>('/vault/store', { provider, api_key: apiKey }),
    delete: (provider: string) =>
      apiPost<{ status: string; deleted: boolean }>('/vault/delete', { provider }),
  },

  network: {
    /** La URL publica del tunel que tiene el DM abierta (o null). */
    publicUrl: () =>
      request<{ public_url: string | null }>('/network/public-url'),
    /**
     * Las IPs de la maquina del DM: para compartir el invite en la LAN.
     * El link se arma con `window.location.origin`, que en localhost no le
     * sirve a nadie de la mesa.
     */
    ips: () => request<{ ips: string[] }>('/network/ips'),
  },

  agents: {    /**
     * El orquestador: el flujo completo del producto
     * (docs/AGENTS.md §104) — sesión -> world state -> recap.
     */
    runPipeline: (
      campaignId: string,
      data: { task_type: string; session_id?: string; raw_notes?: string; query?: string },
    ) =>
      apiPost<{
        task_type: string;
        status: string;
        agent_results: Record<
          string,
          { status: string; data: unknown; error?: string | null; proposed?: string[] }
        >;
        summary: string;
        errors: string[];
        execution_time_ms: number;
      }>(`/orchestrator/${campaignId}/execute`, data),
    recap: (campaignId: string, sessionId: string, previousRecap?: string) =>
      apiPost<{ agent_id: string; status: string; data: { recap: string; highlights: string[]; cliffhanger: string; next_session_hook: string } | null; error: string | null }>(
        `/campaigns/${campaignId}/agents/recap`,
        { session_id: sessionId, previous_recap: previousRecap || '' },
      ),
    lore: (campaignId: string, question: string) =>
      apiPost<{ agent_id: string; status: string; data: { answer: string; entities_mentioned: string[]; confidence: number; related_topics: string[]; source_hint: string; context: string; alternative_readings: string[]; live_state: string } | null; error: string | null }>(
        `/campaigns/${campaignId}/agents/lore`,
        { question },
      ),
    search: (
      campaignId: string,
      query: string,
      options?: { limit?: number; include_non_canon?: boolean; setting_preset?: 'generic' | 'fantasy' | 'dark_fantasy' | 'cyberpunk' },
    ) =>
      apiPost<{
        agent_id: string;
        status: string;
        data: {
          query: string;
          tokens: string[];
          corrections: Array<{ from: string; to: string; display: string }>;
          expanded_concepts: string[];
          graph_path: { from: string; to: string; steps: string[]; relations: string[] } | null;
          graph_stats: { nodes?: number; edges?: number };
          capabilities: Record<string, boolean>;
          hits: Array<{
            doc_id: string;
            source_type: string;
            title: string;
            snippet: string;
            score: number;
            status: string;
            canon: boolean;
            entity_id: string;
            chunk_index: number;
            metadata: Record<string, string>;
            match_reasons: string[];
            related_entities: Array<{ id: string; name: string; type: string; relation: string }>;
          }>;
          related_entities: Array<{ id: string; name: string; type: string; relation: string }>;
          answer: string;
          total_docs: number;
          total_chunks: number;
          elapsed_ms: number;
          setting_preset: string;
        } | null;
        error: string | null;
      }>(`/campaigns/${campaignId}/agents/search`, {
        query,
        limit: options?.limit ?? 8,
        include_non_canon: options?.include_non_canon ?? false,
        ...(options?.setting_preset ? { setting_preset: options.setting_preset } : {}),
      }),
    searchCapabilities: (campaignId: string) =>
      request<Record<string, boolean>>(`/campaigns/${campaignId}/agents/search/capabilities`),
    narrate: (campaignId: string, data: { scene_description: string; current_action?: string; characters_present?: string[]; mood_hint?: string }) =>
      apiPost<{ agent_id: string; status: string; data: { narration: string; mood: string; environmental_cues: string[]; suggested_effects: string[] } | null; error: string | null }>(
        `/campaigns/${campaignId}/agents/narrate`,
        data,
      ),
    /**
     * Digest determinista: que espera la decision del DM (propuestas de
     * evento, canon en revision). No llama al modelo: no gasta API key.
     */
    digest: (campaignId: string) =>
      request<{ proposals: number; canon_review: number; pending: number }>(
        `/campaigns/${campaignId}/agents/digest`,
      ),
  },

  wiki: {
    list: (campaignId: string) =>
      request<Array<{
        id: string;
        campaign_id: string;
        title: string;
        slug: string;
        category: string;
        setting_preset: string;
        content: string;
        source_name: string;
        status: string;
        created_at: string | null;
        updated_at: string | null;
      }>>(`/campaigns/${campaignId}/wiki`),
    create: (
      campaignId: string,
      data: { title: string; content: string; category?: string; setting_preset?: string; source_name?: string },
    ) =>
      apiPost<{ id: string; title: string; status: string }>(`/campaigns/${campaignId}/wiki`, data),
    importFile: async (campaignId: string, file: File, settingPreset?: string, category?: string) => {
      const form = new FormData();
      form.append('file', file);
      form.append('setting_preset', settingPreset || 'generic');
      form.append('category', category || 'lore');
      const res = await fetch(`${API_BASE}/campaigns/${campaignId}/wiki/import`, {
        method: 'POST',
        headers: authHeaders(),
        body: form,
      });
      if (!res.ok) throw new Error(`${res.status}: ${await res.text()}`);
      return res.json() as Promise<{ id: string; title: string; source_name: string; status: string }>;
    },
    remove: (campaignId: string, pageId: string) =>
      request<{ deleted: boolean; id: string }>(`/campaigns/${campaignId}/wiki/${pageId}`, { method: 'DELETE' }),
  },

  narrative: {
    parse: (campaignId: string, data: { text: string; session_id: string; scene_name?: string }) =>
      request<ParseResponse>(`/campaigns/${campaignId}/narrative/parse`, {
        method: 'POST',
        body: JSON.stringify(data),
      }),
  },

  memory: {
    get: (campaignId: string) =>
      request<unknown>(`/memory/${campaignId}`),
    getSession: (campaignId: string, sessionNumber: number) =>
      request<unknown>(`/memory/${campaignId}/sessions/${sessionNumber}`),
    search: (campaignId: string, q: string) =>
      request<unknown[]>(`/memory/${campaignId}/search?q=${encodeURIComponent(q)}`),
  },

  worldState: {
    get: (campaignId: string) =>
      request<unknown>(`/world-state/${campaignId}`),
    snapshots: (campaignId: string) =>
      request<unknown>(`/world-state/${campaignId}/snapshots`),
    getSnapshot: (campaignId: string, version: number) =>
      request<unknown>(`/world-state/${campaignId}/snapshots/${version}`),
  },

  rolls: {
    create: (campaignId: string, data: {
      entity_type?: string;
      entity_id?: string;
      entity_name?: string;
      roller_name: string;
      dice_type: number;
      count: number;
      results: number[];
      total: number;
      label?: string;
    }) => request<DiceRollResponse>(`/campaigns/${campaignId}/rolls`, {
      method: 'POST',
      body: JSON.stringify(data),
    }),
    recent: (campaignId: string, since: number) =>
      request<DiceRollResponse[]>(`/campaigns/${campaignId}/rolls/recent?since=${since}`),
    recentAll: (campaignId: string) =>
      request<DiceRollResponse[]>(`/campaigns/${campaignId}/rolls/recent/all`),
    history: (campaignId: string, entityId: string) =>
      request<DiceRollResponse[]>(`/campaigns/${campaignId}/rolls/history/${entityId}`),
  },

  combat: {
    start: (campaignId: string, sceneId: string) =>
      request<CombatResponse>(`/campaigns/${campaignId}/scenes/${sceneId}/combat`, { method: 'POST' }),
    getActive: (campaignId: string, sceneId: string) =>
      request<CombatResponse | null>(`/campaigns/${campaignId}/scenes/${sceneId}/combat`),
    addCombatants: (campaignId: string, combatId: string, combatants: {
      entity_type: 'character' | 'npc';
      entity_id: string;
      initiative?: number | null;
      quantity?: number;
      combatant_id?: string;
      scene_char_id?: string | null;
    }[]) =>
      request<CombatResponse>(`/campaigns/${campaignId}/combat/${combatId}/combatants`, {
        method: 'POST',
        body: JSON.stringify(combatants),
      }),
    updateCombatant: (
      campaignId: string,
      combatId: string,
      combatantId: string,
      patch: { initiative?: number; current_pv?: number; current_pm?: number }
    ) =>
      request<CombatResponse>(
        `/campaigns/${campaignId}/combat/${combatId}/combatants/${combatantId}`,
        { method: 'PATCH', body: JSON.stringify(patch) }
      ),
    updateOrder: (campaignId: string, combatId: string, combatantIds: string[] | null) =>
      request<CombatResponse>(`/campaigns/${campaignId}/combat/${combatId}/order`, {
        method: 'PUT',
        body: JSON.stringify({
          manual_order: combatantIds !== null,
          combatant_ids: combatantIds ?? [],
        }),
      }),
    removeCombatants: (campaignId: string, combatId: string, combatantIds: string[]) =>
      request<CombatResponse>(`/campaigns/${campaignId}/combat/${combatId}/combatants`, {
        method: 'DELETE',
        body: JSON.stringify({ combatant_ids: combatantIds }),
      }),
    next: (campaignId: string, combatId: string) =>
      request<CombatResponse>(`/campaigns/${campaignId}/combat/${combatId}/next`, { method: 'POST' }),
    initiativeRoll: (campaignId: string, combatId: string, combatant: {
      combatant_id: string;
      dice_type: 6;
      initiative: number;
    }) =>
      request<CombatResponse>(`/campaigns/${campaignId}/combat/${combatId}/initiative-roll`, {
        method: 'POST',
        body: JSON.stringify(combatant),
      }),
    getPendingRoll: (campaignId: string, sceneId: string, characterId: string) =>
      request<PendingInitiativeResponse | null>(
        `/campaigns/${campaignId}/scenes/${sceneId}/combat/pending/${characterId}`
      ),
    end: (campaignId: string, combatId: string) =>
      request<CombatResponse>(`/campaigns/${campaignId}/combat/${combatId}/end`, { method: 'POST' }),
  },

  quests: {
    list: (campaignId: string) =>
      request<QuestResponse[]>(`/campaigns/${campaignId}/quests`),
    create: (campaignId: string, data: QuestInput) =>
      request<QuestResponse>(`/campaigns/${campaignId}/quests`, {
        method: 'POST',
        body: JSON.stringify(data),
      }),
    update: (campaignId: string, questId: string, data: QuestInput) =>
      request<QuestResponse>(`/campaigns/${campaignId}/quests/${questId}`, {
        method: 'PUT',
        body: JSON.stringify(data),
      }),
    remove: (campaignId: string, questId: string) =>
      request<{ ok: boolean }>(`/campaigns/${campaignId}/quests/${questId}`, { method: 'DELETE' }),
  },

  handouts: {
    list: (campaignId: string) =>
      request<HandoutResponse[]>(`/campaigns/${campaignId}/handouts`),
    create: (campaignId: string, data: HandoutInput) =>
      request<HandoutResponse>(`/campaigns/${campaignId}/handouts`, {
        method: 'POST',
        body: JSON.stringify(data),
      }),
    update: (campaignId: string, handoutId: string, data: HandoutInput) =>
      request<HandoutResponse>(`/campaigns/${campaignId}/handouts/${handoutId}`, {
        method: 'PUT',
        body: JSON.stringify(data),
      }),
    remove: (campaignId: string, handoutId: string) =>
      request<{ ok: boolean }>(`/campaigns/${campaignId}/handouts/${handoutId}`, { method: 'DELETE' }),
    uploadImage: async (campaignId: string, handoutId: string, file: File) => {
      const form = new FormData();
      form.append('file', file);
      const res = await fetch(`${API_BASE}/campaigns/${campaignId}/handouts/${handoutId}/image`, {
        method: 'POST',
        headers: authHeaders(),
        body: form,
      });
      if (!res.ok) throw new Error(`${res.status}: ${await res.text()}`);
      return res.json() as Promise<HandoutResponse>;
    },
    clearImage: (campaignId: string, handoutId: string) =>
      request<HandoutResponse>(`/campaigns/${campaignId}/handouts/${handoutId}/image`, { method: 'DELETE' }),
  },
  contact: {
    send: (data: ContactInput) =>
      request<ContactReceipt>('/contact', {
        method: 'POST',
        body: JSON.stringify(data),
      }),
  },
  calendar: {
    get: (campaignId: string) =>
      request<CalendarState>(`/campaigns/${campaignId}/calendar`),
    advance: (campaignId: string, addDays: number) =>
      request<CalendarState>(`/campaigns/${campaignId}/calendar`, {
        method: 'PUT',
        body: JSON.stringify({ add_days: addDays }),
      }),
    createClock: (
      campaignId: string,
      data: { title: string; segments_total: number; visible_to_players?: boolean }
    ) =>
      request<ProgressClock>(`/campaigns/${campaignId}/clocks`, {
        method: 'POST',
        body: JSON.stringify(data),
      }),
    updateClock: (
      campaignId: string,
      clockId: string,
      data: Partial<{
        title: string;
        segments_total: number;
        segments_filled: number;
        visible_to_players: boolean;
      }>
    ) =>
      request<ProgressClock>(`/campaigns/${campaignId}/clocks/${clockId}`, {
        method: 'PUT',
        body: JSON.stringify(data),
      }),
    removeClock: (campaignId: string, clockId: string) =>
      request<{ ok: boolean }>(`/campaigns/${campaignId}/clocks/${clockId}`, {
        method: 'DELETE',
      }),
  },
};
