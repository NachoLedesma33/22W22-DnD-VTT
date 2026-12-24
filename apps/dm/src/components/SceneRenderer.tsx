import { Suspense, useMemo, useRef, useCallback, useEffect, useState, memo } from 'react';
import { Canvas, useThree, useFrame, useLoader } from '@react-three/fiber';
import { Billboard, OrbitControls, Text, useGLTF } from '@react-three/drei';

useGLTF.setDecoderPath('/draco/');
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js';
import * as THREE from 'three';
import RoomBackground from './RoomBackground';
import { VfxBurst, VFX_AREA_RADIUS, type VfxEffect } from './VfxBurst';
import { getRoomSkin } from '@/lib/roomSkins';
import { extendGltfLoader } from '@/lib/gltf';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';

/** Interpolación visual 60fps para que tokens y luces pegadas se muevan en sincronía.
 *  El prop `characters` trae posiciones autoritativas (llegadas por WS ~11 Hz).
 *  Este hook interpola hacia ellas en cada frame y expone las posiciones visuales.
 *  Usa requestAnimationFrame (no useFrame) porque se llama desde el padre del Canvas. */
function useVisualInterpolation(
  characters: SceneEntity[],
  draggingId: string | null
): Map<string, { x: number; z: number; rotation: number }> {
  const visualPosRef = useRef<Map<string, { x: number; z: number; rotation: number }>>(new Map());
  const serverPosRef = useRef<Map<string, { x: number; z: number; rotation: number }>>(new Map());
  const serverPosAtRef = useRef<Map<string, number>>(new Map());
  const velocitiesRef = useRef<Map<string, { vx: number; vz: number; vrot: number }>>(new Map());
  const velocityAtRef = useRef<Map<string, number>>(new Map());
  const lastFrameRef = useRef<number>(0);
  const rafRef = useRef<number>(0);

  // Actualizar posiciones autoritativas cuando cambian (desde prop)
  useEffect(() => {
    const now = performance.now();
    for (const c of characters) {
      const prev = serverPosRef.current.get(c.sceneCharId);
      if (prev) {
        const dtSec = Math.max((now - (serverPosAtRef.current.get(c.sceneCharId) ?? now)) / 1000, 0.001);
        const delX = c.x - prev.x;
        const delZ = c.z - prev.z;
        const delR = (c.rotation ?? 0) - prev.rotation;
        const movingPos = Math.hypot(delX, delZ) >= 0.0005;
        const movingRot = Math.abs(Math.atan2(Math.sin(delR), Math.cos(delR))) >= 0.001;
        if (movingPos || movingRot) {
          velocitiesRef.current.set(c.sceneCharId, {
            vx: movingPos ? (Math.abs(delX / dtSec) > 0.001 ? delX / dtSec : 0) : 0,
            vz: movingPos ? (Math.abs(delZ / dtSec) > 0.001 ? delZ / dtSec : 0) : 0,
            vrot: movingRot ? (Math.abs(delR / dtSec) > 0.001 ? delR / dtSec : 0) : 0,
          });
          velocityAtRef.current.set(c.sceneCharId, now);
        } else if (now - (velocityAtRef.current.get(c.sceneCharId) ?? 0) > 150) {
          velocitiesRef.current.set(c.sceneCharId, { vx: 0, vz: 0, vrot: 0 });
        }
      }
      serverPosRef.current.set(c.sceneCharId, { x: c.x, z: c.z, rotation: c.rotation ?? 0 });
      serverPosAtRef.current.set(c.sceneCharId, now);
    }
    // Limpiar IDs que ya no existen
    for (const id of serverPosRef.current.keys()) {
      if (!characters.find((c) => c.sceneCharId === id)) {
        serverPosRef.current.delete(id);
        serverPosAtRef.current.delete(id);
        velocitiesRef.current.delete(id);
        velocityAtRef.current.delete(id);
        visualPosRef.current.delete(id);
      }
    }
  }, [characters]);

  // Loop de interpolación 60fps via requestAnimationFrame
  useEffect(() => {
    let running = true;
    const tick = () => {
      if (!running) return;
      const now = performance.now();
      const dtFrame = lastFrameRef.current
        ? Math.min(Math.max((now - lastFrameRef.current) / 1000, 0.001), 0.12)
        : 0.016;
      lastFrameRef.current = now;

      const k = 1 - Math.exp(-36 * dtFrame);

      for (const [id, target] of serverPosRef.current.entries()) {
        if (id === draggingId) continue;
        const vel = now - (velocityAtRef.current.get(id) ?? 0) < 160
          ? velocitiesRef.current.get(id)
          : undefined;
        const t0 = serverPosAtRef.current.get(id) ?? now;
        const el = Math.min((now - t0) / 1000, 0.1);

        let px = target.x;
        let pz = target.z;
        let prot = target.rotation;
        if (vel && el > 0) {
          px += vel.vx * el;
          pz += vel.vz * el;
          prot += vel.vrot * el;
        }

        const prev = visualPosRef.current.get(id);
        if (!prev) {
          visualPosRef.current.set(id, { x: px, z: pz, rotation: prot });
        } else {
          prev.x += (px - prev.x) * k;
          prev.z += (pz - prev.z) * k;
          const dr = prot - prev.rotation;
          prev.rotation += Math.atan2(Math.sin(dr), Math.cos(dr)) * k;
        }
      }
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
    return () => { running = false; cancelAnimationFrame(rafRef.current); };
  }, [draggingId]);

  return visualPosRef.current;
}
import TokenSprite from './TokenSprite';
import TokenModel from './TokenModel';
import ItemRenderer from './ItemRenderer';
import WeatherFX, { WEATHER_META, clampWeatherIntensity } from './WeatherFX';
import type { Occluder } from '../lib/lightOcclusion';
import { FIRE_RADIUS_DEFAULT } from '../lib/light';
import WallDrawerCanvas from './WallDrawerCanvas';
import ZoneDrawerCanvas from './ZoneDrawerCanvas';
import PortalDrawerCanvas, { createEmptyPortalDraft, type PortalDraft } from './PortalDrawerCanvas';
import FogOverlay from './FogOverlay';
import FogBrushCanvas from './FogBrushCanvas';
import FogRectCanvas from './FogRectCanvas';
import LightPlaceCanvas from './LightPlaceCanvas';
import TokenPlaceCanvas from './TokenPlaceCanvas';
import type { FogRegion } from '../lib/fogMask';
import type { PerceptionMask } from '../lib/playerPerception';
import type { DmFogMode } from '@core/domain/types';
import type { MovementCell } from '../lib/movementRange';
import type { ZoneDraft } from './ZoneDrawer';
import type { ZoneGeometry } from './ZonePortal';
import { LightMetadata, SceneItem } from '@core/domain/types';
import type { DrawState } from './WallDrawer';
import { STATUS_COLORS, STATUS_ICONS } from '@/lib/statusMarkers';

interface SceneEntity {
  id: string;
  sceneCharId: string;
  name: string;
  type: string;
  x: number;
  y: number;
  z: number;
  visible: boolean;
  portraitUrl?: string | null;
  modelUrl?: string | null;
  frameUrl?: string | null;
  frameScale?: number;
  rotation?: number;
  tokenScale?: number;
  brightness?: number;
  facingOffset?: number;
  attachesLight?: boolean;
  statuses?: string[];
}

interface SceneRendererProps {
  backgroundUrl: string;
  characters: SceneEntity[];
  items?: SceneItem[];
  /**
   * Muros, puertas y zonas que cortan la luz, en coordenadas world. Lo calcula
   * el padre con `buildOccluders`: el render no decide qué tapa una luz.
   */
  occluders: Occluder[];
  /** Niebla ya combinada (escena +, en el jugador, lo que ve su personaje). */
  fogRegions: FogRegion[];
  /**
   * Alpha de percepción del jugador, celda por celda. Lo calcula el worker
   * (`losWorker.ts` + `playerPerception.ts`) y, cuando viene, reemplaza a
   * `fogRegions`: es una sola rejilla en vez de polígonos compiten por zIndex.
   */
  fogPerception?: PerceptionMask | null;
  /**
   * Tokens que el jugador detecta por un sentido especial (blindsight,
   * tremorsense, truesight) aunque no los vea: entran al render como fantasma
   * (`lib/playerSense.ts`). Vacío para el DM.
   */
  sensedIds?: Set<string>;
  lighting?: string;
  weather?: string | null;
  weatherIntensity?: number | null;
  /** false = POV silenciado: el audio del clima queda mudo (el 🔇 del jugador). */
  weatherAudioEnabled?: boolean;
  selectedTokenId?: string | null;
  // Camera follow intentionally removed: caused perf issues in player POV.
  selectedItemIds?: string[];
  readOnly?: boolean;
  showZones?: boolean;
  movableEntityIds?: string[];
  mapScale?: number;
  modelYOffset?: number;
  backgroundOffsetX?: number;
  backgroundOffsetZ?: number;
  roomBackgroundSkin?: string;
  roomSkinId?: string;
  markers?: Array<{ id: number; x: number; z: number; color: string }>;
  vfx?: VfxEffect[];
  gridSize?: number;
  gridSnap?: boolean;
  movementRange?: {
    tokenId: string;
    cellSize: number;
    cells: MovementCell[];
  } | null;
  drawState?: DrawState | null;
  zoneDraft?: ZoneDraft | null;
  onZoneAddPoint?: (point: { x: number; y: number }) => void;
  onZoneDragStart?: (point: { x: number; y: number }) => void;
  onZoneDragMove?: (point: { x: number; y: number }) => void;
  onZoneDragEnd?: (point: { x: number; y: number }) => void;
  onZoneFinish?: () => void;
  portalDraft?: PortalDraft | null;
  portalZones?: ZoneGeometry[];
  onPortalSelect?: (snap: import('./ZonePortal').EdgeSnap) => void;
  onPortalMove?: (point: import('@core/domain/types').Point2D) => void;
  onTokenClick?: (sceneCharId: string) => void;
  onItemClick?: (itemId: string) => void;
  onItemContextMenu?: (itemId: string, clientX: number, clientY: number) => void;
  onTokenDrop?: (sceneCharId: string, x: number, z: number) => void;
  onTokenDrag?: (sceneCharId: string, x: number, z: number) => void;
  onTokenContextMenu?: (sceneCharId: string, clientX: number, clientY: number) => void;
  onTokenDoubleClick?: (sceneCharId: string, clientX: number, clientY: number) => void;
  onGroundContextMenu?: (x: number, z: number) => void;
  onGroundClick?: (x: number, z: number) => void;
  groundClickActive?: boolean;
  measureLine?: { a: [number, number]; b: [number, number] } | null;
  aoeMarkers?: Array<{ id: number; shape: 'circle' | 'cone' | 'cube'; x: number; z: number; size: number; rotation: number }>;
  onDrawStart?: (point: { x: number; y: number }) => void;
  onDrawMove?: (point: { x: number; y: number }) => void;
  onDrawEnd?: () => void;
  fogBrush?: { mode: DmFogMode; radius: number } | null;
  /** Un trazo de pincel ya muestreado (línea central), entregado al soltar. */
  onFogStroke?: (points: number[]) => void;
  fogRect?: { mode: DmFogMode } | null;
  onFogRect?: (points: number[]) => void;
  fogColor?: string;
  zoneFogActive?: boolean;
  onZoneFogSelect?: (snap: import('./ZonePortal').EdgeSnap) => void;
  lightPlace?: { preset: string; fx?: 'flame' | 'embers'; fxRadius?: number } | null;
  onLightPlace?: (point: { x: number; y: number }) => void;
  lightAttach?: { lightId: string | null } | null;
  tokenPlace?: { entity_type: string; entity_id: string } | null;
  onTokenPlace?: (entityType: string, entityId: string, x: number, z: number) => void;
  onAssetDrop?: (asset: { name: string; url: string; assetId: string }, x: number, z: number) => void;
  renderMode?: import('@/lib/overlayY').RenderMode;
  /** Reporta el aspect real del fondo (1 = cuadrado). El DM/jugador lo usan para alinear dibujo y colisión con el render. */
  onAspectChange?: (aspect: number) => void;
  /** ID del token que se está arrastrando (DM). Se usa para saltar la interpolación
   *  y usar la posición cruda del puntero, evitando lag visual durante el drag. */
  draggingId?: string | null;
  /**
   * Ficha propia del jugador (POS local por teclado). Su posición autoritativa es
   * `localTargetRef`; el render la persigue con un lerp de 60fps sin extrapolar.
   */
  localTokenId?: string | null;
  localTargetRef?: React.RefObject<{ x: number; z: number; rotation: number } | null>;
}

type DragStarter = (
  sceneCharId: string,
  clientX?: number,
  clientY?: number,
  tokenX?: number,
  tokenZ?: number
) => void;

function SceneBackground({ url, mapScale = 1, modelYOffset = 0, offsetX = 0, offsetZ = 0 }: { url: string; mapScale?: number; modelYOffset?: number; offsetX?: number; offsetZ?: number }) {
  const isModel = /\.(glb|gltf)$/i.test(url);
  const isFbx = /\.fbx$/i.test(url);
  const isVideo = /\.(mp4|webm|mov|ogg)$/i.test(url);

  if (isModel) {
    return <SceneBackgroundModel url={url} mapScale={mapScale} modelYOffset={modelYOffset} offsetX={offsetX} offsetZ={offsetZ} />;
  }
  if (isFbx) {
    return <SceneBackgroundFbx url={url} mapScale={mapScale} modelYOffset={modelYOffset} offsetX={offsetX} offsetZ={offsetZ} />;
  }
  if (isVideo) {
    return <SceneBackgroundVideo url={url} mapScale={mapScale} offsetX={offsetX} offsetZ={offsetZ} offsetY={modelYOffset} />;
  }

  return <SceneBackgroundImage url={url} mapScale={mapScale} offsetX={offsetX} offsetZ={offsetZ} offsetY={modelYOffset} />;
}

// Mapa animado: video reproducido en bucle como textura de fondo (VideoTexture).
// Igual plano/posición que las imágenes; el aspect sale de videoWidth/Height.
function SceneBackgroundVideo({ url, mapScale = 1, offsetX = 0, offsetZ = 0, offsetY = 0 }: { url: string; mapScale?: number; offsetX?: number; offsetZ?: number; offsetY?: number }) {
  const textureRef = useRef<THREE.VideoTexture | null>(null);
  const [texture, setTexture] = useState<THREE.VideoTexture | null>(null);
  const [aspect, setAspect] = useState<number | null>(null);
  const gl = useThree((state) => state.gl);

  useEffect(() => {
    const video = document.createElement('video');
    video.muted = true;
    video.loop = true;
    video.playsInline = true;
    video.autoplay = true;
    video.src = url;
    const tex = new THREE.VideoTexture(video);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = gl.capabilities.getMaxAnisotropy();
    textureRef.current = tex;
    const onMeta = () => {
      if (video.videoWidth && video.videoHeight) {
        setAspect(video.videoWidth / video.videoHeight);
        setTexture(tex);
      }
    };
    video.addEventListener('loadedmetadata', onMeta);
    video.play().catch(() => {});
    return () => {
      video.removeEventListener('loadedmetadata', onMeta);
      video.pause();
      video.src = '';
      textureRef.current = null;
      tex.dispose();
    };
  }, [url, gl]);

  useFrame(() => {
    const tex = textureRef.current;
    if (tex) tex.needsUpdate = true;
  });

  if (!texture || !aspect) return null;
  const height = 10 * mapScale;
  const width = height * aspect;
  return (
    <mesh
      name="scene-background"
      rotation={[-Math.PI / 2, 0, 0]}
      position={[offsetX, -0.01 + offsetY, offsetZ]}
    >
      <planeGeometry args={[width, height]} />
      <meshStandardMaterial map={texture} />
    </mesh>
  );
}

function SceneBackgroundImage({ url, mapScale = 1, offsetX = 0, offsetZ = 0, offsetY = 0 }: { url: string; mapScale?: number; offsetX?: number; offsetZ?: number; offsetY?: number }) {
  const gl = useThree((state) => state.gl);
  const [texture, setTexture] = useState<THREE.Texture | null>(null);
  const [aspect, setAspect] = useState<number | null>(null);

  useEffect(() => {
    let alive = true;
    const tex = new THREE.TextureLoader().load(url, (loaded) => {
      if (!alive) return;
      const img = loaded.image as HTMLImageElement;
      if (img.width && img.height) setAspect(img.width / img.height);
      setTexture(loaded);
    });
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = gl.capabilities.getMaxAnisotropy();
    return () => {
      alive = false;
    };
  }, [url, gl]);

  if (!texture || !aspect) return null;
  const height = 10 * mapScale;
  const width = height * aspect;
  return (
    <mesh
      name="scene-background"
      rotation={[-Math.PI / 2, 0, 0]}
      position={[offsetX, -0.01 + offsetY, offsetZ]}
    >
      <planeGeometry args={[width, height]} />
      <meshStandardMaterial map={texture} />
    </mesh>
  );
}

function SceneBackgroundModel({ url, mapScale = 1, modelYOffset = 0, offsetX = 0, offsetZ = 0 }: { url: string; mapScale?: number; modelYOffset?: number; offsetX?: number; offsetZ?: number }) {
  const { scene } = useGLTF(url, true, true, extendGltfLoader);
  const cloned = useMemo(() => {
    const c = scene.clone(true);
    const box = new THREE.Box3().setFromObject(c);
    const minY = box.min.y;
    c.traverse((child) => {
      if ((child as THREE.Mesh).isMesh) {
        child.castShadow = true;
        child.receiveShadow = true;
      }
    });
    c.position.y = -minY + modelYOffset;
    c.position.x = offsetX;
    c.position.z = offsetZ;
    return c;
  }, [scene, modelYOffset, offsetX, offsetZ]);

  return (
    <group name="scene-background" scale={[mapScale, mapScale, mapScale]}>
      <primitive object={cloned} />
    </group>
  );
}

function SceneBackgroundFbx({ url, mapScale = 1, modelYOffset = 0, offsetX = 0, offsetZ = 0 }: { url: string; mapScale?: number; modelYOffset?: number; offsetX?: number; offsetZ?: number }) {
  const fbx = useLoader(FBXLoader, url) as THREE.Group;
  const cloned = useMemo(() => {
    const c = fbx.clone(true);
    const box = new THREE.Box3().setFromObject(c);
    const minY = box.min.y;
    c.traverse((child) => {
      if ((child as THREE.Mesh).isMesh) {
        child.castShadow = true;
        child.receiveShadow = true;
      }
    });
    c.position.y = -minY + modelYOffset;
    c.position.x = offsetX;
    c.position.z = offsetZ;
    return c;
  }, [fbx, modelYOffset, offsetX, offsetZ]);

  return (
    <group name="scene-background" scale={[mapScale, mapScale, mapScale]}>
      <primitive object={cloned} />
    </group>
  );
}

function SceneLighting({ mode }: { mode: string }) {
  switch (mode) {
    case 'dark':
      return (
        <>
          <ambientLight intensity={0.8} />
          <pointLight position={[0, 5, 0]} intensity={1.0} color="#ff9944" />
          <directionalLight position={[3, 8, 3]} intensity={0.9} />
        </>
      );
    case 'dim':
      return (
        <>
          <ambientLight intensity={1.4} />
          <pointLight position={[0, 5, 0]} intensity={1.8} color="#ffcc77" />
          <directionalLight position={[3, 8, 3]} intensity={1.4} />
        </>
      );
    case 'bright':
      return (
        <>
          <ambientLight intensity={2.5} />
          <directionalLight position={[5, 10, 5]} intensity={3.0} />
          <directionalLight position={[-5, 8, -3]} intensity={1.5} />
        </>
      );
    case 'torchlight':
      return (
        <>
          <ambientLight intensity={1.2} />
          <pointLight position={[-3, 3, 0]} intensity={2.2} color="#ff6600" distance={14} />
          <pointLight position={[3, 3, 0]} intensity={2.2} color="#ff6600" distance={14} />
          <pointLight position={[0, 4, -2]} intensity={1.8} color="#ffaa44" distance={10} />
        </>
      );
    default:
      return (
        <>
          <ambientLight intensity={2.8} />
          <directionalLight position={[5, 10, 5]} intensity={3.2} />
          <directionalLight position={[-3, 6, -3]} intensity={1.5} />
        </>
      );
  }
}

function GridOverlay({ width, height, gridSize, renderMode = '2d' }: { width: number; height: number; gridSize: number; renderMode?: import('@/lib/overlayY').RenderMode }) {
  const gridY = renderMode === '2d' ? 0.015 : 0.02;
  const lines = useMemo(() => {
    const pts: THREE.Vector3[][] = [];
    const halfW = width / 2;
    const halfH = height / 2;
    for (let x = -halfW; x <= halfW; x += gridSize) {
      pts.push([new THREE.Vector3(x, gridY, -halfH), new THREE.Vector3(x, gridY, halfH)]);
    }
    for (let z = -halfH; z <= halfH; z += gridSize) {
      pts.push([new THREE.Vector3(-halfW, gridY, z), new THREE.Vector3(halfW, gridY, z)]);
    }
    return pts;
  }, [width, height, gridSize, gridY]);

  return (
    <group>
      {lines.map((pair, i) => {
        const geo = new THREE.BufferGeometry().setFromPoints(pair);
        return <lineSegments key={i} geometry={geo}>
          <lineBasicMaterial color="#ffffff" transparent opacity={0.25} />
        </lineSegments>;
      })}
    </group>
  );
}

// groundPlane se define dentro del componente.

function DragController({
  onTokenDrop,
  onTokenDrag,
  onTokenPlace,
  onAssetDrop,
  gridSize,
  gridSnap,
  otherTokens,
}: {
  onTokenDrop?: (sceneCharId: string, x: number, z: number) => void;
  onTokenDrag?: (sceneCharId: string, x: number, z: number) => void;
  onTokenPlace?: (entityType: string, entityId: string, x: number, z: number) => void;
  onAssetDrop?: (asset: { name: string; url: string; assetId: string }, x: number, z: number) => void;
  gridSize?: number;
  gridSnap?: boolean;
  otherTokens?: Array<{ sceneCharId: string; x: number; z: number; tokenScale?: number }>;
}) {
  const { camera, gl, scene } = useThree();
  const controls = useThree((s) => s.controls) as { enabled: boolean } | null;
  const raycaster = useMemo(() => new THREE.Raycaster(), []);
  const dragState = useRef<{
    pending: boolean;
    active: boolean;
    sceneCharId: string;
    offsetX: number;
    offsetZ: number;
    startClientX: number;
    startClientY: number;
    captured: boolean;
  } | null>(null);
  const lastDragSendAtRef = useRef(0);

  const getGroundPoint = useCallback(
    (clientX: number, clientY: number) => {
      const rect = gl.domElement.getBoundingClientRect();
      const mouse = new THREE.Vector2(
        ((clientX - rect.left) / rect.width) * 2 - 1,
        -((clientY - rect.top) / rect.height) * 2 + 1
      );
      raycaster.setFromCamera(mouse, camera);
      const hit = new THREE.Vector3();
      const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -groundYRef.current);
      raycaster.ray.intersectPlane(plane, hit);
      return hit;
    },
    [camera, gl, raycaster]
  );

  const clampToBackground = useCallback(
    (v: THREE.Vector3) => {
      const tokenRadius = 0.4;
      scene.traverse((o) => {
        if (o.name === 'scene-background' && o instanceof THREE.Mesh) {
          const params = (o.geometry as THREE.PlaneGeometry).parameters;
          if (!params) return;
          const halfW = params.width / 2 - tokenRadius;
          const halfD = params.height / 2 - tokenRadius;
          v.x = Math.min(halfW, Math.max(-halfW, v.x));
          v.z = Math.min(halfD, Math.max(-halfD, v.z));
        }
      });
      return v;
    },
    [scene]
  );

  useEffect(() => {
    const canvas = gl.domElement;

    const applyDragPosition = (e: PointerEvent) => {
      const st = dragState.current;
      if (!st?.active) return null;

      const hit = getGroundPoint(e.clientX, e.clientY);
      if (!hit) return null;

      hit.x += st.offsetX;
      hit.z += st.offsetZ;
      return clampToBackground(hit);
    };

    const onPointerMove = (e: PointerEvent) => {
      const st = dragState.current;
      if (!st) return;

      if (!st.active) {
        const dx = e.clientX - st.startClientX;
        const dy = e.clientY - st.startClientY;
        if (dx * dx + dy * dy < 25) return;
        st.active = true;
      }

      if (!st.captured) {
        try {
          canvas.setPointerCapture(e.pointerId);
          st.captured = true;
        } catch {
          // pointer may already be released; drag continues without capture
        }
      }

      const newPos = applyDragPosition(e);
      if (!newPos) return;

      if (gridSnap && gridSize && gridSize > 0) {
        // Live snap to cell CENTER: the token snaps cell-to-cell while
        // dragging, so releasing never teleports it (grid lines = cell
        // borders, tokens sit on centers, matching the range overlay).
        newPos.x = (Math.round(newPos.x / gridSize - 0.5) + 0.5) * gridSize;
        newPos.z = (Math.round(newPos.z / gridSize - 0.5) + 0.5) * gridSize;
      }

      scene.traverse((child: THREE.Object3D) => {
        if (
          child.userData?.sceneCharId === dragState.current?.sceneCharId &&
          child instanceof THREE.Group &&
          child.children.length > 0
        ) {
          child.position.x = newPos.x;
          child.position.z = newPos.z;
        }
      });

      const now = performance.now();
      if (now - lastDragSendAtRef.current >= 100) {
        lastDragSendAtRef.current = now;
        onTokenDrag?.(st.sceneCharId, newPos.x, newPos.z);
      }
    };

    const releaseDrag = () => {
      dragState.current = null;
      lastDragSendAtRef.current = 0;
      if (controls) controls.enabled = true;
      canvas.style.cursor = 'auto';
    };

    const onPointerUp = (e: PointerEvent) => {
      const st = dragState.current;
      if (!st) return;

      if (!st.active) {
        releaseDrag();
        return;
      }

      const newPos = applyDragPosition(e);
      if (newPos) {
        if (gridSnap && gridSize && gridSize > 0) {
          // Snap to cell CENTER (0.5 offset), matching the reachable-cell
          // overlay — the grid lines are cell borders, tokens sit on centers.
          newPos.x = (Math.round(newPos.x / gridSize - 0.5) + 0.5) * gridSize;
          newPos.z = (Math.round(newPos.z / gridSize - 0.5) + 0.5) * gridSize;
        }
        if (otherTokens) {
          const myRadius = 0.4;
          for (const other of otherTokens) {
            if (other.sceneCharId === st.sceneCharId) continue;
            const otherRadius = 0.4 * (other.tokenScale ?? 1);
            const minDist = myRadius + otherRadius;
            const dx = newPos.x - other.x;
            const dz = newPos.z - other.z;
            const dist = Math.sqrt(dx * dx + dz * dz);
            if (dist < minDist && dist > 0) {
              const push = (minDist - dist) / 2;
              const nx = dx / dist;
              const nz = dz / dist;
              newPos.x += nx * push;
              newPos.z += nz * push;
            }
          }
        }
        onTokenDrop?.(st.sceneCharId, newPos.x, newPos.z);
      }

      releaseDrag();
    };

    const onPointerCancel = () => {
      if (!dragState.current) return;
      releaseDrag();
    };

    const onDragOver = (e: DragEvent) => {
      const types = e.dataTransfer?.types ?? [];
      if (types.includes('roleito/token') || types.includes('roleito/asset')) {
        e.preventDefault();
        e.dataTransfer!.dropEffect = 'copy';
      }
    };

    const onDrop = (e: DragEvent) => {
      const raw = e.dataTransfer?.getData('roleito/token');
      if (raw) {
        e.preventDefault();
        const sep = raw.indexOf(':');
        if (sep < 0) return;
        const entityType = raw.slice(0, sep);
        const entityId = raw.slice(sep + 1);
        const hit = getGroundPoint(e.clientX, e.clientY);
        if (!hit) return;
        const pos = clampToBackground(hit);
        if (gridSnap && gridSize && gridSize > 0) {
          pos.x = (Math.round(pos.x / gridSize - 0.5) + 0.5) * gridSize;
          pos.z = (Math.round(pos.z / gridSize - 0.5) + 0.5) * gridSize;
        }
        onTokenPlace?.(entityType, entityId, pos.x, pos.z);
        return;
      }

      const assetRaw = e.dataTransfer?.getData('roleito/asset');
      if (!assetRaw) return;
      e.preventDefault();
      let payload: { name: string; url: string; assetId: string } | null;
      try {
        payload = JSON.parse(assetRaw);
      } catch {
        payload = null;
      }
      if (!payload || !payload.url) return;
      const hit = getGroundPoint(e.clientX, e.clientY);
      if (!hit) return;
      const pos = clampToBackground(hit);
      if (gridSnap && gridSize && gridSize > 0) {
        pos.x = (Math.round(pos.x / gridSize - 0.5) + 0.5) * gridSize;
        pos.z = (Math.round(pos.z / gridSize - 0.5) + 0.5) * gridSize;
      }
      onAssetDrop?.(payload, pos.x, pos.z);
    };

    canvas.addEventListener('pointermove', onPointerMove);
    canvas.addEventListener('pointerup', onPointerUp);
    canvas.addEventListener('pointercancel', onPointerCancel);
    canvas.addEventListener('dragover', onDragOver);
    canvas.addEventListener('drop', onDrop);
    return () => {
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('pointerup', onPointerUp);
      canvas.removeEventListener('pointercancel', onPointerCancel);
      canvas.removeEventListener('dragover', onDragOver);
      canvas.removeEventListener('drop', onDrop);
    };
  }, [gl, getGroundPoint, clampToBackground, onTokenDrop, onTokenDrag, onTokenPlace, onAssetDrop, controls, scene, gridSize, gridSnap, otherTokens]);

  // Expose startDrag via a global function on the canvas.
  // Mutating the external DOM canvas node inside an effect is intentional:
  // DOM nodes live outside React's render graph, but the immutability rule
  // cannot see that `canvas` aliases `gl.domElement` rather than a render value.
  /* eslint-disable react-hooks/immutability */
  useEffect(() => {
    const canvas = gl.domElement as HTMLCanvasElement & {
      __startDrag?: DragStarter;
      __isTokenDragging?: (sceneCharId: string) => boolean;
      __worldToScreen?: (x: number, y: number, z: number) => { x: number; y: number };
    };
    canvas.__startDrag = (sceneCharId, clientX?, clientY?, tokenX = 0, tokenZ = 0) => {
      let offsetX = 0;
      let offsetZ = 0;
      if (clientX != null && clientY != null) {
        const grabPoint = getGroundPoint(clientX, clientY);
        if (grabPoint) {
          offsetX = tokenX - grabPoint.x;
          offsetZ = tokenZ - grabPoint.z;
        }
      }
      dragState.current = {
        pending: true,
        active: false,
        sceneCharId,
        offsetX,
        offsetZ,
        startClientX: clientX ?? 0,
        startClientY: clientY ?? 0,
        captured: false,
      };
      if (controls) controls.enabled = false;
      canvas.style.cursor = 'grabbing';
    };
    canvas.__isTokenDragging = (sceneCharId: string) => {
      const st = dragState.current;
      return !!st && st.sceneCharId === sceneCharId && st.active;
    };
    // Proyecta un punto del mundo a coordenadas CSS dentro del canvas. Lo usan
    // los e2e para clickear sobre geometria 3D (p.ej. el cuerpo de un billboard
    // de imagen) sin depender de offsets en pixeles adivinados.
    canvas.__worldToScreen = (x, y, z) => {
      const v = new THREE.Vector3(x, y, z).project(camera);
      const rect = canvas.getBoundingClientRect();
      return {
        x: (v.x * 0.5 + 0.5) * rect.width,
        y: (-v.y * 0.5 + 0.5) * rect.height,
      };
    };
    return () => {
      canvas.__startDrag = undefined;
      canvas.__isTokenDragging = undefined;
      canvas.__worldToScreen = undefined;
    };
  }, [gl, getGroundPoint, controls, scene, camera]);
  /* eslint-enable react-hooks/immutability */

  return null;
}

