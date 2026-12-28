import { useRef, useMemo, useCallback } from 'react';
import { useFrame } from '@react-three/fiber';
import { Billboard, Text } from '@react-three/drei';
import * as THREE from 'three';
import { TOKEN_SPRITE_CENTER_Y } from '@/lib/tokenBounds';

const TOKEN_COLORS: Record<string, string> = {
  character: '#4ade80',
  npc: '#facc15',
  enemy: '#ef4444',
};

interface TokenSpriteProps {
  id: string;
  name: string;
  type: string;
  position: [number, number, number];
  portraitUrl?: string | null;
  frameUrl?: string | null;
  frameScale?: number;
  isSelected?: boolean;
  isDragging?: boolean;
  tokenScale?: number;
  invisible?: boolean;
  petrified?: boolean;
  iceTint?: boolean;
  onPointerDown?: (e: THREE.Event, id: string) => void;
  onContextMenu?: (e: THREE.Event) => void;
}

export default function TokenSprite({
  id,
  name,
  type,
  position,
  portraitUrl,
  frameUrl,
  frameScale = 1,
  isSelected,
  isDragging,
  tokenScale = 1,
  invisible = false,
  petrified = false,
  iceTint = false,
  onPointerDown,
  onContextMenu,
}: TokenSpriteProps) {
  const groupRef = useRef<THREE.Group>(null);
  const color = TOKEN_COLORS[type] || '#94a3b8';
  const initials = name.split(' ').map((w) => w[0]).join('').toUpperCase().slice(0, 2);
  const radius = 0.4 * tokenScale;
  const fontSize = 0.3 * tokenScale;
  const nameFontSize = 0.15 * tokenScale;

  const texture = useMemo(() => {
    if (!portraitUrl) return null;
    const loader = new THREE.TextureLoader();
    const tex = loader.load(portraitUrl);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }, [portraitUrl]);

  const frameTexture = useMemo(() => {
    if (!frameUrl) return null;
    const loader = new THREE.TextureLoader();
    const tex = loader.load(frameUrl);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }, [frameUrl]);

  useFrame(({ clock }) => {
    if (groupRef.current && !isDragging) {
      groupRef.current.position.y = position[1] + TOKEN_SPRITE_CENTER_Y * tokenScale + Math.sin(clock.elapsedTime * 2 + position[0]) * 0.04 * tokenScale;
    }
  });

  const handlePointerDown = useCallback(
    (e: THREE.Event) => {
      onPointerDown?.(e, id);
    },
    [onPointerDown, id]
  );

  return (
    <group ref={groupRef} position={position}>
      <Billboard follow={true} lockX={false} lockY={false} lockZ={false}>
        <group
          onPointerDown={handlePointerDown}
          onContextMenu={(e) => onContextMenu?.(e)}
          onPointerOver={(e) => { e.stopPropagation(); document.body.style.cursor = 'grab'; }}
          onPointerOut={() => { document.body.style.cursor = 'auto'; }}
        >
          {texture ? (
            <mesh position={[0, TOKEN_SPRITE_CENTER_Y * tokenScale, 0]}>
              <circleGeometry args={[radius, 32]} />
              <meshStandardMaterial map={texture} emissiveMap={texture} emissive={new THREE.Color(petrified ? 0x4a4f57 : iceTint ? 0x66d9ff : 0xffffff)} emissiveIntensity={petrified ? 0.15 : iceTint ? 0.5 : 0.3} color={petrified ? '#9ca3af' : iceTint ? '#a8dcff' : '#ffffff'} transparent={invisible} opacity={invisible ? 0.25 : 1} depthWrite={!invisible} />
            </mesh>
          ) : (
            <mesh position={[0, TOKEN_SPRITE_CENTER_Y * tokenScale, 0]}>
              <circleGeometry args={[radius, 32]} />
              <meshStandardMaterial color={petrified ? '#9ca3af' : iceTint ? '#a8dcff' : color} emissive={petrified ? '#4a4f57' : iceTint ? '#55ccff' : color} emissiveIntensity={petrified ? 0.15 : iceTint ? 0.5 : 0.4} transparent={invisible} opacity={invisible ? 0.25 : 1} depthWrite={!invisible} />
            </mesh>
          )}
          {frameTexture && (
            <mesh position={[0, TOKEN_SPRITE_CENTER_Y * tokenScale, 0.05]} renderOrder={10} scale={frameScale}>
              <circleGeometry args={[radius + 0.15, 32]} />
              <meshBasicMaterial map={frameTexture} transparent depthWrite={false} depthTest={false} alphaTest={0.05} />
            </mesh>
          )}
          {!texture && (
            <group userData={{ isVfx: true }}>
              <Text
                position={[0, TOKEN_SPRITE_CENTER_Y * tokenScale, 0.01]}
                fontSize={fontSize}
                color="#000000"
                anchorX="center"
                anchorY="middle"
                fontWeight="bold"
              >
                {initials}
              </Text>
            </group>
          )}
        </group>
        <group userData={{ isVfx: true }}>
          <Text
            position={[0, 0.05, 0]}
            fontSize={nameFontSize}
            color="#ffffff"
            anchorX="center"
            anchorY="middle"
            outlineWidth={0.02 * tokenScale}
            outlineColor="#000000"
          >
            {name}
          </Text>
        </group>
        {isSelected && (
          <mesh position={[0, TOKEN_SPRITE_CENTER_Y * tokenScale, -0.01]} userData={{ isVfx: true }}>
            <ringGeometry args={[radius + 0.02, radius + 0.08, 32]} />
            <meshBasicMaterial color="#60a5fa" />
          </mesh>
        )}
      </Billboard>
    </group>
  );
}
