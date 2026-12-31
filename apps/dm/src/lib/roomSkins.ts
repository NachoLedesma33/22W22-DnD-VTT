import type { SceneItem } from '@core/domain/types';
import { imageWorldSize, isMapSurface } from './surfaceHeight';

export type RoomSkin = {
  id: string;
  label: string;
  modelUrl?: string;
  modelScale?: number;
  skybox?: boolean;
  /**
   * Multiplicador extra sobre `modelScale` (los fondos crecen ×N para alojar
   * varios mapas por escena). Lo aplica RoomBackground anclando la base del
   * modelo: el piso queda fijo y el ambiente crece hacia arriba/afuera.
   */
  scaleBoost?: number;
  floorOffset?: number;
  offsetX?: number;
  offsetZ?: number;
  /** Coordenadas donde debe aparecer el mapa de juego */
  mapAnchor: { x: number; y: number; z: number };
  /** Posición inicial de cámara relativa al anclaje */
  camera: { x: number; y: number; z: number };
  roomRadius: number;
};

export const ROOM_SKINS: RoomSkin[] = [
  {
    id: 'none',
    label: 'Sin cuarto (vacio)',
    modelUrl: undefined,
    mapAnchor: { x: 0, y: 0, z: 0 },
    camera: { x: 0, y: 8, z: 8 },
    roomRadius: 25,
  },
  {
    id: 'oggys',
    label: "Oggy's Room",
    modelUrl: '/room/oggys-room/scene.gltf',
    modelScale: 40,
    floorOffset: 126,
    offsetX: 0,
    mapAnchor: { x: 0, y: 136, z: 0 },
    camera: { x: 0, y: 140, z: 12 },
    roomRadius: 19 * 40,
  },
  {
    id: 'skybox-anime',
    label: 'Anime Sky (skybox)',
    modelUrl: '/room/skybox-anime-sky/scene.glb',
    skybox: true,
    modelScale: 300,
    floorOffset: 0,
    mapAnchor: { x: 0, y: 0, z: 0 },
    camera: { x: 0, y: 2, z: 6 },
    roomRadius: 100000,
  },

  {
    id: 'deep-space-skybox',
    label: 'Deep Space Skybox',
    modelUrl: '/room/deep-space-skybox/scene.glb',
    skybox: true,
    modelScale: 10,
    floorOffset: 0,
    mapAnchor: { x: 0, y: 0, z: 0 },
    camera: { x: 0, y: 2, z: 6 },
    roomRadius: 100000,
  },
  {
    id: 'cave-on-an-alien-planet-skybox',
    label: 'Cave On An Alien Planet Skybox',
    modelUrl: '/room/cave-on-an-alien-planet-skybox/scene.glb',
    skybox: true,
    modelScale: 7.33,
    floorOffset: 0,
    mapAnchor: { x: 0, y: 0, z: 0 },
    camera: { x: 0, y: 2, z: 6 },
    roomRadius: 100000,
  },
  {
    id: 'stylized-alien-cave-skybox',
    label: 'Stylized Alien Cave Skybox',
    modelUrl: '/room/stylized-alien-cave-skybox/scene.glb',
    skybox: true,
    modelScale: 0.35,
    floorOffset: 0,
    mapAnchor: { x: 0, y: 0, z: 0 },
    camera: { x: 0, y: 2, z: 6 },
    roomRadius: 100000,
  },
  {
    id: 'free-skybox-rooftops-futuristic-city',
    label: 'Free Skybox Rooftops Futuristic City',
    modelUrl: '/room/free-skybox-rooftops-futuristic-city/scene.glb',
    skybox: true,
    modelScale: 0.6,
    floorOffset: 0,
    mapAnchor: { x: 0, y: 0, z: 0 },
    camera: { x: 0, y: 2, z: 6 },
    roomRadius: 100000,
  },
  {
    id: 'free-skybox-uncanny-forest',
    label: 'Free Skybox Uncanny Forest',
    modelUrl: '/room/free-skybox-uncanny-forest/scene.glb',
    skybox: true,
    modelScale: 0.6,
    floorOffset: 0,
    mapAnchor: { x: 0, y: 0, z: 0 },
    camera: { x: 0, y: 2, z: 6 },
    roomRadius: 100000,
  },
  {
    id: 'free-skybox-in-the-cloud',
    label: 'Free Skybox In The Cloud',
    modelUrl: '/room/free-skybox-in-the-cloud/scene.glb',
    skybox: true,
    modelScale: 0.6,
    floorOffset: 0,
    mapAnchor: { x: 0, y: 0, z: 0 },
    camera: { x: 0, y: 2, z: 6 },
    roomRadius: 100000,
  },
  {
    id: 'free-skybox-space-nebula',
    label: 'Free Skybox Space Nebula',
    modelUrl: '/room/free-skybox-space-nebula/scene.glb',
    skybox: true,
    modelScale: 0.6,
    floorOffset: 0,
    mapAnchor: { x: 0, y: 0, z: 0 },
    camera: { x: 0, y: 2, z: 6 },
    roomRadius: 100000,
  },
  {
    id: 'free-skybox-magical-forest-night',
    label: 'Free Skybox Magical Forest Night',
    modelUrl: '/room/free-skybox-magical-forest-night/scene.glb',
    skybox: true,
    modelScale: 0.6,
    floorOffset: 0,
    mapAnchor: { x: 0, y: 0, z: 0 },
    camera: { x: 0, y: 2, z: 6 },
    roomRadius: 100000,
  },
  {
    id: 'free-skybox-snowy-cabin',
    label: 'Free Skybox Snowy Cabin',
    modelUrl: '/room/free-skybox-snowy-cabin/scene.glb',
    skybox: true,
    modelScale: 0.6,
    floorOffset: 0,
    mapAnchor: { x: 0, y: 0, z: 0 },
    camera: { x: 0, y: 2, z: 6 },
    roomRadius: 100000,
  },
  {
    id: 'free-skybox-ruins',
    label: 'Free Skybox Ruins',
    modelUrl: '/room/free-skybox-ruins/scene.glb',
    skybox: true,
    modelScale: 0.6,
    floorOffset: 0,
    mapAnchor: { x: 0, y: 0, z: 0 },
    camera: { x: 0, y: 2, z: 6 },
    roomRadius: 100000,
  },
  {
    id: 'free-skybox-autumn-forest',
    label: 'Free Skybox Autumn Forest',
    modelUrl: '/room/free-skybox-autumn-forest/scene.glb',
    skybox: true,
    modelScale: 0.6,
    floorOffset: 0,
    mapAnchor: { x: 0, y: 0, z: 0 },
    camera: { x: 0, y: 2, z: 6 },
    roomRadius: 100000,
  },
  {
    id: 'free-skybox-tundra-northern-lights',
    label: 'Free Skybox Tundra Northern Lights',
    modelUrl: '/room/free-skybox-tundra-northern-lights/scene.glb',
    skybox: true,
    modelScale: 0.6,
    floorOffset: 0,
    mapAnchor: { x: 0, y: 0, z: 0 },
    camera: { x: 0, y: 2, z: 6 },
    roomRadius: 100000,
  },
  {
    id: 'free-skybox-thunderstorm',
    label: 'Free Skybox Thunderstorm',
    modelUrl: '/room/free-skybox-thunderstorm/scene.glb',
    skybox: true,
    modelScale: 0.6,
    floorOffset: 0,
    mapAnchor: { x: 0, y: 0, z: 0 },
    camera: { x: 0, y: 2, z: 6 },
    roomRadius: 100000,
  },
  {
    id: 'skybox-ai-asset-sample-pack',
    label: 'Skybox Ai Asset Sample Pack',
    modelUrl: '/room/skybox-ai-asset-sample-pack/scene.glb',
    skybox: true,
    modelScale: 65.076034,
    floorOffset: 0,
    mapAnchor: { x: 0, y: 0, z: 0 },
    camera: { x: 0, y: 2, z: 6 },
    roomRadius: 100000,
  },
  {
    id: 'a-forest-3-with-a-road-at-night-for-game',
    label: 'A Forest 3 With A Road At Night For Game',
    modelUrl: '/room/a-forest-3-with-a-road-at-night-for-game/scene.glb',
    modelScale: 600.000029,
    floorOffset: 0,
    mapAnchor: { x: 0, y: 0, z: 0 },
    camera: { x: 0, y: 2, z: 6 },
    roomRadius: 100000,
  },
  {
    id: 'anime-skybox-4-night',
    label: 'Anime Skybox 4 Night',
    modelUrl: '/room/anime-skybox-4-night/scene.glb',
    skybox: true,
    modelScale: 0.6,
    floorOffset: 0,
    mapAnchor: { x: 0, y: 0, z: 0 },
    camera: { x: 0, y: 2, z: 6 },
    roomRadius: 100000,
  },
  {
    id: 'alien-space-nebula-2-skybox',
    label: 'Alien Space Nebula 2 Skybox',
    modelUrl: '/room/alien-space-nebula-2-skybox/scene.glb',
    skybox: true,
    modelScale: 10,
    floorOffset: 0,
    mapAnchor: { x: 0, y: 0, z: 0 },
    camera: { x: 0, y: 2, z: 6 },
    roomRadius: 100000,
  },
  {
    id: 'realistic-forest',
    label: 'Realistic Forest',
    modelUrl: '/room/realistic-forest/scene.glb',
    modelScale: 40,
    floorOffset: -27130,
    offsetX: 8500,
    offsetZ: 270,
    mapAnchor: { x: 0, y: 0, z: 0 },
    camera: { x: 0, y: 2, z: 6 },
    roomRadius: 100000,
  },
  {
    id: 'library',
    label: 'Library',
    modelUrl: '/room/library/scene.glb',
    modelScale: 500,
    floorOffset: -21344,
    offsetX: 5700,
    offsetZ: 3600,
    mapAnchor: { x: 0, y: 100, z: 0 },
    camera: { x: 0, y: 102, z: 6 },
    roomRadius: 100000,
  },
  {
    id: 'free-skybox-dystopian-alleyway',
    label: 'Free Skybox Dystopian Alleyway',
    modelUrl: '/room/free-skybox-dystopian-alleyway/scene.glb',
    skybox: true,
    modelScale: 0.006,
    floorOffset: 0,
    mapAnchor: { x: 0, y: 0, z: 0 },
    camera: { x: 0, y: 2, z: 6 },
    roomRadius: 100000,
  },
];