function DraggableToken({
  entity,
  isSelected,
  isMovable,
  sensed = false,
  onClick,
  onContextMenu,
  onDoubleClick,
  livePositions,
  visualPositions,
  localTarget,
  isDragging = false,
  iceTint = false,
}: {
  entity: SceneEntity;
  isSelected: boolean;
  isMovable: boolean;
  livePositions?: React.RefObject<Map<string, { x: number; z: number; rotation: number }>>;
  /**
   * Posiciones interpoladas a 60fps (`useVisualInterpolation`). Se aplican en
   * cada frame para que el token GLIDE; si solo se aplicaran al re-render (~11Hz
   * de snapshots WS) la ficha saltaría en vez de deslizarse.
   */
  visualPositions?: Map<string, { x: number; z: number; rotation: number }>;
  /**
   * Token controlado localmente (ficha propia del jugador). Su posición objetiva
   * es este ref (`wasdTargetRef`), que se actualiza cada tick de teclado. Se
   * persigue con un lerp de 60fps SIN extrapolación: la extrapolación del
   * interpolador de servidor sobre-avanza y luego corrige, y en la ficha propia
   * eso se ve como avanzar-y-volver. Acá no hay muestreo remoto que ocultar.
   */
  localTarget?: React.RefObject<{ x: number; z: number; rotation: number } | null>;
  /** Este token es el que se está arrastrando: el drag manda la posición cruda. */
  isDragging?: boolean;
  /** Tinte cian suave mientras dura un efecto de hielo sobre el token. */
  iceTint?: boolean;
  /** Detectado por un sentido especial pero no visible: se pinta como fantasma. */
  sensed?: boolean;
  onClick?: (sceneCharId: string) => void;
  onContextMenu?: (sceneCharId: string, clientX: number, clientY: number) => void;
  onDoubleClick?: (sceneCharId: string, clientX: number, clientY: number) => void;
}) {
  const groupRef = useRef<THREE.Group>(null);
  // Primera colocación de la ficha propia: snap directo (no lerp desde el
  // origen) para que no "vuele" desde (0,0,0) al entrar/montar.
  const localSnappedRef = useRef(false);
  // Transición de drag (para no deslizar la ficha hacia atrás al soltar).
  const draggingRef = useRef(isDragging);
  // Rotación viva del token: NO está en `group.rotation.y` (la rotación se
  // aplica al hijo, TokenModel/TokenSprite), así que hay que tomarla del dato.
  // Se actualiza en cada render para que Q/E del jugador se refleje al instante
  // en las luces pegadas (cono) sin esperar al snapshot del servidor.
  const rotationRef = useRef((entity.rotation ?? 0) + (entity.facingOffset ?? 0));
  useEffect(() => {
    rotationRef.current = (entity.rotation ?? 0) + (entity.facingOffset ?? 0);
  }, [entity.rotation, entity.facingOffset]);

  useEffect(() => {
    if (groupRef.current) {
      groupRef.current.userData.sceneCharId = entity.sceneCharId;
    }
  }, [entity.sceneCharId]);

  // La posicion REAL del token, en el mismo frame en que se dibuja. Las
  // luces pegadas la leen de aca (no del estado de React ni del mapa
  // interpolado del servidor): asi la luz y la ficha son el mismo objeto
  // visible, sin un fotograma de desfasaje.
  useFrame((_state, delta) => {
    const g = groupRef.current
    if (!g) return
    const dt = Math.min(delta || 0.016, 0.1)
    if (!isDragging) {
      const lt = localTarget?.current
      if (lt) {
        // Ficha propia (teclado del jugador): perseguir el target local con un
        // lerp de 60fps y SIN extrapolación. El ref avanza cada tick; el lerp lo
        // vuelve movimiento continuo. Nada de muestreo remoto que sobre-avance.
        if (!localSnappedRef.current) {
          g.position.set(lt.x, entity.y, lt.z)
          localSnappedRef.current = true
        } else {
          const k = 1 - Math.exp(-18 * dt)
          g.position.x += (lt.x - g.position.x) * k
          g.position.z += (lt.z - g.position.z) * k
        }
        g.position.y = entity.y
      } else {
        const vp = visualPositions?.get(entity.sceneCharId)
        if (vp) {
          // Al soltar el drag, saltar el visual a la pose soltada: si no, el Map
          // todavía tiene la posición pre-drag y la ficha deslizaría hacia atrás.
          if (draggingRef.current) {
            vp.x = entity.x
            vp.z = entity.z
            vp.rotation = entity.rotation ?? vp.rotation
          }
          g.position.x = vp.x
          g.position.z = vp.z
        }
      }
    }
    draggingRef.current = isDragging
    livePositions?.current?.set(entity.sceneCharId, {
      x: g.position.x,
      z: g.position.z,
      rotation: rotationRef.current,
    })
  })

  // Apply position imperatively: guarantees the Three.js group moves even if
  // R3F skips array-prop reconciliation on `<group position={[...]}>`.
  // Skip while THIS token is drag-active: the drag handler owns the group
  // position directly; applying stale entity coords mid-drag makes it erratic.
  useEffect(() => {
    if (!groupRef.current) return;
    // La ficha propia la posiciona su useFrame (lerp al target local): que este
    // efecto no la pegue a las coords crudas del render, o saltaría cada snapshot.
    if (localTarget) return;
    const canvas = document.querySelector('canvas') as
      | (HTMLCanvasElement & { __isTokenDragging?: (id: string) => boolean })
      | null;
    if (canvas?.__isTokenDragging?.(entity.sceneCharId)) return;
    groupRef.current.position.set(entity.x, entity.y, entity.z);
  }, [entity.x, entity.y, entity.z, localTarget]);

  const handlePointerDown = useCallback(
    (e: THREE.Event) => {
      (e as unknown as { stopPropagation?: () => void }).stopPropagation?.();
      if (isMovable) {
        const canvas = document.querySelector('canvas') as (HTMLCanvasElement & {
          __startDrag?: DragStarter;
        }) | null;
        if (canvas?.__startDrag) {
          const native = (e as unknown as { nativeEvent?: PointerEvent }).nativeEvent;
          canvas.__startDrag(
            entity.sceneCharId,
            native?.clientX,
            native?.clientY,
            entity.x,
            entity.z
          );
        }
      }

      onClick?.(entity.sceneCharId);
    },
    [entity, isMovable, onClick]
  );

  const invisible = (entity.statuses ?? []).includes('invisible') || !entity.visible || sensed;
  const petrified = (entity.statuses ?? []).includes('petrified');
  const [modelH, setModelH] = useState(0);
  const tokenScale = entity.tokenScale ?? 1;
  const topY = entity.modelUrl
    ? (modelH > 0 ? modelH * tokenScale * 1.06 : 1.15 * tokenScale)
    : 1.3 * tokenScale;

  return (
    <group
      ref={groupRef}
      position={[entity.x, entity.y, entity.z]}
      onDoubleClick={(e) => {
        const domEvent = e as unknown as MouseEvent;
        onDoubleClick?.(entity.sceneCharId, domEvent.clientX, domEvent.clientY);
      }}
    >
      {entity.modelUrl ? (
        <Suspense
          fallback={
            <TokenSprite
              id={entity.sceneCharId}
              name={entity.name}
              type={entity.type}
              position={[0, 0, 0]}
              portraitUrl={entity.portraitUrl}
              frameUrl={entity.frameUrl}
              frameScale={entity.frameScale ?? 1}
              isSelected={isSelected}
              tokenScale={entity.tokenScale ?? 1}
              invisible={invisible}
              petrified={petrified}
              iceTint={iceTint}
              onPointerDown={handlePointerDown}
              onContextMenu={(e) => {
                const domEvent = e as unknown as PointerEvent;
                domEvent.stopPropagation?.();
                domEvent.preventDefault?.();
                onContextMenu?.(entity.sceneCharId, domEvent.clientX, domEvent.clientY);
              }}
            />
          }
        >
          <TokenModel
            id={entity.sceneCharId}
            name={entity.name}
            type={entity.type}
            position={[0, 0, 0]}
            modelUrl={entity.modelUrl}
            rotation={(entity.rotation ?? 0) + (entity.facingOffset ?? 0)}
            isSelected={isSelected}
            tokenScale={entity.tokenScale ?? 1}
            brightness={entity.brightness ?? 0}
            invisible={invisible}
            petrified={petrified}
            iceTint={iceTint}
            onHeight={setModelH}
            onPointerDown={handlePointerDown}
            onContextMenu={(e) => {
              const domEvent = e as unknown as PointerEvent;
              domEvent.stopPropagation?.();
              domEvent.preventDefault?.();
              onContextMenu?.(entity.sceneCharId, domEvent.clientX, domEvent.clientY);
            }}
          />
        </Suspense>
      ) : (
        <TokenSprite
          id={entity.sceneCharId}
          name={entity.name}
          type={entity.type}
          position={[0, 0, 0]}
          portraitUrl={entity.portraitUrl}
          frameUrl={entity.frameUrl}
          frameScale={entity.frameScale ?? 1}
          isSelected={isSelected}
          tokenScale={entity.tokenScale ?? 1}
          invisible={invisible}
          petrified={petrified}
          iceTint={iceTint}
          onPointerDown={handlePointerDown}
          onContextMenu={(e) => {
            const domEvent = e as unknown as PointerEvent;
            domEvent.stopPropagation?.();
            domEvent.preventDefault?.();
            onContextMenu?.(entity.sceneCharId, domEvent.clientX, domEvent.clientY);
          }}
        />
      )}
      <StatusIconMarkers
        statuses={entity.statuses ?? []}
        tokenScale={tokenScale}
        topY={topY}
      />
      <StatusEffects
        statuses={entity.statuses ?? []}
        tokenScale={tokenScale}
        topY={topY}
        ghosted={invisible}
      />
    </group>
  );
}

