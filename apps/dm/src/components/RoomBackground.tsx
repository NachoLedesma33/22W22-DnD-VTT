import * as THREE from 'three';
import { useGLTF } from '@react-three/drei';
import { useLoader } from '@react-three/fiber';
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js';
import { memo, useMemo } from 'react';
import { extendGltfLoader } from '@/lib/gltf';
import { prepareRoomBackground } from '@/lib/roomBackground';
import { fitRoomBackgroundScale } from '@/lib/roomSkins';

useGLTF.setDecoderPath('/draco/');

interface RoomBgProps {
  modelUrl: string;
  modelScale?: number;
  skybox?: boolean;
  /**
   * Multiplicador extra sobre modelScale. El modelo crece ×boost **anclado a
   * su base**: la posición Y se compensa con la mitad del alto escalado para
   * que el fondo del bounding box quede a la misma altura que sin boost.
   */
  scaleBoost?: number;
  floorOffset?: number;
  offsetX?: number;
  offsetZ?: number;
  requiredWidth: number;
  requiredDepth: number;
}

function GlbBg({
  modelUrl,
  modelScale = 40,
  scaleBoost = 1,
  skybox = false,
  floorOffset = 0,
  offsetX = 0,
  offsetZ = 0,
  requiredWidth,
  requiredDepth,
}: RoomBgProps) {
  const gltf = useGLTF(modelUrl, true, true, extendGltfLoader) as { scene: THREE.Group };
  const scene = gltf.scene;
  const prepared = useMemo(() => prepareRoomBackground(scene, skybox), [scene, skybox]);
  const baseScale = modelScale * scaleBoost;
  const scale = fitRoomBackgroundScale(baseScale, prepared.size.x, prepared.size.z, requiredWidth, requiredDepth);
  const posY = floorOffset + (prepared.size.y * (scale - baseScale)) / 2;
  return <primitive object={prepared.cloned} scale={scale} position={[offsetX, posY, offsetZ]} />;
}

function FbxBg({
  modelUrl,
  modelScale = 40,
  scaleBoost = 1,
  skybox = false,
  floorOffset = 0,
  offsetX = 0,
  offsetZ = 0,
  requiredWidth,
  requiredDepth,
}: RoomBgProps) {
  const fbx = useLoader(FBXLoader, modelUrl) as THREE.Group;
  const prepared = useMemo(() => prepareRoomBackground(fbx, skybox), [fbx, skybox]);
  const baseScale = modelScale * scaleBoost;
  const scale = fitRoomBackgroundScale(baseScale, prepared.size.x, prepared.size.z, requiredWidth, requiredDepth);
  const posY = floorOffset + (prepared.size.y * (scale - baseScale)) / 2;
  return <primitive object={prepared.cloned} scale={scale} position={[offsetX, posY, offsetZ]} />;
}

function RoomBackground(props: RoomBgProps) {
  const isFbx = /\.fbx$/i.test(props.modelUrl);
  if (isFbx) return <FbxBg {...props} />;
  return <GlbBg {...props} />;
}

export default memo(RoomBackground);
