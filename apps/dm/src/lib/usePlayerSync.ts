import { useCallback, useEffect, useRef, useState, type MutableRefObject } from 'react';
import type {
  Character,
  PendingInitiativeResponse,
  PlayerSceneToken,
} from '@/lib/api';
import i18n from '@/lib/i18n';
import type { SceneItem } from '@core/domain/types';
import { wsReconnectDelay } from './wsBackoff';

/** Poll HTTP de respaldo con backoff; las revisiones normales llegan por WS. */
const POLL_FAST_MS = 2000;
const POLL_SLOW_MS = 10000;
const POLL_LIVE_MS = 30000;

/** Duración del crossfade al cambiar de escena. */
const FADE_IN_MS = 380;
const FADE_OUT_MS = 320;

/** Personaje jugable que el jugador puede impersonar en esta campaña. */
export interface PlayerCharOption {
  id: string;
  name: string;
  race: string;
  class_name: string;
  portrait_path: string | null;
  model_path: string | null;
  can_use_vfx?: boolean;
}

/** A quién está mirando el jugador. `null` = todavía no eligió. */
export type Choice = { kind: 'character'; id: string } | { kind: 'spectator' } | null;

/** Turno actual del combate empujado por WS: quién tiene la iniciativa ahora. */
export interface CombatTurnInfo {
  sceneId: string;
  status: string;
  combatant: {
    combatant_id: string;
    entity_type: string;
    entity_id: string;
    scene_char_id: string | null;
    instance_name: string | null;
  } | null;
}

/** Lo que el DM puede cambiar entre snapshots, como lo ve el jugador. */
export interface JoinData {
  campaign_id: string;
  campaign_name: string;
  scene_id: string | null;
  scene_name: string;
  background_path: string | null;
  audio_path: string | null;
  weather: string | null;
  weather_intensity?: number | null;
  audio?: unknown;
  lighting: string;
  map_scale: number;
  model_y_offset: number;
  room_skin?: string;
  background_offset_x?: number;
  background_offset_z?: number;
  grid_size: number;
  grid_snap: boolean;
  /**
   * El DM encendió "recordar lo explorado" en esta escena. Con esto, el
   * jugador conserva la máscara de lo que ya vio entre sesiones
   * (`engineering/PLAN-VISION-PERCEPCION.md`, paso 6).
   */
  remember_explored?: boolean;
  characters: PlayerSceneToken[];
  player_characters: PlayerCharOption[];
  items: SceneItem[];
  /** Ficha completa embebida cuando el request mandó `?pick=<charId>` válido. */
  picked_character?: Character | null;
}

export interface UsePlayerSyncRefs {
  /**
   * Refs que el loop de movimiento también usa, así que los crea el
   * componente y los pasa: el hook comparte, no es dueño.
   */
  sceneIdRef: MutableRefObject<string | null>;
  choiceRef: MutableRefObject<Choice>;
  wasdTargetRef: MutableRefObject<{ x: number; z: number; rotation: number } | null>;
  onMarker?: (m: { x: number; z: number; color?: string; ttl_ms?: number }) => void;
  onVfx?: (v: { type: string; from: [number, number, number]; to: [number, number, number] }) => void;
  onCombatPending?: (
    pending: PendingInitiativeResponse['combatants'] | null,
    characterId: string | null
  ) => void;
  onAssetShared?: () => void;
  /** Tirada en vivo (de cualquier POV) empujada por WS, sin esperar el poll. */
  onDiceRoll?: (roll: import('@/lib/api').DiceRollResponse) => void;
  /** Turno de iniciativa actual (WS). `combatant: null` = sin turno / combate cerrado. */
  onCombatTurn?: (turn: CombatTurnInfo) => void;
}

export interface UsePlayerSyncResult {
  data: JoinData | null;
  myChar: Character | null;
  choice: Choice;
  pickerOpen: boolean;
  loading: boolean;
  error: string | null;
  /** WebSocket o poll vivos: la vista muestra el punto de conexión. */
  live: boolean;
  /** WS realtime abierto (para mover por WS y evitar HTTP flood). */
  wsOpen: boolean;
  /** Se pasa a los paneles del jugador para que recarguen cuando cambia. */
  panelRevision: string;
  notesDraft: string;
  fading: 'in' | 'out' | null;
  setNotesDraft: (v: string) => void;
  setChoice: (c: Choice) => void;
  setPickerOpen: (v: boolean) => void;
  setMyChar: (c: Character | null) => void;
  syncNotesDraft: (c: Character | null) => void;
  setFading: (v: 'in' | 'out' | null) => void;
  /** Trae la ficha del personaje. La usa el selector de personaje del componente. */
  fetchMyChar: (campaignId: string, charId: string) => Promise<Character | null>;
  /** Envía mensaje realtime por WS; false si WS no está abierto. */
  sendWs: (msg: Record<string, unknown>) => boolean;
}