function StatusIconMarkers({
  statuses,
  tokenScale,
  topY,
}: {
  statuses: string[];
  tokenScale: number;
  topY: number;
}) {
  const visible = statuses.filter((s) => STATUS_ICONS[s]).slice(0, 5);
  if (visible.length === 0) return null;
  const n = visible.length;
  const markerScale = (s: string) => (s === 'cursed' ? 0.42 : 1) * tokenScale;
  return (
    <Billboard position={[0, topY, 0]}>
      {visible.map((s, i) => (
        <group key={s} position={[(i - (n - 1) / 2) * 0.42 * tokenScale, 0, 0]}>
          <mesh renderOrder={60}>
            <circleGeometry args={[0.16 * markerScale(s), 24]} />
            <meshBasicMaterial
              color={STATUS_COLORS[s]}
              transparent
              opacity={0.85}
              depthWrite={false}
              side={THREE.DoubleSide}
              toneMapped={false}
            />
          </mesh>
          <Text
            fontSize={0.16 * markerScale(s)}
            anchorX="center"
            anchorY="middle"
            position={[0, 0, 0.01]}
            renderOrder={61}
          >
            {STATUS_ICONS[s]}
          </Text>
        </group>
      ))}
    </Billboard>
  );
}

interface Particle {
  age: number;
  maxLife: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  phase: number;
  sizeMul: number;
}

type ParticleSpawn = (p: Particle, t: number, scale: number) => void;
type ParticleStep = (p: Particle, dt: number, t: number, scale: number) => {
  x: number;
  y: number;
  z: number;
  s: number;
};

function ParticleField({
  count,
  color,
  size,
  scale,
  spawn,
  step,
  additive = false,
}: {
  count: number;
  color: string;
  size: number;
  scale: number;
  spawn: ParticleSpawn;
  step: ParticleStep;
  additive?: boolean;
}) {
  const meshRef = useRef<THREE.InstancedMesh>(null);
  const dummy = useMemo(() => new THREE.Object3D(), []);
  const parts = useRef<Particle[]>([]);
  if (parts.current.length === 0) {
    for (let i = 0; i < count; i++) {
      const p: Particle = {
        age: 0,
        maxLife: 1,
        x: 0,
        y: 0,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        phase: Math.random() * Math.PI * 2,
        sizeMul: 1,
      };
      spawn(p, 0, scale);
      p.age = Math.random() * p.maxLife;
      parts.current.push(p);
    }
  }
  const lastT = useRef(0);
  useFrame(({ clock }) => {
    const t = clock.elapsedTime;
    const dt = Math.min(t - lastT.current, 0.05) || 0.016;
    lastT.current = t;
    const mesh = meshRef.current;
    if (!mesh) return;
    parts.current.forEach((p, i) => {
      p.age += dt;
      if (p.age >= p.maxLife) {
        spawn(p, t, scale);
        p.age = 0;
      }
      const r = step(p, dt, t, scale);
      dummy.position.set(r.x, r.y, r.z);
      dummy.scale.setScalar(Math.max(size * scale * p.sizeMul * r.s, 0.0001));
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
    });
    mesh.instanceMatrix.needsUpdate = true;
  });

  return (
    <instancedMesh
      ref={meshRef}
      args={[undefined as unknown as THREE.BufferGeometry, undefined as unknown as THREE.Material, count]}
      frustumCulled={false}
      renderOrder={58}
    >
      <sphereGeometry args={[1, 6, 4]} />
      <meshBasicMaterial
        color={color}
        transparent
        opacity={0.85}
        depthWrite={false}
        toneMapped={false}
        blending={additive ? THREE.AdditiveBlending : THREE.NormalBlending}
      />
    </instancedMesh>
  );
}

function StunOrbit({ scale, y }: { scale: number; y: number }) {
  const grp = useRef<THREE.Group>(null);
  const ringARef = useRef<THREE.Mesh>(null);
  const ringBRef = useRef<THREE.Mesh>(null);
  useFrame(({ clock }) => {
    const t = clock.elapsedTime;
    if (grp.current) grp.current.rotation.y = t * 2.2;
    const a = ringARef.current;
    if (a) {
      a.rotation.x = Math.PI / 2 + Math.sin(t * 1.15 + 0.5) * 0.55;
      a.rotation.y = t * 0.7;
      a.scale.set(1 + 0.28 * Math.sin(t * 1.35), 1, 1 - 0.22 * Math.sin(t * 1.35));
    }
    const b = ringBRef.current;
    if (b) {
      b.rotation.x = Math.PI / 2 + Math.cos(t * 0.95 + 1.7) * 0.45;
      b.rotation.y = -t * 0.5;
      b.scale.set(1 - 0.22 * Math.sin(t * 1.2 + 2), 1, 1 + 0.26 * Math.sin(t * 1.2 + 2));
    }
  });
  const r = 0.18 * scale;
  const ringR = 0.24 * scale;
  return (
    <group ref={grp} position={[0, y, 0]}>
      <mesh ref={ringARef} renderOrder={57}>
        <torusGeometry args={[ringR, 0.008 * scale, 8, 40]} />
        <meshBasicMaterial color="#eab308" transparent opacity={0.55} depthWrite={false} toneMapped={false} />
      </mesh>
      <mesh ref={ringBRef} renderOrder={57}>
        <torusGeometry args={[ringR * 0.8, 0.008 * scale, 8, 40]} />
        <meshBasicMaterial color="#eab308" transparent opacity={0.4} depthWrite={false} toneMapped={false} />
      </mesh>
      {[0, 1, 2, 3].map((i) => {
        const a = (i / 4) * Math.PI * 2;
        return (
          <Billboard key={i} position={[Math.cos(a) * r, 0, Math.sin(a) * r]}>
            <Text fontSize={0.09 * scale} anchorX="center" anchorY="middle">
              ⭐
            </Text>
          </Billboard>
        );
      })}
    </group>
  );
}