export const DEFAULT_ROOM_SKIN = 'none';

/**
 * Los fondos se dibujan ×N más grandes: una escena puede alojar varios mapas
 * (assets en mode 'map') y el ambiente tiene que rodearlos a todos.
 * 'a-forest-3-with-a-road-at-night-for-game' queda exento: es un ambiente
 * largo tipo carretera que ya desborda cualquier boost.
 */
export const BACKGROUND_SCALE_BOOST = 20;
const BACKGROUND_NO_BOOST = new Set(['none', 'a-forest-3-with-a-road-at-night-for-game']);
const ROOM_MAP_MARGIN = 1.2;

export function roomBoundsForScene(
  items: SceneItem[],
  map: { centerX: number; centerZ: number; width: number; depth: number },
  roomOffset: { x: number; z: number },
): { width: number; depth: number } {
  let halfWidth = Math.abs(map.centerX - roomOffset.x) + map.width / 2;
  let halfDepth = Math.abs(map.centerZ - roomOffset.z) + map.depth / 2;

  for (const item of items) {
    if (!isMapSurface(item)) continue;
    const { w, h } = imageWorldSize(item);
    const radians = (item.rotation * Math.PI) / 180;
    const extentX = Math.abs(Math.cos(radians)) * w / 2 + Math.abs(Math.sin(radians)) * h / 2;
    const extentZ = Math.abs(Math.sin(radians)) * w / 2 + Math.abs(Math.cos(radians)) * h / 2;
    halfWidth = Math.max(halfWidth, Math.abs(map.centerX + item.x - roomOffset.x) + extentX);
    halfDepth = Math.max(halfDepth, Math.abs(map.centerZ + item.y - roomOffset.z) + extentZ);
  }

  return { width: halfWidth * 2, depth: halfDepth * 2 };
}

