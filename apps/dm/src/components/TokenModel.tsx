import { useRef, useMemo, useCallback, useEffect, useState, memo } from 'react';
import { useFrame } from '@react-three/fiber';
import { Text, useGLTF } from '@react-three/drei';
import * as THREE from 'three';
import { extendGltfLoader } from '@/lib/gltf';
import { tokenModelHeights } from '@/lib/tokenBounds';
import { graniteTextures, PetrifyDebris } from './statusFx';

useGLTF.setDecoderPath('/draco/');

// ── Petrificado: costra de granito como shell ──
// El modelo original NUNCA cambia de material: se le superpone un clone
// ("shell") inflado un 1.5% con materiales de granito propios. Al quitar el
// estado, un uniform uRevealHeight (Y mundo) baja de la cabeza a los pies y el
// shader descarta la piedra con borde de ruido + labio de fractura → el
// original queda visible debajo desde el primer frame.

const PETR_NOISE_GLSL = `
float petrHash(vec3 p) {
  p = fract(p * 0.3183099 + 0.1);
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}
float petrNoise(vec3 x) {
  vec3 i = floor(x);
  vec3 f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(petrHash(i), petrHash(i + vec3(1,0,0)), f.x),
        mix(petrHash(i + vec3(0,1,0)), petrHash(i + vec3(1,1,0)), f.x), f.y),
    mix(mix(petrHash(i + vec3(0,0,1)), petrHash(i + vec3(1,0,1)), f.x),
        mix(petrHash(i + vec3(0,1,1)), petrHash(i + vec3(1,1,1)), f.x), f.y),
    f.z);
}
float petrFbm(vec3 p) {
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 3; i++) { v += a * petrNoise(p); p *= 2.03; a *= 0.5; }
  return v;
}
`;

const PETR_DISSOLVE_GLSL = `
float petrN = petrFbm(vPetrW * 5.0);
float petrEdge = uRevealHeight + (petrN - 0.5) * 0.28;
if (vPetrW.y > petrEdge) discard;
float petrLip = petrEdge - vPetrW.y;
if (petrLip < 0.1) {
  // sombra de oclusión de la grieta + línea de tiza del labio roto
  float dk = smoothstep(0.1, 0.03, petrLip);
  gl_FragColor.rgb *= 1.0 - dk * 0.55;
  float chalk = smoothstep(0.055, 0.015, petrLip) * step(0.004, petrLip);
  gl_FragColor.rgb = mix(gl_FragColor.rgb, vec3(0.78, 0.8, 0.85), chalk * 0.8);
}
`;

function petrifyMaterial(src: THREE.Material): THREE.MeshStandardMaterial {
  const m = src.clone() as THREE.MeshStandardMaterial;
  const g = graniteTextures();
  m.map = g.map;
  m.bumpMap = g.bump;
  m.bumpScale = 0.6;
  m.color.set('#d7dade');
  m.roughness = 0.92;
  m.metalness = 0.05;
  // El shell debe ganarle el depth al modelo original.
  m.polygonOffset = true;
  m.polygonOffsetFactor = -1;
  m.polygonOffsetUnits = -1;
  const uReveal = { value: 1e9 };
  m.userData.uReveal = uReveal;
  m.onBeforeCompile = (shader) => {
    shader.uniforms.uRevealHeight = uReveal;
    shader.vertexShader = 'varying vec3 vPetrW;\n' + shader.vertexShader.replace(
      '#include <begin_vertex>',
      '#include <begin_vertex>\n vPetrW = (modelMatrix * vec4(transformed, 1.0)).xyz;',
    );
    shader.fragmentShader = 'uniform float uRevealHeight;\nvarying vec3 vPetrW;\n' + PETR_NOISE_GLSL + shader.fragmentShader.replace(
      '#include <dithering_fragment>',
      PETR_DISSOLVE_GLSL + '#include <dithering_fragment>',
    );
  };
  m.customProgramCacheKey = () => 'roleito-petrify';
  m.needsUpdate = true;
  return m;
}

interface TokenModelProps {
  id: string;
  name: string;
  type: string;
  position: [number, number, number];
  modelUrl: string;
  rotation?: number;
  isSelected?: boolean;
  tokenScale?: number;
  brightness?: number;
  invisible?: boolean;
  petrified?: boolean;
  iceTint?: boolean;
  onHeight?: (height: number) => void;
  onPointerDown?: (e: THREE.Event, id: string) => void;
  onContextMenu?: (e: THREE.Event) => void;
}