function RestraintChains({ scale }: { scale: number }) {
  const grp = useRef<THREE.Group>(null);
  useFrame(({ clock }) => {
    if (grp.current) {
      grp.current.rotation.z = Math.sin(clock.elapsedTime * 2.5) * 0.05;
      grp.current.rotation.x = Math.sin(clock.elapsedTime * 1.7 + 1) * 0.04;
    }
  });
  const midH = 0.5 * scale;
  const anchors: [number, number][] = [
    [0.3, 0.3],
    [-0.3, 0.3],
    [0.3, -0.3],
    [-0.3, -0.3],
  ];
  const baseDir = new THREE.Vector3(0, 0, 1);
  const LINKS = 5;
  return (
    <group ref={grp}>
      {anchors.map(([ax, az], i) => {
        const x0 = ax * scale;
        const z0 = az * scale;
        const dir = new THREE.Vector3(-x0, midH, -z0).normalize();
        const q = new THREE.Quaternion().setFromUnitVectors(baseDir, dir);
        const q90 = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI / 2);
        q.multiply(q90);
        const e = new THREE.Euler().setFromQuaternion(q);
        return (
          <group key={i}>
            {Array.from({ length: LINKS }, (_, l) => {
              const t = l / (LINKS - 1);
              const sag = Math.sin(t * Math.PI) * 0.035 * scale;
              return (
                <mesh
                  key={l}
                  position={[x0 * (1 - t), t * midH - sag, z0 * (1 - t)]}
                  rotation={[e.x, e.y, e.z + (l % 2) * (Math.PI / 2)]}
                  scale={[1.6, 1, 1]}
                >
                  <torusGeometry args={[0.055 * scale, 0.019 * scale, 8, 14]} />
                  <meshStandardMaterial color="#94a3b8" metalness={0.6} roughness={0.45} />
                </mesh>
              );
            })}
          </group>
        );
      })}
      <mesh position={[0, midH, 0]} renderOrder={58}>
        <torusGeometry args={[0.07 * scale, 0.022 * scale, 8, 16]} />
        <meshStandardMaterial color="#64748b" metalness={0.7} roughness={0.35} />
      </mesh>
    </group>
  );
}

function SleepZ({ scale, y }: { scale: number; y: number }) {
  const refs = useRef<(THREE.Mesh | null)[]>([]);
  useFrame(({ clock }) => {
    const t = clock.elapsedTime;
    refs.current.forEach((m, i) => {
      if (!m) return;
      const cyc = (t * 0.55 + i * 0.33) % 1;
      m.position.y = y + cyc * 0.42 * scale;
      m.position.x = (-0.12 + i * 0.11 + Math.sin(cyc * Math.PI) * 0.03) * scale;
      m.scale.setScalar(0.75 + 0.45 * cyc);
      const mat = m.material as THREE.Material;
      mat.transparent = true;
      mat.opacity = Math.sin(Math.PI * cyc);
    });
  });
  return (
    <group>
      {[0, 1, 2].map((i) => (
        <Text
          key={i}
          ref={(el) => { if (el) refs.current[i] = el; }}
          fontSize={0.15 * scale}
          anchorX="center"
          anchorY="middle"
          position={[0, 0, 0]}
          color="#ffffff"
        >
          z
        </Text>
      ))}
    </group>
  );
}

function StatusEffects({ statuses, tokenScale, topY, ghosted = false }: { statuses: string[]; tokenScale: number; topY: number; ghosted?: boolean }) {
  const s = tokenScale;
  const auraLayers = [
    { color: '#3b82f6', count: 16, size: 0.05, vy: 0.5, life: 0.5 },
    { color: '#bfdbfe', count: 12, size: 0.035, vy: 0.75, life: 0.38 },
    { color: '#ffffff', count: 8, size: 0.025, vy: 1.0, life: 0.28 },
  ] as const;
  return (
    <group>
      {statuses.includes('bleeding') && (
        <ParticleField
          count={12}
          color="#ef4444"
          size={0.05}
          scale={s}
          spawn={(p, _t, scale) => {
            const a = Math.random() * Math.PI * 2;
            const v = (0.5 + Math.random() * 0.5) * scale;
            p.x = (Math.random() - 0.5) * 0.2 * scale;
            p.z = (Math.random() - 0.5) * 0.2 * scale;
            p.y = topY * (0.25 + Math.random() * 0.55);
            p.vx = Math.cos(a) * v;
            p.vz = Math.sin(a) * v;
            p.vy = (Math.random() - 0.5) * 0.3 * scale;
            p.maxLife = 0.35 + Math.random() * 0.3;
            p.sizeMul = 0.7 + Math.random() * 0.7;
          }}
          step={(p, dt, _t, _s) => {
            const a = Math.min(p.age / p.maxLife, 1);
            p.vy -= 1.8 * s * dt;
            p.x += (p.vx + Math.sin(p.phase * 20) * 0.02) * dt;
            p.y += p.vy * dt;
            p.z += p.vz * dt;
            return { x: p.x, y: p.y, z: p.z, s: Math.sin(Math.PI * a) * 1.1 };
          }}
        />
      )}
      {statuses.includes('burning') && (
        <>
          <FireParticles scale={s} />
          <ParticleField
            count={10}
            color="#fdba74"
            size={0.04}
            scale={s}
            additive
            spawn={(p, _t, scale) => {
              const a = Math.random() * Math.PI * 2;
              const r = 0.12 * scale + Math.random() * 0.2 * scale;
              p.x = Math.cos(a) * r;
              p.z = Math.sin(a) * r;
              p.y = 0.04 * scale + Math.random() * 0.4 * scale;
              p.vx = (Math.random() - 0.5) * 0.15;
              p.vy = (0.3 + Math.random() * 0.2) * scale;
              p.vz = (Math.random() - 0.5) * 0.15;
              p.maxLife = 0.45 + Math.random() * 0.3;
              p.sizeMul = 0.6 + Math.random() * 0.6;
            }}
            step={(p, dt, t, _s) => {
              const a = Math.min(p.age / p.maxLife, 1);
              p.x += (p.vx + Math.sin(t * 14 + p.age * 9) * 0.04) * dt;
              p.y += p.vy * dt;
              p.z += p.vz * dt;
              return { x: p.x, y: p.y, z: p.z, s: Math.sin(Math.PI * a) };
            }}
          />
        </>
      )}
      {statuses.includes('poisoned') && (
        <ParticleField
          count={8}
          color="#22c55e"
          size={0.09}
          scale={s}
          spawn={(p, _t, scale) => {
            const a = Math.random() * Math.PI * 2;
            const r = Math.random() * 0.35 * scale;
            p.x = Math.cos(a) * r;
            p.z = Math.sin(a) * r;
            p.y = 0.08 * scale + Math.random() * 0.7 * scale;
            p.vx = (Math.random() - 0.5) * 0.04;
            p.vy = 0.06 * scale + Math.random() * 0.04 * scale;
            p.vz = (Math.random() - 0.5) * 0.04;
            p.maxLife = 1.1 + Math.random() * 0.5;
            p.sizeMul = 1;
          }}
          step={(p, dt, _t, _s) => {
            const a = Math.min(p.age / p.maxLife, 1);
            p.x += p.vx * dt;
            p.y += p.vy * dt;
            p.z += p.vz * dt;
            return { x: p.x, y: p.y, z: p.z, s: Math.sin(Math.PI * a) };
          }}
        />
      )}
      {statuses.includes('concentrating') &&
        auraLayers.map((L) => (
          <ParticleField
            key={L.color}
            count={L.count}
            color={L.color}
            size={L.size}
            scale={s}
            additive
            spawn={(p, _t, scale) => {
              const a = Math.random() * Math.PI * 2;
              const r = Math.random() * 0.5 * scale;
              p.x = Math.cos(a) * r;
              p.z = Math.sin(a) * r;
              p.y = 0.05 * scale + Math.random() * 0.55 * scale;
              p.vx = (Math.random() - 0.5) * 0.15;
              p.vy = L.vy * scale + Math.random() * 0.15 * scale;
              p.vz = (Math.random() - 0.5) * 0.15;
              p.maxLife = L.life * (0.75 + Math.random() * 0.5);
              p.sizeMul = 0.7 + Math.random() * 0.6;
            }}
            step={(p, dt, t, _s) => {
              const a = Math.min(p.age / p.maxLife, 1);
              p.x += (p.vx + Math.sin(t * 10 + p.age * 6) * 0.06) * dt;
              p.y += p.vy * dt;
              p.z += p.vz * dt;
              return { x: p.x, y: p.y, z: p.z, s: Math.sin(Math.PI * a) };
            }}
          />
        ))}
      {statuses.includes('blinded') && (
        <ParticleField
          count={6}
          color="#9ca3af"
          size={0.05}
          scale={s}
          spawn={(p, _t, scale) => {
            const a = Math.random() * Math.PI * 2;
            const r = Math.random() * 0.35 * scale;
            p.x = Math.cos(a) * r;
            p.z = Math.sin(a) * r;
            p.y = (topY - 0.2 * scale) + Math.random() * 0.35 * scale;
            p.vx = (Math.random() - 0.5) * 0.02;
            p.vy = 0.05 * scale;
            p.vz = (Math.random() - 0.5) * 0.02;
            p.maxLife = 1.4 + Math.random() * 0.5;
            p.sizeMul = 1;
          }}
          step={(p, dt, t, _s) => {
            const a = Math.min(p.age / p.maxLife, 1);
            p.x += (p.vx + Math.cos(t * 0.7 + p.phase) * 0.01) * dt;
            p.y += p.vy * dt;
            p.z += p.vz * dt;
            return { x: p.x, y: p.y, z: p.z, s: Math.sin(Math.PI * a) * 0.55 };
          }}
        />
      )}
      {(statuses.includes('invisible') || ghosted) && (
        <ParticleField
          count={12}
          color="#c4b5fd"
          size={0.03}
          scale={s}
          spawn={(p, _t, scale) => {
            const a = Math.random() * Math.PI * 2;
            const r = Math.random() * 0.42 * scale;
            p.x = Math.cos(a) * r;
            p.z = Math.sin(a) * r;
            p.y = 0.05 * scale + Math.random() * (topY - 0.05 * scale);
            p.vx = (Math.random() - 0.5) * 0.04;
            p.vy = 0.1 * scale;
            p.vz = (Math.random() - 0.5) * 0.04;
            p.maxLife = 1 + Math.random() * 0.5;
            p.sizeMul = 0.6 + Math.random() * 0.6;
          }}
          step={(p, dt, t, _s) => {
            const a = Math.min(p.age / p.maxLife, 1);
            p.x += p.vx * dt;
            p.y += p.vy * dt;
            p.z += p.vz * dt;
            return { x: p.x, y: p.y, z: p.z, s: Math.max(0.15, Math.abs(Math.sin(t * 3 + p.phase))) * (1 - a) };
          }}
        />
      )}
      {statuses.includes('dead') && (
        <ParticleField
          count={10}
          color="#a5b4fc"
          size={0.05}
          scale={s}
          spawn={(p, _t, scale) => {
            const a = Math.random() * Math.PI * 2;
            const r = Math.random() * 0.32 * scale;
            p.x = Math.cos(a) * r;
            p.z = Math.sin(a) * r;
            p.y = 0.08 * scale + Math.random() * 0.5 * scale;
            p.vx = (Math.random() - 0.5) * 0.04;
            p.vy = 0.12 * scale + Math.random() * 0.08 * scale;
            p.vz = (Math.random() - 0.5) * 0.04;
            p.maxLife = 1.3 + Math.random() * 0.5;
            p.sizeMul = 0.8 + Math.random() * 0.5;
          }}
          step={(p, dt, t, _s) => {
            const a = Math.min(p.age / p.maxLife, 1);
            p.x += (p.vx + Math.sin(t * 4 + p.phase) * 0.02) * dt;
            p.y += p.vy * dt;
            p.z += p.vz * dt;
            return { x: p.x, y: p.y, z: p.z, s: Math.sin(Math.PI * a) * 0.85 };
          }}
        />
      )}
      {statuses.includes('stunned') && <StunOrbit scale={s} y={topY - 0.08 * s} />}
      {statuses.includes('shocked') && <ElectricAura scale={s} topY={topY} />}
      {statuses.includes('shocked') && (
        <ParticleField
          count={14}
          color="#ffffff"
          size={0.03}
          scale={s}
          spawn={(p, _t, scale) => {
            const a = Math.random() * Math.PI * 2;
            const r = 0.35 * scale;
            p.x = Math.cos(a) * r;
            p.z = Math.sin(a) * r;
            p.y = 0.1 * scale + Math.random() * topY * 0.75;
            const v = 0.9 * scale + Math.random() * 0.5 * scale;
            p.vx = Math.cos(a) * v;
            p.vz = Math.sin(a) * v;
            p.vy = (Math.random() - 0.5) * 0.3 * scale;
            p.maxLife = 0.3 + Math.random() * 0.3;
            p.sizeMul = 0.6 + Math.random() * 0.6;
          }}
          step={(p, dt, _t, _s) => {
            const a = Math.min(p.age / p.maxLife, 1);
            p.x += p.vx * dt;
            p.y += p.vy * dt;
            p.z += p.vz * dt;
            return { x: p.x, y: p.y, z: p.z, s: (1 - a) * 0.9 };
          }}
        />
      )}
      {statuses.includes('frozen') && (
        <>
          <SnowFall scale={s} topY={topY} />
          <ParticleField
            count={7}
            color="#e0f2fe"
            size={0.06}
            scale={s}
            spawn={(p, _t, scale) => {
              const a = Math.random() * Math.PI * 2;
              const r = Math.random() * 0.4 * scale;
              p.x = Math.cos(a) * r;
              p.z = Math.sin(a) * r;
              p.y = 0.05 * scale + Math.random() * 0.35 * scale;
              p.vx = (Math.random() - 0.5) * 0.04;
              p.vy = 0.05 * scale;
              p.vz = (Math.random() - 0.5) * 0.04;
              p.maxLife = 1.3 + Math.random() * 0.4;
              p.sizeMul = 1;
            }}
            step={(p, dt, _t, _s) => {
              const a = Math.min(p.age / p.maxLife, 1);
              p.x += p.vx * dt;
              p.y += p.vy * dt;
              p.z += p.vz * dt;
              return { x: p.x, y: p.y, z: p.z, s: Math.sin(Math.PI * a) * 0.75 };
            }}
          />
        </>
      )}
      {statuses.includes('cursed') && <SpiritSwarm scale={s} topY={topY} />}
      {statuses.includes('sick') && (
        <ParticleField
          count={8}
          color="#a3e635"
          size={0.09}
          scale={s}
          spawn={(p, _t, scale) => {
            const a = Math.random() * Math.PI * 2;
            const r = Math.random() * 0.3 * scale;
            p.x = Math.cos(a) * r;
            p.z = Math.sin(a) * r;
            p.y = 0.06 * scale + Math.random() * 0.6 * scale;
            p.vx = (Math.random() - 0.5) * 0.04;
            p.vy = 0.08 * scale + Math.random() * 0.06 * scale;
            p.vz = (Math.random() - 0.5) * 0.04;
            p.maxLife = 1.5 + Math.random() * 0.5;
            p.sizeMul = 1;
          }}
          step={(p, dt, t, _s) => {
            const a = Math.min(p.age / p.maxLife, 1);
            p.x += (p.vx + Math.sin(t * 2.5 + p.phase) * 0.03) * dt;
            p.y += p.vy * dt;
            p.z += p.vz * dt;
            return { x: p.x, y: p.y, z: p.z, s: Math.sin(Math.PI * a) * (0.7 + 0.3 * Math.sin(t * 3 + p.phase)) };
          }}
        />
      )}
      {statuses.includes('petrified') && (
        <ParticleField
          count={10}
          color="#9ca3af"
          size={0.035}
          scale={s}
          spawn={(p, _t, scale) => {
            const a = Math.random() * Math.PI * 2;
            const r = 0.3 * scale + Math.random() * 0.2 * scale;
            p.x = Math.cos(a) * r;
            p.z = Math.sin(a) * r;
            p.y = Math.random() * topY * 0.85;
            p.vx = (Math.random() - 0.5) * 0.03;
            p.vy = -0.03 * scale;
            p.vz = (Math.random() - 0.5) * 0.03;
            p.maxLife = 1.6 + Math.random() * 0.5;
            p.sizeMul = 0.8 + Math.random() * 0.4;
          }}
          step={(p, dt, t, _s) => {
            const a = Math.min(p.age / p.maxLife, 1);
            p.x += (p.vx + Math.cos(t * 0.8 + p.phase) * 0.015) * dt;
            p.y += p.vy * dt;
            p.z += (p.vz + Math.sin(t * 0.8 + p.phase) * 0.015) * dt;
            return { x: p.x, y: p.y, z: p.z, s: Math.sin(Math.PI * a) * (0.5 + 0.2 * Math.sin(t * 2 + p.phase)) };
          }}
        />
      )}
      {statuses.includes('charmed') && (
        <>
          <CharmHearts scale={s} topY={topY} />
          <ParticleField
            count={6}
            color="#f9a8d4"
            size={0.04}
            scale={s}
            additive
            spawn={(p, _t, scale) => {
              const a = Math.random() * Math.PI * 2;
              const r = 0.4 * scale;
              p.x = Math.cos(a) * r;
              p.z = Math.sin(a) * r;
              p.y = topY + (Math.random() - 0.5) * 0.3 * scale;
              p.vx = (Math.random() - 0.5) * 0.05;
              p.vy = 0.1 * scale;
              p.vz = (Math.random() - 0.5) * 0.05;
              p.maxLife = 0.8 + Math.random() * 0.4;
              p.sizeMul = 0.7 + Math.random() * 0.6;
            }}
            step={(p, dt, t, _s) => {
              const a = Math.min(p.age / p.maxLife, 1);
              p.x += p.vx * dt;
              p.y += p.vy * dt;
              p.z += p.vz * dt;
              return { x: p.x, y: p.y, z: p.z, s: Math.sin(Math.PI * a) * (0.5 + 0.5 * Math.abs(Math.sin(t * 6 + p.phase))) };
            }}
          />
        </>
      )}
      {statuses.includes('silenced') && <SilenceWaves scale={s} topY={topY} />}
      {statuses.includes('blessed') && (
        <ParticleField
          count={14}
          color="#fde68a"
          size={0.035}
          scale={s}
          additive
          spawn={(p, _t, scale) => {
            p.x = (Math.random() - 0.5) * 1.1 * scale;
            p.z = (Math.random() - 0.5) * 1.1 * scale;
            p.y = topY + 0.5 * scale + Math.random() * 0.3 * scale;
            p.vx = (Math.random() - 0.5) * 0.04;
            p.vy = -(0.25 + Math.random() * 0.25) * scale;
            p.vz = (Math.random() - 0.5) * 0.04;
            p.maxLife = 0.8 + Math.random() * 0.4;
            p.sizeMul = 0.6 + Math.random() * 0.8;
          }}
          step={(p, dt, t, _s) => {
            const a = Math.min(p.age / p.maxLife, 1);
            p.x += (p.vx + Math.sin(t * 6 + p.phase) * 0.03) * dt;
            p.y += p.vy * dt;
            p.z += p.vz * dt;
            return { x: p.x, y: p.y, z: p.z, s: Math.sin(Math.PI * a) * Math.abs(Math.sin(t * 9 + p.phase)) };
          }}
        />
      )}
      {statuses.includes('restrained') && <RestraintChains scale={s} />}
      {statuses.includes('prone') && <SleepZ scale={s} y={topY + 0.1 * s} />}
    </group>
  );
}