/**
 * Cómo el jugador se mantiene al día con lo que hace el DM.
 *
 * Tres caminos, en orden de preferencia: WebSocket (push de revisiones), poll
 * de `GET /invite/{code}/revision` como red de seguridad si el WS no abre, y
 * el fetch inicial al entrar con el código. El snapshot **no** se pide en
 * cada tick: se pide solo cuando la revisión cambió, que es lo que mantiene
 * barato el poll.
 */
export function usePlayerSync(code: string | undefined, refs: UsePlayerSyncRefs): UsePlayerSyncResult {
  const { sceneIdRef, choiceRef, wasdTargetRef, onMarker, onVfx, onCombatPending, onAssetShared, onDiceRoll, onCombatTurn } = refs;
  const onMarkerRef = useRef(onMarker);
  const onVfxRef = useRef(onVfx);
  const onCombatPendingRef = useRef(onCombatPending);
  const onAssetSharedRef = useRef(onAssetShared);
  const onDiceRollRef = useRef(onDiceRoll);
  const onCombatTurnRef = useRef(onCombatTurn);
  onMarkerRef.current = onMarker;
  onVfxRef.current = onVfx;
  onCombatPendingRef.current = onCombatPending;
  onAssetSharedRef.current = onAssetShared;
  onDiceRollRef.current = onDiceRoll;
  onCombatTurnRef.current = onCombatTurn;

  const [data, setData] = useState<JoinData | null>(null);
  const [myChar, setMyChar] = useState<Character | null>(null);
  const [choice, setChoice] = useState<Choice>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [live, setLive] = useState(false);
  const [wsOpen, setWsOpen] = useState(false);
  const [panelRevision, setPanelRevision] = useState('');
  const [fading, setFading] = useState<'in' | 'out' | null>(null);
  const [notesDraft, setNotesDraft] = useState('');
  const wsRef = useRef<WebSocket | null>(null);
  /**
   * Primer snapshot aplicado. El loop de sync depende de ESTO y no de `data`:
   * `data` cambia identidad con cada merge de `scene_characters` (un movimiento
   * de token), y con `data` en las deps el WS se cerraba y reabria POR MOVIMIENTO,
   * bajando el snapshot completo en el onopen. Costo medido: 47 KB + hueco de
   * reconexion por cada 15 cm recorridos = POV del jugador siempre atrasado.
   */
  const [joined, setJoined] = useState(false);
  const lastRevRef = useRef<string>('');

  const fetchSnapshot = useCallback(async (opts?: { signal?: AbortSignal; pick?: string | null }): Promise<JoinData> => {
    const qs = opts?.pick ? `?pick=${encodeURIComponent(opts.pick)}` : '';
    const res = await fetch(`/api/campaigns/invite/${code}${qs}`, { signal: opts?.signal });
    if (!res.ok) throw new Error(i18n.t('pv.invalidCode', 'Código de invitación inválido'));
    return res.json();
  }, [code]);

  const fetchMyChar = useCallback(async (campaignId: string, charId: string) => {
    const res = await fetch(`/api/campaigns/${campaignId}/characters/${charId}`);
    if (!res.ok) return null;
    return res.json() as Promise<Character>;
  }, []);

  const syncNotesDraft = useCallback((char: Character | null) => {
    setNotesDraft(char?.player_notes ?? '');
  }, []);

  const applySnapshot = useCallback(
    (snap: JoinData) => {
      if (sceneIdRef.current !== null && snap.scene_id !== sceneIdRef.current) {
        setFading('in');
        window.setTimeout(() => {
          sceneIdRef.current = snap.scene_id;
          setData(snap);
          wasdTargetRef.current = null;
          setFading('out');
          window.setTimeout(() => setFading(null), FADE_OUT_MS);
        }, FADE_IN_MS);
      } else {
        sceneIdRef.current = snap.scene_id;
        setData(snap);
      }
    },
    [sceneIdRef, wasdTargetRef],
  );

  // Join inicial: una vez por código. La elección guardada viaja como `pick`
  // para que el snapshot ya traiga la ficha embebida y nos ahorramos un RTT.
  useEffect(() => {
    if (!code) return;
    const ac = new AbortController();
    const stored = localStorage.getItem(`roleito:pv:${code}`);
    fetchSnapshot({
      signal: ac.signal,
      pick: stored && stored !== 'spectator' ? stored : null,
    })
      .then((snap) => {
        if (ac.signal.aborted) return;
        sceneIdRef.current = snap.scene_id;
        setData(snap);
        setJoined(true);
        setLoading(false);

        if (stored === 'spectator') {
          const c: Choice = { kind: 'spectator' };
          choiceRef.current = c;
          setChoice(c);
        } else if (stored && snap.player_characters.some((p) => p.id === stored)) {
          const c: Choice = { kind: 'character', id: stored };
          choiceRef.current = c;
          setChoice(c);
          if (snap.picked_character) {
            setMyChar(snap.picked_character);
            syncNotesDraft(snap.picked_character);
          } else {
            fetchMyChar(snap.campaign_id, stored).then((ch) => {
              if (ch && !ac.signal.aborted) {
                setMyChar(ch);
                syncNotesDraft(ch);
              }
            });
          }
        } else if (snap.player_characters.length > 0) {
          setPickerOpen(true);
        }
      })
      .catch((err: Error) => {
        if (ac.signal.aborted) return;
        setError(err.message || i18n.t('pv.joinFailed', 'No se pudo unir a la campaña'));
        setLoading(false);
      });
    return () => ac.abort();
  }, [code, fetchSnapshot, fetchMyChar, syncNotesDraft, sceneIdRef, choiceRef]);

  /**
 * Aplica posiciones que llegan por WS sin bajar el snapshot.
 *
 * Es la diferencia entre 47 KB y 0 KB por cada 15 cm que se mueve un token: el
 * snapshot trae escenas, NPCs, quests, handouts e `items_json` de TODA la
 * campaña, y se entera además de que cambió una x. Con un token en movimiento eso
 * son ~7 descargas por segundo y el hilo principal a 10 FPS (medido).
 *
 * El parche es identity-preserving por personaje: si no cambió nada se devuelve
 * el mismo objeto, así que `PlayerView` no reinicia sus interpolaciones.
 *
 * SAFEGUARD: nunca reduce el número de personajes. Si el merge produce menos
 * que el estado previo, algo va mal (IDs que no matchean, scene_id erróneo)
 * y nos quedamos con el estado previo completo + log de diagnóstico.
 */
const applySceneCharacters = useCallback((sceneId: string, incoming: unknown[]) => {
  setData((prev) => {
    if (!prev || prev.scene_id !== sceneId || incoming.length === 0) {
      if (import.meta.env?.DEV && !prev) console.debug('[sync] applySceneCharacters: sin data previo');
      if (import.meta.env?.DEV && prev?.scene_id !== sceneId) console.debug('[sync] applySceneCharacters: scene_id mismatch', { prev: prev?.scene_id, msg: sceneId });
      return prev;
    }
    const byId = new Map<string, Record<string, unknown>>();
    for (const c of incoming as Array<Record<string, unknown>>) {
      if (typeof c?.id === 'string') byId.set(c.id as string, c);
    }
    if (byId.size === 0) return prev;
    if (import.meta.env?.DEV) console.debug('[sync] applySceneCharacters', { sceneId, incomingIds: Array.from(byId.keys()), prevCount: prev.characters.length });
    let changed = false;
    const characters = prev.characters.map((c) => {
      const u = byId.get(c.id);
      if (!u) return c;
      const samePose =
        u.x === c.x && u.y === c.y && u.z === c.z &&
        (u.rotation ?? 0) === (c.rotation ?? 0);
      // Posición igual pero `last_move_at`/velocidad nueva: eso SÍ importa para
      // la extrapolación, así que solo se devuelve el mismo objeto si no cambió.
      if (samePose && u.last_move_at === c.last_move_at) return c;
      changed = true;
      return { ...c, ...(u as Partial<typeof c>) };
    });
    // SAFEGUARD: si por alguna razón perdimos personajes, NO aplicar el cambio
    if (characters.length !== prev.characters.length) {
      console.error('[sync] applySceneCharacters: PERDIDA DE PERSONAJES detectada', {
        before: prev.characters.length,
        after: characters.length,
        incomingIds: Array.from(byId.keys()),
        prevIds: prev.characters.map(c => c.id),
      });
      return prev;
    }
    return changed ? { ...prev, characters } : prev;
  });
}, []);

  // Sync continuo. Depende de `joined` (una sola vez) y NO de `data`: cada
  // merge de `scene_characters` cambiaba `data` y reabria el WS por movimiento.
  useEffect(() => {
    if (!code || !joined) return;
    let cancelled = false;
    let timer: number;
    let ws: WebSocket | null = null;
    const ac = new AbortController();

    const applyRevision = async (revision: string) => {
      if (cancelled) return;
      if (revision === lastRevRef.current) return;
      lastRevRef.current = revision;
      setPanelRevision(revision);
      const c = choiceRef.current;
      const snap = await fetchSnapshot({
        signal: ac.signal,
        pick: c?.kind === 'character' ? c.id : null,
      });
      if (cancelled) return;
      applySnapshot(snap);

      if (c?.kind === 'character') {
        // La ficha ya viene embebida en el snapshot (`pick`): ahorra el GET
        // extra por cada revisión del DM.
        if (snap.picked_character) {
          setMyChar(snap.picked_character);
          syncNotesDraft(snap.picked_character);
        } else {
          fetchMyChar(snap.campaign_id, c.id).then((ch) => {
            if (ch && !cancelled) {
              setMyChar(ch);
              syncNotesDraft(ch);
            }
          });
        }
      }
    };

    const pollRevision = async () => {
      try {
        const res = await fetch(`/api/campaigns/invite/${code}/revision`, { signal: ac.signal });
        if (!res.ok) throw new Error('revision failed');
        const { revision } = (await res.json()) as { revision: string };
        if (cancelled) return;
        setLive(true);
        await applyRevision(revision);
      } catch {
        if (!cancelled) setLive(false);
      }
    };

    // Backoff del sondeo. Con WS caido: 250ms→5s. Con WS vivo: latido 15s
    // para corregir drift sin martillar API/túnel.
    let pollDelayMs = POLL_FAST_MS;
    const scheduleNextPoll = () => {
      if (cancelled) return;
      const wsOpen = ws && ws.readyState === WebSocket.OPEN;
      const delay = wsOpen ? POLL_LIVE_MS : pollDelayMs;
      timer = window.setTimeout(tick, delay);
      if (!wsOpen) pollDelayMs = Math.min(pollDelayMs * 2, POLL_SLOW_MS);
    };

    // El WS del jugador tiene su propio backoff (1 s, 2 s, 4 s... tope 15 s).
    let wsAttempt = 0;
    let wsNextAttemptAt = 0;
    let openedAt = 0;

    // Heartbeat: un ping cada 25 s mantiene vivo el socket a traves del tunel
    // (que corta conexiones inactivas). Si pasa un ciclo sin pong, el socket
    // esta medio-muerto: lo cerramos para que el onclose reconecte.
    let hbTimer: number | undefined;
    let lastPongAt = 0;
    const stopHeartbeat = () => {
      if (hbTimer !== undefined) {
        window.clearInterval(hbTimer);
        hbTimer = undefined;
      }
    };
    const startHeartbeat = () => {
      stopHeartbeat();
      lastPongAt = Date.now();
      hbTimer = window.setInterval(() => {
        const sock = ws;
        if (!sock || sock.readyState !== WebSocket.OPEN) return;
        if (Date.now() - lastPongAt > 60000) {
          // Dos ciclos sin respuesta: el tunel corto el socket en silencio.
          try { sock.close(); } catch {}
          return;
        }
        try { sock.send(JSON.stringify({ type: 'ping' })); } catch {}
      }, 25000);
    };

    const tick = async () => {
      const wsOpenNow = ws && ws.readyState === WebSocket.OPEN;
      if (wsOpenNow) {
        // WS sano: no HTTP revision poll. Server pushes revision via WS.
        if (!cancelled) setLive(true);
        scheduleNextPoll();
        return;
      }
      const wsDead = !ws || ws.readyState === WebSocket.CLOSED;
      if (wsDead && Date.now() >= wsNextAttemptAt) connectWs();
      await pollRevision();
      if (!cancelled && !(ws && ws.readyState === WebSocket.OPEN)) scheduleNextPoll();
    };

    const connectWs = () => {
      if (cancelled) return;
      if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) return;
      const sock = new WebSocket(`/api/ws/invite/${code}`);
      ws = sock;
      wsRef.current = sock;
      sock.onopen = () => {
        if (cancelled) return;
        setLive(true);
        setWsOpen(true);
        pollDelayMs = POLL_FAST_MS;
        wsAttempt = 0;
        wsNextAttemptAt = 0;
        openedAt = Date.now();
        void pollRevision();
        startHeartbeat();
      };
      sock.onmessage = (ev) => {
        if (cancelled) return;
        try {
          const msg = JSON.parse(ev.data as string) as {
            type?: string;
            revision?: string;
            scene_id?: string;
            character_id?: string;
            status?: string;
            combatant?: CombatTurnInfo['combatant'];
            characters?: unknown[];
             x?: number;
             z?: number;
             color?: string;
             ttl_ms?: number;
             roll?: import('@/lib/api').DiceRollResponse;
          };
          if (import.meta.env?.DEV) console.debug('[sync] WS message', { type: msg.type, scene_id: msg.scene_id, chars: msg.characters?.length });
          if (msg.type === 'pong') {
            lastPongAt = Date.now();
            setLive(true);
          } else if (msg.type === 'dice_roll' && msg.roll) {
            setLive(true);
            onDiceRollRef.current?.(msg.roll);
          } else if (msg.type === 'revision' && msg.revision) {
            setLive(true);
            void applyRevision(msg.revision);
          } else if (msg.type === 'scene_characters' && msg.scene_id) {
            setLive(true);
            // Camino barato: un token se movio. NO se baja el snapshot.
            applySceneCharacters(msg.scene_id, msg.characters ?? []);
          } else if (msg.type === 'marker') {
            setLive(true);
            onMarkerRef.current?.({ x: msg.x ?? 0, z: msg.z ?? 0, color: msg.color, ttl_ms: msg.ttl_ms });
          } else if (msg.type === 'vfx') {
            setLive(true);
            onVfxRef.current?.({ type: (msg as { vfx_type?: string }).vfx_type ?? 'fire', from: (msg as { from?: [number, number, number] }).from ?? [0, 0.6, 0], to: (msg as { to?: [number, number, number] }).to ?? [0, 0.6, 0] });
          } else if (msg.type === 'combat_pending') {
            setLive(true);
            const p = (msg as { pending?: unknown }).pending;
            onCombatPendingRef.current?.(
              Array.isArray(p)
                ? p as PendingInitiativeResponse['combatants']
                : null,
              typeof msg.character_id === 'string' ? msg.character_id : null
            );
          } else if (msg.type === 'combat_turn') {
            setLive(true);
            onCombatTurnRef.current?.({
              sceneId: typeof msg.scene_id === 'string' ? msg.scene_id : '',
              status: typeof msg.status === 'string' ? msg.status : 'active',
              combatant: msg.combatant ?? null,
            });
          } else if (msg.type === 'asset_shared') {
            setLive(true);
            onAssetSharedRef.current?.();
          }
        } catch {
          // mensaje no JSON: ignorar
        }
      };
      sock.onclose = () => {
        if (cancelled) return;
        stopHeartbeat();
        if (ws === sock) {
          ws = null;
          if (wsRef.current === sock) wsRef.current = null;
        }
        setLive(false);
        setWsOpen(false);
        const stable = openedAt > 0 && Date.now() - openedAt > 5000;
        openedAt = 0;
        wsAttempt = stable ? 0 : wsAttempt + 1;
        wsNextAttemptAt = Date.now() + wsReconnectDelay(wsAttempt);
        scheduleNextPoll();
      };
    };

    connectWs();
    scheduleNextPoll();
    return () => {
      cancelled = true;
      ac.abort();
      window.clearTimeout(timer);
      stopHeartbeat();
      if (ws) ws.close();
      if (wsRef.current === ws) wsRef.current = null;
      setWsOpen(false);
    };
  }, [code, joined, fetchSnapshot, applySnapshot, fetchMyChar, syncNotesDraft, choiceRef, applySceneCharacters]);

  const sendWs = useCallback((msg: Record<string, unknown>) => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return false;
    try {
      ws.send(JSON.stringify(msg));
      return true;
    } catch {
      return false;
    }
  }, []);

  return {
    data,
    myChar,
    choice,
    pickerOpen,
    loading,
    error,
    live,
    wsOpen,
    panelRevision,
    notesDraft,
    fading,
    setNotesDraft,
    setChoice,
    setPickerOpen,
    setMyChar,
    syncNotesDraft,
    setFading,
    fetchMyChar,
    sendWs,
  };
}
