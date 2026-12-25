import * as THREE from 'three';
import { useGLTF } from '@react-three/drei';
import { useLoader } from '@react-three/fiber';
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js';
import { memo, useMemo } from 'react';
import { extendGltfLoader } from '@/lib/gltf';

useGLTF.setDecoderPath('/draco/');

interface RoomBgProps {
  modelUrl: string;
  modelScale?: number;
  /**
   * Multiplicador extra sobre modelScale. El modelo crece ×boost **anclado a
   * su base**: la posición Y se compensa con la mitad del alto escalado para
   * que el fondo del bounding box quede a la misma altura que sin boost.
   */
  scaleBoost?: number;
  floorOffset?: number;
  offsetX?: number;
  offsetZ?: number;
}

/** Posición Y que deja la base del modelo (min.y del Box3) en el mismo mundo
 * que tendría con scaleBoost=1: el ambiente crece hacia arriba, no se hunde. */
function boostedPositionY(box: THREE.Box3, modelScale: number, scaleBoost: number, floorOffset: number): number {
  const sizeY = box.max.y - box.min.y;
  return floorOffset + (sizeY * modelScale * (scaleBoost - 1)) / 2;
}

function GlbBg({ modelUrl, modelScale = 40, scaleBoost = 1, floorOffset = 0, offsetX = 0, offsetZ = 0 }: RoomBgProps) {
  const gltf = useGLTF(modelUrl, true, true, extendGltfLoader) as { scene: THREE.Group };
  const scene = gltf.scene;
  const { cloned, posY } = useMemo(() => {
    const c = scene.clone(true);
    const box = new THREE.Box3().setFromObject(c);
    const center = box.getCenter(new THREE.Vector3());
    c.position.sub(center);
    c.traverse((child) => {
      const mesh = child as THREE.Mesh;
      if (mesh.isMesh) {
        mesh.castShadow = false;
        mesh.receiveShadow = true;
        mesh.raycast = () => {};
      }
    });
    return { cloned: c, posY: boostedPositionY(box, modelScale, scaleBoost, floorOffset) };
  }, [scene, modelScale, scaleBoost, floorOffset]);
  return <primitive object={cloned} scale={modelScale * scaleBoost} position={[offsetX, posY, offsetZ]} />;
}

function FbxBg({ modelUrl, modelScale = 40, scaleBoost = 1, floorOffset = 0, offsetX = 0, offsetZ = 0 }: RoomBgProps) {
  const fbx = useLoader(FBXLoader, modelUrl) as THREE.Group;
  const { cloned, posY } = useMemo(() => {
    const c = fbx.clone(true);
    const box = new THREE.Box3().setFromObject(c);
    const center = box.getCenter(new THREE.Vector3());
    c.position.sub(center);
    c.traverse((child) => {
      const mesh = child as THREE.Mesh;
      if (mesh.isMesh) {
        mesh.castShadow = false;
        mesh.receiveShadow = true;
        mesh.raycast = () => {};
      }
    });
    return { cloned: c, posY: boostedPositionY(box, modelScale, scaleBoost, floorOffset) };
  }, [fbx, modelScale, scaleBoost, floorOffset]);
  return <primitive object={cloned} scale={modelScale * scaleBoost} position={[offsetX, posY, offsetZ]} />;
}

function RoomBackground(props: RoomBgProps) {
  const isFbx = /\.fbx$/i.test(props.modelUrl);
  if (isFbx) return <FbxBg {...props} />;
  return <GlbBg {...props} />;
}

export default memo(RoomBackground);