function ElectricAura({ scale, topY }: { scale: number; topY: number }) {
  const grp = useRef<THREE.Group>(null);
  const bolts = useRef<(THREE.Mesh | null)[]>([]);
  const mats = useRef<(THREE.MeshBasicMaterial | null)[]>([]);
  useFrame(({ clock }) => {
    const t = clock.elapsedTime;
    if (grp.current) grp.current.rotation.y = t * 0.7;
    bolts.current.forEach((m, i) => {
      if (!m) return;
      const flick = Math.abs(Math.sin(t * (9 + (i % 4) * 2.5) + i * 1.7));
      const on = flick > 0.4 - (i % 3) * 0.08;
      m.scale.set(0.8, 0.55 * scale * (on ? 0.85 + 0.35 * flick : 0.2), 0.8);
      const mat = mats.current[i];
      if (mat) mat.opacity = on ? 0.3 + 0.7 * flick : 0.06;
    });
  });
  const boltShape = useMemo(() => {
    const sh = new THREE.Shape();
    sh.moveTo(0.1, 0.5);
    sh.lineTo(0.22, -0.1);
    sh.lineTo(0.02, -0.18);
    sh.lineTo(0.16, -0.5);
    sh.lineTo(-0.16, 0.04);
    sh.lineTo(-0.04, 0.16);
    sh.lineTo(-0.1, 0.5);
    sh.closePath();
    return sh;
  }, []);
  const boltsArr = [
    ...[0, 1, 2, 3].map((i) => ({ a: (i / 4) * Math.PI * 2 + 0.4, y: topY * 0.28, j: i })),
    ...[0, 1, 2, 3].map((i) => ({ a: (i / 4) * Math.PI * 2 + 1.1, y: topY * 0.7, j: i + 4 })),
  ];
  return (
    <group ref={grp}>
      {boltsArr.map((b, i) => {
        const r = 0.42 * scale + (i % 2) * 0.08 * scale;
        const px = Math.cos(b.a) * r;
        const pz = Math.sin(b.a) * r;
        const ry = Math.PI / 2 - b.a;
        const core = i % 2 === 1;
        return (
          <group key={i} position={[px, b.y, pz]} rotation={[0, ry, 0]}>
            <mesh
              ref={(el) => { bolts.current[i] = el; }}
              rotation={[0, 0, (b.j % 2 === 0 ? 1 : -1) * (0.25 + (b.j % 3) * 0.15)]}
              renderOrder={56}
            >
              <shapeGeometry args={[boltShape]} />
              <meshBasicMaterial
                ref={(el) => { mats.current[i] = el; }}
                color={core ? '#ffffff' : '#fde047'}
                transparent
                opacity={0.8}
                depthWrite={false}
                toneMapped={false}
                side={THREE.DoubleSide}
                blending={THREE.AdditiveBlending}
              />
            </mesh>
          </group>
        );
      })}
    </group>
  );
}

const GLOW_STATUSES = new Set(['burning', 'shocked', 'concentrating', 'charmed', 'blessed']);

function BloomPass({ strength = 0.55, radius = 0.6, threshold = 1.1 }: { strength?: number; radius?: number; threshold?: number }) {
  const { gl, scene, camera, size } = useThree();
  const composerRef = useRef<EffectComposer | null>(null);
  const composer = useMemo(() => {
    const c = new EffectComposer(gl);
    // Sin MSAA en los render targets del composer: el bloom es blur puro, el
    // antialias de esos RT no se nota y costaba ~2-4x de fill en GPUs debiles
    // (los amigos en laptop). El canvas base ya tiene antialias para cuando no
    // hay bloom. Solo aplica en escenas con glow (fuego/estados), no siempre.
    c.renderTarget1.samples = 0;
    c.renderTarget2.samples = 0;
    c.addPass(new RenderPass(scene, camera));
    c.addPass(new UnrealBloomPass(new THREE.Vector2(size.width, size.height), strength, radius, threshold));
    c.addPass(new OutputPass());
    composerRef.current = c;
    return c;
  }, [gl, scene, camera, size.width, size.height, strength, radius, threshold]);
  useEffect(() => {
    composerRef.current?.setSize(size.width, size.height);
  }, [size.width, size.height]);
  useEffect(() => () => {
    composerRef.current?.dispose();
    composerRef.current = null;
  }, []);
  useFrame(() => composer.render(), 1);
  return null;
}

const GHOST_HEAD_GEO = new THREE.LatheGeometry(
  [
    new THREE.Vector2(0.0, 0.62),
    new THREE.Vector2(0.12, 0.57),
    new THREE.Vector2(0.21, 0.44),
    new THREE.Vector2(0.24, 0.22),
    new THREE.Vector2(0.23, 0.02),
    new THREE.Vector2(0.19, -0.16),
    new THREE.Vector2(0.12, -0.3),
    new THREE.Vector2(0.0, -0.38),
  ],
  36
);
const GHOST_EYE_GEO = new THREE.SphereGeometry(0.05, 16, 12);
const GHOST_MOUTH_GEO = new THREE.SphereGeometry(0.075, 16, 12);
const GHOST_SOCKET_MAT = new THREE.MeshBasicMaterial({
  color: '#0b0616', transparent: true, opacity: 0.98, depthWrite: false,
});

function makeGhostBodyMat(seed: number): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    toneMapped: false,
    side: THREE.DoubleSide,
    uniforms: {
      uFade: { value: 0.85 },
      uTime: { value: 0 },
      uSeed: { value: seed },
    },
    vertexShader: `
      uniform float uTime;
      uniform float uSeed;
      varying vec3 vNormal;
      varying float vY;
      void main() {
        vY = position.y;
        float tail = smoothstep(0.12, -0.28, position.y);
        float body = 0.25 + 0.75 * tail;
        vec3 p = position;
        p.x += sin(uTime * 3.0 + uSeed + position.y * 10.0) * 0.035 * body;
        p.z += cos(uTime * 2.6 + uSeed * 1.3 + position.y * 8.0) * 0.03 * body;
        p.y += sin(uTime * 3.4 + uSeed * 0.7 + position.y * 7.0) * 0.01 * body;
        vNormal = normalize(normalMatrix * normal);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
      }
    `,
    fragmentShader: `
      uniform float uFade;
      varying vec3 vNormal;
      varying float vY;
      void main() {
        float fres = pow(1.0 - abs(vNormal.z), 2.0);
        float grad = smoothstep(-0.38, 0.62, vY);
        vec3 core = vec3(0.31, 0.07, 0.60);
        vec3 rim = vec3(0.62, 0.22, 1.0);
        vec3 col = mix(core, rim, fres);
        float alpha = (0.88 + 0.12 * fres) * (0.7 + 0.3 * grad) * uFade;
        gl_FragColor = vec4(col, alpha);
      }
    `,
  });
}

function SpiritSwarm({ scale, topY }: { scale: number; topY: number }) {
  // Estela de almas: 320 partículas chicas; nacen en la base, suben en espiral
  // serpenteante encogiéndose y disipándose (fade-out) hacia arriba.
  const trailGeo = useMemo(() => {
    const N = 120;
    const g = new THREE.BufferGeometry();
    const pos = new Float32Array(N * 3);
    const off = new Float32Array(N);
    const seed = new Float32Array(N);
    const size = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      off[i] = i / N;
      seed[i] = Math.random() * Math.PI * 2;
      size[i] = 0.6 + Math.random() * 0.8;
    }
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('aOffset', new THREE.BufferAttribute(off, 1));
    g.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
    g.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
    return g;
  }, []);
  const trailMat = useMemo(() => {
    const m = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      toneMapped: false,
      blending: THREE.NormalBlending,
      uniforms: {
        uTime: { value: 0 },
        uScale: { value: scale },
        uTopY: { value: topY },
        uPixelRatio: { value: window.devicePixelRatio || 1 },
        uColor: { value: new THREE.Color('#9e38ff') },
      },
      vertexShader: `
        attribute float aOffset;
        attribute float aSeed;
        attribute float aSize;
        uniform float uTime;
        uniform float uScale;
        uniform float uTopY;
        uniform float uPixelRatio;
        varying float vAlpha;
        void main() {
          // Trail: nacen en la base con radio ANCHO (envuelve al modelo sin
          // clipping), suben en espiral serpenteante cerrándose (forma tornada),
          // se encogen y disipan al llegar arriba (p=1 = fin de vida).
          float p = fract(uTime * 0.22 + aOffset);
          float ang = p * 6.28318 * 2.8;
          float rad = (0.62 - 0.22 * p) * uScale + sin(uTime * 1.1 + aSeed) * 0.06 * uScale;
          vec3 posH = vec3(0.0, mix(0.55 * uScale, uTopY + 0.2 * uScale, p), 0.0);
          posH.x += cos(ang) * rad;
          posH.z += sin(ang) * rad;
          // serpenteo orgánico a lo largo del recorrido
          float sn = sin(ang * 2.0 + aSeed * 2.0);
          posH.x += sn * 0.09 * uScale * (1.0 - 0.6 * p);
          posH.z += cos(ang * 1.7 + aSeed * 3.0) * 0.09 * uScale * (1.0 - 0.6 * p);
          posH.y += sin(uTime * 2.6 + aSeed * 2.3) * 0.04 * uScale;
          // fade-in al nacer, fade-out hacia el final (arriba)
          float fin = smoothstep(0.0, 0.14, p);
          float fout = 1.0 - smoothstep(0.6, 1.0, p);
          vAlpha = fin * fout;
          vec4 mv = modelViewMatrix * vec4(posH, 1.0);
          gl_Position = projectionMatrix * mv;
          float shrink = 1.0 - 0.62 * p; // encogerse a medida que suben
          gl_PointSize = clamp(aSize * 0.13 * uScale * shrink * uPixelRatio * (170.0 / -mv.z), 0.5, 26.0);
        }
      `,
      fragmentShader: `
        uniform vec3 uColor;
        varying float vAlpha;
        void main() {
          float d = length(gl_PointCoord - 0.5);
          // borde difuso: alfa 0 lejos del centro → sin recortes ni fondo negro
          float soft = smoothstep(0.5, 0.16, d);
          // núcleo overbright (>1) para que UnrealBloom lo capte sin lavar el color
          vec3 col = uColor * (0.35 + 0.55 * smoothstep(0.28, 0.0, d));
          gl_FragColor = vec4(col, vAlpha * soft * 0.45);
        }
      `,
    });
    return m;
  }, [scale, topY]);
  const voidGeo = useMemo(() => {
    const n = 96;
    const g = new THREE.BufferGeometry();
    const seed = new Float32Array(n);
    const off = new Float32Array(n);
    const size = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      seed[i] = Math.random() * Math.PI * 2;
      off[i] = i / n;
      size[i] = 0.5 + Math.random() * 1.1;
    }
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    g.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
    g.setAttribute('aOffset', new THREE.BufferAttribute(off, 1));
    g.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
    return g;
  }, []);
  const voidMat = useMemo(() => new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    toneMapped: false,
    blending: THREE.NormalBlending,
    uniforms: {
      uTime: { value: 0 },
      uScale: { value: scale },
      uPixelRatio: { value: window.devicePixelRatio || 1 },
    },
    vertexShader: `
      attribute float aSeed;
      attribute float aOffset;
      attribute float aSize;
      uniform float uTime;
      uniform float uScale;
      uniform float uPixelRatio;
      varying float vAlpha;
      void main() {
        float p = fract(uTime * 0.26 + aOffset);
        float ang = aSeed + p * 11.0;
        float rad = (0.9 - 0.75 * p) * uScale;
        vec3 q = vec3(
          cos(ang) * rad + sin(uTime * 0.7 + aSeed) * 0.05 * uScale,
          (0.95 - 0.6 * p) * uScale,
          sin(ang) * rad + cos(uTime * 0.6 + aSeed * 1.3) * 0.05 * uScale
        );
        vAlpha = smoothstep(0.0, 0.2, p) * (1.0 - smoothstep(0.55, 1.0, p));
        vec4 mv = modelViewMatrix * vec4(q, 1.0);
        gl_Position = projectionMatrix * mv;
        gl_PointSize = clamp(aSize * 0.5 * uScale * uPixelRatio * (170.0 / -mv.z), 2.0, 30.0);
      }
    `,
    fragmentShader: `
      varying float vAlpha;
      void main() {
        float d = length(gl_PointCoord - 0.5);
        float soft = smoothstep(0.5, 0.08, d);
        gl_FragColor = vec4(vec3(0.62, 0.22, 1.0), vAlpha * soft * 0.28);
      }
    `,
  }), [scale]);
  useEffect(() => () => { voidGeo.dispose(); voidMat.dispose(); }, [voidGeo, voidMat]);
  const faceRefs = useRef<(THREE.Group | null)[]>([]);
  const ghostBodyMats = useMemo(
    () => [0, 1, 2].map((i) => makeGhostBodyMat(i * 1.7)),
    []
  );
  useEffect(() => () => ghostBodyMats.forEach((m) => m.dispose()), [ghostBodyMats]);
  useFrame(({ clock }) => {
    const t = clock.elapsedTime;
    if (trailMat) trailMat.uniforms.uTime.value = t;
    voidMat.uniforms.uTime.value = t;
    // Caras fantasmales cabalgando la misma hélice del flujo de almas
    faceRefs.current.forEach((g, i) => {
      if (!g) return;
      const p = (t * 0.16 + i / 3) % 1;
      const ang = p * 6.28318 * 2.4 + i * 1.9;
      const rad = (0.98 - 0.9 * p) * scale + Math.sin(t * 0.7 + i * 2.1) * 0.08 * scale;
      const sway = Math.sin(p * 6.28318 * 2.0 + i * 1.3) * 0.36 * scale;
      g.position.x = Math.cos(ang) * rad - Math.sin(ang) * sway + Math.sin(t * 0.5 + i * 1.7) * 0.1 * scale;
      g.position.z = Math.sin(ang) * rad + Math.cos(ang) * sway + Math.cos(t * 0.6 + i * 2.3) * 0.08 * scale;
      g.position.y = 0.5 * scale + (topY - 0.32 * scale) * Math.sin(p * Math.PI) + Math.sin(t * 1.2 + i * 2.6) * 0.05 * scale;
      // mismo ciclo de vida que la estela: nacen, crecen, se encogen al disiparse
      const fin = THREE.MathUtils.smoothstep(p, 0.0, 0.12);
      const fout = 1 - THREE.MathUtils.smoothstep(p, 0.92, 1.0);
      const fade = fin * fout;
      const breathe = 1 + 0.05 * Math.sin(t * 1.6 + i * 2.0);
      const s = 0.5 * scale * (1 - 0.55 * p) * fade * breathe;
      g.scale.set(s, s, s);
      g.rotation.z = Math.sin(t * 1.0 + i * 1.4) * 0.2;
      g.rotation.y = Math.sin(t * 0.7 + i * 2.2) * 0.45;
      g.rotation.x = Math.sin(t * 1.2 + i * 1.1) * 0.13;
      const mat = ghostBodyMats[i];
      if (mat) {
        mat.uniforms.uFade.value = 1.1 * fade;
        mat.uniforms.uTime.value = t;
      }
    });
  });
  return (
    <group>
      <points geometry={voidGeo} material={voidMat} renderOrder={54} frustumCulled={false} />
      <points geometry={trailGeo} material={trailMat} renderOrder={56} frustumCulled={false} />
      {[0, 1, 2].map((i) => (
        <Billboard key={i}>
          <group ref={(el) => { faceRefs.current[i] = el; }}>
            <mesh geometry={GHOST_HEAD_GEO} material={ghostBodyMats[i]} renderOrder={56} />
            <mesh geometry={GHOST_EYE_GEO} position={[-0.11, 0.26, 0.2]} material={GHOST_SOCKET_MAT} renderOrder={57} />
            <mesh geometry={GHOST_EYE_GEO} position={[0.11, 0.26, 0.2]} material={GHOST_SOCKET_MAT} renderOrder={57} />
            <mesh geometry={GHOST_MOUTH_GEO} position={[0, 0.02, 0.19]} scale={[1.1, 1.4, 0.5]} material={GHOST_SOCKET_MAT} renderOrder={57} />
          </group>
        </Billboard>
      ))}
    </group>
  );
}

