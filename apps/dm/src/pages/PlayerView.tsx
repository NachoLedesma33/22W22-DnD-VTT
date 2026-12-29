import { useEffect, useState, useRef, useCallback, useMemo, Suspense, lazy } from 'react';
import { useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import AudioSettingsMenu from '@/components/AudioSettingsMenu';
import i18n from '@/lib/i18n';
import { BookOpen, CalendarDays, Dices, Flame, Flashlight, FolderOpen, Target, Volume2, VolumeX, ArrowLeft, ArrowRight, ArrowUp, ArrowDown, RotateCcw, RotateCw, Printer, Download, Activity, Package, Sparkles, Image as ImageIcon, StickyNote } from 'lucide-react';
const SceneRenderer = lazy(() => import('@/components/SceneRenderer'));
import AssetTray from '@/components/AssetTray';
import { InitiativeDiceTray } from '@/components/InitiativeDiceTray';
const DiceRoller = lazy(() => import('@/components/DiceRoller'));
import { PlayerPanelToggles, PlayerPanels, type PlayerPanelId, type PlayerPanelToggle } from '@/components/player/PlayerPanels';
import HudPanel from '@/components/HudPanel';
import { STATUS_OPTIONS } from '@/lib/statusMarkers';
import { abilityIconView, abilityFallbackGlyph } from '@/lib/abilityIcons';
import TopBar from '@/components/TopBar';
import MinimizedBar from '@/components/MinimizedBar';
import { Island, type IslandItem } from '@/components/ui/Island';
import { AnimatePresence, motion } from 'motion/react';
import ToastContainer from '@/components/ToastContainer';
import { rollToToast, useToastQueue } from '@/lib/toastQueue';
import {
  api,
  type Character,
  type DiceRollResponse,
  type PendingInitiativeResponse,
  type SharedAudioTrack,
  type Spell,
} from '@/lib/api';
import { checkWallCollision, extractZonePolygons, extractPortals, crossZoneBorder, extractBlockingWallLines } from '@/lib/wall-collision';
import { sceneWorldHeight, sceneWorldSize } from '@/lib/sceneWorld';
import { mapSurfaceAt } from '@/lib/surfaceHeight';
import { usePlayerSync, type Choice } from '@/lib/usePlayerSync';
import { type CharPos } from '@/lib/playerVision';
import { buildOccluders } from '@/lib/lightOcclusion';
import { countVisibleCells, type PerceptionMask } from '@/lib/playerPerception';
import { packReveal, revealSignature } from '@/lib/revealMask';
import { computeSensed, sensedIds as sensedIdSet, type SensedChar } from '@/lib/playerSense';
import { loadExplored, saveExplored } from '@/lib/exploredMemory';
import { getRoomSkin } from '@/lib/roomSkins';
import { useNetworkQuality } from '@/lib/netQuality';
import type { VisionConfig } from '@core/domain/types';
import type { FogRegion } from '@/lib/fogMask';
import type { LosJob } from '@/lib/losWorker';
import { DEFAULT_RENDER_MODE } from '@/lib/overlayY';
import { getSharedAudio, normalizeSharedAudio, setSharedAudio, useAudioSettings } from '@/lib/audioSettings';
import { AmbientMixer, AMBIENT_TRACKS, type AmbientScene } from '@/lib/ambientAudio';
import { staticUrl } from '@/lib/staticUrl';
import { vfxDurationMs, type VfxType } from '@/lib/vfxParticles';
import { createLatestWinsSender } from '@/lib/latestWins';

const API_BASE = '/api';
const vfxFingerprint = (type: VfxType, from: [number, number, number], to: [number, number, number]) =>
  `${type}|${from[0].toFixed(3)}|${from[2].toFixed(3)}|${to[0].toFixed(3)}|${to[2].toFixed(3)}`;
const LOS_MAX_GRID = 800;
const losResolution = (visionRange: number, mapW: number, mapH: number) =>
  Math.max(visionRange <= 8 ? 0.08 : visionRange <= 16 ? 0.12 : 0.18, Math.max(mapW, mapH) / LOS_MAX_GRID);
const VIDA_LABELS: Record<string, string> = {
  vigor: 'V',
  intelligence: 'I',
  dexterity: 'D',
  cunning: 'A',
};
const VFX_GROUPS: Array<{ label: string; color: string; items: Array<[VfxType, string]> }> = [
  {
    label: 'Elemental',
    color: '#f97316',
    items: [
      ['fire', 'Fuego'], ['ice', 'Hielo'], ['lightning', 'Rayo'], ['thunder', 'Trueno'],
      ['flamethrower', 'Lanzallamas'], ['frostnova', 'Nova de hielo'], ['meteor', 'Meteoro'],
      ['chainlightning', 'Rayo en cadena'], ['icespear', 'Lanza de hielo'], ['hail', 'Granizo'],
      ['earthquake', 'Terremoto'], ['sonicwave', 'Onda sónica'],
    ],
  },
  {
    label: 'Soporte y sombra',
    color: '#a78bfa',
    items: [
      ['heal', 'Sanación'], ['poison', 'Veneno'], ['holy', 'Sagrado'],
      ['shadow', 'Sombra'], ['void', 'Vacío'], ['arcane', 'Arcano'],
      ['vines', 'Enredaderas'], ['toxiccloud', 'Nube tóxica'], ['gravityfield', 'Campo de gravedad'],
      ['barrier', 'Barrera de energía'], ['lifedrain', 'Drenaje de vida'], ['hex', 'Maldición'],
    ],
  },
  {
    label: 'Proyectiles',
    color: '#38bdf8',
    items: [
      ['arrow', 'Flecha'], ['arrowrain', 'Lluvia de flechas'],
      ['throwingknife', 'Cuchillo arrojadizo'], ['javelin', 'Jabalina'],
      ['gunshot', 'Disparo'], ['burstfire', 'Ráfaga'], ['forcepush', 'Empujón arcano'],
    ],
  },
  {
    label: 'Cuerpo a cuerpo',
    color: '#94a3b8',
    items: [
      ['slash', 'Cuchillazo'], ['cleave', 'Espadazo'], ['punch', 'Puñetazo'], ['slam', 'Martillazo'],
      ['bleed', 'Hemorragia'],
    ],
  },
];
const VFX_LABELS = VFX_GROUPS.flatMap((g) => g.items);

function abilityIconChip(icon: string | null, name: string) {
  const view = abilityIconView(icon);
  if (!view) return <span className="text-white">{abilityFallbackGlyph(name)}</span>;
  if (view.kind === 'glyph') return <span>{view.glyph}</span>;
  return <img src={view.url} alt="" className="w-full h-full object-cover" loading="lazy" decoding="async" />;
}

// MiniModelPreview 3D removed from picker for load perf; portrait/initials fallback below.

function attrSymbol(v: string): string {
  if (v === '+') return '+';
  if (v === '-') return '\u2212';
  return '/';
}

function pvColor(current: number, max: number): string {
  const pct = max > 0 ? current / max : 0;
  if (pct > 0.5) return '#4ade80';
  if (pct > 0.25) return '#facc15';
  return '#ef4444';
}

function StatBar({
  label,
  current,
  max,
}: {
  label: string;
  current: number;
  max: number;
}) {
  const pct = max > 0 ? Math.min(100, Math.max(0, (current / max) * 100)) : 0;
  return (
    <div className="flex items-center gap-2">
      <span className="w-5 text-[10px] text-white shrink-0">{label}</span>
      <div className="flex-1 h-2 rounded bg-black/60 overflow-hidden border border-[var(--bg-tertiary)]">
        <div
          className="h-full rounded transition-all duration-500"
          style={{ width: `${pct}%`, backgroundColor: label === 'PV' ? pvColor(current, max) : '#60a5fa' }}
        />
      </div>
      <span className="text-[11px] text-[var(--text-primary)] tabular-nums w-14 text-right shrink-0">
        {current}/{max} {label}
      </span>
    </div>
  );
}

export default function PlayerView() {
  const { t } = useTranslation();
  const { code } = useParams<{ code: string }>();
  const [audioOn, setAudioOn] = useState(true);
  const audioRef = useRef<HTMLAudioElement>(null);
  const [audioStarted, setAudioStarted] = useState(false);
  // Ambiente compartido: mixer fuera del poll (POLL_MS). Se crea tras el gesto
  // de elegir personaje y se apaga si no hay sesión activa.
  const ambientMixerRef = useRef<AmbientMixer | null>(null);
  const ambientSceneRef = useRef<AmbientScene | null>(null);
  const ambientCustomRef = useRef<SharedAudioTrack | null>(null);
  const [ambientScene, setAmbientScene] = useState<AmbientScene | null>(null);
  const audioLevels = useAudioSettings();
  const [sheetTab, setSheetTab] = useState<'stats' | 'inventory' | 'spells' | 'notes' | 'assets'>('stats');
  const [grimorioOpen, setGrimorioOpen] = useState(false);
  const [grimorioDetail, setGrimorioDetail] = useState<Spell | null>(null);
  const [notesSaving, setNotesSaving] = useState(false);
  const [usingSpellId, setUsingSpellId] = useState<string | null>(null);
  const [showDiceRoller, setShowDiceRoller] = useState(false);
  // Paneles de información del jugador (misiones, calendario, documentos): un
  // estado en vez de uno por panel, y los botones salen de la misma fuente.
  const [openPanels, setOpenPanels] = useState<Partial<Record<PlayerPanelId, boolean>>>({});
  const togglePanel = useCallback((id: PlayerPanelId) => {
    setOpenPanels((prev) => ({ ...prev, [id]: !prev[id] }));
  }, []);
  const closePanel = useCallback((id: PlayerPanelId) => {
    setOpenPanels((prev) => (prev[id] ? { ...prev, [id]: false } : prev));
  }, []);
  const { toasts: toastQueue, push, pushMany, dismiss } = useToastQueue();
  const [pendingRolls, setPendingRolls] = useState<
    PendingInitiativeResponse['combatants']
  >([]);
  const [rollingInit, setRollingInit] = useState(false);
  const [initiativeRollTarget, setInitiativeRollTarget] = useState<
    PendingInitiativeResponse['combatants'][number] | null
  >(null);
  const [initiativeRollError, setInitiativeRollError] = useState<string | null>(null);
  const autoOpenedInitiativeIds = useRef(new Set<string>());
  const pendingRollsRef = useRef<PendingInitiativeResponse['combatants']>([]);
  // Combatiente en turno (iniciativa). Lo empuja el WS y, como respaldo, un poll
  // de `getActive`. `null` = combate sin turno visible o terminado.
  const [activeTurnCombatant, setActiveTurnCombatant] = useState<{
    sceneCharId: string | null;
    entityId: string;
    entityType: string;
    instanceName: string | null;
  } | null>(null);
  const initiativeRollTargetRef = useRef<
    PendingInitiativeResponse['combatants'][number] | null
  >(null);
  const setPendingInitiativeRolls = useCallback((
    pending: PendingInitiativeResponse['combatants'],
    characterId: string | null
  ) => {
    pendingRollsRef.current = pending;
    setPendingRolls(pending);
    if (!characterId || initiativeRollTargetRef.current) return;
    const nextPending = pending.find(
      (item) => !autoOpenedInitiativeIds.current.has(item.combatant_id)
    );
    if (!nextPending) return;
    autoOpenedInitiativeIds.current.add(nextPending.combatant_id);
    initiativeRollTargetRef.current = nextPending;
    setInitiativeRollError(null);
    setShowDiceRoller(false);
    setInitiativeRollTarget(nextPending);
  }, []);
  const openInitiativeRoll = useCallback((
    pending: PendingInitiativeResponse['combatants'][number]
  ) => {
    autoOpenedInitiativeIds.current.add(pending.combatant_id);
    initiativeRollTargetRef.current = pending;
    setInitiativeRollError(null);
    setShowDiceRoller(false);
    setInitiativeRollTarget(pending);
  }, []);
  const closeInitiativeRollAndContinue = useCallback(() => {
    initiativeRollTargetRef.current = null;
    setInitiativeRollTarget(null);
    const nextPending = pendingRollsRef.current.find(
      (item) => !autoOpenedInitiativeIds.current.has(item.combatant_id)
    );
    if (!nextPending) return;
    autoOpenedInitiativeIds.current.add(nextPending.combatant_id);
    initiativeRollTargetRef.current = nextPending;
    setInitiativeRollError(null);
    setShowDiceRoller(false);
    setInitiativeRollTarget(nextPending);
  }, []);
  const [wasdTarget, setWasdTarget] = useState<{ x: number; z: number; rotation: number } | null>(null);
  const [draggingCharId, setDraggingCharId] = useState<string | null>(null);
  const [shareLight, setShareLight] = useState(() => {
    try { return localStorage.getItem(`roleito:pv:${code}:sharelight`) !== '0' } catch { return true }
  });
  const [askingLight, setAskingLight] = useState(false);
  const [imageAspect, setImageAspect] = useState(1);
  // Velocidad de movimiento LOCAL de la ficha propia (slider del POV), persistida
  // por campaña. Multiplica la base del cliente. No toca a otros POVs: ellos
  // interpolan posiciones del servidor y por eso se ven fluidos a cualquier
  // velocidad (la tasa de envío por WS sube aparte para acompañar).
  const [moveSpeedMul, setMoveSpeedMul] = useState(() => {
    try {
      const raw = localStorage.getItem(`roleito:pv:${code}:speed`);
      const v = raw ? Number.parseFloat(raw) : Number.NaN;
      if (Number.isFinite(v) && v >= 0.5 && v <= 5) return v;
    } catch {}
    return 2;
  });
  const moveSpeedMulRef = useRef(moveSpeedMul);
  useEffect(() => { moveSpeedMulRef.current = moveSpeedMul; }, [moveSpeedMul]);
  useEffect(() => {
    try { localStorage.setItem(`roleito:pv:${code}:speed`, String(moveSpeedMul)); } catch {}
  }, [code, moveSpeedMul]);

  const [markers, setMarkers] = useState<Array<{ id: number; x: number; z: number; color: string }>>([]);
  const [vfx, setVfx] = useState<Array<{ id: number; type: VfxType; from: [number, number, number]; to: [number, number, number]; startedAt: number; duration: number }>>([]);
  const localVfxEchoRef = useRef<Map<string, number>>(new Map());
  const [vfxMenuOpen, setVfxMenuOpen] = useState(false);
  const [pendingVfx, setPendingVfx] = useState<VfxType | null>(null);
  const [assetRefreshKey, setAssetRefreshKey] = useState(0);
  const handleAspectChange = useCallback((a: number) => {
    if (Number.isFinite(a) && a > 0) setImageAspect(a);
  }, []);
  const myCharRef = useRef<Character | null>(null);
  // Teclas activas (teclado + D-pad táctil). Compartido por el loop de movimiento.
  const keysPressedRef = useRef(new Set<string>());

  const choiceRef = useRef<Choice>(null);
  const sceneIdRef = useRef<string | null>(null);
  const wasdTargetRef = useRef<{ x: number; z: number; rotation: number } | null>(null);
  const lastRollTsRef = useRef<number>(Date.now());
  // Sync con el DM: join inicial, WebSocket y poll de revisions. Los refs se
  // crean acá porque el loop de movimiento también los usa.
  const {
    data, myChar, choice, pickerOpen, loading, error, live, wsOpen, panelRevision,
    notesDraft, fading, setNotesDraft, setChoice, setPickerOpen, setMyChar,
    syncNotesDraft, fetchMyChar, sendWs,
  } = usePlayerSync(code, { sceneIdRef, choiceRef, wasdTargetRef, onMarker: (m) => {
    const id = Date.now();
    setMarkers((prev) => [...prev, { id, x: m.x, z: m.z, color: m.color ?? '#facc15' }]);
    window.setTimeout(() => setMarkers((prev) => prev.filter((p) => p.id !== id)), m.ttl_ms ?? 3000);
  }, onVfx: (v) => {
    const from = v.from;
    const to = v.to;
    const key = vfxFingerprint(v.type as VfxType, from, to);
    const echoedAt = localVfxEchoRef.current.get(key);
    if (echoedAt && Date.now() - echoedAt < 3000) {
      localVfxEchoRef.current.delete(key);
      return;
    }
    const dur = vfxDurationMs(v.type as VfxType);
    const effect = { id: Date.now(), type: v.type as VfxType, from, to, startedAt: performance.now(), duration: dur };
    setVfx((prev) => [...prev, effect]);
    window.setTimeout(() => setVfx((prev) => prev.filter((e) => e.id !== effect.id)), dur + 400);
  }, onCombatPending: (pending, messageCharacterId) => {
    const charId = choiceRef.current?.kind === 'character' ? choiceRef.current.id : null;
    if (charId && charId === messageCharacterId) {
      setPendingInitiativeRolls(
        (pending ?? []).filter((item) => item.entity_id === charId),
        charId
      );
    }
  }, onAssetShared: () => {
    void loadAssets();
  }, onCombatTurn: (turn) => {
    // Turno empujado por el DM: remarca el token en su POV y avisa si es el suyo.
    if (turn.sceneId !== sceneIdRef.current) return;
    setActiveTurnCombatant(
      turn.status === 'active' && turn.combatant
        ? {
            sceneCharId: turn.combatant.scene_char_id,
            entityId: turn.combatant.entity_id,
            entityType: turn.combatant.entity_type,
            instanceName: turn.combatant.instance_name,
          }
        : null
    );
  }, onDiceRoll: (roll) => {
    // Tirada de cualquier POV por WS: toast inmediato. El poll de respaldo
    // (30s con WS vivo) o la dedupe por id evitan duplicados.
    lastRollTsRef.current = Date.now();
    push(rollToToast(roll));
  } });

  // Precalienta los GLB del ambiente apenas llega el snapshot: la descarga
  // corre en paralelo con los chunks de three-vendor/SceneRenderer en vez de
  // arrancar cuando React.lazy resuelve. El HTTP cache del preview
  // (max-age=3600 en estáticos públicos) hace que el GLTFLoader los reuse.
  // Las deps son las URLs (strings): una revisión del DM no re-dispara el fetch.
  const slowNet = useNetworkQuality() === 'slow';
  const envSkinUrl = data ? getRoomSkin(data.room_skin).modelUrl : undefined;
  const envBgUrl = data ? staticUrl(data.background_path) : null;
  useEffect(() => {
    // En red lenta el skin del room puede pesar decenas de MB: se baja con
    // prioridad baja para no competir con el JS, el snapshot y el mapa, pero
    // se descarga y renderiza igual — nada queda a mitad de carga.
    const jobs: Array<[string, 'high' | 'low']> = [];
    if (envSkinUrl) jobs.push([envSkinUrl, slowNet ? 'low' : 'high']);
    if (envBgUrl && /\.(glb|gltf)(\?|#|$)/i.test(envBgUrl)) jobs.push([envBgUrl, 'high']);
    for (const [url, priority] of jobs) {
      void fetch(url, { priority } as RequestInit).catch(() => {});
    }
  }, [envSkinUrl, envBgUrl, slowNet]);

  // Mientras baja el chunk 3D, el fondo 2D (si la escena lo tiene) se muestra
  // como preview: el jugador ve el mapa real en vez de una pantalla negra, y
  // la textura queda warm en caché para cuando monte el WebGL.
  const bgPreviewUrl = envBgUrl && /\.(png|jpe?g|webp|gif|avif|bmp|svg)(\?|#|$)/i.test(envBgUrl)
    ? envBgUrl
    : null;

  // Preload retrato LCP lo antes posible: el snapshot del invite ya trae
  // `portrait_path` en `player_characters`, así que en cuanto se conoce la
  // elección (localStorage o picker) arrancamos la descarga sin esperar el
  // fetch completo de la ficha (`fetchMyChar`), que es un RTT extra.
  const choicePortraitPath = useMemo(() => {
    if (!data || choice?.kind !== 'character') return null;
    return data.player_characters.find((p) => p.id === choice.id)?.portrait_path ?? null;
  }, [data, choice]);
  const lcpPortraitPath = myChar?.portrait_path ?? choicePortraitPath;
  useEffect(() => {
    const url = lcpPortraitPath ? staticUrl(lcpPortraitPath) : null;
    if (!url) return;
    const id = 'pv-lcp-preload';
    let link = document.getElementById(id) as HTMLLinkElement | null;
    if (!link) {
      link = document.createElement('link');
      link.id = id;
      link.rel = 'preload';
      link.as = 'image';
      document.head.appendChild(link);
    }
    link.href = url;
    link.setAttribute('fetchpriority', 'high');
    return () => { link?.remove(); };
  }, [lcpPortraitPath]);

  const vfxAllowed = choice?.kind === 'character'
    && !!data?.player_characters.find((p) => p.id === choice.id)?.can_use_vfx;

  const loadAssets = useCallback(() => {
    setAssetRefreshKey((k) => k + 1);
  }, []);

  // Poll assets as fallback (WS may not deliver). Slow when WS live to cut tunnel RTT load.
  useEffect(() => {
    if (!data?.campaign_id || choice?.kind !== 'character') return;
    const ms = live ? 60000 : 10000;
    let timer: number;
    const schedule = () => {
      timer = window.setTimeout(() => {
        if (document.visibilityState !== 'hidden') setAssetRefreshKey((k) => k + 1);
        schedule();
      }, ms);
    };
    schedule();
    return () => clearTimeout(timer);
  }, [data?.campaign_id, choice?.kind, live]);

  useEffect(() => {
    void loadAssets();
  }, [loadAssets]);
  const dataRef = useRef<typeof data>(null);
  const lastMoveAtRef = useRef(0);
  const lastMoveDirRef = useRef(0);
  const moveSenderRef = useRef<ReturnType<typeof createLatestWinsSender<{ x: number; z: number; rotation: number }>> | null>(null);
  const moveSenderKeyRef = useRef<string | null>(null);

  const campaignId = data?.campaign_id;
  useEffect(() => {
    if (!code || !campaignId) return;
    let cancelled = false;
    let timer: number;

    const pollRolls = async () => {
      try {
        if (document.visibilityState !== 'hidden') {
          const newRolls = await api.rolls.recent(campaignId, lastRollTsRef.current);
          if (cancelled) return;
          if (newRolls.length > 0) {
            lastRollTsRef.current = Date.now();
            pushMany(newRolls.map(rollToToast));
          }
        }
      } catch {
        // best-effort
      }
      if (!cancelled) timer = window.setTimeout(pollRolls, live ? 30000 : 2000);
    };

    timer = window.setTimeout(pollRolls, live ? 30000 : 2000);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [code, campaignId, live, pushMany]);

  useEffect(() => {
    if (audioStarted) return;
    const unlock = () => setAudioStarted(true);
    window.addEventListener('pointerdown', unlock, { once: true });
    window.addEventListener('keydown', unlock, { once: true });
    return () => {
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
    };
  }, [audioStarted]);

  // Ambiente: audio de la escena activa (loop). Arranca tras el gesto del jugador.
  useEffect(() => {
    if (!data) return;
    const el = audioRef.current;
    if (!data.audio_path) {
      el?.pause();
      return;
    }
    const url = staticUrl(data.audio_path);
    if (!url || !el) return;
    if (el.getAttribute('src') !== url) {
      el.src = url;
      el.load();
    }
    if (audioStarted && audioOn) {
      void el.play().catch(() => {});
    }
  }, [data, choice, audioOn, audioStarted]);

  // Volumen de audio publicado por el DM: si está sincronizado, todos los POV
  // siguen estos valores y los sliders del jugador quedan bloqueados.
  useEffect(() => {
    setSharedAudio(normalizeSharedAudio(data?.audio));
  }, [data?.audio]);

  // Ambiente: el mixer sigue la escena publicada por el DM. Sin sesión (join,
  // personaje o WebSocket caído) o con el ambiente silenciado, se descarta.
  useEffect(() => {
    const shared = getSharedAudio();
    const scene = shared?.scene ?? null;
    const custom = shared?.custom_tracks?.[0] ?? null;
    const active = !!live && !!choice && audioOn && audioStarted && (scene !== null || !!custom);
    if (!active) {
      ambientMixerRef.current?.dispose();
      ambientMixerRef.current = null;
      ambientSceneRef.current = null;
      ambientCustomRef.current = null;
      setAmbientScene(null);
      return;
    }
    if (!ambientMixerRef.current) ambientMixerRef.current = new AmbientMixer(AMBIENT_TRACKS);
    const mixer = ambientMixerRef.current;
    mixer.setVolume(audioLevels.master * audioLevels.ambience);
    if (ambientCustomRef.current?.id !== custom?.id || ambientSceneRef.current !== scene) {
      if (custom) mixer.playCustom(custom);
      else if (scene) mixer.setScene(scene);
      ambientCustomRef.current = custom;
      ambientSceneRef.current = scene;
    }
    setAmbientScene(scene);
  }, [live, choice, audioOn, audioLevels, audioStarted]);

  useEffect(() => () => {
    ambientMixerRef.current?.dispose();
    ambientMixerRef.current = null;
  }, []);

  // Prompt de iniciativa para este jugador. WS-first: con WS abierto evitamos
  // poll HTTP; solo fallback lento si WS cae.
  const charChoiceId = choice?.kind === 'character' ? choice.id : null;
  useEffect(() => {
    pendingRollsRef.current = [];
    setPendingRolls([]);
    closeInitiativeRollAndContinue();
    setInitiativeRollError(null);
    autoOpenedInitiativeIds.current.clear();
  }, [charChoiceId, closeInitiativeRollAndContinue]);

  useEffect(() => {
    if (charChoiceId == null || !data?.campaign_id || !data.scene_id) return;
    const campaignId = data.campaign_id;
    const sceneId = data.scene_id;
    let cancelled = false;
    let timer: number;

    const pollPending = async () => {
      let nextDelay = wsOpen ? 30000 : 5000;
      try {
        if (document.visibilityState !== 'hidden') {
          const p = await api.combat.getPendingRoll(campaignId, sceneId, charChoiceId);
          if (cancelled) return;
          setPendingInitiativeRolls(p?.combatants ?? [], charChoiceId);
          if (!wsOpen) nextDelay = p ? 1500 : 5000;
        }
      } catch {
        // best-effort
      }
      if (!cancelled) timer = window.setTimeout(pollPending, nextDelay);
    };

    timer = window.setTimeout(pollPending, 800);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [
    charChoiceId,
    data?.campaign_id,
    data?.scene_id,
    setPendingInitiativeRolls,
    wsOpen,
  ]);

  // Respaldo del turno: si el WS no empuja `combat_turn` (tunel sin WS o primera
  // carga), el poll de `getActive` mantiene el marcador y el aviso al día. Mismo
  // criterio de "listo" que el tracker del DM (todas las iniciativas tiradas).
  useEffect(() => {
    if (!data?.campaign_id || !data.scene_id) return;
    const campaignId = data.campaign_id;
    const sceneId = data.scene_id;
    let cancelled = false;
    let timer: number;

    const pollTurn = async () => {
      try {
        const combat = await api.combat.getActive(campaignId, sceneId);
        if (cancelled) return;
        const ready =
          !!combat &&
          combat.status === 'active' &&
          combat.combatants.length > 0 &&
          combat.combatants.every(
            (cb) => cb.initiative !== null && cb.pending_roll === 0
          );
        const current = ready && combat
          ? combat.combatants.find((cb) => cb.id === combat.current_combatant_id) ?? null
          : null;
        setActiveTurnCombatant(
          current
            ? {
                sceneCharId: current.scene_char_id,
                entityId: current.entity_id,
                entityType: current.entity_type,
                instanceName: current.instance_name,
              }
            : null
        );
      } catch {
        // best-effort
      }
      if (!cancelled) timer = window.setTimeout(pollTurn, wsOpen ? 5000 : 2500);
    };

    timer = window.setTimeout(pollTurn, 1200);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [data?.campaign_id, data?.scene_id, wsOpen]);

  // Marcador del token en turno (mismo remarcado que ve el DM) y aviso "es tu turno".
  const activeTurnLabel = activeTurnCombatant
    ? activeTurnCombatant.instanceName ??
      data?.characters.find((c) => c.entity_id === activeTurnCombatant.entityId)?.name ??
      myChar?.name ??
      i18n.t('pv.unknownChar', 'Personaje')
    : null;
  const isMyTurn =
    !!activeTurnCombatant &&
    choice?.kind === 'character' &&
    activeTurnCombatant.entityId === choice.id;
  const povActiveCombatant = activeTurnCombatant
    ? {
        sceneCharId: activeTurnCombatant.sceneCharId,
        entityId: activeTurnCombatant.entityId,
        entityType: activeTurnCombatant.entityType,
        label: activeTurnLabel ?? '',
      }
    : null;

  const handleInitiativeRoll = useCallback(async (
    pending: PendingInitiativeResponse['combatants'][number],
    results: number[]
  ): Promise<boolean> => {
    if (choice?.kind !== 'character') return false;
    const value = results[0];
    if (
      results.length !== 1 ||
      !Number.isInteger(value) ||
      value < 1 ||
      value > 6
    ) {
      setInitiativeRollError('El tablero no devolvió un resultado válido de d6.');
      return false;
    }
    setRollingInit(true);
    setInitiativeRollError(null);
    try {
      await api.combat.initiativeRoll(pending.campaign_id, pending.combat_id, {
        combatant_id: pending.combatant_id,
        dice_type: 6,
        initiative: value,
      });
      push(
        rollToToast({
          id: `init-${Date.now()}`,
          roller_name: myChar?.name ?? i18n.t('pv.rollerYou', 'Tú'),
          dice_type: 6,
          count: 1,
          results: [value],
          total: value,
          label: i18n.t('pv.initiativeRoll', 'Iniciativa'),
          created_at: new Date().toISOString(),
        } as DiceRollResponse)
      );
      setPendingInitiativeRolls(
        pendingRollsRef.current.filter(
          (item) => item.combatant_id !== pending.combatant_id
        ),
        choice.id
      );
      return true;
    } catch (rollError) {
      setInitiativeRollError(
        rollError instanceof Error
          ? rollError.message
          : 'No se pudo guardar la iniciativa. Podés reintentar el mismo resultado.'
      );
      return false;
    } finally {
      setRollingInit(false);
    }
  }, [
    choice,
    myChar,
    push,
    setPendingInitiativeRolls,
  ]);

  // Keep refs in sync
  useEffect(() => { myCharRef.current = myChar; }, [myChar]);
  useEffect(() => { dataRef.current = data; }, [data]);
  useEffect(() => { wasdTargetRef.current = wasdTarget; }, [wasdTarget]);

  const mySceneCharId = useMemo(() => {
    if (choice?.kind !== 'character' || !data) return null
    return data.characters.find(
      (ch) => ch.type === 'character' && data.player_characters.some((p) => p.id === ch.entity_id && p.id === choice.id)
    )?.id ?? null
  }, [choice, data])

  useEffect(() => {
    if (!data?.background_path) return
    const img = new Image()
    img.onload = () => {
      if (img.width && img.height) setImageAspect(img.width / img.height)
    }
    img.src = staticUrl(data.background_path)!
  }, [data?.background_path])

  const visionCharPos = useMemo(() => {
    const m = new Map<string, CharPos>()
    if (!data) return m
    for (const c of data.characters) m.set(c.id, { x: c.x, z: c.z })
    if (mySceneCharId && wasdTarget) {
      const coneRotation = lastMoveDirRef.current ?? wasdTarget.rotation
      m.set(mySceneCharId, { x: wasdTarget.x, z: wasdTarget.z, rotation: coneRotation, facingOffset: data.characters.find((c) => c.id === mySceneCharId)?.facing_offset ?? 0 })
    }
    return m
  }, [data, mySceneCharId, wasdTarget])

  // Por ref y no por dependencia del efecto: el intervalo de 250ms no se puede
  // reiniciar en cada snapshot o la percepción se queda sin recalcular.
  const visionCharPosRef = useRef(visionCharPos)
  useEffect(() => { visionCharPosRef.current = visionCharPos }, [visionCharPos])

  // Memoria de lo explorado (paso 6): se lee al entrar a la escena y se pasa al
  // worker. Solo se acumula si el DM encendió `remember_explored` en esta escena.
  const mapScale = data?.map_scale ?? 1
  const mapperH = sceneWorldHeight(mapScale)
  const mapperW = mapperH * imageAspect

  useEffect(() => {
    const d = dataRef.current
    if (!d?.campaign_id || !d?.scene_id || !d.remember_explored) {
      exploredRef.current = null
      return
    }
    const { w: mapW, h: mapH } = mapperRef.current
    if (mapW <= 0 || mapH <= 0) return
    const sc = d.characters.find((c) => c.id === mySceneCharId)
    const visionRange = sc?.vision_range ?? 6
    const res = visionRange <= 8 ? 0.08 : visionRange <= 16 ? 0.12 : 0.18
    const cols = Math.ceil(mapW / res)
    const rows = Math.ceil(mapH / res)
    exploredRef.current = loadExplored(d.campaign_id, d.scene_id, cols, rows)
  }, [data?.campaign_id, data?.scene_id, data?.remember_explored, mySceneCharId, mapperW, mapperH])

  // Percepción (worker + throttle): una sola máscara de alpha con LoS, luz y la
  // niebla del DM ya resueltas (PLAN-VISION-PERCEPCION.md §4.1). Antes esto eran
  // polígonos que competían por zIndex y la visión ganaba contra la niebla siempre.
  // El mask (10K+ DDA rays) corre en un Web Worker para no bloquear el render thread.
  const [perception, setPerception] = useState<PerceptionMask | null>(null)
  // Criaturas que el personaje detecta pero no ve (blindsight/tremorsense/
  // truesight, `lib/playerSense.ts`). Se recalcula con cada máscara del worker.
  const [sensed, setSensed] = useState<SensedChar[]>([])
  const mySceneCharIdRef = useRef<string | null>(null)
  useEffect(() => { mySceneCharIdRef.current = mySceneCharId }, [mySceneCharId])
  const mapperRef = useRef({ w: mapperW, h: mapperH })
  useEffect(() => { mapperRef.current = { w: mapperW, h: mapperH } }, [mapperW, mapperH])
  const lastLosRef = useRef<{ x: number; z: number; sig: string; jobId: number } | null>(null)
  const workerRef = useRef<Worker | null>(null)
  const lastItemsKeyRef = useRef<string | null>(null)
  const exploredRef = useRef<Uint8Array | null>(null)
  // Firma de la ultima mascara aplicada: si el worker devuelve la misma, no hace
  // falta re-renderizar la escena (fog + sensed) entera.
  const lastPerceptionSigRef = useRef('__init__')

  useEffect(() => {
    const worker = new Worker(new URL('../lib/losWorker.ts', import.meta.url), { type: 'module' })
    worker.onmessage = (e: MessageEvent) => {
      const msg = e.data as { kind: string; jobId: number; mask: PerceptionMask | null; explored: Uint8Array | null }
      if (msg?.kind !== 'los') return
      if (!lastLosRef.current || msg.jobId !== lastLosRef.current.jobId) return
      // El worker corre ~12/s; de pie la mascara es identica. Si no cambio, no
      // re-renderizar la escena entera (fog + sensed): ese rebuild era el stutter
      // que se veia como "pocos fps" al mirar/interactuar quieto.
      const sig = msg.mask ? revealSignature(msg.mask.data) : ''
      if (sig === lastPerceptionSigRef.current) return
      lastPerceptionSigRef.current = sig
      setPerception(msg.mask)
      // Detección de criaturas (sentidos especiales): con la máscara fresca y
      // la posición actual, no la del render anterior.
      const sd = dataRef.current
      const myId = mySceneCharIdRef.current
      const mySc = sd?.characters.find((c) => c.id === myId)
      if (sd && myId && mySc && msg.mask) {
        const p = wasdTargetRef.current ?? { x: mySc.x, z: mySc.z }
        const { w, h } = mapperRef.current
        setSensed(
          computeSensed(
            sd.characters.map((c) => ({ sceneCharId: c.id, x: c.x, z: c.z })),
            myId,
            { x: p.x, z: p.z },
            { type: mySc.vision_type ?? 'normal', range: mySc.vision_range ?? 6 },
            msg.mask,
            { width: w, height: h },
          ),
        )
      } else {
        setSensed([])
      }
      // Guardar lo acumulado para la próxima sesión (solo si el DM la pidió).
      const d = dataRef.current
      if (msg.explored && d?.scene_id) {
        const cols = msg.mask?.cols ?? 0
        const rows = msg.mask?.rows ?? 0
        if (cols > 0 && rows > 0) {
          saveExplored(d.campaign_id, d.scene_id, msg.explored, cols, rows)
          exploredRef.current = msg.explored
        }
      }
    }
    workerRef.current = worker
    return () => { worker.terminate(); workerRef.current = null }
  }, [])

  useEffect(() => {
    if (!mySceneCharId) return
    const timer = window.setInterval(() => {
      const d = dataRef.current
      if (!d) return
      const sc = d.characters.find((c) => c.id === mySceneCharIdRef.current)
      if (!sc || !workerRef.current) return
      const pos = wasdTargetRef.current ?? { x: sc.x, z: sc.z, rotation: sc.rotation ?? 0 }
      const visionType = sc.vision_type ?? 'normal'
      const visionRange = sc.vision_range ?? 6
      const items = d.items ?? []
      const itemsKey = `${d.scene_id ?? ''}|${items.length}|${items.map((i) => i.id).join(',')}`
      const sigLine = `${visionType}|${visionRange}|${itemsKey}|${shareLight}`
      const last = lastLosRef.current
      // El umbral es chico a proposito: con el WASD el jugador avanza 0.15
      // por tecla, asi que con 0.25 el trabajo de vision no se reenviaba
      // hasta la segunda tecla y el circulo iluminado se quedaba atras ✗.
      if (last && Math.hypot(pos.x - last.x, pos.z - last.z) < 0.03 && last.sig === sigLine) return
      const { w: mapW, h: mapH } = mapperRef.current
      if (mapW <= 0 || mapH <= 0) return
      const visions: VisionConfig[] = [{
        type: visionType as VisionConfig['type'],
        range: visionRange,
        dimRange: visionType === 'normal' ? visionRange * 0.5 : 0,
      }]
      const res = losResolution(visionRange, mapW, mapH)
      const jobId = (last?.jobId ?? 0) + 1
      lastLosRef.current = { x: pos.x, z: pos.z, sig: sigLine, jobId }
      const job: LosJob = {
        kind: 'los',
        jobId,
        itemsKey,
        items: lastItemsKeyRef.current === itemsKey ? undefined : items,
        sceneCharId: sc.id,
        entityId: sc.entity_id,
        x: pos.x,
        z: pos.z,
        rotation: pos.rotation ?? 0,
        visions,
        mapW,
        mapH,
        res,
        // El worker no ve a los tokens: las antorchas pegadas a uno/from otro
        // salen de acá, y sin esto el cono propio no seguiría el facing.
        charPos: Object.fromEntries(visionCharPosRef.current),
        shareCarriedLights: shareLight,
        // Memoria de lo explorado (paso 6): solo con la política del DM.
        explored: exploredRef.current,
        accumulate: Boolean(data?.remember_explored),
      }
      lastItemsKeyRef.current = itemsKey
      workerRef.current.postMessage(job)
    }, 80)
    return () => clearInterval(timer)
  }, [mySceneCharId, shareLight])

  // SceneRenderer recibe los cálculos, no los hace: la niebla que ve el jugador es
  // su máscara de percepción. Ya no se le pasan los polígonos de niebla de la
  // escena ni los de las luces: la luz entra al mask como dato y la niebla del DM
  // como rol por celda, así que antes competían entre sí por zIndex y el jugador
  // ganaba siempre.
  // N3: el DM ve a un jugador sin luz solo si esta en lo revelado. El jugador
  // publica su mascara de percepcion (la que ya usa para pintar la niebla) y
  // el DM la consulta.
  //
  // Se manda solo cuando cambia de verdad (una firma barata de la mascara) y
  // con throttle: son ~1,5 MB de mascara cruda por envio, no se manda en cada
  // frame. Es best-effort: si falla, el DM ve todo (que es lo de antes) ✓.
  const revealSigRef = useRef<string>('')
  const revealAtRef = useRef(0)
  const revealInFlightRef = useRef(false)
  const revealPendingRef = useRef<PerceptionMask | null>(null)
  const publishReveal = useCallback(
    (mask: PerceptionMask) => {
      const d = dataRef.current
      const c = choiceRef.current
      if (!d || !c || c.kind !== 'character') return
      const sig = revealSignature(mask.data)
      const ahora = Date.now()
      if (sig === revealSigRef.current) return
      if (revealInFlightRef.current || ahora - revealAtRef.current < 1500) {
        revealPendingRef.current = mask
        return
      }
      const sc = d.characters.find((ch) => ch.entity_id === c.id)
      if (!sc) return
      const visionRange = sc.vision_range ?? 6
      const { w: mapW, h: mapH } = mapperRef.current
      const res = losResolution(visionRange, mapW, mapH)
      revealSigRef.current = sig
      revealAtRef.current = ahora
      revealInFlightRef.current = true
      void api.campaigns
        .publishReveal(code ?? '', {
          player_id: c.id,
          cols: mask.cols,
          rows: mask.rows,
          res,
          map_width: mapW,
          map_height: mapH,
          bits: packReveal(mask.data, mask.cols, mask.rows),
        })
        .catch(() => {
          // best-effort: sin reveal, el DM ve todo
        })
        .finally(() => {
          revealInFlightRef.current = false
          const pending = revealPendingRef.current
          revealPendingRef.current = null
          if (pending) window.setTimeout(() => publishReveal(pending), 250)
        })
    },
    [code],
  )

  useEffect(() => {
    if (perception) publishReveal(perception)
  }, [perception, publishReveal])

  const sceneFogRegions = useMemo<FogRegion[]>(() => [], [])
  const sceneOccluders = useMemo(
    () => (data ? buildOccluders(data.items ?? [], mapperW, mapperH) : []),
    [data, mapperW, mapperH],
  )

  const requestLight = useCallback(async () => {
    const d = dataRef.current
    const c = choiceRef.current
    if (!d || !c || c.kind !== 'character') return
    const sc = d.characters.find((ch) => ch.type === 'character' && ch.entity_id === c.id)
    if (!sc || !d.scene_id) return
    setAskingLight(true)
    try {
      await api.lightRequests.create(d.campaign_id, {
        player_id: c.id,
        character_name: myCharRef.current?.name ?? 'player',
        scene_id: d.scene_id,
        token_id: sc.id,
      })
      push({
        id: `asklight-${Date.now()}`,
        rollerName: i18n.t('pv.lightRequestRoller', '🕯️ Petición de luz'),
        diceType: 1,
        count: 1,
        results: [1],
        total: 1,
        label: i18n.t('pv.lightRequestSent', 'solicitud enviada al DM'),
        timestamp: Date.now(),
      })
    } catch {}
    window.setTimeout(() => setAskingLight(false), 5000)
  }, [push]);

  const toggleShareLight = useCallback(() => {
    setShareLight((v) => {
      const next = !v
      try { localStorage.setItem(`roleito:pv:${code}:sharelight`, next ? '1' : '0') } catch {}
      return next
    })
  }, [code])

  useEffect(() => {
    const cur = choice?.kind === 'character' ? choice : null;
    const key = cur && data?.campaign_id && data?.scene_id
      ? `${data.campaign_id}:${data.scene_id}:${cur.id}:player-drag:${wsOpen ? 'ws' : 'http'}`
      : null;
    if (moveSenderKeyRef.current === key) return;
    moveSenderRef.current?.dispose();
    moveSenderKeyRef.current = key;
    moveSenderRef.current = key
      ? createLatestWinsSender(async (target: { x: number; z: number; rotation: number }) => {
          const currentData = dataRef.current;
          const c = choiceRef.current;
          if (!currentData || c?.kind !== 'character' || !currentData.scene_id) return;
          const sceneToken = currentData.characters.find(
            (token) => token.id === mySceneCharIdRef.current && token.entity_id === c.id,
          );
          // Prefer WS: 0 HTTP requests during movement. Fallback HTTP if WS not open.
          const sentByWs = wsOpen && sendWs({
            type: 'player_move',
            scene_id: currentData.scene_id,
            character_id: c.id,
            scene_character_id: sceneToken?.id,
            x: target.x,
            z: target.z,
            rotation: target.rotation,
          });
          if (sentByWs) return;
          try {
            const res = await api.scenes.moveCharacter(currentData.campaign_id, currentData.scene_id, {
              character_id: c.id,
              scene_character_id: sceneToken?.id,
              x: target.x,
              z: target.z,
              rotation: target.rotation,
              source: 'player',
            }) as { ignored?: boolean; x: number; z: number; rotation?: number };
            if (res?.ignored) {
              const serverPos = { x: res.x, z: res.z, rotation: res.rotation ?? target.rotation };
              wasdTargetRef.current = serverPos;
              setWasdTarget(serverPos);
            }
          } catch {
            // best-effort; next move resends latest state
          }
           // WS a ~16/s para que los DEMÁS POVs reciban muestras finas y el
           // interpolador de servidor se vea fluido a cualquier velocidad. Los
           // mensajes de posición por WS son mínimos (~150 B), no es el snapshot.
         }, wsOpen ? 60 : 100)
      : null;
  }, [choice?.kind, choice?.kind === 'character' ? (choice as { kind: 'character'; id: string }).id : null, data?.campaign_id, data?.scene_id, wsOpen, sendWs]);

  useEffect(() => () => { moveSenderRef.current?.dispose(); moveSenderRef.current = null; }, []);

  const reportMove = (x: number, z: number, rotation: number, snap: boolean, final = false) => {
    const currentData = dataRef.current;
    const cur = choiceRef.current;
    if (!currentData || !cur || cur.kind !== 'character') return;

    const mScale = currentData.map_scale ?? 1;
    const { mapH, mapW } = sceneWorldSize(mScale, imageAspect);

    const sc = currentData.characters.find((ch) => ch.id === mySceneCharId);
    if (!sc) return;

    const normX = (x / mapW) + 0.5;
    const normZ = (z / mapH) + 0.5;

    const walls = extractBlockingWallLines(currentData.items ?? []);
    if (checkWallCollision(normX, normZ, walls, 0.03)) return;

    const zones = extractZonePolygons(currentData.items ?? [], mapW, mapH);
    const prevNormX = (wasdTargetRef.current?.x ?? sc.x) / mapW + 0.5;
    const prevNormZ = (wasdTargetRef.current?.z ?? sc.z) / mapH + 0.5;
    if (crossZoneBorder(prevNormX, prevNormZ, normX, normZ, zones, extractPortals(currentData.items ?? []))) return;

    if (snap && currentData.grid_snap && currentData.grid_size > 0) {
      x = (Math.round(x / currentData.grid_size - 0.5) + 0.5) * currentData.grid_size;
      z = (Math.round(z / currentData.grid_size - 0.5) + 0.5) * currentData.grid_size;
    }

    const target = { x, z, rotation: ((rotation % (2 * Math.PI)) + Math.PI) % (2 * Math.PI) - Math.PI };
    wasdTargetRef.current = target;
    setWasdTarget(target);
    const sender = moveSenderRef.current;
    if (!sender) return;
    sender.push(target);
    if (final) void sender.flush();
  };

  // Corrección autoritativa: si el jugador está quieto y su ficha local
  // (`wasdTarget`) quedó desfasada del servidor, la re-alineamos. La
  // interpolación visual de las demás fichas vive en SceneRenderer
  // (`useVisualInterpolation`), no acá.
  useEffect(() => {
    if (!data) return;
    const myId = choice?.kind === 'character'
      ? data.characters.find(
          (ch) => ch.type === 'character' && data.player_characters.some((p) => p.id === ch.entity_id && p.id === choice.id)
        )?.id
      : null;
    if (!myId) return;
    const mySc = data.characters.find((c) => c.id === myId);
    const cur = wasdTargetRef.current;
    if (mySc && cur) {
      const dist = Math.hypot(mySc.x - cur.x, mySc.z - cur.z);
      const idleMs = Date.now() - lastMoveAtRef.current;
      if (idleMs > 500 && dist > 0.01) {
        const target = { x: mySc.x, z: mySc.z, rotation: mySc.rotation ?? cur.rotation };
        wasdTargetRef.current = target;
        setWasdTarget(target);
      }
    }
  }, [data, choice]);

  // ─── Movimiento por teclado ──────────────────────────────────────────
  // `MOVE_TICK_MS` es el piso de la fluidity: cada tick avanza `MOVE_SPEED`
  // unidades y PATCHea la posicion. 90 ms con interpolacion en el cliente se ve
  // continuo; 40 ms era tan rapido que solo servia para saturar el backend, y con
  // el PATCH a 130 ms terminaba generando trabajo que no salia (ver `sendMove`).
  const MOVE_TICK_MS = 33;
  // Unidades/segundo base (× `sc.move_speed` × slider del jugador). Antes era 1.0
  // unidad por tick de 90 ms (≈11 u/s); ahora es por segundo, tick fino y con
  // default 2× el jugador siente el cambio y lo puede bajar con el slider.
  const MOVE_UPS = 12;
  // Auto-aim del VFX de "Usar": alcance máximo para tomar un token como objetivo
  // y distancia del disparo hacia el facing cuando no hay nadie cerca.
  const AIM_RANGE = 40;
  const AIM_FALLBACK = 12;

  useEffect(() => {
    const c = choiceRef.current;
    if (!c || c.kind !== 'character') return;

    // Mantener el ritmo de giro original (PI/8 por tick de 90 ms) con el tick fino.
    const ROTATE_SPEED = (Math.PI / 8) * (MOVE_TICK_MS / 90);
    const keysPressed = keysPressedRef.current;
    let moveTimer: number | undefined;
    let lastUiSyncAt = 0;
    const syncWasdUi = (target: { x: number; z: number; rotation: number }, force = false) => {
      const now = Date.now();
      if (!force && now - lastUiSyncAt < 100) return;
      lastUiSyncAt = now;
      setWasdTarget((prev) =>
        prev && prev.x === target.x && prev.z === target.z && prev.rotation === target.rotation ? prev : target,
      );
    };

    /** Coalesced sender compartido con drag: 1 en vuelo + última pendiente, cap ~10/s. */
    const pushMove = (target: { x: number; z: number; rotation: number }) => {
      moveSenderRef.current?.push(target);
    };
    const flushMove = async () => {
      await moveSenderRef.current?.flush();
    };

    const applyMovement = () => {
      const currentData = dataRef.current;
      const cur = choiceRef.current;
      if (!currentData || !cur || cur.kind !== 'character') return;

      const sc = currentData.characters.find((ch) => ch.id === mySceneCharIdRef.current);
      if (!sc) return;

      const prev = wasdTargetRef.current;
      let x = prev ? prev.x : sc.x;
      let z = prev ? prev.z : sc.z;
      let rotation = prev ? prev.rotation : (sc.rotation ?? 0);
      let moved = false;
      let hasWasd = false;

      const moveSpeed = MOVE_UPS * (sc.move_speed ?? 1) * moveSpeedMulRef.current * (MOVE_TICK_MS / 1000);

      if (keysPressed.has('w') || keysPressed.has('arrowup')) {
        x += Math.sin(rotation) * moveSpeed;
        z += Math.cos(rotation) * moveSpeed;
        moved = true;
        hasWasd = true;
      }
      if (keysPressed.has('s') || keysPressed.has('arrowdown')) {
        x -= Math.sin(rotation) * moveSpeed;
        z -= Math.cos(rotation) * moveSpeed;
        moved = true;
        hasWasd = true;
      }
      if (keysPressed.has('a') || keysPressed.has('arrowleft')) {
        x += Math.cos(rotation) * -moveSpeed;
        z += Math.sin(rotation) * moveSpeed;
        moved = true;
        hasWasd = true;
      }
      if (keysPressed.has('d') || keysPressed.has('arrowright')) {
        x += Math.cos(rotation) * moveSpeed;
        z -= Math.sin(rotation) * moveSpeed;
        moved = true;
        hasWasd = true;
      }
      if (keysPressed.has('q')) {
        rotation += ROTATE_SPEED;
        moved = true;
      }
      if (keysPressed.has('e')) {
        rotation -= ROTATE_SPEED;
        moved = true;
      }

      if (moved) {
        if (hasWasd) {
          const dx = x - (prev ? prev.x : sc.x);
          const dz = z - (prev ? prev.z : sc.z);
          if (dx !== 0 || dz !== 0) {
            lastMoveDirRef.current = Math.atan2(dx, dz);
          }
        }
        lastMoveAtRef.current = Date.now();
        const mapScale = currentData.map_scale ?? 1;
        const { mapH, mapW } = sceneWorldSize(mapScale, imageAspect);
        const tokenRadius = 0.4;
        if (!mapSurfaceAt(x, z, currentData.items ?? [])) {
          x = Math.max(-mapW / 2 + tokenRadius, Math.min(mapW / 2 - tokenRadius, x));
          z = Math.max(-mapH / 2 + tokenRadius, Math.min(mapH / 2 - tokenRadius, z));
        }

        const normX = (x / mapW) + 0.5;
        const normZ = (z / mapH) + 0.5;
        const walls = extractBlockingWallLines(currentData.items ?? []);
        if (checkWallCollision(normX, normZ, walls, 0.03)) {
          return;
        }

        const zones = extractZonePolygons(currentData.items ?? [], mapW, mapH)
        const prevNormX = (prev ? prev.x : sc.x) / mapW + 0.5
        const prevNormZ = (prev ? prev.z : sc.z) / mapH + 0.5
        if (crossZoneBorder(prevNormX, prevNormZ, normX, normZ, zones, extractPortals(currentData.items ?? []))) {
          return;
        }

        // No grid snap on keyboard movement: rounding 0.15-unit ticks to the
        // grid cell keeps the character stuck on a grid line forever.
        const target = { x, z, rotation: ((rotation % (2 * Math.PI)) + Math.PI) % (2 * Math.PI) - Math.PI };
        wasdTargetRef.current = target;
        syncWasdUi(target);
        pushMove(target);
      }
    };

    const scheduleMovement = () => {
      if (moveTimer !== undefined) return;
      moveTimer = window.setTimeout(() => {
        moveTimer = undefined;
        if (keysPressed.size === 0) return;
        try {
          applyMovement();
        } finally {
          scheduleMovement();
        }
      }, MOVE_TICK_MS);
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      const key = e.key.toLowerCase();
      if (['w', 'a', 's', 'd', 'q', 'e', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright'].includes(key)) {
        e.preventDefault();
        const wasIdle = keysPressed.size === 0;
        keysPressed.add(key);
        if (wasIdle) scheduleMovement();
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      keysPressed.delete(e.key.toLowerCase());
      // Posicion final: el tick puede haber descartado un movimiento por colision
      // o por tener uno en vuelo. Sin esto el token se queda donde lo dejo el
      // ultimo tick que SI llego.
      if (keysPressed.size === 0) {
        if (moveTimer !== undefined) {
          window.clearTimeout(moveTimer);
          moveTimer = undefined;
        }
        const cur = wasdTargetRef.current;
        if (cur) syncWasdUi(cur, true);
        void flushMove();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);

    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      if (moveTimer !== undefined) window.clearTimeout(moveTimer);
    };
  }, [choice?.kind, choice?.kind === 'character' ? (choice as { kind: 'character'; id: string }).id : null, imageAspect]);

  const chooseCharacter = useCallback(
    (id: string) => {
      if (!data) return;
      setAudioStarted(true);
      const el = audioRef.current;
      if (el && el.getAttribute('src')) void el.play().catch(() => {});
      // Token de jugador por sesión (no compartido entre pestañas).
      let token = sessionStorage.getItem(`roleito:pvtoken:${code}`);
      if (!token) { token = crypto.randomUUID(); sessionStorage.setItem(`roleito:pvtoken:${code}`, token); }
      // Claim optimista: si ya está tomado, volver al picker.
      api.campaigns.claimCharacter(data.campaign_id, id, token)
        .then(() => {
          localStorage.setItem(`roleito:pv:${code}`, id);
          const c: Choice = { kind: 'character', id };
          choiceRef.current = c;
          setChoice(c);
          setPickerOpen(false);
          const sc = data.characters.find(
            (ch) => ch.type === 'character' && data.player_characters.some((p) => p.id === ch.entity_id && p.id === id)
          );
          if (sc) {
            const initTarget = { x: sc.x, z: sc.z, rotation: sc.rotation ?? 0 };
            wasdTargetRef.current = initTarget;
            setWasdTarget(initTarget);
          }
          fetchMyChar(data.campaign_id, id).then((ch) => {
            if (ch) {
              setMyChar(ch);
              syncNotesDraft(ch);
            }
          });
        })
        .catch(() => {
          push({ id: `claim-${Date.now()}`, rollerName: 'Sistema', diceType: 1, count: 1, results: [1], total: 1, label: 'Personaje ya tomado por otro jugador', timestamp: Date.now() });
          setPickerOpen(true);
        });
    },
    [code, data, fetchMyChar, syncNotesDraft]
  );

  const chooseSpectator = useCallback(() => {
    setAudioStarted(true);
    const el = audioRef.current;
    if (el && el.getAttribute('src')) void el.play().catch(() => {});
    localStorage.setItem(`roleito:pv:${code}`, 'spectator');
    const c: Choice = { kind: 'spectator' };
    choiceRef.current = c;
    setChoice(c);
    setPickerOpen(false);
  }, [code]);

  const changeCharacter = useCallback(() => {
    setPickerOpen(true);
  }, []);

  const handleSaveNotes = useCallback(async () => {
    if (!myChar || !data) return;
    setNotesSaving(true);
    try {
      const res = await fetch(`${API_BASE}/campaigns/${data.campaign_id}/characters/${myChar.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ player_notes: notesDraft }),
      });
      if (res.ok) {
        const updated = await res.json() as Character;
        setMyChar(updated);
        syncNotesDraft(updated);
      }
    } catch {
      // keep local draft on failure
    } finally {
      setNotesSaving(false);
    }
  }, [myChar, data, notesDraft, syncNotesDraft]);

  // "Usar" descuenta el coste en PM y deja el evento ability_used (C4): el
  // endpoint hace los dos en la misma transacción y la respuesta trae la
  // ficha ya actualizada, así que el PM bar se refresca con setMyChar.
  const handleUseSpell = useCallback(
    async (spell: Spell) => {
      if (!myChar || !data) return;
      const current = myChar.current_pm ?? myChar.max_pm ?? 0;
      const cost = spell.cost_pm;
      if (!Number.isFinite(cost) || cost > current) return;
      // El click es el gesto que desbloquea audio: sonar acá cuenta como
      // autoplay permitido, aunque la llamada al back falle después.
      if (spell.audio_path) {
        const url = staticUrl(spell.audio_path);
        if (url) void new Audio(url).play().catch(() => {});
      }
      const sceneChar = data.characters.find((c) => c.id === mySceneCharId);
      const pos = wasdTargetRef.current ?? sceneChar;
      const px = pos?.x ?? 0;
      const pz = pos?.z ?? 0;
      // Punto de mira del VFX. Mandar from == to colapsa los efectos
      // direccionales (stream/projectil) a una llamita sobre el token: se
      // apunta al personaje visible más cercano y, sin objetivo, hacia donde
      // mira el token. Las habilidades centradas en uno mismo no necesitan
      // objetivo.
      const SELF_VFX = new Set<VfxType>(['heal', 'barrier', 'frostnova']);
      let aimX = px;
      let aimZ = pz;
      if (spell.vfx_type && !SELF_VFX.has(spell.vfx_type as VfxType)) {
        let bestD = AIM_RANGE * AIM_RANGE;
        let found = false;
        for (const c of data.characters) {
          if (c.id === mySceneCharId) continue;
          const d = (c.x - px) ** 2 + (c.z - pz) ** 2;
          if (d <= bestD) {
            bestD = d;
            aimX = c.x;
            aimZ = c.z;
            found = true;
          }
        }
        if (!found) {
          const rot = pos?.rotation ?? sceneChar?.rotation ?? lastMoveDirRef.current;
          aimX = px + Math.sin(rot) * AIM_FALLBACK;
          aimZ = pz + Math.cos(rot) * AIM_FALLBACK;
        }
      }
      const point: [number, number, number] = [px, 0.6, pz];
      const target: [number, number, number] = [aimX, 0.6, aimZ];
      setUsingSpellId(spell.id);
      try {
        const used = await api.abilities.use(data.campaign_id, spell.id, myChar.id, { from: point, to: target });
        setMyChar(used.character);
      } catch {
        // sin respuesta no hay nada que descontar: la ficha queda como estaba
      } finally {
        setUsingSpellId(null);
      }
    },
    [myChar, data],
  );

  const grimorioItems: IslandItem[] = useMemo(() => {
    if (!myChar) return [];
    return myChar.spells_json.map((s) => ({
      id: s.id,
      label: s.name,
      icon: <span className="text-lg leading-none">{abilityIconChip(s.icon, s.name)}</span>,
      hint: `Lv${s.level} · ${s.cost_pm} PM`,
    }));
  }, [myChar]);

  useEffect(() => {
    if (!grimorioDetail) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') setGrimorioDetail(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [grimorioDetail]);

  const handleExportMarkdown = useCallback(() => {
    if (!myChar) return;
    const lines: string[] = [];
    lines.push(i18n.t('pv.mdTitle', '# Ficha: {{name}}', { name: myChar.name }));
    lines.push('');
    lines.push(i18n.t('pv.mdRace', '- **Raza**: {{v}}', { v: myChar.race }));
    lines.push(i18n.t('pv.mdClass', '- **Clase**: {{v}}', { v: myChar.class_ }));
    lines.push(i18n.t('pv.mdStatus', '- **Estado**: {{v}}', { v: myChar.status }));
    lines.push(i18n.t('pv.mdKnowledge', '- **Conocimiento**: {{v}}', { v: myChar.knowledge_scope }));
    if (myChar.current_location_id) lines.push(i18n.t('pv.mdLocation', '- **Ubicación**: {{v}}', { v: myChar.current_location_id }));
    lines.push('');
    lines.push(i18n.t('pv.mdAttributes', '## Atributos (VIDA)'));
    lines.push(i18n.t('pv.mdVigor', '- Vigor: {{v}}', { v: myChar.vigor }));
    lines.push(i18n.t('pv.mdIntelligence', '- Inteligencia: {{v}}', { v: myChar.intelligence }));
    lines.push(i18n.t('pv.mdDexterity', '- Destreza: {{v}}', { v: myChar.dexterity }));
    lines.push(i18n.t('pv.mdCunning', '- Astucia: {{v}}', { v: myChar.cunning }));
    lines.push('');
    lines.push(i18n.t('pv.mdDerived', '## Estadísticas Derivadas'));
    lines.push(i18n.t('pv.mdPvMax', '- PV Máx: {{v}}', { v: myChar.max_pv }));
    lines.push(i18n.t('pv.mdPmMax', '- PM Máx: {{v}}', { v: myChar.max_pm }));
    lines.push(i18n.t('pv.mdDefense', '- Defensa: {{v}}', { v: myChar.defense }));
    lines.push(i18n.t('pv.mdPvCurrent', '- PV Actual: {{v}}', { v: myChar.current_pv ?? myChar.max_pv }));
    lines.push(i18n.t('pv.mdPmCurrent', '- PM Actual: {{v}}', { v: myChar.current_pm ?? myChar.max_pm }));
    lines.push('');
    lines.push(i18n.t('pv.mdInventory', '## Inventario'));
    if (myChar.inventory_json.length === 0) {
      lines.push(i18n.t('pv.mdEmpty', '- Vacío'));
    } else {
      myChar.inventory_json.forEach((item) => {
        const equipped = item.equipped ? i18n.t('pv.mdEquipped', ' (Equipado)') : '';
        lines.push(i18n.t('pv.mdItemLine', '- {{name}} x{{qty}}{{equipped}}', { name: item.name || i18n.t('pv.noName', 'Sin nombre'), qty: item.quantity || 1, equipped }));
      });
    }
    lines.push('');
    lines.push(i18n.t('pv.mdSpells', '## Hechizos'));
    if (myChar.spells_json.length === 0) {
      lines.push(i18n.t('pv.mdNoSpells', '- No hay hechizos'));
    } else {
      myChar.spells_json.forEach((spell) => {
        lines.push(i18n.t('pv.mdSpellLine', '- {{name}} (Lv{{l}}, {{cost}} PM)', { name: spell.name, l: spell.level, cost: spell.cost_pm }));
      });
    }
    lines.push('');
    lines.push(i18n.t('pv.mdPlayerNotes', '## Notas del Jugador'));
    lines.push(myChar.player_notes || i18n.t('pv.mdNoNotes', '(Sin notas)'));
    lines.push('');

    const content = lines.join('\n');
    const blob = new Blob([content], { type: 'text/markdown' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${i18n.t('pv.mdFilename', '{{name}}-ficha', { name: myChar.name.replace(/\s+/g, '_') })}.md`;
    a.click();
    URL.revokeObjectURL(url);
  }, [myChar]);

  // Botones de los paneles de información. Solo el personaje tiene paneles: el
  // espectador no, así que la lista sale vacía y no se dibuja nada.
  const panelToggles = useMemo<PlayerPanelToggle[]>(
    () =>
      choice?.kind === 'character'
        ? [
            {
              id: 'quests',
              label: t('pv.quests', 'Misiones'),
              icon: Target,
              active: !!openPanels.quests,
              onClick: () => togglePanel('quests'),
            },
            {
              id: 'calendar',
              label: t('pv.calendar', 'Calendario'),
              icon: CalendarDays,
              active: !!openPanels.calendar,
              onClick: () => togglePanel('calendar'),
            },
            {
              id: 'handouts',
              label: t('pv.handouts', 'Documentos'),
              icon: FolderOpen,
              active: !!openPanels.handouts,
              onClick: () => togglePanel('handouts'),
              testId: 'player-handouts-toggle',
            },
          ]
        : [],
    [choice, t, openPanels, togglePanel],
  );

  const missingCode = !code;

  if (loading && !missingCode) {
    return (
      <div className="h-screen flex flex-col items-center justify-center gap-4 bg-black text-white">
        <img src="/ui/logo22w22.webp" alt="" className="w-16 h-16 object-contain opacity-80" />
        <span className="text-sm text-white/70">{t('pv.joining', 'Uniéndose a la campaña...')}</span>
      </div>
    );
  }

  if (error || missingCode || !data) {
    return (
      <div className="h-screen flex items-center justify-center bg-black text-red-400">
        {error || (missingCode ? t('pv.noCode', 'Sin código de invitación') : t('pv.joinFailedShort', 'No se pudo unir'))}
      </div>
    );
  }

  const pv = myChar?.current_pv ?? myChar?.max_pv ?? 0;
  const pm = myChar?.current_pm ?? myChar?.max_pm ?? 0;
  const invItems = myChar?.inventory_json ?? [];
  const myStatuses = data.characters.find((c) => c.id === mySceneCharId)?.statuses ?? [];

  // D-pad táctil: alimenta el mismo Set que el teclado en el loop de movimiento.
  const pad = (key: string) => ({
    onPointerDown: (e: React.PointerEvent) => {
      e.preventDefault();
      keysPressedRef.current.add(key);
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    },
    onPointerUp: () => keysPressedRef.current.delete(key),
    onPointerCancel: () => keysPressedRef.current.delete(key),
    onLostPointerCapture: () => keysPressedRef.current.delete(key),
  });

  return (
    <main data-ambient-scene={ambientScene ?? ''} className="h-screen flex flex-col bg-black overflow-hidden select-none">
      <h1 className="sr-only">{t('pv.srTitle', 'Vista de jugador')}</h1>
      <audio ref={audioRef} loop className="hidden" />
      <TopBar
        title={data.campaign_name}
        subtitle={data.scene_name}
        className="!bg-[var(--surface)] !border-[var(--bg-tertiary)]/50"
      >
        <span className="text-xs text-white shrink-0" data-testid="player-role">
          {choice?.kind === 'character'
            ? t('pv.viewingAs', 'Viendo como {{name}}', { name: myChar?.name ?? '...' })
            : t('pv.spectator', 'Espectador')}
        </span>
        {choice && (
          <button
            type="button"
            onClick={changeCharacter}
            className="text-[10px] px-2 py-1 rounded border border-[var(--bg-tertiary)] text-white hover:text-white hover:border-[var(--accent)] transition-colors shrink-0"
          >
            {choice.kind === 'character' ? t('pv.change', 'Cambiar') : t('pv.chooseChar', 'Elegir personaje')}
          </button>
        )}
        {choice?.kind === 'character' && (
          <button
            type="button"
            onClick={() => setShowDiceRoller(!showDiceRoller)}
            className={`text-xs px-2 py-1 rounded transition-colors shrink-0 ${
              showDiceRoller
                ? 'bg-[var(--accent)] text-white'
                : 'bg-[var(--bg-tertiary)] text-white hover:text-white hover:bg-[var(--bg-tertiary)]/70'
            }`}
            title={t('pv.diceTitle', 'Tirar dados')}
          >
            <Dices className="h-3.5 w-3.5" />
          </button>
        )}
        {vfxAllowed && (
          <button
            type="button"
            onClick={() => setVfxMenuOpen((open) => !open)}
            className={`text-xs px-2 py-1 rounded transition-colors shrink-0 ${
              vfxMenuOpen || pendingVfx
                ? 'bg-[var(--accent)] text-white'
                : 'bg-[var(--bg-tertiary)] text-white hover:text-white hover:bg-[var(--bg-tertiary)]/70'
            }`}
            title={t('pv.vfxTitle', 'Habilidades VFX')}
            aria-label={t('pv.vfxTitle', 'Habilidades VFX')}
            data-testid="pv-vfx-toggle"
          >
            <Sparkles className="h-3.5 w-3.5" />
          </button>
        )}
        {choice?.kind === 'character' && (
          <button
            type="button"
            onClick={toggleShareLight}
            className={`text-xs px-2 py-1 rounded transition-colors shrink-0 ${
              shareLight
                ? 'bg-[var(--accent)] text-white'
                : 'bg-[var(--bg-tertiary)] text-white hover:text-white hover:bg-[var(--bg-tertiary)]/70'
            }`}
            title={shareLight ? t('pv.shareLightOn', 'Compartiendo luz con el grupo') : t('pv.shareLightOff', 'Solo tu luz + luces del DM')}
          >
            <Flashlight className="h-3.5 w-3.5" />
          </button>
        )}
        {data.audio_path && choice && (
          <button
            type="button"
            onClick={() => setAudioOn((v) => !v)}
            className={`text-xs px-2 py-1 rounded transition-colors shrink-0 ${
              audioOn
                ? 'bg-[var(--accent)] text-white'
                : 'bg-[var(--bg-tertiary)] text-white hover:text-white hover:bg-[var(--bg-tertiary)]/70'
            }`}
            title={audioOn ? t('pv.audioMute', 'Silenciar ambiente') : t('pv.audioActivate', 'Activar ambiente')}
            data-testid="audio-toggle"
          >
            {audioOn ? <Volume2 className="h-3.5 w-3.5" /> : <VolumeX className="h-3.5 w-3.5" />}
          </button>
        )}
        <AudioSettingsMenu className="ml-1" />
        {choice?.kind === 'character' && (
          <button
            type="button"
            onClick={requestLight}
            disabled={askingLight}
            className="text-xs px-2 py-1 rounded transition-colors shrink-0 bg-[var(--bg-tertiary)] text-white hover:text-white hover:bg-[var(--bg-tertiary)]/70 disabled:opacity-40"
            title={t('pv.askLight', 'Pedir luz al DM')}
          >
            <Flame className="h-3.5 w-3.5" />
          </button>
        )}
        <PlayerPanelToggles toggles={panelToggles} />
        <span
          className="flex items-center gap-1.5 text-[10px] shrink-0"
          title={live ? t('pv.synced', 'Sincronizado') : t('pv.reconnecting', 'Reconectando...')}
        >
          <span
            className={`w-2 h-2 rounded-full ${live ? 'bg-[var(--success)]' : 'bg-[var(--warning)] animate-pulse'}`}
          />
          <span className={live ? 'text-[var(--success)]' : 'text-[var(--warning)]'}>
            {live ? t('pv.live', 'En vivo') : t('pv.reconnecting', 'Reconectando...')}
          </span>
        </span>
      </TopBar>

      <div className="flex-1 relative min-h-0 min-w-0" data-hud-stage>
        {choice?.kind === 'character' && (
          <div
            className="absolute bottom-3 left-3 z-20 flex items-center gap-2 px-3 py-1.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)] shadow-[0_10px_40px_rgba(0,0,0,0.8)] select-none"
            data-testid="pv-speed-control"
            title={t('pv.moveSpeed', 'Velocidad de movimiento de tu ficha')}
          >
            <span className="text-[11px] text-[var(--text-secondary)]">{t('pv.speed', 'Velocidad')}</span>
            <input
              type="range"
              min={0.5}
              max={5}
              step={0.1}
              value={moveSpeedMul}
              onChange={(e) => setMoveSpeedMul(Number.parseFloat(e.target.value))}
              className="w-24 cursor-pointer accent-[var(--accent)]"
              aria-label={t('pv.moveSpeed', 'Velocidad de movimiento')}
              data-testid="pv-speed-slider"
            />
            <span className="text-[11px] tabular-nums w-9 text-right text-[var(--text-primary)]">{moveSpeedMul.toFixed(1)}×</span>
          </div>
        )}
        {pendingRolls.length > 0 && (
          <div className="absolute top-3 left-1/2 -translate-x-1/2 z-20 flex max-w-[calc(100%-1.5rem)] flex-col gap-1.5">
            {pendingRolls.map((pending) => (
              <div
                key={pending.combatant_id}
                className="flex items-center gap-2 rounded-lg border border-[var(--warning)] bg-[var(--bg-surface)] px-3 py-2 shadow-lg"
                data-testid="initiative-prompt"
              >
                <span className="text-sm text-[var(--warning)]" aria-hidden="true">⚔️</span>
                <span className="text-xs text-[var(--text-primary)]">
                  {pending.instance_name
                    ? `${pending.instance_name}: `
                    : ''}
                  {t('pv.rollInitiative', '¡Tirá iniciativa!')}
                </span>
                <button
                  type="button"
                  onClick={() => openInitiativeRoll(pending)}
                  disabled={rollingInit}
                  className="text-sm px-2.5 py-1 rounded bg-[var(--warning)] text-black font-semibold hover:brightness-110 disabled:opacity-40 transition-colors"
                  data-testid="initiative-roll-btn"
                  aria-label={
                    `Abrir dado 3D para ${pending.instance_name ?? myChar?.name ?? 'tu personaje'}`
                  }
                >
                  {initiativeRollTarget?.combatant_id === pending.combatant_id
                    ? 'Dado 3D abierto'
                    : 'Abrir dado 3D'}
                </button>
              </div>
            ))}
            <p
              role="status"
              className="rounded bg-[var(--bg-surface)] px-2 py-1 text-[10px] text-[var(--text-secondary)]"
            >
              El tablero 3D se abre para que veas cada lanzamiento.
            </p>
          </div>
        )}
        {isMyTurn && (
          <div
            role="status"
            aria-live="assertive"
            className="absolute top-3 left-1/2 -translate-x-1/2 z-30 flex items-center gap-2.5 rounded-lg border-2 border-[var(--accent)] bg-[var(--bg-surface)] px-4 py-2.5 shadow-[0_10px_40px_rgba(0,0,0,0.8)] animate-pulse"
            data-testid="pv-my-turn-banner"
          >
            <Target className="h-5 w-5 text-[var(--accent)] shrink-0" aria-hidden="true" />
            <div className="flex flex-col leading-tight">
              <span className="text-sm font-semibold text-[var(--text-primary)]">
                {t('pv.yourTurn', '¡Es tu turno!')}
              </span>
              <span className="text-[10px] text-[var(--text-secondary)]">
                {t('pv.yourTurnHint', 'Te toca actuar en la iniciativa.')}
              </span>
            </div>
          </div>
        )}
        {data.background_path ? (
          <Suspense
            fallback={
              <div className="relative w-full h-full bg-black overflow-hidden">
                {bgPreviewUrl && (
                  <img
                    src={bgPreviewUrl}
                    alt=""
                    className="absolute inset-0 w-full h-full object-cover opacity-60"
                  />
                )}
                <div className="absolute inset-0 flex items-center justify-center">
                  <span className="text-sm text-white/80 bg-black/50 px-4 py-2 rounded">
                    {t('pv.loadingScene', 'Cargando escena...')}
                  </span>
                </div>
              </div>
            }
          >
            <SceneRenderer
              backgroundUrl={staticUrl(data.background_path)!}
              characters={data.characters
                .map((c) => {
                const mySceneCharId = choice?.kind === 'character'
                  ? data.characters.find(
                      (ch) => ch.type === 'character' && data.player_characters.some((p) => p.id === ch.entity_id && p.id === choice.id)
                    )?.id
                  : null;
                const isMyChar = c.id === mySceneCharId;
                // Posiciones autoritativas para otros; para el propio personaje usamos
                // wasdTarget (optimista, inmediato) para que su token y sus luces
                // respondan sin lag. La interpolación visual 60fps está en SceneRenderer.
                if (isMyChar && wasdTarget) {
                  return {
                    id: c.id, sceneCharId: c.id, entityId: c.entity_id, name: c.name, type: c.type,
                    x: wasdTarget.x, y: c.y, z: wasdTarget.z,
                    visible: true, portraitUrl: staticUrl(c.portrait_path),
                    modelUrl: staticUrl(c.model_path), rotation: wasdTarget.rotation,
                    frameUrl: c.frame_url ?? null,
                    frameScale: c.frame_scale ?? 1,
                    tokenScale: c.token_scale ?? 1,
                    brightness: c.brightness ?? 0,
                    facingOffset: c.facing_offset ?? 0,
                    statuses: c.statuses ?? [],
                  };
                }
                return {
                  id: c.id, sceneCharId: c.id, entityId: c.entity_id, name: c.name, type: c.type,
                  x: c.x, y: c.y, z: c.z,
                  visible: true, portraitUrl: staticUrl(c.portrait_path),
                  modelUrl: staticUrl(c.model_path),
                  frameUrl: c.frame_url ?? null,
                  frameScale: c.frame_scale ?? 1,
                  rotation: c.rotation ?? 0,
                  tokenScale: c.token_scale ?? 1,
                  brightness: c.brightness ?? 0,
                  facingOffset: c.facing_offset ?? 0,
                  statuses: c.statuses ?? [],
                };
              })}
              activeCombatant={povActiveCombatant}
              draggingId={draggingCharId}
              localTokenId={
                choice?.kind === 'character'
                  ? data.characters.find(
                      (ch) => ch.type === 'character' && data.player_characters.some((p) => p.id === ch.entity_id && p.id === choice.id)
                    )?.id ?? null
                  : null
              }
              localTargetRef={wasdTargetRef}
              lighting={data.lighting}
              weather={data.weather ?? null}
              weatherIntensity={data.weather_intensity ?? 1}
              weatherAudioEnabled={audioOn}
              mapScale={data.map_scale ?? 1}
              onAspectChange={handleAspectChange}
              onTokenClick={(sceneCharId) => {
                if (!pendingVfx || !code) return;
                const mySceneCharId = choice?.kind === 'character'
                  ? data.characters.find((ch) => ch.type === 'character' && data.player_characters.some((p) => p.id === ch.entity_id && p.id === choice.id))?.id
                  : null;
                if (!mySceneCharId || sceneCharId === mySceneCharId) return;
                const attacker = data.characters.find((c) => c.id === mySceneCharId);
                const target = data.characters.find((c) => c.id === sceneCharId);
                if (!attacker || !target) return;
                const from: [number, number, number] = [attacker.x, 0.6, attacker.z];
                const to: [number, number, number] = [target.x, 0.6, target.z];
                const effect = { id: Date.now(), type: pendingVfx, from, to, startedAt: performance.now(), duration: vfxDurationMs(pendingVfx as VfxType) };
                const now = Date.now();
                for (const [key, at] of localVfxEchoRef.current) {
                  if (now - at > 3000) localVfxEchoRef.current.delete(key);
                }
                localVfxEchoRef.current.set(vfxFingerprint(pendingVfx, from, to), now);
                setVfx((prev) => [...prev, effect]);
                window.setTimeout(() => setVfx((prev) => prev.filter((e) => e.id !== effect.id)), effect.duration + 600);
                api.campaigns.placeVfxByInvite(code, {
                  type: pendingVfx,
                  from_x: attacker.x,
                  from_z: attacker.z,
                  to_x: target.x,
                  to_z: target.z,
                }).catch(() => {});
                setPendingVfx(null);
              }}
              modelYOffset={data.model_y_offset ?? 0}
              roomSkinId={data.room_skin ?? ''}
              onGroundContextMenu={(x, z) => {
                if (!code) return;
                api.campaigns.placeMarkerByInvite(code, { x, z, color: '#facc15', ttl_ms: 3000 }).catch(() => {});
              }}
              backgroundOffsetX={data.background_offset_x ?? 0}
              backgroundOffsetZ={data.background_offset_z ?? 0}
              markers={markers}
              vfx={vfx}
              gridSize={data.grid_size ?? 0}
              gridSnap={data.grid_snap ?? false}
              items={data.items ?? []}
              occluders={sceneOccluders}
              fogRegions={sceneFogRegions}
              fogPerception={perception}
              sensedIds={sensedIdSet(sensed)}
              showZones
              readOnly
              fogColor="rgba(0, 0, 0, 0.98)"
              renderMode={DEFAULT_RENDER_MODE}
              selectedTokenId={
                choice?.kind === 'character'
                  ? data.characters.find(
                      (ch) => ch.type === 'character' && data.player_characters.some((p) => p.id === ch.entity_id && p.id === choice.id)
                    )?.id ?? null
                  : null
              }
              movableEntityIds={
                choice?.kind === 'character'
                  ? (() => {
                      const sc = data.characters.find(
                        (ch) => ch.type === 'character' && data.player_characters.some((p) => p.id === ch.entity_id && p.id === choice.id)
                      );
                      return sc ? [sc.id] : [];
                    })()
                  : undefined
              }
              onTokenDrop={
                choice?.kind === 'character'
                  ? (_sceneCharId, x, z) => {
                      const rotation = wasdTarget?.rotation ?? (data.characters.find(
                        (ch) => ch.type === 'character' && data.player_characters.some((p) => p.id === ch.entity_id && p.id === choice.id)
                      )?.rotation ?? 0);
                      setDraggingCharId(null);
                      reportMove(x, z, rotation, true, true);
                    }
                  : undefined
              }
              onTokenDrag={
                choice?.kind === 'character'
                  ? (_sceneCharId, x, z) => {
                      const rotation = wasdTarget?.rotation ?? (data.characters.find(
                        (ch) => ch.type === 'character' && data.player_characters.some((p) => p.id === ch.entity_id && p.id === choice.id)
                      )?.rotation ?? 0);
                      setDraggingCharId((prev) => (prev ? prev : _sceneCharId));
                      reportMove(x, z, rotation, false, false);
                    }
                  : undefined
              }
            />
          </Suspense>
        ) : (
          <div className="w-full h-full flex items-center justify-center text-white">
            {t('pv.noSceneYet', 'El DM aún no abrió una escena')}
          </div>
        )}

        {/*
          La niebla del jugador se pinta en una textura de WebGL, así que no hay
          nada legible en el DOM. Esto es el seam para el e2e de percepción (y un
          dato útil si hay que debuggear por qué alguien ve de más): cuántas
          celdas ve el personaje, y cuántas de la rejilla.
        */}
        <div
          className="hidden"
          aria-hidden="true"
          data-testid="perception-mask"
          data-visible-cells={perception ? countVisibleCells(perception) : 0}
          data-cols={perception?.cols ?? 0}
          data-rows={perception?.rows ?? 0}
        />



        {/*
          El POV no muestra "En escena": listar los nombres filtraría a quien el DM
          escondió dentro de la niebla de guerra y arruinaría el factor sorpresa. Los
          datos igual viajan en el snapshot; este nodo invisible queda solo como
          observable del e2e de sincronización (mismo criterio que `perception-mask`).
        */}
        {data.characters.length > 0 && (
          <div
            className="hidden"
            aria-hidden="true"
            data-testid="pv-scene-characters"
            data-count={data.characters.length}
          >
            {data.characters.map((c) => (
              <span key={c.id}>{c.name}</span>
            ))}
          </div>
        )}

        {vfxAllowed && vfxMenuOpen && (
          <div className="absolute top-4 right-4 z-10 w-64 bg-surface border border-subtle rounded-lg shadow-lg" data-testid="pv-vfx-menu">
            <div className="flex items-center gap-2 border-b border-subtle px-3 py-2">
              <Sparkles className="h-3.5 w-3.5 text-[var(--accent)]" />
              <span className="text-xs font-semibold text-white">Habilidades VFX</span>
              <span className="ml-auto text-[10px] text-[var(--text-secondary)]">{VFX_LABELS.length}</span>
              <button
                onClick={() => setVfxMenuOpen(false)}
                className="ml-2 text-[10px] text-[var(--text-secondary)] hover:opacity-80"
                title="Cerrar menú"
              >
                ✕
              </button>
            </div>
            <div className="max-h-[58vh] overflow-y-auto px-2 py-1">
              {VFX_GROUPS.map((group) => (
                <div key={group.label} className="mb-2 last:mb-1">
                  <div className="flex items-center gap-1.5 px-1 pb-1">
                    <span className="h-1.5 w-1.5 rounded-full shrink-0" style={{ backgroundColor: group.color }} />
                    <span className="text-[9px] font-semibold uppercase tracking-wide text-[var(--text-secondary)]">{group.label}</span>
                    <span className="ml-auto text-[9px] text-[var(--text-secondary)]">{group.items.length}</span>
                  </div>
                  <div className="grid grid-cols-2 gap-1">
                    {group.items.map(([type, label]) => (
                      <button
                        key={type}
                        onClick={() => {
                          setPendingVfx((prev) => (prev === type ? null : type));
                          // Menu stays open; close with the ✕ button above
                        }}
                        className={`truncate rounded px-2 py-1 text-left text-[10px] transition-colors ${
                          pendingVfx === type
                            ? 'bg-[var(--accent)] text-white'
                            : 'bg-[var(--bg-tertiary)] text-white hover:brightness-110'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
            <div className="border-t border-subtle px-3 py-2 text-[10px] text-[var(--text-secondary)]">
              {pendingVfx
                ? <>Objetivo: <span className="text-white">{VFX_LABELS.find(([t]) => t === pendingVfx)?.[1]}</span> · clic en token</>
                : 'Elige una habilidad y luego un token objetivo'}
            </div>
          </div>
        )}

        {choice?.kind === 'character' && (
          <div
            data-testid="pv-touch-controls"
            className="absolute bottom-4 left-4 z-10 hidden [@media(pointer:coarse)]:grid grid-cols-3 gap-1 select-none touch-none"
          >
            {[
              { k: 'q', label: <RotateCcw className="h-4 w-4" />, name: t('pv.rotateLeft', 'Girar a la izquierda') },
              { k: 'w', label: <ArrowUp className="h-4 w-4" />, name: t('pv.moveUp', 'Mover adelante') },
              { k: 'e', label: <RotateCw className="h-4 w-4" />, name: t('pv.rotateRight', 'Girar a la derecha') },
              { k: 'a', label: <ArrowLeft className="h-4 w-4" />, name: t('pv.moveLeft', 'Mover a la izquierda') },
              { k: 's', label: <ArrowDown className="h-4 w-4" />, name: t('pv.moveDown', 'Mover atrás') },
              { k: 'd', label: <ArrowRight className="h-4 w-4" />, name: t('pv.moveRight', 'Mover a la derecha') },
            ].map((b) => (
              <button
                key={b.k}
                type="button"
                aria-label={b.name}
                title={b.name}
                {...pad(b.k)}
                className="w-12 h-12 touch-none rounded-lg bg-surface-elevated border border-subtle text-primary text-lg flex items-center justify-center active:bg-accent-primary active:border-accent-primary transition-colors"
              >
                {b.label}
              </button>
            ))}
          </div>
        )}

        {myChar && (
          <HudPanel
            title={myChar.name}
            panelId="player-sheet"
            onClose={() => {}}
            defaultX={16}
            defaultY={-16}
            defaultWidth={288}
          >
            <div className="p-3 space-y-2">
              {/* El retrato va VERTICAL y centrado: en un recuadro ancho la
                  imagen se cortaba (la cara quedaba fuera). Los datos de abajo
                  se corren con el ✓. */}
              {myChar.portrait_path ? (
                <img
                  src={staticUrl(myChar.portrait_path)!}
                  alt={myChar.name}
                  className="w-full max-w-[140px] aspect-[3/4] mx-auto rounded-lg object-cover object-[center_20%] border border-[var(--bg-tertiary)]"
                  loading="eager"
                  // @ts-expect-error React 18 DOM types omit fetchpriority; browser attr still needed.
                  fetchpriority="high"
                  decoding="async"
                />
              ) : (
                <div className="w-full max-w-[140px] aspect-[3/4] mx-auto rounded-lg bg-[var(--accent)]/20 border border-[var(--accent)]/40 flex items-center justify-center text-xl font-bold text-white">
                  {myChar.name.slice(0, 2).toUpperCase()}
                </div>
              )}
              <div className="flex items-center gap-2.5">
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold text-[var(--text-primary)] truncate">{myChar.name}</p>
                  <p className="text-[11px] text-white truncate">
                    {[myChar.race, myChar.class_].filter(Boolean).join(' · ') || '\u00A0'}
                  </p>
                </div>
                <div className="ml-auto flex gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={handleExportMarkdown}
                    title={t('pv.exportSheet', 'Exportar ficha como Markdown')}
                    className="w-5 h-5 rounded bg-[var(--bg-tertiary)] hover:bg-[var(--bg-tertiary)]/70 text-[var(--text-primary)] hover:text-white text-xs flex items-center justify-center transition-colors"
                  >
                    <Download size={12} />
                  </button>
                  <button
                    type="button"
                    onClick={() => window.print()}
                    title={t('pv.printSheet', 'Imprimir ficha')}
                    className="w-5 h-5 rounded bg-[var(--bg-tertiary)] hover:bg-[var(--bg-tertiary)]/70 text-[var(--text-primary)] hover:text-white text-xs flex items-center justify-center transition-colors"
                  >
                    <Printer size={12} />
                  </button>
                  {Object.entries(VIDA_LABELS).map(([key, attrLabel]) => (
                    <span
                      key={key}
                      title={attrLabel}
                      className="w-5 h-5 rounded bg-black/50 border border-[var(--bg-tertiary)] flex items-center justify-center text-[11px] text-[var(--text-primary)]"
                    >
                      {attrSymbol(myChar[key as keyof Character] as string)}
                    </span>
                  ))}
                </div>
              </div>

              <StatBar label="PV" current={pv} max={myChar.max_pv} />
              <StatBar label="PM" current={pm} max={myChar.max_pm} />

              {myStatuses.length > 0 && (
                <div className="flex flex-wrap gap-1 items-center">
                  <span className="text-[9px] text-white uppercase tracking-wide">{t('pv.status', 'Estado')}</span>
                  {myStatuses.map((s) => {
                    const opt = STATUS_OPTIONS.find((o) => o.id === s);
                    if (!opt) return null;
                    return (
                      <span
                        key={s}
                        title={opt.label}
                        className="w-3.5 h-3.5 rounded-full border border-black/40 shrink-0"
                        style={{ backgroundColor: opt.color }}
                      />
                    );
                  })}
                </div>
              )}

              <div className="flex gap-0.5 bg-[var(--bg-tertiary)]/50 rounded p-0.5 text-[10px]">
                {(['stats', 'inventory', 'spells', 'notes', 'assets'] as const).map((tab) => (
                  <button
                    key={tab}
                    onClick={() => setSheetTab(tab)}
                    className={`flex-1 py-1 rounded capitalize transition-colors flex items-center justify-center gap-1 ${
                      sheetTab === tab
                        ? 'bg-[var(--accent)] text-white'
                        : 'text-white hover:text-white'
                    }`}
                  >
                    {tab === 'stats' && <Activity size={12} />}
                    {tab === 'inventory' && <Package size={12} />}
                    {tab === 'spells' && <Sparkles size={12} />}
                    {tab === 'notes' && <StickyNote size={12} />}
                    {tab === 'assets' && <ImageIcon size={12} />}
                    <span className="sr-only">
                      {tab === 'stats' ? 'Stats' : tab === 'inventory' ? 'Inv' : tab === 'spells' ? 'Hech' : tab === 'notes' ? 'Notas' : 'Assets'}
                    </span>
                  </button>
                ))}
              </div>

              <div className="max-h-48 overflow-y-auto">
                {sheetTab === 'stats' && (
                  <div className="space-y-2 text-xs">
                    <div className="grid grid-cols-4 gap-1">
                      {[
                        { label: t('pv.attrVigor', 'Vigor'), value: myChar.vigor },
                        { label: t('pv.attrIntel', 'Intel'), value: myChar.intelligence },
                        { label: t('pv.attrDest', 'Dest'), value: myChar.dexterity },
                        { label: t('pv.attrAstuc', 'Astuc'), value: myChar.cunning },
                      ].map((a) => (
                        <div key={a.label} className="text-center bg-[var(--bg-tertiary)]/50 rounded py-0.5 px-0.5">
                          <p className="text-[8px] leading-none text-white">{a.label}</p>
                          <p className="text-xs leading-tight font-bold text-[var(--text-primary)]">{a.value === '-' ? '−' : a.value}</p>
                        </div>
                      ))}
                    </div>
                    <div className="grid grid-cols-3 gap-1 text-center">
                      <div className="bg-[var(--bg-tertiary)]/50 rounded py-1">
                        <p className="font-bold text-red-400">{myChar.max_pv}</p>
                        <p className="text-[10px] text-white">{t('pv.pvMax', 'PV máx.')}</p>
                      </div>
                      <div className="bg-[var(--bg-tertiary)]/50 rounded py-1">
                        <p className="font-bold text-blue-400">{myChar.max_pm}</p>
                        <p className="text-[10px] text-white">{t('pv.pmMax', 'PM máx.')}</p>
                      </div>
                      <div className="bg-[var(--bg-tertiary)]/50 rounded py-1">
                        <p className="font-bold text-green-400">{myChar.defense}</p>
                        <p className="text-[9px] text-white">{t('pv.defense', 'Defensa')}</p>
                      </div>
                    </div>
                    {myChar.description && (
                      <p className="text-[10px] text-white whitespace-pre-wrap">{myChar.description}</p>
                    )}
                  </div>
                )}

                {sheetTab === 'inventory' && (
                  <div className="space-y-1">
                    {invItems.length === 0 ? (
                      <p className="text-[10px] text-white">{t('pv.empty', 'Vacío')}</p>
                    ) : (
                      invItems.map((item, i) => (
                        <div key={i} className="flex items-center gap-1.5">
                          <span
                            className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                              item.equipped ? 'bg-[var(--success)]' : 'bg-[var(--border)]'
                            }`}
                          />
                          <span className="text-[11px] text-[var(--text-primary)]">
                            {item.name || t('pv.noName', 'Sin nombre')}{item.quantity ? ` x${Number(item.quantity)}` : ''}
                          </span>
                        </div>
                      ))
                    )}
                  </div>
                )}

                {sheetTab === 'spells' && (
                  <div className="space-y-1">
                    <div className="pb-1 mb-1 border-b border-[var(--bg-tertiary)] flex items-center gap-2">
                      <StatBar label="PM" current={pm} max={myChar.max_pm} />
                      <button
                        type="button"
                        onClick={() => setGrimorioOpen(true)}
                        disabled={myChar.spells_json.length === 0}
                        data-testid="grimorio-toggle"
                        className="shrink-0 text-[10px] px-1.5 py-0.5 rounded border border-[var(--bg-tertiary)] text-white hover:text-white hover:border-[var(--accent)] disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                      >
                        <BookOpen className="h-3 w-3 mr-1 inline" />
                        {t('pv.grimorio', 'Grimorio')}
                      </button>
                    </div>
                    {myChar.spells_json.length === 0 ? (
                      <p className="text-[10px] text-white">{t('pv.noSpells', 'No hay hechizos')}</p>
                    ) : (
                      myChar.spells_json.map((spell) => (
                        <div
                          key={spell.id}
                          className="flex items-center gap-1.5 text-[11px] text-[var(--text-primary)]"
                        >
                          <span className="w-4 h-4 shrink-0 flex items-center justify-center overflow-hidden text-[11px] leading-none">
                            {abilityIconChip(spell.icon, spell.name)}
                          </span>
                          <span className="text-blue-400">Lv{spell.level}</span> {spell.name} ({spell.cost_pm} PM)
                          {spell.audio_path && (
                            <span
                              className="shrink-0 text-[10px] leading-none"
                              title={t('pv.hasSound', 'Tiene sonido: suena al usar')}
                              data-testid={`spell-audio-${spell.id}`}
                            >
                              🔊
                            </span>
                          )}
                          <button
                            type="button"
                            onClick={() => void handleUseSpell(spell)}
                            disabled={usingSpellId === spell.id || spell.cost_pm > pm}
                            title={
                              spell.cost_pm > pm
                                ? t('pv.pmNotEnough', 'PM insuficientes')
                                : t('pv.spendPm', 'Gasta {{n}} PM', { n: spell.cost_pm })
                            }
                            className="ml-auto shrink-0 text-[10px] px-1.5 py-0.5 rounded border border-[var(--bg-tertiary)] text-white hover:text-white hover:border-[var(--accent)] disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                          >
                            {t('pv.use', 'Usar')}
                          </button>
                        </div>
                      ))
                    )}
                  </div>
                )}

                {sheetTab === 'notes' && (
                  <div className="space-y-2">
                    <textarea
                      value={notesDraft}
                      onChange={(e) => setNotesDraft(e.target.value)}
                      placeholder={t('pv.notesPlaceholder', 'Mis notas del personaje...')}
                      className="w-full h-24 text-[10px] bg-[var(--bg-tertiary)]/50 border border-[var(--bg-tertiary)] rounded p-1.5 text-[var(--text-primary)] resize-none focus:outline-none focus:border-[var(--accent)] transition-colors"
                    />
                    <button
                      onClick={handleSaveNotes}
                      disabled={notesSaving}
                      className="w-full text-[10px] py-1 rounded bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-white disabled:opacity-50 transition-colors"
                    >
                      {notesSaving ? t('pv.saving', 'Guardando...') : t('pv.saveNotes', 'Guardar notas')}
                    </button>
                  </div>
                )}
                {sheetTab === 'assets' && (
                  <div className="space-y-2">
                    <AssetTray campaignId={data.campaign_id} playerId={choice?.kind === 'character' ? choice.id : undefined} inviteCode={code} key={assetRefreshKey} />
                  </div>
                )}
              </div>
            </div>
          </HudPanel>
        )}

        {pickerOpen && (
          <div className="absolute inset-0 z-20 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4 sm:p-6">
            <div className="bg-[var(--surface)] border border-[var(--bg-tertiary)]/60 rounded-xl p-4 sm:p-6 w-full max-w-md space-y-4">
              <div>
                <h2 className="text-lg font-bold text-[var(--text-primary)]">{t('pv.whoAreYou', '¿Quién sos?')}</h2>
                <p className="text-xs text-white mt-0.5">
                  {t('pv.pickCharHint', 'Elegí tu personaje para ver tu ficha durante la sesión.')}
                </p>
              </div>
              <div className="grid grid-cols-2 gap-2">
                {data.player_characters.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => chooseCharacter(p.id)}
                    className="flex items-center gap-2.5 p-3 rounded-lg border border-[var(--bg-tertiary)]/60 hover:border-[var(--accent)]/70 hover:bg-[var(--accent)]/10 transition-colors text-left"
                  >
                    {p.portrait_path ? (
                      <img
                        src={staticUrl(p.portrait_path)!}
                        alt={p.name}
                        className="w-10 h-10 rounded-full object-cover border border-[var(--bg-tertiary)]"
                        loading="lazy"
                        decoding="async"
                      />
                    ) : (
                      <div className="w-10 h-10 rounded-full bg-[var(--bg-tertiary)] border border-[var(--bg-tertiary)] flex items-center justify-center text-xs font-bold text-[var(--text-primary)]">
                        {p.name.slice(0, 2).toUpperCase()}
                      </div>
                    )}
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-[var(--text-primary)] truncate">{p.name}</p>
                  <p className="text-[10px] text-white truncate">
                        {[p.race, p.class_name].filter(Boolean).join(' · ')}
                      </p>
                    </div>
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={chooseSpectator}
                className="w-full py-2 rounded-lg border border-[var(--bg-tertiary)] text-xs text-white hover:text-white hover:border-[var(--accent)] transition-colors"
              >
                {t('pv.enterSpectator', 'Entrar como espectador')}
              </button>
            </div>
          </div>
        )}

        {fading && (
          <div className={`scene-transition-overlay ${fading === 'out' ? 'scene-transition-overlay--out' : ''}`} />
        )}
      </div>

      {showDiceRoller && data && myChar && (
        <Suspense fallback={null}>
          <DiceRoller
            onClose={() => setShowDiceRoller(false)}
            campaignId={data.campaign_id}
            rollerName={myChar.name}
            fixedEntityKey={`char:${myChar.id}`}
            characters={[]}
            npcs={[]}
            onRollCreated={(response) => {
              lastRollTsRef.current = Date.now();
              push(rollToToast(response));
            }}
          />
        </Suspense>
      )}

      {initiativeRollTarget && myChar && (
        <InitiativeDiceTray
          key={initiativeRollTarget.combatant_id}
          count={1}
          entityKey={`char:${myChar.id}`}
          title={`Iniciativa — ${initiativeRollTarget.instance_name ?? myChar.name}`}
          error={initiativeRollError}
          onError={setInitiativeRollError}
          onRoll={(results) => handleInitiativeRoll(initiativeRollTarget, results)}
          onClose={closeInitiativeRollAndContinue}
        />
      )}

      {data && (
        <PlayerPanels
          campaignId={data.campaign_id}
          revision={panelRevision}
          open={openPanels}
          onClose={closePanel}
        />
      )}

      <Island
        open={grimorioOpen}
        onClose={() => setGrimorioOpen(false)}
        onSelect={(id) => {
          const s = myChar?.spells_json.find((x) => x.id === id);
          if (s) {
            setGrimorioOpen(false);
            setGrimorioDetail(s);
          }
        }}
        title={t('pv.grimorio', 'Grimorio')}
        items={grimorioItems}
      />

      <AnimatePresence>
        {grimorioDetail && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4"
            onClick={() => setGrimorioDetail(null)}
            data-testid="grimorio-detail"
          >
            <motion.div
              initial={{ scale: 0.92, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.92, opacity: 0 }}
              transition={{ type: 'spring', duration: 0.3 }}
              className="w-full max-w-sm rounded-xl border border-[var(--bg-tertiary)] bg-[var(--surface)] p-4 space-y-3"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-start gap-2.5">
                <span className="w-8 h-8 shrink-0 flex items-center justify-center overflow-hidden text-lg leading-none">
                  {abilityIconChip(grimorioDetail.icon, grimorioDetail.name)}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold text-[var(--text-primary)] leading-tight">
                    {grimorioDetail.name}
                  </p>
                  <p className="text-[10px] text-white mt-0.5">
                    Lv{grimorioDetail.level} · {grimorioDetail.cost_pm} PM
                    {grimorioDetail.audio_path && (
                      <span className="ml-1.5" title={t('pv.hasSound', 'Tiene sonido: suena al usar')}>
                        🔊
                      </span>
                    )}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setGrimorioDetail(null)}
                  className="shrink-0 text-white hover:text-white transition-colors"
                  aria-label={t('pv.closeGrimorio', 'Cerrar Grimorio')}
                >
                  ✕
                </button>
              </div>
              <div className="h-px bg-[var(--bg-tertiary)]" />
              <p className="text-xs text-white leading-relaxed">
                {grimorioDetail.description || t('pv.noDescription', 'Sin descripción.')}
              </p>
              <button
                type="button"
                onClick={() => void handleUseSpell(grimorioDetail)}
                disabled={usingSpellId === grimorioDetail.id || grimorioDetail.cost_pm > pm}
                data-testid="grimorio-detail-use"
                className="w-full py-1.5 rounded border border-[var(--accent)]/60 text-xs font-semibold text-[var(--accent)] hover:bg-[var(--accent)]/10 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
              >
                {usingSpellId === grimorioDetail.id
                  ? t('pv.using', 'Usando...')
                  : grimorioDetail.cost_pm > pm
                    ? t('pv.pmNotEnough', 'PM insuficientes')
                    : t('pv.usePm', 'Usar ({{n}} PM)', { n: grimorioDetail.cost_pm })}
              </button>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      <MinimizedBar />

      <ToastContainer
        toasts={toastQueue}
        onDismiss={dismiss}
      />
    </main>
  );
}