export function fitRoomBackgroundScale(
  baseScale: number,
  modelWidth: number,
  modelDepth: number,
  requiredWidth: number,
  requiredDepth: number,
): number {
  const widthScale = modelWidth > 0 ? (requiredWidth * ROOM_MAP_MARGIN) / modelWidth : baseScale;
  const depthScale = modelDepth > 0 ? (requiredDepth * ROOM_MAP_MARGIN) / modelDepth : baseScale;
  return Math.max(baseScale, widthScale, depthScale);
}

export function getRoomSkin(id?: string | null): RoomSkin {
  const skin =
    (id ? ROOM_SKINS.find((s) => s.id === id) : undefined) ??
    ROOM_SKINS.find((s) => s.id === DEFAULT_ROOM_SKIN) ??
    ROOM_SKINS[0];
  if (!skin.modelUrl || BACKGROUND_NO_BOOST.has(skin.id)) return skin;
  const radius = skin.skybox ? (skin.modelScale ?? 1) : skin.roomRadius;
  // El boost lo aplica RoomBackground con anclaje de piso (ver scaleBoost):
  // modelScale/floorOffset quedan como están y el modelo crece desde su base.
  // roomRadius alimenta el límite de zoom (maxDistance ≈ radius·0.9): se
  // multiplica por el boost pero se topa en 100000 para no pasar el `far`
  // de la cámara (200000) y romper el depth buffer. En skyboxes, el radio
  // local coincide con modelScale, evitando que el zoom saque la cámara de la esfera.
  return {
    ...skin,
    scaleBoost: BACKGROUND_SCALE_BOOST,
    roomRadius: Math.min(radius * BACKGROUND_SCALE_BOOST, 100000),
  };
}