function makeFlameTexture(): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 64;
  const g = c.getContext('2d');
  if (!g) return new THREE.Texture();
  // nube de llama: core blanco caliente → bordes naranjas con alfa suave
  const grad = g.createRadialGradient(32, 42, 2, 32, 42, 30);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.35, 'rgba(255,224,130,0.85)');
  grad.addColorStop(0.7, 'rgba(255,140,50,0.4)');
  grad.addColorStop(1, 'rgba(255,70,0,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// `sway` mide cuanto se abre la llama para los lados y `thickness` el ancho del
// punto. Los dos default 1 dejan la llama como estaba (el personaje ardiendo
// los usa asi); el fuego colocable los sube porque con muchos pilares finos y
// chicos la llama se lee como un sacito de chispas y no como fuego.
//
// Cada uno tiene su uniform a proposito: `uScale` arrastra alto, ancho y grosor
// a la vez, asi que con el no se puede ensanchar sin estirar.
function FireParticles({ scale, sway = 1, thickness = 1, withLight = true }: { scale: number; sway?: number; thickness?: number; withLight?: boolean }) {
  const lightRef = useRef<THREE.PointLight>(null);
  const noiseRef = useRef(0.5);
  const geo = useMemo(() => {
    const N = 110;
    const g = new THREE.BufferGeometry();
    const pos = new Float32Array(N * 3);
    const off = new Float32Array(N);
    const seed = new Float32Array(N);
    const size = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      off[i] = i / N;
      seed[i] = Math.random() * Math.PI * 2;
      size[i] = 0.7 + Math.random() * 0.7;
    }
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('aOffset', new THREE.BufferAttribute(off, 1));
    g.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
    g.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
    return g;
  }, []);
  const mat = useMemo(() => {
    return new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      toneMapped: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: { value: 0 },
        uScale: { value: scale },
        uSway: { value: sway },
        uThickness: { value: thickness },
        uPixelRatio: { value: window.devicePixelRatio || 1 },
        uMap: { value: makeFlameTexture() },
      },
      vertexShader: `
        attribute float aOffset;
        attribute float aSeed;
        attribute float aSize;
        uniform float uTime;
        uniform float uScale;
        uniform float uSway;
        uniform float uThickness;
        uniform float uPixelRatio;
        varying float vP;
        varying float vTw;
        void main() {
          float p = fract(uTime * 0.55 + aOffset);
          vP = p;
          // nace pegado a la base y sube: vaivén de viento creciente con la altura
          float h = mix(0.02 * uScale, 1.4 * uScale, p);
          float w1 = sin(uTime * 7.0 + aSeed * 6.28) + sin(uTime * 13.0 + aSeed * 3.7);
          float w2 = cos(uTime * 6.0 + aSeed * 4.2) + sin(uTime * 11.0 + aSeed * 9.3);
          // El alto no se toca: una llama baja es una brasa. Lo que se aprieta
          // es lo lateral, y por eso va aparte de uScale.
          float sway = (0.07 + 0.06 * p) * uScale * uSway;
          vec3 posH = vec3(w1 * sway, h, w2 * sway);
          posH.x += sin(p * 20.0 + aSeed) * 0.03 * uScale * uSway;
          posH.z += cos(p * 17.0 + aSeed) * 0.03 * uScale * uSway;
          vec4 mv = modelViewMatrix * vec4(posH, 1.0);
          gl_Position = projectionMatrix * mv;
          float tw = 0.65 + 0.35 * sin(uTime * 22.0 + aSeed * 9.0);
          vTw = tw;
          float shrink = 1.0 - 0.55 * p; // encoger al subir
          gl_PointSize = clamp(aSize * 0.36 * uThickness * uScale * shrink * tw * uPixelRatio * (170.0 / -mv.z), 0.5, 70.0);
        }
      `,
      fragmentShader: `
        uniform sampler2D uMap;
        varying float vP;
        varying float vTw;
        void main() {
          vec4 tex = texture2D(uMap, gl_PointCoord);
          float a = tex.a;
          if (a < 0.02) discard;
          // ramp de vida: blanco → amarillo → naranja → rojo → humo gris
          vec3 col;
          col = mix(vec3(2.6, 2.4, 1.9), vec3(2.2, 1.9, 0.4), smoothstep(0.0, 0.18, vP));
          col = mix(col, vec3(1.8, 0.75, 0.12), smoothstep(0.14, 0.4, vP));
          col = mix(col, vec3(0.95, 0.28, 0.05), smoothstep(0.4, 0.72, vP));
          col = mix(col, vec3(0.35, 0.3, 0.32), smoothstep(0.72, 0.95, vP));
          // fade-in breve al nacer + fade-out antes de morir
          float fin = smoothstep(0.0, 0.06, vP);
          float fout = 1.0 - smoothstep(0.72, 0.98, vP);
          gl_FragColor = vec4(col * tex.rgb, a * vTw * fin * fout);
        }
      `,
    });
  }, [scale, sway, thickness]);
  useFrame(({ clock }) => {
    const t = clock.elapsedTime;
    if (mat) mat.uniforms.uTime.value = t;
    // parpadeo de luz: senos + ruido suavizado (low-pass)
    noiseRef.current = THREE.MathUtils.lerp(noiseRef.current, Math.random(), 0.12);
    if (lightRef.current) {
      lightRef.current.intensity = 2.2 + Math.sin(t * 7.3) * 0.7 + Math.sin(t * 13.7) * 0.35 + noiseRef.current * 1.1;
    }
  });
  return (
    <group>
      <points geometry={geo} material={mat} renderOrder={56} frustumCulled={false} />
      {withLight && (
        <pointLight ref={lightRef} color="#ff8c00" position={[0, 0.05 * scale, 0]} distance={4.5} decay={2} intensity={2.2} />
      )}
    </group>
  );
}

// Fuego colocable: el mismo FX del status `burning` de un personaje, pero
// repartido en un círculo que el DM pone donde quiere (`LightMetadata.fx`).
//
// La animación es la de `FireParticles` a propósito — una hoguera que se ve
// distinta de un personaje ardiendo rompe la ilusión. Lo único que cambia es
        // dónde nacen las partículas.
//
// `withLight={false}` porque la llama trae su propio PointLight parpadeante y
// estas luces ya tienen la suya: sin esto el punto queda el doble de brillante.
// El default `true` de FireParticles sigue sirviendo para el personaje.
function FireSpot({
  x,
  z,
  variant,
  radius,
  mapHeight,
}: {
  x: number;
  z: number;
  variant: 'flame' | 'embers';
  radius: number;
  mapHeight: number;
}) {
  // El radio viene normalizado (0-1) como el de las luces, y se pasa a unidades
  // de mundo con mapHeight. El floor de 0.35 es el ancho de una llama: por
  // abajo no hay llama que se vea, y una hoguera chica tiene que verse igual.
  const r = Math.max(0.35, (radius || 0) * mapHeight);
  // La escala va con la raíz del radio, no con el radio. Con `+ r * 0.5` un
  // radio apenas mayor duplicaba la llama, y como el radio se achicó a 0.015
  // la escala quedó clavada en el piso para cualquier valor útil.
  const scale = Math.min(1.2, 0.38 + Math.sqrt(r) * 0.32);
  // Las llamas se apiñan: una hoguera es un nudo de fuego, no un círculo de
  // antorchas separadas. El footprint es `fxRadius`; el fuego vive en el 9%
  // central de ese círculo, y por eso varias llamas pueden solaparse sin que se
  // vea un anillo de puntos.
  const knot = r * 0.09;
  // Cuantas llamas hay depende del nudo y no del radio bruto. Antes era
  // `1 + r * 1.1`, y como el radio se achico a 0.015 la cuenta daba 1 sola
  // llama: no se veia un fuego sino una antorcha sola. Con el nudo salen 7 en
  // una antorcha y 12 en una hoguera, todas pegadas y solapadas.
  //
  // El tope de 16 son 1760 puntos aditivos por fuego. Es lo que aguanta antes
  // de que se note en el frame rate con varios fuegos en la misma escena; si
  // se traba, el numero a bajar es este y no el radio.
  const flames = variant === 'flame' ? Math.max(7, Math.min(16, Math.round(knot * 105) + 6)) : 0;
  // Cada llama se achica un poco al multiplicar: si no, 12 instancias del mismo
  // tamano se leen como 12 columnas iguales en vez de un nucleo. El tope es 0.45
  // porque a partir de ahi el fuego se ve mas chico que antes de multiplicarlo.
  const perFlame = scale * (1 - Math.min(0.45, (flames - 3) * 0.05));
  // Ancho del pilar. El alto sale de uScale y el ancho de uSway, asi que esto
  // se sube sin agrandar la llama de punta a punta. Este es el unico numero que
  // hay que tocar para cambiar el ancho, sin mover el nudo ni el conteo.
  const sway = 1.2;
  // Grosor de cada particula. Es lo que separa "fuego" de "chispas": mismo
  // conteo, mismo ancho, misma altura, pero el punto ocupa mas pantalla y las
  // particulas se tocan entre si. Con 1 quedaban como puntitos sueltos.
  const thickness = 1.7;
  const ring = (i: number) => (i / flames) * Math.PI * 2 + Math.random() * 0.9;

  return (
    <group position={[x, 0, z]}>
      {Array.from({ length: flames }, (_, i) => {
        const a = ring(i);
        const rr = flames === 1 ? 0 : knot * Math.random();
        return (
          <group key={i} position={[Math.cos(a) * rr, 0, Math.sin(a) * rr]}>
            <FireParticles scale={perFlame} sway={sway} thickness={thickness} withLight={false} />
          </group>
        );
      })}
      {variant === 'embers' && (
        <ParticleField
          count={Math.round(Math.min(40, 12 + Math.sqrt(r) * 8))}
          color="#fdba74"
          size={0.035}
          scale={scale}
          additive
          spawn={(p, _t, s) => {
            // sqrt reparte parejo en el disco (con radio lineal las brasas se
            // amontonan en el centro y el borde queda vacío), y el 0.6 las
            // mete en el núcleo: unas brasas sueltas por todo el footprint se
            // leen como luciérnagas, no como fuego.
            const a = Math.random() * Math.PI * 2;
            const rr = Math.sqrt(Math.random()) * knot * 1.7;
            p.x = Math.cos(a) * rr;
            p.z = Math.sin(a) * rr;
            p.y = 0.02 * s + Math.random() * 0.15 * s;
            p.vx = (Math.random() - 0.5) * 0.12;
            p.vy = (0.28 + Math.random() * 0.22) * s;
            p.vz = (Math.random() - 0.5) * 0.12;
            p.maxLife = 0.6 + Math.random() * 0.5;
            p.sizeMul = 0.5 + Math.random() * 0.7;
          }}
          step={(p, dt, t, s) => {
            const a = Math.min(p.age / p.maxLife, 1);
            p.x += (p.vx + Math.sin(t * 9 + p.phase * 12) * 0.03) * dt;
            p.y += p.vy * dt;
            p.z += (p.vz + Math.cos(t * 7 + p.phase * 10) * 0.03) * dt;
            p.vy *= 1 - 0.35 * dt;
            return { x: p.x, y: p.y, z: p.z, s: Math.sin(Math.PI * a) * 1.2 * s };
          }}
        />
      )}
    </group>
  );
}

function SnowFall({ scale, topY }: { scale: number; topY: number }) {
  const refs = useRef<(THREE.Mesh | null)[]>([]);
  const flakeShape = useMemo(() => {
    const S = new THREE.Shape();
    const pts: [number, number][] = [];
    for (let k = 0; k < 12; k++) {
      const r = k % 2 === 0 ? 0.5 : 0.2;
      const a = (k * Math.PI) / 6;
      pts.push([Math.cos(a) * r, Math.sin(a) * r]);
    }
    S.moveTo(pts[0][0], pts[0][1]);
    for (let k = 1; k < pts.length; k++) S.lineTo(pts[k][0], pts[k][1]);
    S.closePath();
    return S;
  }, []);
  useFrame(({ clock }) => {
    const t = clock.elapsedTime;
    refs.current.forEach((m, i) => {
      if (!m) return;
      const cyc = (t * 0.45 + i * 0.11) % 1;
      m.position.y = topY + 0.55 * scale - cyc * (topY + 0.75 * scale);
      m.position.x = Math.sin(t * 1.3 + i * 1.7) * 0.32 * scale + (i - 4) * 0.1 * scale;
      m.position.z = Math.cos(t * 0.9 + i * 2.3) * 0.18 * scale;
      m.rotation.z = t * (0.6 + (i % 3) * 0.4) + i;
    });
  });
  return (
    <group>
      {[0, 1, 2, 3, 4, 5, 6, 7, 8].map((i) => (
        <Billboard key={i}>
          <mesh ref={(el) => { refs.current[i] = el; }} scale={[0.055 * scale, 0.055 * scale, 1]} renderOrder={56}>
            <shapeGeometry args={[flakeShape]} />
            <meshBasicMaterial color="#e0f2fe" transparent opacity={0.9} depthWrite={false} toneMapped={false} side={THREE.DoubleSide} />
          </mesh>
        </Billboard>
      ))}
    </group>
  );
}

