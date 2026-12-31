import React, { useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { Canvas, useThree } from '@react-three/fiber';
import { OrbitControls, Grid } from '@react-three/drei';
import * as THREE from 'three';
import RoomBackground from '@/components/RoomBackground';
import { getRoomSkin } from '@/lib/roomSkins';

const params = new URLSearchParams(window.location.search);
const skinId = params.get('skin') ?? 'oggys';
const mapScale = parseFloat(params.get('mapScale') ?? '116.4');
const modelYOffset = parseFloat(params.get('y') ?? '0');
const skin = getRoomSkin(skinId);

const mapY = (skin.mapAnchor?.y ?? 0) + modelYOffset;
const mapW = 10 * mapScale;
const mapH = 10 * mapScale;

function MapPlane() {
  return (
    <mesh name="mapplane" rotation={[-Math.PI / 2, 0, 0]} position={[0, mapY, 0]}>
      <planeGeometry args={[mapW, mapH]} />
      <meshBasicMaterial color="#00ff88" transparent opacity={0.35} side={2} />
    </mesh>
  );
}

interface ProbeNode {
  type: string;
  name: string;
  pos: number[] | undefined;
  scale: number[] | undefined;
  geoMin: number[] | null;
}

interface ProbeOut {
  mapY: number;
  skinId: string;
  skinMapAnchorY: number | undefined;
  modelYOffset: number;
  roomBBox: { min: number[]; max: number[] } | null;
  primScale: number[] | null;
  primPos: number[] | null;
  tree?: ProbeNode[];
  mapWorldY?: number;
}

declare global {
  interface Window {
    __probe?: () => ProbeOut;
  }
}

function Probe() {
  const scene = useThree((s) => s.scene);
  useEffect(() => {
    window.__probe = () => {
      const room = scene.getObjectByName('roombg');
      const map = scene.getObjectByName('mapplane');
      const out: ProbeOut = { mapY, skinId, skinMapAnchorY: skin.mapAnchor?.y, modelYOffset, roomBBox: null, primScale: null, primPos: null };
      if (room) {
        room.updateMatrixWorld(true);
        const box = new THREE.Box3().setFromObject(room);
        out.roomBBox = { min: box.min.toArray(), max: box.max.toArray() };
        // scale efectivo del primitive
        const prim = room.children[0] as THREE.Object3D;
        out.primScale = prim?.scale?.toArray?.() ?? null;
        out.primPos = prim?.position?.toArray?.() ?? null;
        // dump del subárbol: posiciones locales de cada nodo
        const dump: ProbeNode[] = [];
        prim?.traverse((o) => {
          const mesh = o as THREE.Mesh;
          if (mesh.isMesh || o.type === 'Group' || o.type === 'Object3D') {
            dump.push({
              type: o.type,
              name: o.name,
              pos: o.position?.toArray?.(),
              scale: o.scale?.toArray?.(),
              geoMin: mesh.geometry?.boundingBox
                ? (() => {
                    mesh.geometry.computeBoundingBox();
                    const b = mesh.geometry.boundingBox!;
                    return [b.min.x, b.min.y, b.min.z];
                  })()
                : null,
            });
          }
        });
        out.tree = dump.slice(0, 15);
      } else out.roomBBox = null;
      if (map) out.mapWorldY = map.getWorldPosition(new THREE.Vector3()).y;
      return out;
    };
  }, [scene]);
  return null;
}

function App() {
  const cam = skin.camera ?? { x: 0, y: 10, z: 20 };
  return (
    <Canvas
      camera={{ position: [cam.x, cam.y, cam.z], fov: 60, near: 0.1, far: 300000 }}
      style={{ width: '100vw', height: '100vh', background: '#000' }}
    >
      <ambientLight intensity={0.6} />
      <directionalLight position={[50, 100, 50]} intensity={1.2} />
      {skin.modelUrl && (
        <group name="roombg">
          <React.Suspense fallback={null}>
            <RoomBackground
              modelUrl={skin.modelUrl}
              modelScale={skin.modelScale ?? 40}
              scaleBoost={skin.scaleBoost}
              skybox={skin.skybox}
              floorOffset={skin.floorOffset ?? 0}
              offsetX={skin.offsetX ?? 0}
              offsetZ={skin.offsetZ ?? 0}
              requiredWidth={mapW}
              requiredDepth={mapH}
            />
          </React.Suspense>
        </group>
      )}
      <MapPlane />
      <Probe />
      <Grid position={[0, mapY - 0.5, 0]} args={[mapW, mapH]} cellSize={mapW / 20} sectionSize={mapW / 5} infiniteGrid={false} />
      <OrbitControls makeDefault target={[0, mapY, 0]} maxDistance={50000} />
    </Canvas>
  );
}

createRoot(document.getElementById('root')!).render(<App />);