const TokenModel = memo(function TokenModel({
  id,
  name,
  position,
  modelUrl,
  rotation = 0,
  isSelected,
  tokenScale = 1,
  brightness = 0,
  invisible = false,
  petrified = false,
  iceTint = false,
  onHeight,
  onPointerDown,
  onContextMenu,
}: TokenModelProps) {
  const groupRef = useRef<THREE.Group>(null);
  const { scene } = useGLTF(modelUrl, true, true, extendGltfLoader);

  // Per-instance clone — created once, never recreated
  const cloneRef = useRef<THREE.Group | null>(null);
  const hitHeightRef = useRef(0);
  const origMatsRef = useRef<WeakMap<THREE.MeshStandardMaterial, { c: THREE.Color; e: THREE.Color; ei: number }>>(new WeakMap());
  // Petrificado: shell de granito (clone inflado) sobre el modelo intacto.
  const petrCloneRef = useRef<WeakMap<THREE.Material, THREE.Material>>(new WeakMap());
  const petrShellMats = useRef<Set<THREE.Material>>(new Set());
  const shellRef = useRef<THREE.Object3D | null>(null);
  const dissolveRef = useRef<{ line: number; base: number; top: number } | null>(null);
  const dissolveInfo = useRef({ reveal: 1e9, base: 0 });
  const petrifiedPrev = useRef(petrified);
  const [dissolving, setDissolving] = useState(false);
  const ICE = useMemo(() => new THREE.Color('#a8dcff'), []);
  if (!cloneRef.current) {
    const clone = scene.clone(true);
    const box = new THREE.Box3().setFromObject(clone);
    clone.position.y = -box.min.y;
    cloneRef.current = clone;
    // Raycast del puntero contra cada triángulo de un GLTF high-poly = freeze.
    // Se desactiva y un cilindro proxy barato toma los eventos (abajo).
    clone.traverse((child) => {
      if (child instanceof THREE.Mesh) {
        (child as unknown as { raycast: () => void }).raycast = () => {};
        const mat = child.material as THREE.MeshStandardMaterial;
        if (mat && mat.isMaterial && !origMatsRef.current.has(mat)) {
          origMatsRef.current.set(mat, {
            c: mat.color.clone(),
            e: mat.emissive.clone(),
            ei: mat.emissiveIntensity,
          });
        }
      }
    });
    hitHeightRef.current = box.max.y - box.min.y;
  }

  // `onHeight` es un setState del padre (DraggableToken lo pasa pelado), así que
  // llamarlo desde el render dispara el warning "Cannot update a component while
  // rendering a different component". Va en un efecto.
  //
  // El setState de React es estable entre renders, así que la dependencia no
  // cambia y esto corre una sola vez por token. El primer frame usa el fallback
  // `1.15 * tokenScale` de DraggableToken y al siguiente ya tiene la altura real:
  // por eso ese fallback existe.
  useEffect(() => {
    if (hitHeightRef.current > 0) {
      onHeight?.(hitHeightRef.current);
      tokenModelHeights.set(id, hitHeightRef.current);
    }
    return () => { tokenModelHeights.delete(id); };
  }, [onHeight, id]);

  // Crear el shell de granito cuando el estado se activa (una sola vez).
  useEffect(() => {
    if (!petrified || shellRef.current || !cloneRef.current) return;
    const shell = cloneRef.current.clone(true);
    shell.scale.setScalar(1.015); // leve volumen de costra sobre la superficie
    shell.userData.isVfx = true; // la costra no cuenta para bounds visuales
    shell.traverse((c) => {
      if (c instanceof THREE.Mesh && c.material instanceof THREE.Material) {
        (c as unknown as { raycast: () => void }).raycast = () => {};
        let g = petrCloneRef.current.get(c.material);
        if (!g) {
          g = petrifyMaterial(c.material);
          petrCloneRef.current.set(c.material, g);
          petrShellMats.current.add(g);
        }
        c.material = g;
      }
    });
    cloneRef.current.parent?.add(shell);
    shellRef.current = shell;
  }, [petrified]);

  if (cloneRef.current) {
    cloneRef.current.traverse((child) => {
      if (child instanceof THREE.Mesh && child.material instanceof THREE.Material) {
        const mat = child.material as THREE.MeshStandardMaterial;
        mat.transparent = invisible;
        mat.opacity = invisible ? 0.25 : 1;
        mat.depthWrite = !invisible;
        if (brightness > 0) {
          mat.emissive = mat.emissive || new THREE.Color(0, 0, 0);
          mat.emissiveIntensity = Math.min(brightness, 0.5);
        }
        if (iceTint) {
          const orig = origMatsRef.current.get(mat);
          if (orig) mat.color.copy(orig.c).lerp(ICE, 0.55);
          mat.emissive.setRGB(0.33, 0.85, 1);
          mat.emissiveIntensity = Math.max(origMatsRef.current.get(mat)?.ei ?? 0, 0.3);
        } else {
          const orig = origMatsRef.current.get(mat);
          if (orig) {
            mat.color.copy(orig.c);
            mat.emissive.copy(orig.e);
            mat.emissiveIntensity = orig.ei;
          }
        }
      }
    });
  }

  // Disolución del petrificado: al quitar el estado, uRevealHeight baja de la
  // cabeza a los pies (~1.3s) sobre el shell de granito → la costra se rompe
  // con borde orgánico y el modelo original queda visible debajo todo el tiempo.
  useFrame((_, dt) => {
    const d = dissolveRef.current;
    if (!d) {
      if (petrifiedPrev.current && !petrified && shellRef.current) {
        const wp = new THREE.Vector3();
        groupRef.current?.getWorldPosition(wp);
        const top = wp.y + hitHeightRef.current * tokenScale;
        dissolveRef.current = { line: top, base: wp.y, top };
        dissolveInfo.current = { reveal: top, base: wp.y };
        petrShellMats.current.forEach((m) => {
          (m.userData.uReveal as { value: number }).value = top;
        });
        setDissolving(true);
      } else if (petrified && dissolveInfo.current.reveal < 1e8) {
        // Re-aplicar petrificado a mitad de disolución: costra completa otra vez.
        petrShellMats.current.forEach((m) => {
          (m.userData.uReveal as { value: number }).value = 1e9;
        });
        dissolveInfo.current.reveal = 1e9;
        dissolveRef.current = null;
        setDissolving(false);
      }
      petrifiedPrev.current = petrified;
      return;
    }
    petrifiedPrev.current = petrified;
    d.line -= (dt * (d.top - d.base)) / 1.3;
    petrShellMats.current.forEach((m) => {
      (m.userData.uReveal as { value: number }).value = d.line;
    });
    dissolveInfo.current.reveal = d.line;
    if (d.line <= d.base) {
      shellRef.current?.parent?.remove(shellRef.current);
      shellRef.current = null;
      petrShellMats.current.forEach((m) => {
        (m.userData.uReveal as { value: number }).value = 1e9;
      });
      dissolveInfo.current.reveal = 1e9;
      dissolveRef.current = null;
      setDissolving(false);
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
      <group
        onPointerDown={handlePointerDown}
        onContextMenu={(e) => onContextMenu?.(e)}
        onPointerOver={(e) => { e.stopPropagation(); document.body.style.cursor = 'grab'; }}
        onPointerOut={() => { document.body.style.cursor = 'auto'; }}
      >
        <group rotation={[0, rotation, 0]} scale={[tokenScale, tokenScale, tokenScale]}>
          <primitive object={cloneRef.current} />
        </group>

        {isSelected && (
          <mesh position={[0, 0.02 * tokenScale, 0]} rotation={[-Math.PI / 2, 0, 0]} userData={{ isVfx: true }}>
            <ringGeometry args={[0.35 * tokenScale, 0.42 * tokenScale, 32]} />
            <meshBasicMaterial color="#60a5fa" />
          </mesh>
        )}

        {/* Proxy de hit: cilindro low-poly invisible (opacity 0). Recibe raycast
            del puntero en vez del GLTF — hover/drag sin tocar la malla pesada. */}
        <mesh position={[0, (hitHeightRef.current * tokenScale) / 2, 0]} userData={{ isVfx: true }}>
          <cylinderGeometry args={[0.38 * tokenScale, 0.38 * tokenScale, Math.max(hitHeightRef.current * tokenScale, 0.15), 16, 1]} />
          <meshBasicMaterial transparent opacity={0} depthWrite={false} />
        </mesh>
      </group>

      {/* Escombros y polvo siguiendo el borde de la disolución del petrificado */}
      {dissolving && (
        <group userData={{ isVfx: true }}>
          <PetrifyDebris scale={tokenScale} radius={0.42 * tokenScale} info={dissolveInfo.current} />
        </group>
      )}

      <group userData={{ isVfx: true }}>
        <Text
          position={[0, -0.2 * tokenScale, 0]}
          fontSize={0.15 * tokenScale}
          color="#ffffff"
          anchorX="center"
          anchorY="middle"
          outlineWidth={0.02 * tokenScale}
          outlineColor="#000000"
        >
          {name}
        </Text>
      </group>
    </group>
  );
});

export default TokenModel;