function CharmHearts({ scale, topY }: { scale: number; topY: number }) {
  const refs = useRef<(THREE.Group | null)[]>([]);
  useFrame(({ clock }) => {
    const t = clock.elapsedTime;
    refs.current.forEach((g, i) => {
      if (!g) return;
      const cyc = (t * 0.5 + i * 0.37) % 1;
      g.position.y = topY - 0.1 * scale + cyc * 0.55 * scale;
      g.position.x = Math.sin(t * 1.8 + i * 2.1) * 0.18 * scale;
      const s = 0.7 + 0.4 * Math.abs(Math.sin(t * 4 + i * 1.3));
      g.scale.set(s, s, s);
    });
  });
  return (
    <group>
      {[0, 1, 2].map((i) => (
        <group key={i} ref={(el) => { refs.current[i] = el; }}>
          <Billboard>
            <Text fontSize={0.12 * scale} anchorX="center" anchorY="middle">
              💗
            </Text>
          </Billboard>
        </group>
      ))}
    </group>
  );
}

function SilenceWaves({ scale, topY }: { scale: number; topY: number }) {
  const refs = useRef<(THREE.Mesh | null)[]>([]);
  const mats = useRef<(THREE.MeshBasicMaterial | null)[]>([]);
  useFrame(({ clock }) => {
    const t = clock.elapsedTime;
    refs.current.forEach((m, i) => {
      if (!m) return;
      const cyc = (t * 0.8 + i * 0.33) % 1;
      const base = (0.42 + i * 0.14) * scale;
      m.scale.set(base * (0.7 + cyc * 1.5), base * (0.7 + cyc * 1.5), 1);
      const mat = mats.current[i];
      if (mat) mat.opacity = (1 - cyc) * 0.55;
    });
  });
  const arcShape = useMemo(() => {
    const sh = new THREE.Shape();
    const a0 = -0.62;
    const a1 = 0.62;
    sh.absarc(0, 0, 1, a0, a1, false);
    sh.absarc(0, 0, 0.84, a1, a0, true);
    return sh;
  }, []);
  return (
    <Billboard position={[0, topY + 0.02 * scale, 0]}>
      {[0, 1, 2].map((i) => (
        <mesh key={i} ref={(el) => { refs.current[i] = el; }} position={[0, 0, 0.01 * i]} renderOrder={56}>
          <shapeGeometry args={[arcShape]} />
          <meshBasicMaterial
            ref={(el) => { mats.current[i] = el; }}
            color="#94a3b8"
            transparent
            opacity={0.5}
            depthWrite={false}
            toneMapped={false}
            side={THREE.DoubleSide}
          />
        </mesh>
      ))}
    </Billboard>
  );
}

function MovementRangeOverlay({
  cells,
  cellSize,
  renderMode,
}: {
  cells: MovementCell[];
  cellSize: number;
  renderMode: string;
}) {
  const y = renderMode === '2d' ? 0.09 : 0.25;
  return (
    <group>
      {cells.map((c, i) =>
        c.cost <= 0 ? null : (
          <mesh
            key={i}
            position={[c.x, y, c.y]}
            rotation={[-Math.PI / 2, 0, 0]}
            renderOrder={60}
          >
            <planeGeometry args={[cellSize * 0.92, cellSize * 0.92]} />
            <meshBasicMaterial color="#4ade80" transparent opacity={0.35} depthWrite={false} toneMapped={false} />
          </mesh>
        ),
      )}
    </group>
  );
}

// CameraFollow removed: player POV camera tracking caused perf/render churn.

const groundYRef = { current: 0 };

function vfxEffectScale(effect: VfxEffect, chars: SceneEntity[]): number {
  const nearest = (x: number, z: number): number => {
    let best = Infinity;
    let scale = 1;
    for (const c of chars) {
      const d = (c.x - x) ** 2 + (c.z - z) ** 2;
      if (d < best) {
        best = d;
        scale = c.tokenScale ?? 1;
      }
    }
    return scale;
  };
  const s = Math.max(
    nearest(effect.from[0], effect.from[2]),
    nearest(effect.to[0], effect.to[2]),
  );
  return s > 0 ? s : 1;
}

function ScaledVfx({ effect, offsetY, scale, chars }: { effect: VfxEffect; offsetY: number; scale: number; chars: SceneEntity[] }) {
  const cx = (effect.from[0] + effect.to[0]) / 2;
  const cz = (effect.from[2] + effect.to[2]) / 2;
  const local = useMemo(
    () => ({
      from: [(effect.from[0] - cx) / scale, effect.from[1], (effect.from[2] - cz) / scale] as [number, number, number],
      to: [(effect.to[0] - cx) / scale, effect.to[1], (effect.to[2] - cz) / scale] as [number, number, number],
    }),
    [effect.from, effect.to, cx, cz, scale],
  );
  const areaPoints = useMemo(() => {
    if (effect.type !== 'arrowrain' && effect.type !== 'hail' && effect.type !== 'chainlightning') return undefined;
    const pts: [number, number][] = [];
    for (const c of chars) {
      const dx = c.x - effect.to[0];
      const dz = c.z - effect.to[2];
      if (dx * dx + dz * dz <= VFX_AREA_RADIUS * VFX_AREA_RADIUS) {
        pts.push([(c.x - cx) / scale, (c.z - cz) / scale]);
      }
    }
    return pts.length ? pts : undefined;
  }, [effect.type, effect.to, chars, cx, cz, scale]);
  return (
    <group position={[cx, offsetY, cz]} scale={scale}>
      <VfxBurst effect={{ ...effect, from: local.from, to: local.to, areaPoints }} offsetY={0} sizeScale={scale} />
    </group>
  );
}

/**
 * Precalienta los shaders una sola vez, apenas la escena tiene contenido.
 * Three compila el programa de cada material en el primer dibujo
 * (getParameters/getProgram): con los ShaderMaterial custom de acá —fuego,
 * auras, partículas— eso cuesta cientos de ms y se siente como un
 * congelamiento justo cuando aparece la pieza. Compilar al arranque lo mueve
 * al momento de carga, no a la interacción.
 */
function ShaderWarmup() {
  const gl = useThree((s) => s.gl);
  const scene = useThree((s) => s.scene);
  const camera = useThree((s) => s.camera);
  const frames = useRef(0);
  const done = useRef(false);
  useFrame(() => {
    if (done.current) return;
    frames.current += 1;
    if (frames.current < 2) return;
    done.current = true;
    void gl.compileAsync(scene, camera).catch(() => {});
  });
  return null;
}

const SceneRendererImpl = function SceneRenderer({
  backgroundUrl,
  characters,
  items = [],
  occluders,
  fogRegions,
  fogPerception = null,
  sensedIds,
  lighting = 'neutral',
  weather = null,
  weatherIntensity = null,
  weatherAudioEnabled = true,
  selectedTokenId,
  selectedItemIds = [],
  readOnly = false,
  showZones = false,
  movableEntityIds,
  mapScale = 1,
  modelYOffset = 0,
  backgroundOffsetX = 0,
  backgroundOffsetZ = 0,
  gridSize = 0,
  gridSnap = false,
  movementRange = null,
  drawState = null,
  zoneDraft = null,
  onZoneAddPoint,
  onZoneDragStart,
  onZoneDragMove,
  onZoneDragEnd,
  onZoneFinish,
  portalDraft = null,
  portalZones = [],
  onPortalSelect,
  onPortalMove,
  onTokenClick,
  onItemClick,
  onItemContextMenu,
  onTokenDrop,
  onTokenDrag,
  onTokenContextMenu,
  onTokenDoubleClick,
  onGroundContextMenu,
  onGroundClick,
  groundClickActive,
  measureLine,
  aoeMarkers,
  onDrawStart,
  onDrawMove,
  onDrawEnd,
  fogBrush = null,
  onFogStroke,
  fogRect = null,
  onFogRect,
  fogColor = 'rgba(15, 23, 42, 0.55)',
  zoneFogActive = false,
  roomBackgroundSkin: _roomBackgroundSkin = 'wood',
  roomSkinId = '',
  markers = [],
  vfx = [],
  onZoneFogSelect,
  lightPlace = null,
  onLightPlace,
  lightAttach = null,
  tokenPlace = null,
  onTokenPlace,
  onAssetDrop,
  renderMode = '2d',
  onAspectChange,
  draggingId = null,
  localTokenId = null,
  localTargetRef,
}: SceneRendererProps) {
  const weatherIntensityK = clampWeatherIntensity(weatherIntensity);
  // Offset en vivo del mapa de juego (para probar posicionamiento).
  const skin = getRoomSkin(roomSkinId);
  void (_roomBackgroundSkin);
  const is3DMap = /\.(glb|gltf)$/i.test(backgroundUrl ?? '');
  const baseAnchorY = (skin.mapAnchor?.y ?? 0);
  // Mapas 3D: el mapa queda fijo y el slider controla la altura de los tokens.
  const anchorX = (skin.mapAnchor?.x ?? 0) + (backgroundOffsetX ?? 0);
  const anchorY = is3DMap ? baseAnchorY : baseAnchorY + (modelYOffset ?? 0);
  const anchorZ = (skin.mapAnchor?.z ?? 0) + (backgroundOffsetZ ?? 0);
  void (anchorX); void (anchorY); void (anchorZ);
  const [mapOffX, setMapOffX] = useState((skin.mapAnchor?.x ?? 0) + (backgroundOffsetX ?? 0));
  const [mapOffY, setMapOffY] = useState(is3DMap ? baseAnchorY : baseAnchorY + (modelYOffset ?? 0));
  // Altura de los tokens: en 3D se ajusta con el slider (piso visual), en 2D sigue al mapa.
  const tokenOffY = baseAnchorY + (modelYOffset ?? 0);
  const [mapOffZ, setMapOffZ] = useState((skin.mapAnchor?.z ?? 0) + (backgroundOffsetZ ?? 0));
  useEffect(() => { setMapOffX((skin.mapAnchor?.x ?? 0) + (backgroundOffsetX ?? 0)); }, [roomSkinId, backgroundOffsetX]);
  useEffect(() => { setMapOffY(is3DMap ? baseAnchorY : baseAnchorY + (modelYOffset ?? 0)); }, [roomSkinId, modelYOffset, is3DMap, baseAnchorY]);
  useEffect(() => { setMapOffZ((skin.mapAnchor?.z ?? 0) + (backgroundOffsetZ ?? 0)); }, [roomSkinId, backgroundOffsetZ]);
  useEffect(() => { groundYRef.current = mapOffY; }, [mapOffY]);

  // Interpolación visual 60fps: el prop `characters` trae posiciones autoritativas
  // (WS ~11 Hz). Esta interpola en cada frame y expone posiciones visuales para
  // tokens Y luces pegadas, eliminando el lag de un ciclo WS.
  const visualPos = useVisualInterpolation(characters, draggingId);

  // Las posiciones REALES de los tokens: las escribe el token mismo en cada
  // frame (DraggableToken) y las leen las luces pegadas.
  //
  // Por que hace falta: el token se posiciona IMPERATIVAMENTE (y durante el
  // drag manda el mouse), mientras la luz leia el mapa interpolado del
  // servidor -> dos ciclos de actualizacion distintos -> la luz se despegaba
  // de la ficha y tardaba "varios segundos" en volver (cuando llegaba el
  // snapshot). Con este mapa, la luz copia la posicion REAL del token en el
  // MISMO frame: nunca se separan.
  const liveTokenPos = useRef<Map<string, { x: number; z: number; rotation: number }>>(new Map());

  // visibleChars con posiciones visuales interpoladas (para tokens, luces, arrastre)
  //
  // SIN useMemo a proposito: `visualPos` es un Map que se MUTA en cada frame
  // (la interpolacion a 60 fps), asi que su identidad no cambia y el memo
  // nunca se refrescaba ✗ -> las luces pegadas (y el cono direccional, que se
  // arma con esta posicion) se quedaban con la posicion vieja: el halo
  // pegado seguia al token (eso lo mueve el useFrame del LightRenderer ✓)
  // pero la iluminacion de verdad, varios segundos atras ✗.
  const visibleCharsVisual = characters
    .filter((c) => c.visible || !readOnly || sensedIds?.has(c.sceneCharId))
    .map((c) => {
      const vp = visualPos.get(c.sceneCharId);
      return vp ? { ...c, x: vp.x, z: vp.z, rotation: vp.rotation } : c;
    });

  const hasGlow = useMemo(
    () => visibleCharsVisual.some((c) => (c.statuses ?? []).some((s) => GLOW_STATUSES.has(s))),
    [visibleCharsVisual],
  );

  // Tinte cian de tokens afectados por hielo (ice/hail/icespear): el que está
  // en el punto de impacto del efecto mientras dura.
  const iceTintIds = useMemo(() => {
    const ids = new Set<string>();
    const now = performance.now();
    for (const e of vfx ?? []) {
      if (e.type !== 'ice' && e.type !== 'hail' && e.type !== 'icespear') continue;
      if (e.startedAt !== undefined && now - e.startedAt > e.duration) continue;
      for (const c of characters) {
        const dx = c.x - e.to[0];
        const dz = c.z - e.to[2];
        if (dx * dx + dz * dz <= 0.81) ids.add(c.sceneCharId);
      }
    }
    return ids;
  }, [vfx, characters]);
  // El token que sigue la camara, con la posicion YA interpolada (la misma
  // que dibuja el modelo): asi la camara y la ficha van pegadas.
  // Camera follow removed.

  const renderItems = useMemo(() => {
    return items
      .filter((i) => i.visible && (showZones || i.metadata.type !== 'zone'))
      .sort((a, b) => {
        if (a.layer !== b.layer) return a.layer - b.layer
        return a.zIndex - b.zIndex
      })
  }, [items, showZones]);
  const attachedLight = useMemo(() => {
    const info = new Map<string, { pos: [number, number, number]; rotation: number }>();
    for (const item of items) {
      const meta = item.metadata as { type?: string; attachedTo?: string } | undefined;
      if (item.visible && meta?.type === 'light' && meta.attachedTo) {
        const ch = visibleCharsVisual.find((c) => c.sceneCharId === meta.attachedTo);
        if (ch)       info.set(item.id, { pos: [ch.x, 0, ch.z], rotation: ch.rotation ?? 0 });
      }
    }
    return info;
  }, [items, visibleCharsVisual]);
  // Fuegos colocables: luces con `fx` puesto. Se renderizan acá y no en
  // ItemRenderer porque FireParticles/ParticleField viven en este archivo, y
  // SceneRenderer ya importa ItemRenderer: al revés se genera un ciclo.
  //
  // Las luces pegadas a un personaje heredan su posición, como el halo. Si no,
  // una antorcha en la mano de un token quemaría en el centro del mapa.
  /**
   * Que tokens llevan una luz pegada.
   *
   * El DM pidio que al ponerle una antorcha (o cualquier luz) al jugador, el
   * token tambien brille: si no, el mapa queda tan oscuro que no se ve ni el
   * que lleva la luz ✗. El brillo extra es SOLO de render: no se toca el dato
   * del token (el brightness del DM manda).
   */
  const charsWithLight = useMemo(() => {
    const conLuz = new Set<string>();
    for (const item of items) {
      const meta = item.metadata as { type?: string; attachedTo?: string } | undefined;
      if (!item.visible || meta?.type !== 'light' || !meta.attachedTo) continue;
      conLuz.add(meta.attachedTo);
    }
    return conLuz;
  }, [items]);

  const fireSpots = useMemo(() => {
    const spots: { key: string; x: number; z: number; variant: 'flame' | 'embers'; radius: number }[] = [];
    for (const item of items) {
      const meta = item.metadata as LightMetadata | undefined;
      if (!item.visible || meta?.type !== 'light' || !meta.fx) continue;
      const att = meta.attachedTo ? attachedLight.get(item.id) : undefined;
      const x = att ? att.pos[0] : item.x;
      const z = att ? att.pos[2] : item.y;
      spots.push({ key: item.id, x, z, variant: meta.fx, radius: meta.fxRadius ?? FIRE_RADIUS_DEFAULT });
    }
    return spots;
  }, [items, attachedLight]);
  const drawing = !!drawState || !!zoneDraft || !!portalDraft || !!fogBrush || !!fogRect || zoneFogActive || !!lightPlace || !!lightAttach || !!tokenPlace;
  const hasDrag = !drawing && (!readOnly || (movableEntityIds && movableEntityIds.length > 0));
  const justSelectedRef = useRef(false);
  const [imageAspect, setImageAspect] = useState(1);
  const mapHeight = 10 * mapScale;
  const mapWidth = mapHeight * imageAspect;
  // El cuarto virtual (RoomBackground) es mucho más grande que el mapa: hay que
  // dejar que la cámara se aleje lo suficiente para verlo entero.
  const skinRadius = (skin.roomRadius ?? 25);
  const maxDistance = Math.max(25, mapScale * 15, (skinRadius / Math.max(1, (skin.modelUrl ? 40 : 1))) * 15, skinRadius * 0.9);

  useEffect(() => {
    if (!backgroundUrl) return;
    if (/\.(glb|gltf)$/i.test(backgroundUrl)) {
      setImageAspect(1);
      return;
    }
    if (/\.(mp4|webm|mov|ogg)$/i.test(backgroundUrl)) {
      const video = document.createElement('video');
      video.muted = true;
      video.preload = 'metadata';
      video.onloadedmetadata = () => {
        if (video.videoWidth && video.videoHeight) setImageAspect(video.videoWidth / video.videoHeight);
      };
      video.src = backgroundUrl;
      return;
    }
    const img = new Image();
    img.onload = () => {
      if (img.width && img.height) setImageAspect(img.width / img.height);
    };
    img.src = backgroundUrl;
  }, [backgroundUrl]);

  useEffect(() => {
    onAspectChange?.(imageAspect);
  }, [imageAspect, onAspectChange]);

  const handleCanvasPointerMissed = useCallback(() => {
    if (justSelectedRef.current) {
      justSelectedRef.current = false;
      return;
    }
    onTokenClick?.('');
  }, [onTokenClick]);

  const handleTokenClickWrap = useCallback((id: string) => {
    justSelectedRef.current = true;
    setTimeout(() => { justSelectedRef.current = false; }, 0);
    onTokenClick?.(id);
  }, [onTokenClick]);

  // Flash de pantalla + shake de cámara para trueno/onda sónica (CSS, ~150ms)
  const screenFx = useMemo(() => {
    const now = performance.now();
    const flashes: number[] = [];
    let shake = false;
    for (const e of vfx ?? []) {
      const age = now - (e.startedAt ?? now);
      if (e.type === 'thunder') {
        if (age < 900) flashes.push(e.id);
        if (age < 260) shake = true;
      } else if (e.type === 'sonicwave' && age < 320) {
        shake = true;
      }
    }
    return { flashes, shake };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vfx]);

  return (
    <div
      className="relative h-full w-full"
      style={screenFx.shake ? { animation: 'roleito-vfx-shake 0.18s linear' } : undefined}
    >
      <style>{`@keyframes roleito-vfx-flash{0%{opacity:.28}100%{opacity:0}}@keyframes roleito-vfx-shake{0%,100%{transform:translate(0,0)}20%{transform:translate(4px,-3px)}40%{transform:translate(-5px,2px)}60%{transform:translate(3px,4px)}80%{transform:translate(-4px,-2px)}}`}</style>
      {screenFx.flashes.map((id) => (
        <div key={`vf${id}`} className="absolute inset-0 z-30 pointer-events-none bg-white" style={{ animation: 'roleito-vfx-flash 90ms ease-out forwards' }} />
      ))}
      {weather && WEATHER_META[weather] && (
        <div
          className="absolute inset-0 z-10 pointer-events-none"
          style={{ background: WEATHER_META[weather].tint, opacity: Math.min(1, 0.55 + 0.45 * weatherIntensityK) }}
          data-testid="weather-overlay"
          data-weather={weather}
          data-weather-intensity={weatherIntensityK}
        />
      )}
      <Canvas
        dpr={readOnly ? 1 : [1, 2]}
        gl={{ powerPreference: 'high-performance', antialias: !readOnly }}
        camera={{ position: [skin.camera?.x ?? 0, skin.camera?.y ?? 8, skin.camera?.z ?? 8], fov: 50, near: 0.1, far: 1000000 }}
        onCreated={({ gl }) => { gl.setClearColor('#0b1020', 1); }}
        style={{ width: '100%', height: '100%' }}
        onPointerMissed={handleCanvasPointerMissed}
      >
        <SceneLighting mode={lighting} />
        <ShaderWarmup />
        {skin.modelUrl && (
          <Suspense fallback={null}>
            <RoomBackground modelUrl={skin.modelUrl} modelScale={skin.modelScale ?? 40} floorOffset={skin.floorOffset ?? 0} offsetX={skin.offsetX ?? 0} offsetZ={skin.offsetZ ?? 0} />
          </Suspense>
        )}
        <group position={[mapOffX, mapOffY, mapOffZ]}>
          <Suspense fallback={null}>
            <SceneBackground url={backgroundUrl} mapScale={mapScale} modelYOffset={0} offsetX={0} offsetZ={0} />
          </Suspense>
        </group>
        {weather && (
          <WeatherFX weather={weather} mapWidth={mapWidth} mapHeight={mapHeight} intensity={weatherIntensityK} weatherAudioEnabled={weatherAudioEnabled} />
        )}
        {fireSpots.map((s) => (
          <FireSpot key={s.key} x={s.x} z={s.z} variant={s.variant} radius={s.radius} mapHeight={mapHeight} />
        ))}
      {gridSize > 0 && <GridOverlay width={mapWidth} height={mapHeight} gridSize={gridSize} renderMode={renderMode} />}
      {measureLine && (
        <group>
          <line>
            <bufferGeometry>
              <bufferAttribute
                attach="attributes-position"
                count={2}
                array={new Float32Array([measureLine.a[0], 0.05, measureLine.a[1], measureLine.b[0], 0.05, measureLine.b[1]])}
                itemSize={3}
              />
            </bufferGeometry>
            <lineBasicMaterial color="#facc15" linewidth={2} />
          </line>
          <mesh position={[(measureLine.a[0] + measureLine.b[0]) / 2, 0.2, (measureLine.a[1] + measureLine.b[1]) / 2]}>
            <planeGeometry args={[1.2, 0.4]} />
            <meshBasicMaterial color="#000" transparent opacity={0.7} />
          </mesh>
          <Text
            position={[(measureLine.a[0] + measureLine.b[0]) / 2, 0.25, (measureLine.a[1] + measureLine.b[1]) / 2]}
            fontSize={0.25}
            color="#facc15"
            anchorX="center"
            anchorY="middle"
          >
            {`${(Math.hypot(measureLine.b[0] - measureLine.a[0], measureLine.b[1] - measureLine.a[1]) * 5).toFixed(1)} ft`}
          </Text>
        </group>
      )}
      {aoeMarkers && aoeMarkers.map((m) => (
        <group key={m.id} position={[m.x, 0.05, m.z]} rotation={[0, m.rotation, 0]}>
          {m.shape === 'circle' && (
            <mesh rotation={[-Math.PI / 2, 0, 0]}>
              <circleGeometry args={[m.size, 32]} />
              <meshBasicMaterial color="#60a5fa" transparent opacity={0.25} side={THREE.DoubleSide} depthWrite={false} />
            </mesh>
          )}
          {m.shape === 'cube' && (
            <mesh rotation={[-Math.PI / 2, 0, 0]}>
              <planeGeometry args={[m.size, m.size]} />
              <meshBasicMaterial color="#60a5fa" transparent opacity={0.25} side={THREE.DoubleSide} depthWrite={false} />
            </mesh>
          )}
          {m.shape === 'cone' && (
            <mesh rotation={[-Math.PI / 2, 0, 0]}>
              <circleGeometry args={[m.size, 32, 0, Math.PI / 2]} />
              <meshBasicMaterial color="#60a5fa" transparent opacity={0.25} side={THREE.DoubleSide} depthWrite={false} />
            </mesh>
          )}
        </group>
      ))}
      {onGroundContextMenu && (
        <mesh
          position={[0, 0.01, 0]}
          rotation={[-Math.PI / 2, 0, 0]}
          visible={false}
          onContextMenu={(e) => {
            e.stopPropagation();
            onGroundContextMenu?.(e.point.x, e.point.z);
          }}
          onClick={(e) => {
            if (!onGroundClick || !groundClickActive) return;
            e.stopPropagation();
            onGroundClick(e.point.x, e.point.z);
          }}
        >
          <planeGeometry args={[mapWidth, mapHeight]} />
          <meshBasicMaterial transparent opacity={0} side={THREE.DoubleSide} />
        </mesh>
      )}
      {movementRange && (
        <MovementRangeOverlay
          cells={movementRange.cells}
          cellSize={movementRange.cellSize}
          renderMode={renderMode}
        />
      )}
      {hasDrag && (
        <DragController
          onTokenDrop={onTokenDrop}
          onTokenDrag={onTokenDrag}
          onTokenPlace={onTokenPlace}
          onAssetDrop={onAssetDrop}
          gridSize={gridSize}
          gridSnap={gridSnap}
          otherTokens={visibleCharsVisual.map((c) => ({
            sceneCharId: c.sceneCharId,
            x: c.x,
            z: c.z,
            tokenScale: c.tokenScale,
          }))}
        />
      )}
      {(markers ?? []).map((m) => (
        <mesh key={m.id} position={[m.x, mapOffY + 0.1, m.z]}>
          <sphereGeometry args={[0.3, 16, 16]} />
          <meshBasicMaterial color={m.color} transparent opacity={0.8} />
        </mesh>
      ))}
      {(vfx ?? []).map((e) => (
        <ScaledVfx key={e.id} effect={e} offsetY={tokenOffY} scale={vfxEffectScale(e, characters)} chars={characters} />
      ))}
      {visibleCharsVisual.map((ch) => {
        const isMovable = movableEntityIds
          ? movableEntityIds.includes(ch.sceneCharId)
          : !readOnly;
        return (
          <DraggableToken
            key={ch.sceneCharId}
            entity={
              charsWithLight.has(ch.sceneCharId)
                ? { ...ch, y: (ch.y ?? 0) + tokenOffY, brightness: Math.max(ch.brightness ?? 0, 0.45) }
                : { ...ch, y: (ch.y ?? 0) + tokenOffY }
            }
            isSelected={isMovable && selectedTokenId === ch.sceneCharId}
            isMovable={isMovable}
            sensed={!!sensedIds?.has(ch.sceneCharId)}
            onClick={onTokenClick ? handleTokenClickWrap : undefined}
            onContextMenu={isMovable ? onTokenContextMenu : undefined}
            onDoubleClick={isMovable ? onTokenDoubleClick : undefined}
            livePositions={liveTokenPos}
            visualPositions={visualPos}
            localTarget={ch.sceneCharId === localTokenId ? localTargetRef : undefined}
            isDragging={draggingId === ch.sceneCharId}
            iceTint={iceTintIds.has(ch.sceneCharId)}
          />
        );
      })}
       <group position={[0, mapOffY, 0]}>
      {renderItems.map((item) => (
        <ItemRenderer
          key={item.id}
          item={item}
          isSelected={selectedItemIds.includes(item.id)}
          readOnly={readOnly}
          showZones={showZones}
          onClick={onItemClick ? () => onItemClick(item.id) : undefined}
          onContextMenu={onItemContextMenu ? (e) => onItemContextMenu(item.id, e.clientX, e.clientY) : undefined}
          mapScale={mapScale}
          imageAspect={imageAspect}
          positionOverride={item.metadata.type === 'light' ? attachedLight.get(item.id)?.pos : undefined}
          livePositions={liveTokenPos}
          rotationOverride={item.metadata.type === 'light' ? attachedLight.get(item.id)?.rotation : undefined}
          occluders={occluders}
          renderMode={renderMode}
        />
      ))}
       </group>
      {drawState && onDrawStart && onDrawMove && onDrawEnd && (
        <WallDrawerCanvas
          drawState={drawState}
          onDrawStart={onDrawStart}
          onDrawMove={onDrawMove}
          onDrawEnd={onDrawEnd}
          renderMode={renderMode}
        />
      )}
      {zoneDraft && onZoneAddPoint && onZoneDragStart && onZoneDragMove && onZoneDragEnd && onZoneFinish && (
        <ZoneDrawerCanvas
          draft={zoneDraft}
          onAddPoint={onZoneAddPoint}
          onDragStart={onZoneDragStart}
          onDragMove={onZoneDragMove}
          onDragEnd={onZoneDragEnd}
          onFinishPolygon={onZoneFinish}
          renderMode={renderMode}
        />
      )}
      {(portalDraft && onPortalSelect && onPortalMove) && (
        <PortalDrawerCanvas
          draft={portalDraft}
          zones={portalZones}
          mapWidth={mapWidth}
          mapHeight={mapHeight}
          onSelect={onPortalSelect}
          onMove={onPortalMove}
          renderMode={renderMode}
        />
      )}
      {(zoneFogActive && onZoneFogSelect) && (
        <PortalDrawerCanvas
          draft={createEmptyPortalDraft()}
          zones={portalZones}
          mapWidth={mapWidth}
          mapHeight={mapHeight}
          onSelect={onZoneFogSelect}
          onMove={() => {}}
          snapMode="inside"
          renderMode={renderMode}
        />
      )}
      {(fogRegions.length > 0 || fogPerception) && (
        <FogOverlay
          regions={fogRegions}
          perception={fogPerception}
          paintsOverContent={readOnly}
          color={fogColor}
          mapWidth={mapWidth}
          mapHeight={mapHeight}
          renderMode={renderMode}
          offsetY={mapOffY}
        />
      )}
      {fogBrush && onFogStroke && (
        <FogBrushCanvas
          reveal={fogBrush.mode === 'reveal'}
          radius={fogBrush.radius}
          mapWidth={mapWidth}
          mapHeight={mapHeight}
          onStroke={onFogStroke}
          renderMode={renderMode}
        />
      )}
      {fogRect && onFogRect && (
        <FogRectCanvas
          reveal={fogRect.mode === 'reveal'}
          mapWidth={mapWidth}
          mapHeight={mapHeight}
          onRect={onFogRect}
          renderMode={renderMode}
        />
      )}
      {lightPlace && onLightPlace && (
        <LightPlaceCanvas
          presetKey={lightPlace.preset}
          mapWidth={mapWidth}
          mapHeight={mapHeight}
          onPlace={onLightPlace}
          renderMode={renderMode}
          fx={lightPlace.fx}
          fxRadius={lightPlace.fxRadius}
        />
      )}
      {tokenPlace && onTokenPlace && (
        <TokenPlaceCanvas
          mapWidth={mapWidth}
          mapHeight={mapHeight}
          onPlace={(p) => onTokenPlace(tokenPlace.entity_type, tokenPlace.entity_id, p.x, p.z)}
        />
      )}
      <OrbitControls
        makeDefault
        target={[mapOffX, mapOffY, mapOffZ]}
        enabled={!drawing}
        enablePan={!drawing}
        enableZoom={!drawing}
        enableRotate={!drawing}
        maxPolarAngle={Math.PI / 2.2}
        minDistance={3}
        maxDistance={maxDistance}
      />
      {/* Bloom = postproceso GPU-bound. El jugador (readOnly) va sin bloom para
          priorizar FPS: en escenas con glow (fuego/estados) el composer costaba
          carisimo en GPUs debiles. Los efectos emissive igual se ven, sin el halo. */}
      {hasGlow && !readOnly && <BloomPass />}
      </Canvas>
      {/* Coordenadas debug ocultas (solo para ajuste manual) */}
    </div>
  );
}

export default memo(SceneRendererImpl);
