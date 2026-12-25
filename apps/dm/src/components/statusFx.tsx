import { useEffect, useMemo, useRef, useState } from 'react';
import { useFrame, useThree, createPortal } from '@react-three/fiber';
import { getVisualTokenBounds, type VisualTokenBounds } from '@/lib/tokenBounds';
import { Billboard } from '@react-three/drei';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';

// ─────────────────────────────────────────────────────────────────────────────
// Efectos persistentes de estado ("marcas físicas") sobre tokens.
// Vive aparte de SceneRenderer: cada status es un componente con su propio
// sistema de partículas/geometría y dispose explícito al desmontar.
// ─────────────────────────────────────────────────────────────────────────────

export interface Particle {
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

export type ParticleSpawn = (p: Particle, t: number, scale: number) => void;
export type ParticleStep = (p: Particle, dt: number, t: number, scale: number) => {
  x: number;
  y: number;
  z: number;
  s: number;
};

export function ParticleField({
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

// ── Texturas procedurales (canvas, cache a nivel módulo — no se disponen) ──

function canvasTexture(size: number, draw: (g: CanvasRenderingContext2D) => void, height?: number): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = height ?? size;
  const g = c.getContext('2d');
  if (!g) return new THREE.Texture();
  draw(g);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

const texCache = new Map<string, THREE.Texture>();
function cachedTex(key: string, make: () => THREE.Texture): THREE.Texture {
  let t = texCache.get(key);
  if (!t) { t = make(); texCache.set(key, t); }
  return t;
}

/** Punto suave radial blanco — partículas genéricas. */
export function softDotTexture(): THREE.Texture {
  return cachedTex('softdot', () => canvasTexture(64, (g) => {
    const grad = g.createRadialGradient(32, 32, 1, 32, 32, 30);
    grad.addColorStop(0, 'rgba(255,255,255,1)');
    grad.addColorStop(0.5, 'rgba(255,255,255,0.5)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, 64, 64);
  }));
}

/** Mancha de humo: radial con ruido irregular. */
function smokeTexture(): THREE.Texture {
  return cachedTex('smoke', () => canvasTexture(128, (g) => {
    const img = g.createImageData(128, 128);
    for (let y = 0; y < 128; y++) {
      for (let x = 0; x < 128; x++) {
        const dx = (x - 64) / 64, dy = (y - 64) / 64;
        const d = Math.sqrt(dx * dx + dy * dy);
        const n = Math.sin(x * 0.35) * Math.cos(y * 0.31) * 0.5 + Math.sin(x * 0.11 + y * 0.17) * 0.5;
        const a = Math.max(0, 1 - d * (1.05 + n * 0.25)) * (0.55 + n * 0.2);
        const i = (y * 128 + x) * 4;
        img.data[i] = img.data[i + 1] = img.data[i + 2] = 255;
        img.data[i + 3] = Math.max(0, Math.min(255, a * 255));
      }
    }
    g.putImageData(img, 0, 0);
  }));
}

/** Sombra/mancha orgánica para decals de suelo (alpha irregular). */
function blobAlphaTexture(): THREE.Texture {
  return cachedTex('blobalpha', () => canvasTexture(128, (g) => {
    const img = g.createImageData(128, 128);
    for (let y = 0; y < 128; y++) {
      for (let x = 0; x < 128; x++) {
        const dx = (x - 64) / 64, dy = (y - 64) / 64;
        const d = Math.sqrt(dx * dx + dy * dy);
        const n = Math.sin(x * 0.5 + 1.7) * Math.cos(y * 0.43 - 0.6) * 0.5
          + Math.sin(x * 0.13 - y * 0.21 + 2.0) * 0.5;
        const edge = 0.78 + n * 0.16;
        const a = d < edge ? Math.min(1, (edge - d) * 6) : 0;
        const i = (y * 128 + x) * 4;
        img.data[i] = img.data[i + 1] = img.data[i + 2] = 255;
        img.data[i + 3] = Math.max(0, Math.min(255, a * 235));
      }
    }
    g.putImageData(img, 0, 0);
  }));
}

/** Parche de escarcha: radial con líneas de cristal. */
function frostPatchTexture(): THREE.Texture {
  return cachedTex('frostpatch', () => canvasTexture(128, (g) => {
    g.clearRect(0, 0, 128, 128);
    const grad = g.createRadialGradient(64, 64, 4, 64, 64, 62);
    grad.addColorStop(0, 'rgba(220,245,255,0.85)');
    grad.addColorStop(0.55, 'rgba(160,215,245,0.45)');
    grad.addColorStop(1, 'rgba(140,200,240,0)');
    g.fillStyle = grad;
    g.beginPath();
    g.arc(64, 64, 62, 0, Math.PI * 2);
    g.fill();
    // fracturas radiales tipo escarcha
    g.strokeStyle = 'rgba(235,250,255,0.7)';
    g.lineWidth = 1.4;
    for (let i = 0; i < 14; i++) {
      const a = (i / 14) * Math.PI * 2 + Math.sin(i * 7.3) * 0.2;
      const len = 26 + ((i * 37) % 30);
      g.beginPath();
      g.moveTo(64 + Math.cos(a) * 8, 64 + Math.sin(a) * 8);
      g.lineTo(64 + Math.cos(a) * len, 64 + Math.sin(a) * len);
      g.stroke();
    }
  }));
}

/** Moho/mancha orgánica oliva para "enfermo". */
function moldTexture(): THREE.Texture {
  return cachedTex('mold', () => canvasTexture(128, (g) => {
    const img = g.createImageData(128, 128);
    for (let y = 0; y < 128; y++) {
      for (let x = 0; x < 128; x++) {
        const dx = (x - 64) / 64, dy = (y - 64) / 64;
        const d = Math.sqrt(dx * dx + dy * dy);
        const n = Math.sin(x * 0.22 + 0.8) * Math.cos(y * 0.19 - 1.1) * 0.6
          + Math.sin(x * 0.07 - y * 0.11 + 3.1) * 0.4;
        const a = Math.max(0, 1 - d * (1.15 + n * 0.3)) * (0.4 + n * 0.25);
        const i = (y * 128 + x) * 4;
        img.data[i] = 96; img.data[i + 1] = 104; img.data[i + 2] = 52;
        img.data[i + 3] = Math.max(0, Math.min(255, a * 200));
      }
    }
    g.putImageData(img, 0, 0);
  }));
}

// ── Llama de fuego (movida desde SceneRenderer; misma animación que FireSpot) ──

function makeFlameTexture(): THREE.Texture {
  return cachedTex('flame', () => canvasTexture(64, (g) => {
    // Silueta de llama (lágrima): base ancha abajo → punta fina arriba.
    // El gradiente va blanco-caliente abajo → naranja → transparente en la punta.
    g.beginPath();
    g.moveTo(32, 62);
    g.bezierCurveTo(6, 50, 12, 22, 30, 8);
    g.bezierCurveTo(34, 4, 40, 6, 42, 12);
    g.bezierCurveTo(58, 22, 60, 48, 32, 62);
    g.closePath();
    const grad = g.createLinearGradient(0, 64, 0, 0);
    grad.addColorStop(0, 'rgba(255,255,255,0.95)');
    grad.addColorStop(0.3, 'rgba(255,226,140,0.85)');
    grad.addColorStop(0.65, 'rgba(255,150,60,0.5)');
    grad.addColorStop(1, 'rgba(255,90,20,0)');
    g.fillStyle = grad;
    g.fill();
    // núcleo incandescente en la base
    const core = g.createRadialGradient(32, 56, 1, 32, 56, 14);
    core.addColorStop(0, 'rgba(255,255,240,0.9)');
    core.addColorStop(1, 'rgba(255,255,240,0)');
    g.fillStyle = core;
    g.fillRect(0, 40, 64, 24);
  }));
}

// `sway` mide cuanto se abre la llama para los lados y `thickness` el ancho del
// punto. Los dos default 1 dejan la llama como estaba (el personaje ardiendo
// los usa asi); el fuego colocable los sube porque con muchos pilares finos y
// chicos la llama se lee como un sacito de chispas y no como fuego.
//
// Cada uno tiene su uniform a proposito: `uScale` arrastra alto, ancho y grosor
// a la vez, asi que con el no se puede ensanchar sin estirar.
export function FireParticles({ scale, sway = 1, thickness = 1, withLight = true }: { scale: number; sway?: number; thickness?: number; withLight?: boolean }) {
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
          float p = fract(uTime * 0.42 + aOffset);
          vP = p;
          // nace pegado a la base y sube: vaivén de viento creciente con la altura
          float h = mix(0.02 * uScale, 1.55 * uScale, p);
          float w1 = sin(uTime * 7.0 + aSeed * 6.28) + sin(uTime * 13.0 + aSeed * 3.7);
          float w2 = cos(uTime * 6.0 + aSeed * 4.2) + sin(uTime * 11.0 + aSeed * 9.3);
          // El alto no se toca: una llama baja es una brasa. Lo que se aprieta
          // es lo lateral, y por eso va aparte de uScale.
          float sway = (0.07 + 0.06 * p) * uScale * uSway;
          // Base ancha que se afina hacia la punta: cada partícula nace en un
          // radio propio y converge al centro — la llama tiene cuerpo, no columna.
          float ba = aSeed * 6.2831;
          float br = (0.09 + 0.13 * fract(aSeed * 7.31)) * uScale * uThickness;
          vec3 posH = vec3(cos(ba) * br * (1.0 - p * 0.75) + w1 * sway, h, sin(ba) * br * (1.0 - p * 0.75) + w2 * sway);
          posH.x += sin(p * 20.0 + aSeed) * 0.03 * uScale * uSway;
          posH.z += cos(p * 17.0 + aSeed) * 0.03 * uScale * uSway;
          vec4 mv = modelViewMatrix * vec4(posH, 1.0);
          gl_Position = projectionMatrix * mv;
          float tw = 0.65 + 0.35 * sin(uTime * 22.0 + aSeed * 9.0);
          vTw = tw;
          float shrink = 1.0 - 0.42 * p; // encoger al subir
          gl_PointSize = clamp(aSize * 0.5 * uThickness * uScale * shrink * tw * uPixelRatio * (170.0 / -mv.z), 0.5, 90.0);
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
  useEffect(() => () => {
    geo.dispose();
    mat.dispose();
  }, [geo, mat]);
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

// ── AmbientPoints: campo de puntos shader-driven (humo, miasma, brasas,
//    esporas, polvo de diamante). Un solo sistema parametrizado cubre la
//    mayoría de los estados; todo el movimiento vive en el vertex shader.
// ──

type AmbientPointsProps = {
  count: number;
  scale: number;               // tokenScale
  /** Radio de nacimiento alrededor del eje del token (unidades × scale). */
  radius: number;
  /** Altura base del nacimiento (unidades × scale). */
  baseY?: number;
  /** Altura del recorrido vertical (unidades × scale). */
  height: number;
  /** +1 sube, -1 cae (escarcha/vaho descendente). */
  dir: 1 | -1;
  /** Ciclos por segundo del loop de vida de cada partícula. */
  rate: number;
  /** Amplitud del vaivén lateral. */
  sway?: number;
  /** Frecuencia del vaivén (0 = quieto). */
  turb?: number;
  /** Velocidad angular de órbita (rad/s); >0 = órbita caótica. */
  orbit?: number;
  /** Escala base del punto (antes de × scale). */
  size: number;
  sizeJitter?: number;
  colors: [number, number, number]; // paradas de la rampa por fase de vida
  opacity?: number;
  additive?: boolean;
  /** Parpadeo (diamond dust, chispas). */
  twinkle?: number;
  map?: 'dot' | 'smoke';
  renderOrder?: number;
};

export function AmbientPoints({
  count,
  scale,
  radius,
  baseY = 0,
  height,
  dir,
  rate,
  sway = 0.1,
  turb = 3,
  orbit = 0,
  size,
  sizeJitter = 0.5,
  colors,
  opacity = 0.8,
  additive = false,
  twinkle = 0,
  map = 'dot',
  renderOrder = 57,
}: AmbientPointsProps) {
  // Desestructurar: `colors` llega como array literal nuevo en cada render y
  // como dependencia de useMemo invalidaría geo+material en cada poll del estado.
  const [cA, cB, cC] = colors;
  const geo = useMemo(() => {
    const g = new THREE.BufferGeometry();
    const off = new Float32Array(count);
    const seed = new Float32Array(count);
    const rad = new Float32Array(count);
    const sz = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      off[i] = Math.random();
      seed[i] = Math.random();
      rad[i] = Math.sqrt(Math.random()); // distribución uniforme en disco
      sz[i] = 1 - sizeJitter / 2 + Math.random() * sizeJitter;
    }
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 3), 3));
    g.setAttribute('aOffset', new THREE.BufferAttribute(off, 1));
    g.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
    g.setAttribute('aRad', new THREE.BufferAttribute(rad, 1));
    g.setAttribute('aSize', new THREE.BufferAttribute(sz, 1));
    return g;
  }, [count, sizeJitter]);
  const mat = useMemo(() => new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    toneMapped: !additive,
    blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    uniforms: {
      uTime: { value: 0 },
      uScale: { value: scale },
      uRadius: { value: radius },
      uBaseY: { value: baseY },
      uHeight: { value: height },
      uDir: { value: dir },
      uRate: { value: rate },
      uSway: { value: sway },
      uTurb: { value: turb },
      uOrbit: { value: orbit },
      uSize: { value: size },
      uOpacity: { value: opacity },
      uTwinkle: { value: twinkle },
      uPixelRatio: { value: window.devicePixelRatio || 1 },
      uMap: { value: map === 'smoke' ? smokeTexture() : softDotTexture() },
      uColorA: { value: new THREE.Color(cA) },
      uColorB: { value: new THREE.Color(cB) },
      uColorC: { value: new THREE.Color(cC) },
    },
    vertexShader: `
      attribute float aOffset;
      attribute float aSeed;
      attribute float aRad;
      attribute float aSize;
      uniform float uTime;
      uniform float uScale;
      uniform float uRadius;
      uniform float uBaseY;
      uniform float uHeight;
      uniform float uDir;
      uniform float uRate;
      uniform float uSway;
      uniform float uTurb;
      uniform float uOrbit;
      uniform float uSize;
      uniform float uPixelRatio;
      varying float vP;
      varying float vSeed;
      void main() {
        float p = fract(uTime * uRate + aOffset);
        vP = p;
        vSeed = aSeed;
        float ang = aSeed * 6.2831 + uTime * 0.12 * (aSeed - 0.5);
        if (uOrbit > 0.0) {
          ang += uTime * uOrbit * (0.6 + 0.8 * aSeed);
        }
        float rr = uRadius * uScale * (0.2 + 0.8 * aRad);
        if (uOrbit > 0.0) rr *= 0.75 + 0.25 * sin(uTime * 2.7 + aSeed * 11.0);
        // vertical: sube o cae según uDir; uBaseY/uHeight ya vienen en unidades
        // de mundo (los callers pasan fracciones de topY). El vaivén crece con p.
        float y = uBaseY + (uDir > 0.0 ? p : 1.0 - p) * uHeight;
        float swayAmp = uSway * uScale * (0.25 + p);
        float w1 = sin(uTime * (2.0 + uTurb * 3.0) + aSeed * 24.0 + p * 9.0);
        float w2 = cos(uTime * (1.7 + uTurb * 2.6) + aSeed * 17.0 + p * 7.0);
        vec3 posH = vec3(
          cos(ang) * rr + w1 * swayAmp,
          y,
          sin(ang) * rr + w2 * swayAmp
        );
        vec4 mv = modelViewMatrix * vec4(posH, 1.0);
        gl_Position = projectionMatrix * mv;
        float env = smoothstep(0.0, 0.12, p) * (1.0 - smoothstep(0.78, 1.0, p));
        gl_PointSize = clamp(aSize * uSize * uScale * env * uPixelRatio * (160.0 / -mv.z), 0.5, 90.0);
      }
    `,
    fragmentShader: `
      uniform sampler2D uMap;
      uniform vec3 uColorA;
      uniform vec3 uColorB;
      uniform vec3 uColorC;
      uniform float uOpacity;
      uniform float uTwinkle;
      varying float vP;
      varying float vSeed;
      void main() {
        vec4 tex = texture2D(uMap, gl_PointCoord);
        float a = tex.a;
        if (a < 0.015) discard;
        vec3 col = mix(uColorA, uColorB, smoothstep(0.0, 0.45, vP));
        col = mix(col, uColorC, smoothstep(0.5, 1.0, vP));
        float tw = 1.0 - uTwinkle * 0.5 + uTwinkle * 0.5 * sin(vSeed * 91.0);
        gl_FragColor = vec4(col * tex.rgb, a * uOpacity * tw);
      }
    `,
  }), [scale, radius, baseY, height, dir, rate, sway, turb, orbit, size, cA, cB, cC, opacity, additive, twinkle, map]);
  useEffect(() => () => {
    geo.dispose();
    mat.dispose();
  }, [geo, mat]);
  useFrame(({ clock }) => {
    mat.uniforms.uTime.value = clock.elapsedTime;
  });
  return <points geometry={geo} material={mat} renderOrder={renderOrder} frustumCulled={false} />;
}

// ── Decal de suelo orgánico (charco/mancha/parche) ──

type GroundDecalProps = {
  /** Radio en unidades de mundo (ya escalado por quien lo usa). */
  radius: number;
  color: string;
  /** Textura de alpha (borde orgánico). */
  alphaMap?: THREE.Texture;
  /** Si se da, tinte multiplicado por la textura (manchas de color). */
  map?: THREE.Texture;
  opacity?: number;
  roughness?: number;
  metalness?: number;
  emissive?: string;
  emissiveIntensity?: number;
  /** Pulso lento de opacidad/emisivo (respiración). */
  pulse?: number;
  y?: number;
};

export function GroundDecal({ radius, color, alphaMap, map, opacity = 0.9, roughness = 0.9, metalness = 0, emissive, emissiveIntensity = 0, pulse = 0, y = 0.02 }: GroundDecalProps) {
  const matRef = useRef<THREE.MeshStandardMaterial>(null);
  useFrame(({ clock }) => {
    const m = matRef.current;
    if (!m || pulse <= 0) return;
    const k = 0.5 + 0.5 * Math.sin(clock.elapsedTime * 1.8);
    m.opacity = opacity * (1 - pulse * 0.5 + pulse * 0.5 * k);
    if (emissiveIntensity > 0) m.emissiveIntensity = emissiveIntensity * (0.6 + 0.4 * k);
  });
  return (
    <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, y, 0]} scale={[radius, radius, 1]} renderOrder={5}>
      <circleGeometry args={[1, 40]} />
      <meshStandardMaterial
        ref={matRef}
        color={color}
        map={map}
        alphaMap={alphaMap}
        transparent
        opacity={opacity}
        roughness={roughness}
        metalness={metalness}
        emissive={emissive}
        emissiveIntensity={emissiveIntensity}
        depthWrite={false}
      />
    </mesh>
  );
}

// ── Gotas de sangre balísticas (CPU, instanced, estiradas por velocidad) ──

type Drop = {
  x: number; y: number; z: number;
  vx: number; vy: number; vz: number;
  age: number; maxLife: number;
  spurt: boolean;
};

function BloodDrips({ scale, topY }: { scale: number; topY: number }) {
  const meshRef = useRef<THREE.InstancedMesh>(null);
  const dummy = useMemo(() => new THREE.Object3D(), []);
  const up = useMemo(() => new THREE.Vector3(0, 1, 0), []);
  const vel = useMemo(() => new THREE.Vector3(), []);
  const N = 26;
  const drops = useRef<Drop[]>([]);
  const nextSpurt = useRef(1.2);
  if (drops.current.length === 0) {
    for (let i = 0; i < N; i++) {
      drops.current.push({
        x: 0, y: -10, z: 0, vx: 0, vy: 0, vz: 0,
        age: Math.random() * 3, maxLife: 1, spurt: false,
      });
    }
  }
  const spawnDrop = (d: Drop, t: number, burst: boolean) => {
    const a = Math.random() * Math.PI * 2;
    const r = (0.06 + Math.random() * 0.22) * scale;
    d.x = Math.cos(a) * r;
    d.z = Math.sin(a) * r;
    d.y = topY * (0.35 + Math.random() * 0.55);
    const out = burst ? 1.6 : 0.8;
    d.vx = Math.cos(a) * (Math.random() - 0.5) * 0.5 * scale * out;
    d.vz = Math.sin(a) * (Math.random() - 0.5) * 0.5 * scale * out;
    d.vy = -(0.4 + Math.random() * 0.9) * scale * out;
    d.age = 0;
    d.maxLife = 0.9 + Math.random() * 0.5;
    d.spurt = burst;
    void t;
  };
  const lastT = useRef(0);
  useFrame(({ clock }) => {
    const t = clock.elapsedTime;
    const dt = Math.min(t - lastT.current, 0.05) || 0.016;
    lastT.current = t;
    const mesh = meshRef.current;
    if (!mesh) return;
    // micro-estallido de gotitas cada ~2.4s (tick de daño)
    if (t >= nextSpurt.current) {
      nextSpurt.current = t + 2.2 + Math.random() * 0.9;
      const k = 5 + Math.floor(Math.random() * 4);
      for (let i = 0; i < k; i++) spawnDrop(drops.current[(Math.random() * N) | 0], t, true);
    }
    const g = -6.5 * scale;
    drops.current.forEach((d, i) => {
      d.age += dt;
      if (d.age >= d.maxLife || d.y <= 0.015) {
        spawnDrop(d, t, false);
      }
      d.vy += g * dt;
      d.x += d.vx * dt;
      d.y += d.vy * dt;
      d.z += d.vz * dt;
      // estirar a lo largo de la velocidad (gota balística)
      vel.set(d.vx, d.vy, d.vz);
      const sp = vel.length();
      dummy.position.set(d.x, Math.max(d.y, 0.012), d.z);
      if (sp > 0.01) {
        dummy.quaternion.setFromUnitVectors(up, vel.normalize());
      } else {
        dummy.quaternion.identity();
      }
      const stretch = 1 + Math.min(2.2, sp * 0.35);
      const fade = d.age > d.maxLife - 0.15 ? Math.max(0, (d.maxLife - d.age) / 0.15) : 1;
      dummy.scale.set(0.016 * scale * fade, 0.03 * scale * stretch * fade, 0.016 * scale * fade);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
    });
    mesh.instanceMatrix.needsUpdate = true;
  });
  return (
    <instancedMesh
      ref={meshRef}
      args={[undefined as unknown as THREE.BufferGeometry, undefined as unknown as THREE.Material, N]}
      frustumCulled={false}
      renderOrder={56}
    >
      <sphereGeometry args={[1, 8, 6]} />
      <meshPhysicalMaterial
        color="#8a0505"
        roughness={0.12}
        metalness={0.05}
        clearcoat={0.6}
        clearcoatRoughness={0.25}
        transparent
        opacity={0.92}
        depthWrite={false}
      />
    </instancedMesh>
  );
}

// ── Burbujas corrosivas (envenenado) ──

function GasBubbles({ scale, topY }: { scale: number; topY: number }) {
  const meshRef = useRef<THREE.InstancedMesh>(null);
  const dummy = useMemo(() => new THREE.Object3D(), []);
  const N = 14;
  const bub = useRef<{ x: number; y: number; z: number; vy: number; life: number; maxLife: number; r: number }[]>([]);
  if (bub.current.length === 0) {
    for (let i = 0; i < N; i++) {
      bub.current.push({ x: 0, y: -1, z: 0, vy: 0, life: Math.random() * 4, maxLife: 2, r: 1 });
    }
  }
  const spawnB = (b: (typeof bub.current)[0]) => {
    const a = Math.random() * Math.PI * 2;
    const r = Math.random() * 0.4 * scale;
    b.x = Math.cos(a) * r;
    b.z = Math.sin(a) * r;
    b.y = 0.02;
    b.vy = (0.25 + Math.random() * 0.4) * scale;
    b.life = 0;
    b.maxLife = 1.2 + Math.random() * 1.4;
    b.r = (0.015 + Math.random() * 0.035) * scale;
  };
  const lastT = useRef(0);
  useFrame(({ clock }) => {
    const t = clock.elapsedTime;
    const dt = Math.min(t - lastT.current, 0.05) || 0.016;
    lastT.current = t;
    const mesh = meshRef.current;
    if (!mesh) return;
    bub.current.forEach((b, i) => {
      b.life += dt;
      if (b.life >= b.maxLife || b.y > topY * 0.8) spawnB(b);
      const wob = Math.sin(t * 6 + i * 2.4) * 0.02 * scale;
      b.y += b.vy * dt;
      b.x += wob * dt;
      const u = b.life / b.maxLife;
      const grow = 1 + u * 0.9;                 // se inflan
      const pop = u > 0.82 ? Math.max(0, (1 - u) / 0.18) : 1; // estallan al final
      dummy.position.set(b.x, b.y, b.z);
      dummy.scale.setScalar(Math.max(b.r * grow * pop, 0.0001));
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
    });
    mesh.instanceMatrix.needsUpdate = true;
  });
  return (
    <instancedMesh
      ref={meshRef}
      args={[undefined as unknown as THREE.BufferGeometry, undefined as unknown as THREE.Material, N]}
      frustumCulled={false}
      renderOrder={56}
    >
      <sphereGeometry args={[1, 8, 6]} />
      <meshPhysicalMaterial
        color="#7ddb3a"
        roughness={0.05}
        metalness={0}
        transparent
        opacity={0.5}
        emissive="#3a7a10"
        emissiveIntensity={0.35}
        depthWrite={false}
      />
    </instancedMesh>
  );
}

// ── Arcos eléctricos procedurales (electrificado) ──

function rand01(seed: number) {
  const x = Math.sin(seed * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
}

/** Polyline con desplazamiento de punto medio entre dos puntos 3D. */
function boltCurve(ax: number, ay: number, az: number, bx: number, by: number, bz: number, seed: number, jag: number): THREE.Vector3[] {
  let pts: THREE.Vector3[] = [new THREE.Vector3(ax, ay, az), new THREE.Vector3(bx, by, bz)];
  for (let it = 0; it < 5; it++) {
    const next: THREE.Vector3[] = [pts[0]];
    const amp = jag * Math.pow(0.55, it);
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i], b = pts[i + 1];
      const mid = a.clone().lerp(b, 0.5);
      const dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z;
      const len = Math.hypot(dx, dy, dz) || 1;
      const r1 = rand01(seed + i * 3 + it * 17);
      const r2 = rand01(seed + i * 7 + it * 31);
      const r3 = rand01(seed + i * 11 + it * 7);
      // offset perpendicular aproximado
      mid.x += (r1 - 0.5) * amp * len * 2;
      mid.y += (r2 - 0.5) * amp * len * 1.2;
      mid.z += (r3 - 0.5) * amp * len * 2;
      next.push(mid, b);
    }
    pts = next;
  }
  return pts;
}

function ArcBolts({ scale, topY }: { scale: number; topY: number }) {
  const groupRef = useRef<THREE.Group>(null);
  const meshesRef = useRef<(THREE.Mesh | null)[]>([]);
  const matCore = useMemo(() => new THREE.MeshBasicMaterial({
    color: '#ffffff', transparent: true, opacity: 0.95,
    blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false,
  }), []);
  const matGlow = useMemo(() => new THREE.MeshBasicMaterial({
    color: '#66ccff', transparent: true, opacity: 0.4,
    blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false,
  }), []);
  useEffect(() => () => { matCore.dispose(); matGlow.dispose(); }, [matCore, matGlow]);
  const N = 4;
  const lastGen = useRef(-1);
  const endsRef = useRef<{ ax: number; ay: number; az: number; bx: number; by: number; bz: number }[]>([]);
  if (endsRef.current.length === 0) {
    for (let i = 0; i < N; i++) {
      const a1 = rand01(i * 13 + 1) * Math.PI * 2;
      const a2 = rand01(i * 29 + 3) * Math.PI * 2;
      const r1 = 0.3 * scale, r2 = 0.3 * scale;
      endsRef.current.push({
        ax: Math.cos(a1) * r1, ay: 0.06 + rand01(i * 7 + 5) * topY * 0.75, az: Math.sin(a1) * r1,
        bx: Math.cos(a2) * r2, by: 0.03 + rand01(i * 11 + 9) * topY * 0.4, bz: Math.sin(a2) * r2,
      });
    }
  }
  useFrame(({ clock }) => {
    const t = clock.elapsedTime;
    const grp = groupRef.current;
    if (!grp) return;
    // mutan cada ~85ms: staccato impredecible
    const gen = Math.floor(t * 12);
    if (gen !== lastGen.current) {
      lastGen.current = gen;
      const seed = (gen * 2654435761) >>> 0;
      meshesRef.current.forEach((m, i) => {
        if (!m) return;
        const e = endsRef.current[i % endsRef.current.length];
        const jitter = 0.35 + rand01(seed + i) * 0.3;
        const pts = boltCurve(e.ax, e.ay, e.az, e.bx, e.by, e.bz, seed + i * 977, jitter);
        // a veces un arco baja al suelo
        if (rand01(seed + i * 3) > 0.6) pts[pts.length - 1].y = 0.02;
        const curve = new THREE.CatmullRomCurve3(pts);
        const old = m.geometry;
        m.geometry = new THREE.TubeGeometry(curve, 28, 0.014 * scale, 5, false);
        old.dispose();
      });
    }
    // strobe: la mayoría de los arcos tenues, fogonazos breves
    meshesRef.current.forEach((m, i) => {
      if (!m) return;
      const flick = rand01(Math.floor(t * 30) * 31 + i * 17);
      const on = flick > 0.22;
      const s = on ? 1 : 0.25;
      m.scale.set(s, s, s);
    });
    // luz estroboscópica irregular
    const li = grp.children.find((c) => c instanceof THREE.PointLight) as THREE.PointLight | undefined;
    if (li) {
      const flash = rand01(Math.floor(t * 24) * 57);
      li.intensity = flash > 0.86 ? 6 + flash * 5 : 0.5 + flash * 0.8;
    }
  });
  return (
    <group ref={groupRef}>
      {Array.from({ length: N }, (_, i) => (
        <mesh
          key={i}
          ref={(el) => { meshesRef.current[i] = el; }}
          frustumCulled={false}
          renderOrder={57}
        >
          <tubeGeometry args={[new THREE.CatmullRomCurve3([new THREE.Vector3(0, 0, 0), new THREE.Vector3(0.001, 0.001, 0.001)]), 4, 0.014, 4, false]} />
          <primitive object={i % 2 === 0 ? matGlow : matCore} attach="material" />
        </mesh>
      ))}
      <pointLight color="#bfe4ff" position={[0, topY * 0.5, 0]} distance={3.5} decay={2} intensity={0.8} />
    </group>
  );
}

// ── Cristales de hielo (helado) ──

function IceCluster({ scale, topY }: { scale: number; topY: number }) {
  const meshRef = useRef<THREE.InstancedMesh>(null);
  const dummy = useMemo(() => new THREE.Object3D(), []);
  const N = 12;
  const shards = useMemo(() => Array.from({ length: N }, (_, i) => {
    const a = (i / N) * Math.PI * 2 + rand01(i * 3) * 0.8;
    const r = (0.3 + rand01(i * 7) * 0.35) * scale;
    return {
      x: Math.cos(a) * r, z: Math.sin(a) * r,
      h: (0.18 + rand01(i * 11) * 0.5) * topY,
      tilt: (rand01(i * 5) - 0.5) * 0.9,
      spin: (rand01(i * 13) - 0.5) * 0.4,
      w: (0.05 + rand01(i * 17) * 0.05) * scale,
    };
  }), [scale, topY]);
  useFrame(({ clock }) => {
    const mesh = meshRef.current;
    if (!mesh) return;
    const t = clock.elapsedTime;
    shards.forEach((sh, i) => {
      dummy.position.set(sh.x, sh.h * 0.4, sh.z);
      dummy.rotation.set(sh.tilt + Math.sin(t * 0.7 + i) * 0.03, sh.spin * t * 0.15, sh.tilt * 0.6);
      dummy.scale.set(sh.w, sh.h, sh.w);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
    });
    mesh.instanceMatrix.needsUpdate = true;
  });
  return (
    <instancedMesh
      ref={meshRef}
      args={[undefined as unknown as THREE.BufferGeometry, undefined as unknown as THREE.Material, N]}
      frustumCulled={false}
      renderOrder={55}
    >
      <octahedronGeometry args={[1, 0]} />
      <meshPhysicalMaterial
        color="#bfe8ff"
        roughness={0.08}
        metalness={0.1}
        transparent
        opacity={0.62}
        emissive="#7ec8f0"
        emissiveIntensity={0.12}
        flatShading
        depthWrite={false}
      />
    </instancedMesh>
  );
}

// ── Bounds del token para efectos que abrazan la superficie ──

export type TokenBounds = {
  isModel: boolean;
  /** Radio del cilindro/ esfera en XZ (unidades mundo). */
  radius: number;
  /** Altura del centro del cuerpo. */
  centerY: number;
  /** Altura de la cabeza / polo superior. */
  headY: number;
  /** Altura total del token. */
  topY: number;
};

// ── Los estados físicos ──

/** Ardiendo: llama volumétrica alrededor del token + humo + brasas + scorch. */
export function BurningFx({ scale, topY }: { scale: number; topY: number }) {
  const flameScale = scale * 0.85;
  return (
    <group>
      {/* núcleo de fuego: 4 pilares en la base + 2 en el torso */}
      {[0, 1, 2, 3].map((i) => {
        const a = (i / 4) * Math.PI * 2 + 0.4;
        return (
          <group key={i} position={[Math.cos(a) * 0.24 * scale, 0, Math.sin(a) * 0.24 * scale]}>
            <FireParticles scale={flameScale} sway={1.15} thickness={1.25} withLight={false} />
          </group>
        );
      })}
      {[0, 1].map((i) => {
        const a = i * Math.PI + 1.1;
        return (
          <group key={`t${i}`} position={[Math.cos(a) * 0.16 * scale, topY * 0.42, Math.sin(a) * 0.16 * scale]}>
            <FireParticles scale={flameScale * 0.55} sway={0.9} thickness={1.1} withLight={false} />
          </group>
        );
      })}
      {/* humo gris oscuro que se levanta de las llamas */}
      <AmbientPoints
        count={26}
        scale={scale}
        radius={0.3}
        baseY={topY * 0.55}
        height={topY * 1.35}
        dir={1}
        rate={0.1}
        sway={0.22}
        turb={2.2}
        size={0.55}
        sizeJitter={0.8}
        colors={[0x141414, 0x2e2e2e, 0x0a0a0a]}
        opacity={0.34}
        map="smoke"
      />
      {/* brasas incandescentes */}
      <AmbientPoints
        count={32}
        scale={scale}
        radius={0.3}
        baseY={0.05}
        height={topY * 1.15}
        dir={1}
        rate={0.16}
        sway={0.16}
        turb={4}
        size={0.05}
        colors={[0xffd27a, 0xff7a26, 0xff3d00]}
        opacity={0.95}
        additive
        twinkle={0.5}
      />
      {/* ceniza oscura en el suelo */}
      <GroundDecal radius={0.85 * scale} color="#120c08" alphaMap={blobAlphaTexture()} opacity={0.55} roughness={1} y={0.025} />
    </group>
  );
}

/** Sangrando: gotas balísticas + charco que crece + micro-estallidos. */
export function BleedingFx({ scale, topY }: { scale: number; topY: number }) {
  return (
    <group>
      <BloodDrips scale={scale} topY={topY} />
      {/* tinte rojo sutil sobre el torso */}
      <AmbientPoints
        count={8}
        scale={scale}
        radius={0.2}
        baseY={topY * 0.3}
        height={topY * 0.5}
        dir={1}
        rate={0.3}
        sway={0.06}
        size={0.07}
        colors={[0x8a0505, 0x5a0303, 0x3d0202]}
        opacity={0.5}
      />
      {/* charco de sangre fresca que se expande y queda húmedo */}
      <BloodPool scale={scale} />
    </group>
  );
}

/** Charco de sangre: decal oscuro con crecimiento lento y brillo húmedo. */
function BloodPool({ scale }: { scale: number }) {
  const meshRef = useRef<THREE.Mesh>(null);
  const matRef = useRef<THREE.MeshStandardMaterial>(null);
  const grow = useRef(0.15);
  useFrame((_, dt) => {
    if (grow.current < 1) grow.current = Math.min(1, grow.current + dt / 9);
    const r = (0.35 + grow.current * 0.75) * scale * (1 + Math.sin(grow.current * 20) * 0.02);
    if (meshRef.current) meshRef.current.scale.set(r, 1, r);
    if (matRef.current) {
      // se oscurece levemente al "secarse" con el tiempo
      const k = 0.5 + 0.5 * Math.sin(grow.current * Math.PI);
      matRef.current.roughness = 0.12 + (1 - k) * 0.25;
    }
  });
  return (
    <mesh ref={meshRef} rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.02, 0]} scale={[1, 1, 1]} renderOrder={5}>
      <circleGeometry args={[1, 36]} />
      <meshStandardMaterial
        ref={matRef}
        color="#6d0404"
        alphaMap={blobAlphaTexture()}
        transparent
        opacity={0.88}
        roughness={0.14}
        metalness={0.05}
        depthWrite={false}
      />
    </mesh>
  );
}

/** Envenenado: miasma ácida pegada al suelo + burbujas + pool corrosivo. */
export function PoisonedFx({ scale, topY }: { scale: number; topY: number }) {
  return (
    <group>
      {/* capa densa y oscura pegada a la base (verde pantano) */}
      <AmbientPoints
        count={24}
        scale={scale}
        radius={0.5}
        baseY={0.02}
        height={topY * 0.5}
        dir={1}
        rate={0.07}
        sway={0.3}
        turb={1.6}
        size={0.6}
        sizeJitter={0.7}
        colors={[0x0d2b0d, 0x1d4d12, 0x0a1f08]}
        opacity={0.4}
        map="smoke"
      />
      {/* vapor lima ácido que asciende en espiral, más translúcido */}
      <AmbientPoints
        count={18}
        scale={scale}
        radius={0.35}
        baseY={topY * 0.25}
        height={topY * 0.75}
        dir={1}
        rate={0.12}
        sway={0.2}
        turb={3}
        orbit={0.5}
        size={0.22}
        colors={[0x9fe83a, 0x54d018, 0xd8ff70]}
        opacity={0.5}
        additive
        twinkle={0.3}
      />
      <GasBubbles scale={scale} topY={topY} />
      {/* charco corrosivo con pulso verde */}
      <GroundDecal
        radius={0.7 * scale}
        color="#123a06"
        alphaMap={blobAlphaTexture()}
        opacity={0.75}
        roughness={0.25}
        emissive="#4d9a12"
        emissiveIntensity={0.5}
        pulse={0.5}
        y={0.025}
      />
      {/* luz verde tenue de corto alcance */}
      <pointLight color="#5fd420" position={[0, 0.3 * scale, 0]} distance={2.2} decay={2} intensity={0.9} />
    </group>
  );
}

/** Electrificado: arcos 3D que mutan + chispas + luz estroboscópica. */
export function ShockedFx({ scale, topY }: { scale: number; topY: number }) {
  return (
    <group>
      <ArcBolts scale={scale} topY={topY} />
      {/* chispas balísticas que caen con gravedad */}
      <AmbientPoints
        count={30}
        scale={scale}
        radius={0.35}
        baseY={topY * 0.75}
        height={topY}
        dir={-1}
        rate={0.5}
        sway={0.12}
        turb={5}
        size={0.045}
        colors={[0xffffff, 0xbfe8ff, 0x66ddff]}
        opacity={0.95}
        additive
        twinkle={0.6}
      />
    </group>
  );
}

/** Helado: cristales + escarcha en el suelo + vaho descendente + diamond dust. */
export function FrozenFx({ scale, topY }: { scale: number; topY: number }) {
  return (
    <group>
      <IceCluster scale={scale} topY={topY} />
      {/* escarcha que se expande desde la base */}
      <GroundDecal
        radius={0.8 * scale}
        color="#cfeaff"
        map={frostPatchTexture()}
        opacity={0.85}
        roughness={0.35}
        metalness={0.1}
        emissive="#9fd4f5"
        emissiveIntensity={0.15}
        y={0.03}
      />
      {/* motas de escarcha que caen lento (condensación fría) */}
      <AmbientPoints
        count={22}
        scale={scale}
        radius={0.45}
        baseY={topY}
        height={topY}
        dir={-1}
        rate={0.1}
        sway={0.18}
        turb={1.4}
        size={0.07}
        colors={[0xeaf7ff, 0xbfe4ff, 0x9fd0f0]}
        opacity={0.7}
        twinkle={0.4}
      />
      {/* diamond dust: puntos diminutos que titilan alrededor del token */}
      <AmbientPoints
        count={26}
        scale={scale}
        radius={0.55}
        baseY={topY * 0.3}
        height={topY * 0.7}
        dir={1}
        rate={0.06}
        sway={0.1}
        orbit={0.25}
        size={0.028}
        colors={[0xffffff, 0xd8f2ff, 0xaee0ff]}
        opacity={0.9}
        additive
        twinkle={0.9}
      />
    </group>
  );
}

/** Enfermo: miasma pútrida opaca + esporas en órbita caótica + moho en suelo. */
export function SickFx({ scale, topY }: { scale: number; topY: number }) {
  const s = scale;
  return (
    <group>
      {/* nubes bajas pesadas, apenas se despegan del suelo */}
      <AmbientPoints
        count={28}
        scale={s}
        radius={0.55}
        baseY={0.02}
        height={topY * 0.45}
        dir={1}
        rate={0.06}
        sway={0.34}
        turb={1.1}
        size={0.5}
        sizeJitter={0.8}
        colors={[0x3a3d24, 0x55593a, 0x22251a]}
        opacity={0.42}
        map="smoke"
      />
      {/* enjambre de esporas/insectos diminutos en órbita errática */}
      <AmbientPoints
        count={34}
        scale={s}
        radius={0.42}
        baseY={topY * 0.3}
        height={topY * 0.6}
        dir={1}
        rate={0.4}
        sway={0.05}
        turb={6}
        orbit={1.4}
        size={0.03}
        colors={[0x1c1a12, 0x4a4426, 0x6b5d33]}
        opacity={0.85}
        twinkle={0.7}
      />
      {/* anillo de moho que palpite como respiración pesada */}
      <GroundDecal
        radius={0.75 * s}
        color="#4a5018"
        map={moldTexture()}
        opacity={0.5}
        roughness={1}
        pulse={0.45}
        y={0.025}
      />
    </group>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Estados de control: aturdido, derribado, restringido, petrificado.
// Todos reciben `bounds` (TokenBounds) para ajustar la marca a la superficie
// real del token: esfera 2D (billboard radio 0.4·scale) vs modelo 3D.
// ─────────────────────────────────────────────────────────────────────────────

/** Textura de cráter: suelo oscuro removido + grietas radiales claras. */
function craterTexture(): THREE.Texture {
  return cachedTex('crater', () => canvasTexture(128, (g) => {
    g.fillStyle = '#241d2e';
    g.fillRect(0, 0, 128, 128);
    // hoyo central más oscuro
    const grad = g.createRadialGradient(64, 64, 4, 64, 64, 60);
    grad.addColorStop(0, 'rgba(10,8,14,0.95)');
    grad.addColorStop(0.6, 'rgba(30,24,40,0.6)');
    grad.addColorStop(1, 'rgba(36,29,46,0)');
    g.fillStyle = grad;
    g.beginPath();
    g.arc(64, 64, 62, 0, Math.PI * 2);
    g.fill();
    // grietas radiales claras (tierra removida)
    g.strokeStyle = 'rgba(150,130,160,0.8)';
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2 + Math.sin(i * 5.1) * 0.3;
      const len = 24 + ((i * 41) % 34);
      g.lineWidth = 1 + (i % 3) * 0.7;
      g.beginPath();
      g.moveTo(64 + Math.cos(a) * 6, 64 + Math.sin(a) * 6);
      let x = 64 + Math.cos(a) * 6, y = 64 + Math.sin(a) * 6;
      for (let k = 0; k < 4; k++) {
        const aa = a + Math.sin(i * 3.7 + k * 2.1) * 0.35;
        x += Math.cos(aa) * len * 0.28;
        y += Math.sin(aa) * len * 0.28;
        g.lineTo(x, y);
      }
      g.stroke();
    }
  }));
}

/** Textura de eslabón de cadena: acero pulido con vetas verticales y desgaste. */
function chainLinkTexture(): THREE.Texture {
  return cachedTex('chainlink', () => canvasTexture(64, (g) => {
    // base acero gris azulado
    const grad = g.createLinearGradient(0, 0, 64, 64);
    grad.addColorStop(0, '#7d8592');
    grad.addColorStop(0.5, '#9aa2ae');
    grad.addColorStop(1, '#6e7683');
    g.fillStyle = grad;
    g.fillRect(0, 0, 64, 64);
    // vetas verticales de pulido
    for (let i = 0; i < 60; i++) {
      const x = (i * 17) % 64;
      const w = 1 + (i % 3);
      const l = 30 + ((i * 29) % 34);
      const y0 = (i * 11) % 64;
      g.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.10)' : 'rgba(30,35,45,0.12)';
      g.fillRect(x, y0, w, l);
    }
    // brillos de borde (desgaste)
    g.fillStyle = 'rgba(230,238,250,0.28)';
    g.fillRect(0, 0, 2, 64);
    g.fillRect(62, 0, 2, 64);
    g.fillStyle = 'rgba(20,24,32,0.25)';
    g.fillRect(30, 0, 3, 64);
    g.fillRect(50, 0, 2, 64);
  }));
}

/** Granito procedural: base gris + motas + vetas para map/bump del petrificado. */
export function graniteTextures(): { map: THREE.Texture; bump: THREE.Texture } {
  const t = cachedTex('granite', () => {
    const tex = canvasTexture(128, (g) => {
      g.fillStyle = '#8d9096';
      g.fillRect(0, 0, 128, 128);
      // motas de feldespato/cuarzo
      for (let i = 0; i < 900; i++) {
        const v = 110 + ((i * 73) % 90);
        g.fillStyle = `rgba(${v},${v},${v + 6},${0.25 + (i % 5) * 0.08})`;
        g.fillRect((i * 37) % 128, (i * 53) % 128, 1 + (i % 3), 1 + (i % 2));
      }
      // vetas oscuras
      g.strokeStyle = 'rgba(70,72,80,0.5)';
      for (let i = 0; i < 10; i++) {
        g.lineWidth = 0.8 + (i % 3) * 0.5;
        g.beginPath();
        const y0 = (i * 31) % 128;
        g.moveTo(0, y0);
        for (let x = 0; x <= 128; x += 16) g.lineTo(x, y0 + Math.sin(x * 0.2 + i * 2.4) * 6);
        g.stroke();
      }
    });
    return tex;
  });
  return { map: t, bump: t };
}

/** Derribado: cráter con grietas + polvo + escombros que rebotan y reposan. */
export function ProneFx({ scale, bounds }: { scale: number; bounds: TokenBounds }) {
  const debrisRef = useRef<THREE.InstancedMesh>(null);
  const dummy = useMemo(() => new THREE.Object3D(), []);
  const N = 10;
  const debris = useMemo(() => Array.from({ length: N }, (_, i) => {
    const a = (i / N) * Math.PI * 2 + rand01(i * 7) * 0.9;
    const r = bounds.radius * (1.05 + rand01(i * 11) * 0.5);
    return {
      x: Math.cos(a) * r, z: Math.sin(a) * r,
      h: (0.25 + rand01(i * 13) * 0.45) * scale,
      delay: rand01(i * 17) * 0.5,
      s: (0.035 + rand01(i * 19) * 0.045) * scale,
      rot: rand01(i * 23) * Math.PI * 2,
    };
  }), [bounds.radius, scale]);
  const started = useRef(0);
  const lastT = useRef(-1);
  useFrame(({ clock }) => {
    if (started.current === 0) started.current = clock.elapsedTime;
    const t = clock.elapsedTime - started.current;
    const mesh = debrisRef.current;
    if (!mesh) return;
    if (t > 1.9) {
      if (lastT.current >= 0) return; // ya reposaron: no tocar matrices
      lastT.current = t;
    }
    debris.forEach((d, i) => {
      const u = Math.min(1, Math.max(0, (t - d.delay) / 1.1));
      // arco: sale del centro del cráter, salta y queda en su posición
      const k = 1 - u;
      const ease = 1 - k * k * k;
      const cx = Math.cos(d.rot) * bounds.radius * 0.4 * k;
      const cz = Math.sin(d.rot) * bounds.radius * 0.4 * k;
      dummy.position.set(d.x - cx * (1 - ease), d.h * 4 * u * (1 - u) + 0.02, d.z - cz * (1 - ease));
      dummy.rotation.set(d.rot * u, d.rot * 2 * u, 0);
      dummy.scale.setScalar(Math.max(d.s * (0.4 + 0.6 * Math.min(1, u * 3)), 0.0001));
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
    });
    mesh.instanceMatrix.needsUpdate = true;
  });
  return (
    <group>
      {/* cráter: textura de tierra removida con grietas + mancha oscura */}
      <GroundDecal radius={bounds.radius * 1.9} color="#efeaff" map={craterTexture()} opacity={0.85} roughness={0.95} y={0.02} />
      <GroundDecal radius={bounds.radius * 1.4} color="#1c1626" alphaMap={blobAlphaTexture()} opacity={0.7} roughness={1} y={0.015} />
      {/* polvo que se asienta */}
      <ParticleField
        count={24}
        color="#8a7f96"
        size={0.055}
        scale={scale}
        spawn={(p, _t, s) => {
          const a = Math.random() * Math.PI * 2;
          const r = Math.sqrt(Math.random()) * bounds.radius * 1.8;
          p.x = Math.cos(a) * r;
          p.z = Math.sin(a) * r;
          p.y = 0.05 + Math.random() * 0.5 * s;
          p.vx = Math.cos(a) * 0.15 * s;
          p.vz = Math.sin(a) * 0.15 * s;
          p.vy = -(0.15 + Math.random() * 0.25) * s;
          p.maxLife = 1 + Math.random() * 0.8;
          p.sizeMul = 0.7 + Math.random() * 0.8;
        }}
        step={(p, dt, _t, _s) => {
          p.x += p.vx * dt;
          p.y += p.vy * dt;
          p.z += p.vz * dt;
          const a = Math.min(p.age / p.maxLife, 1);
          return { x: p.x, y: Math.max(p.y, 0.02), z: p.z, s: Math.sin(Math.PI * a) * 0.8 };
        }}
      />
      {/* escombros: saltan una vez y quedan reposando */}
      <instancedMesh
        ref={debrisRef}
        args={[undefined as unknown as THREE.BufferGeometry, undefined as unknown as THREE.Material, N]}
        frustumCulled={false}
        renderOrder={55}
      >
        <dodecahedronGeometry args={[1, 0]} />
        <meshStandardMaterial color="#5a4f63" roughness={0.9} metalness={0.05} flatShading />
      </instancedMesh>
    </group>
  );
}

/** Restringido: cadenas metálicas reales abrazando la superficie del token. */
export function RestrainedFx({ scale, bounds }: { scale: number; bounds: TokenBounds }) {
  const meshRef = useRef<THREE.InstancedMesh>(null);
  const dummy = useMemo(() => new THREE.Object3D(), []);
  const X = useMemo(() => new THREE.Vector3(1, 0, 0), []);
  const qBasis = useMemo(() => new THREE.Quaternion(), []);
  const qRoll = useMemo(() => new THREE.Quaternion(), []);
  const m4 = useMemo(() => new THREE.Matrix4(), []);
  const up = useMemo(() => new THREE.Vector3(0, 1, 0), []);

  // ── Curvas envolventes según el tipo de token ──
  const curves = useMemo(() => {
    const out: THREE.CatmullRomCurve3[] = [];
    const R = bounds.radius;
    if (bounds.isModel) {
      // modelo 3D: anclas en el suelo a 1.35R, suben y dan 1.5 vueltas al torso
      for (let c = 0; c < 3; c++) {
        const a0 = (c / 3) * Math.PI * 2 + 0.6;
        const pts: THREE.Vector3[] = [];
        const anchorR = R * 1.35;
        pts.push(new THREE.Vector3(Math.cos(a0) * anchorR, 0.02, Math.sin(a0) * anchorR));
        pts.push(new THREE.Vector3(Math.cos(a0) * R * 1.5, bounds.topY * 0.3, Math.sin(a0) * R * 1.5));
        const turns = 1.5;
        const wrapR = R * 1.08;
        for (let i = 0; i <= 8; i++) {
          const t = i / 8;
          const y = bounds.topY * (0.22 + t * 0.55);
          const a = a0 + t * turns * Math.PI * 2;
          pts.push(new THREE.Vector3(Math.cos(a) * wrapR, y, Math.sin(a) * wrapR));
        }
        pts.push(new THREE.Vector3(Math.cos(a0 + turns * Math.PI * 2) * R * 1.3, bounds.topY * 0.9, Math.sin(a0 + turns * Math.PI * 2) * R * 1.3));
        out.push(new THREE.CatmullRomCurve3(pts));
      }
    } else {
      // esfera/orbe: envoltura exacta r(y) = sqrt(R²-(y-yc)²)·1.02
      const yc = bounds.centerY;
      const wrap = (phase: number, y0f: number, y1f: number, turns: number) => {
        const pts: THREE.Vector3[] = [];
        for (let i = 0; i <= 20; i++) {
          const t = i / 20;
          const y = yc + (y0f + (y1f - y0f) * t) * R;
          const dy = Math.max(-R * 0.98, Math.min(R * 0.98, y - yc));
          const rr = Math.sqrt(Math.max(0.001, R * R - dy * dy)) * 1.02;
          const a = phase + t * turns * Math.PI * 2;
          pts.push(new THREE.Vector3(Math.cos(a) * rr, y, Math.sin(a) * rr));
        }
        out.push(new THREE.CatmullRomCurve3(pts));
      };
      wrap(0, -0.85, 0.9, 2.1);
      wrap(Math.PI, -0.75, 0.75, 1.7);
      // cinturón horizontal a la altura del pecho
      const belt: THREE.Vector3[] = [];
      for (let i = 0; i <= 24; i++) {
        const a = (i / 24) * Math.PI * 2;
        const y = yc + R * 0.15;
        const dy = y - yc;
        const rr = Math.sqrt(Math.max(0.001, R * R - dy * dy)) * 1.02;
        belt.push(new THREE.Vector3(Math.cos(a) * rr, y, Math.sin(a) * rr));
      }
      out.push(new THREE.CatmullRomCurve3(belt, true));
    }
    return out;
  }, [bounds.isModel, bounds.radius, bounds.centerY, bounds.topY]);

  // ── Eslabones instanciados a lo largo de las curvas ──
  // Densidad por longitud de curva: los eslabones se solapan ~20% como cadena real.
  const linkCounts = useMemo(
    () => curves.map((c) => Math.max(12, Math.min(36, Math.round(c.getLength() / (0.1 * scale))))),
    [curves, scale],
  );
  const total = linkCounts.reduce((a, b) => a + b, 0);
  const links = useMemo(() => {
    const arr: { pos: THREE.Vector3; quat: THREE.Quaternion; delay: number; radial: THREE.Vector3 }[] = [];
    let idx = 0;
    curves.forEach((curve, ci) => {
      const n = linkCounts[ci];
      for (let i = 0; i < n; i++) {
        const t = (i + 0.5) / n;
        const p = curve.getPoint(t);
        const tan = curve.getTangent(t).normalize();
        const ref = Math.abs(tan.y) > 0.92 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
        const zAxis = new THREE.Vector3().crossVectors(tan, ref).normalize();
        const yAxis = new THREE.Vector3().crossVectors(zAxis, tan).normalize();
        m4.makeBasis(tan.clone(), yAxis, zAxis);
        qBasis.setFromRotationMatrix(m4);
        qRoll.setFromAxisAngle(X, (idx % 2) * Math.PI / 2);
        const quat = qBasis.clone().multiply(qRoll);
        const radial = p.clone();
        radial.y = 0;
        if (radial.lengthSq() < 0.0001) radial.set(1, 0, 0);
        radial.normalize();
        arr.push({ pos: p, quat, delay: idx * 0.018, radial });
        idx++;
      }
    });
    return arr;
  }, [curves, linkCounts, X, m4, qBasis, qRoll]);

  // Envmap procedural: sin él, metalness alta se renderiza casi negra y los
  // eslabones no se leen como acero. RoomEnvironment es barato y se genera una vez.
  const gl = useThree((s) => s.gl);
  const envTex = useMemo(() => {
    const pmrem = new THREE.PMREMGenerator(gl);
    const tex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();
    return tex;
  }, [gl]);
  useEffect(() => () => envTex.dispose(), [envTex]);

  const linkGeo = useMemo(() => new THREE.TorusGeometry(0.04 * scale, 0.012 * scale, 6, 14), [scale]);
  const linkMat = useMemo(() => {
    const lt = chainLinkTexture();
    return new THREE.MeshStandardMaterial({
      color: '#c8ced8', metalness: 0.9, roughness: 0.55,
      map: lt,
      roughnessMap: lt,
      emissive: '#1a5a80', emissiveIntensity: 0.4,
      envMap: envTex, envMapIntensity: 0.9,
    });
  }, [envTex]);
  useEffect(() => () => { linkGeo.dispose(); linkMat.dispose(); }, [linkGeo, linkMat]);

  const t0 = useRef(-1);
  const cinched = useRef(false);
  useEffect(() => { cinched.current = false; }, [links]);
  const easeOut = (x: number) => 1 - Math.pow(1 - x, 3);
  useFrame(({ clock }) => {
    if (t0.current < 0) t0.current = clock.elapsedTime;
    const t = clock.elapsedTime - t0.current;
    const mesh = meshRef.current;
    if (!mesh) return;
    if (!cinched.current) {
      let allDone = true;
      links.forEach((l, i) => {
        const u = Math.min(1, Math.max(0, (t - l.delay) / 0.45));
        if (u < 1) allDone = false;
        const e = easeOut(u);
        const vib = u < 1 ? Math.sin(t * 40 + i) * 0.008 * (1 - u) : 0;
        dummy.position.copy(l.pos)
          .addScaledVector(l.radial, (1 - e) * 0.4 * scale)
          .addScaledVector(up, vib);
        dummy.quaternion.copy(l.quat);
        dummy.scale.set(1.7, 1, 1); // eslabón alargado (el roll alternado ya está en l.quat)
        dummy.scale.multiplyScalar(Math.max(0.001, e));
        dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix);
      });
      mesh.instanceMatrix.needsUpdate = true;
      if (allDone) cinched.current = true;
    }
  });

  // grilletes en los puntos donde la cadena toca el piso (solo modelo 3D)
  const anchors = useMemo(() => {
    if (!bounds.isModel) return [];
    const R = bounds.radius * 1.35;
    return [0, 1, 2].map((c) => {
      const a = (c / 3) * Math.PI * 2 + 0.6;
      return new THREE.Vector3(Math.cos(a) * R, 0.02, Math.sin(a) * R);
    });
  }, [bounds.isModel, bounds.radius]);

  return (
    <group>
      <instancedMesh
        ref={meshRef}
        args={[undefined as unknown as THREE.BufferGeometry, undefined as unknown as THREE.Material, total]}
        frustumCulled={false}
        renderOrder={56}
      >
        <primitive object={linkGeo} attach="geometry" />
        <primitive object={linkMat} attach="material" />
      </instancedMesh>
      {anchors.map((p, i) => (
        <group key={i} position={[p.x, p.y, p.z]}>
          <mesh position={[0, 0.05 * scale, 0]} rotation={[0.3, i * 2.1, 0.2]}>
            <coneGeometry args={[0.03 * scale, 0.12 * scale, 6]} />
            <meshStandardMaterial color="#2c313c" metalness={0.85} roughness={0.4} />
          </mesh>
          <GroundDecal radius={0.14 * scale} color="#bfeaff" opacity={0.3} roughness={0.4} emissive="#66d9ff" emissiveIntensity={0.8} pulse={0.5} y={0.03} />
        </group>
      ))}
    </group>
  );
}

/** Petrificado: costra de roca en la base + polvo mineral descendente. */
export function PetrifiedFx({ scale, bounds }: { scale: number; bounds: TokenBounds }) {
  const chunksRef = useRef<THREE.InstancedMesh>(null);
  const dummy = useMemo(() => new THREE.Object3D(), []);
  const N = 9;
  const chunks = useMemo(() => Array.from({ length: N }, (_, i) => {
    const a = (i / N) * Math.PI * 2 + rand01(i * 5) * 0.8;
    const r = bounds.radius * (0.55 + rand01(i * 9) * 0.75);
    return {
      x: Math.cos(a) * r, z: Math.sin(a) * r,
      s: (0.05 + rand01(i * 15) * 0.09) * scale,
      h: 0.4 + rand01(i * 21) * 0.6,
      rot: rand01(i * 27) * Math.PI * 2,
    };
  }), [bounds.radius, scale]);
  const t0 = useRef(-1);
  useFrame(({ clock }) => {
    if (t0.current < 0) t0.current = clock.elapsedTime;
    const u = Math.min(1, (clock.elapsedTime - t0.current) / 1.3);
    const mesh = chunksRef.current;
    if (!mesh || u >= 1) return;
    const e = 1 - Math.pow(1 - u, 3);
    chunks.forEach((c, i) => {
      dummy.position.set(c.x, c.s * c.h * 0.5 * e, c.z);
      dummy.rotation.set(c.rot * e, c.rot * 2 * e, 0);
      dummy.scale.set(c.s * (0.5 + 0.5 * e), c.s * c.h * e, c.s * (0.5 + 0.5 * e));
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
    });
    mesh.instanceMatrix.needsUpdate = true;
  });
  return (
    <group>
      {/* fragmentos de roca soldando el token al suelo */}
      <instancedMesh
        ref={chunksRef}
        args={[undefined as unknown as THREE.BufferGeometry, undefined as unknown as THREE.Material, N]}
        frustumCulled={false}
        renderOrder={55}
      >
        <dodecahedronGeometry args={[1, 0]} />
        <meshStandardMaterial color="#6e7278" roughness={0.9} metalness={0.05} flatShading />
      </instancedMesh>
      {/* polvo mineral fino cayendo desde los bordes */}
      <AmbientPoints
        count={14}
        scale={scale}
        radius={0.5}
        baseY={bounds.topY * 0.75}
        height={bounds.topY * 0.7}
        dir={-1}
        rate={0.09}
        sway={0.15}
        turb={1.2}
        size={0.045}
        colors={[0xc8ccd4, 0x9aa0aa, 0x788089]}
        opacity={0.55}
        twinkle={0.3}
      />
    </group>
  );
}

/** Escombros y polvo de la disolución del petrificado, sincronizados con el
 *  borde de corte (uRevealHeight). `info.reveal`/`info.base` en coordenadas
 *  mundo; el componente se monta solo durante la animación. */
export function PetrifyDebris({
  scale,
  radius,
  info,
}: {
  scale: number;
  radius: number;
  info: { reveal: number; base: number };
}) {
  const meshRef = useRef<THREE.InstancedMesh>(null);
  const dummy = useMemo(() => new THREE.Object3D(), []);
  const N = 30;
  const parts = useRef(
    Array.from({ length: N }, () => ({
      life: 0, maxLife: 1, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0,
      s: 0.03, spin: 0, rx: 0, ry: 0,
    })),
  );
  const acc = useRef(0);
  const infoRef = useRef(info);
  infoRef.current = info;
  useFrame((_, dt) => {
    const mesh = meshRef.current;
    if (!mesh) return;
    const inf = infoRef.current;
    const localY = inf.reveal - inf.base;
    const active = inf.reveal < 1e8 && localY > -0.05 && localY < 4;
    if (active) {
      acc.current += dt * 34;
      while (acc.current >= 1) {
        acc.current -= 1;
        const p = parts.current.find((q) => q.life <= 0);
        if (!p) break;
        const a = Math.random() * Math.PI * 2;
        const r = radius * (0.55 + Math.random() * 0.7);
        p.x = Math.cos(a) * r;
        p.z = Math.sin(a) * r;
        p.y = localY + (Math.random() - 0.5) * 0.08;
        const out = 0.25 + Math.random() * 0.65;
        p.vx = Math.cos(a) * out * scale;
        p.vz = Math.sin(a) * out * scale;
        p.vy = (0.3 + Math.random() * 0.9) * scale;
        p.maxLife = 0.7 + Math.random() * 0.8;
        p.life = p.maxLife;
        p.s = (0.018 + Math.random() * 0.035) * scale;
        p.spin = (Math.random() - 0.5) * 9;
        p.rx = Math.random() * Math.PI;
        p.ry = Math.random() * Math.PI;
      }
    }
    let any = false;
    parts.current.forEach((p, i) => {
      if (p.life > 0) {
        any = true;
        p.life -= dt;
        p.vy -= 4.5 * scale * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.z += p.vz * dt;
        p.rx += p.spin * dt;
        p.ry += p.spin * 0.7 * dt;
        const u = Math.max(p.life / p.maxLife, 0);
        dummy.position.set(p.x, Math.max(p.y, 0.015), p.z);
        dummy.rotation.set(p.rx, p.ry, 0);
        dummy.scale.setScalar(Math.max(p.s * (0.4 + 0.6 * u), 0.0001));
      } else {
        dummy.position.set(0, -10, 0);
        dummy.scale.setScalar(0.0001);
      }
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
    });
    mesh.instanceMatrix.needsUpdate = any || active;
  });
  return (
    <instancedMesh
      ref={meshRef}
      args={[undefined as unknown as THREE.BufferGeometry, undefined as unknown as THREE.Material, N]}
      frustumCulled={false}
      renderOrder={56}
    >
      <dodecahedronGeometry args={[1, 0]} />
      <meshStandardMaterial color="#8d929c" roughness={0.85} metalness={0.05} flatShading />
    </instancedMesh>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Estados de mente: ciego, concentrando, silenciado, encantado.
// ─────────────────────────────────────────────────────────────────────────────

/** Ciego: velo de bruma oscura + banda etérea en los ojos + motas de ceniza. */

/** Banda etérea irregular alrededor de los ojos: tubo sobre círculo con radio
 *  ruidoso + shader con segmentos que aparecen/desaparecen al hacer scroll. */
function BlindBand({ scale, bounds }: { scale: number; bounds: TokenBounds }) {
  const geo = useMemo(() => {
    const R = bounds.radius * 1.25;
    const y = bounds.headY * 0.96;
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i < 48; i++) {
      const a = (i / 48) * Math.PI * 2;
      const wob = 1 + 0.07 * Math.sin(a * 3 + 1.3) + 0.05 * Math.sin(a * 7 + 0.4) + 0.03 * Math.sin(a * 11);
      pts.push(new THREE.Vector3(Math.cos(a) * R * wob, y + Math.sin(a * 5) * 0.01 * scale, Math.sin(a) * R * wob));
    }
    const curve = new THREE.CatmullRomCurve3(pts, true);
    return new THREE.TubeGeometry(curve, 96, 0.006 * scale, 6, true);
  }, [bounds.radius, bounds.headY, scale]);
  const mat = useMemo(() => new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    uniforms: { uTime: { value: 0 } },
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform float uTime;
      varying vec2 vUv;
      float bhash(float n) { return fract(sin(n) * 43758.5453); }
      void main() {
        // segmentos luminosos que viajan por la venda y parpadean orgánicamente
        float seg = 0.5 + 0.5 * sin(vUv.x * 40.0 - uTime * 1.6);
        float gate = smoothstep(0.15, 0.75, bhash(floor(vUv.x * 18.0) + floor(uTime * 0.8)));
        float across = sin(vUv.y * 3.14159);
        float a = across * (0.25 + 0.55 * seg * seg) * gate;
        gl_FragColor = vec4(vec3(0.75, 0.78, 0.85) * (0.7 + 0.6 * seg), a * 0.5);
      }
    `,
  }), []);
  useEffect(() => () => { geo.dispose(); mat.dispose(); }, [geo, mat]);
  useFrame(({ clock }) => { mat.uniforms.uTime.value = clock.elapsedTime; });
  return <mesh geometry={geo} material={mat} renderOrder={56} />;
}

export function BlindFx({ scale, bounds }: { scale: number; bounds: TokenBounds }) {
  const headY = bounds.headY;
  return (
    <group>
      {/* velo de bruma: 3 capas de humo denso orbitando la cabeza */}
      <AmbientPoints
        count={22}
        scale={scale}
        radius={0.5}
        baseY={headY - 0.22 * scale}
        height={0.42 * scale}
        dir={1}
        rate={0.06}
        sway={0.12}
        turb={1.4}
        orbit={0.22}
        size={0.6}
        sizeJitter={0.9}
        colors={[0x0d0f12, 0x232830, 0x0a0b0e]}
        opacity={0.5}
        map="smoke"
        renderOrder={55}
      />
      <AmbientPoints
        count={14}
        scale={scale}
        radius={0.36}
        baseY={headY + 0.02 * scale}
        height={0.3 * scale}
        dir={1}
        rate={0.09}
        sway={0.1}
        turb={1.8}
        orbit={-0.3}
        size={0.45}
        sizeJitter={0.8}
        colors={[0x14171c, 0x2c313a, 0x0e1013]}
        opacity={0.42}
        map="smoke"
        renderOrder={55}
      />
      {/* motas de ceniza cayendo del velo al cuerpo */}
      <AmbientPoints
        count={10}
        scale={scale}
        radius={0.42}
        baseY={headY - 0.05 * scale}
        height={headY * 0.7}
        dir={-1}
        rate={0.12}
        sway={0.2}
        turb={2.5}
        size={0.035}
        colors={[0x4a4f58, 0x2a2e35, 0x6a7078]}
        opacity={0.6}
        twinkle={0.4}
      />
      <BlindBand scale={scale} bounds={bounds} />
    </group>
  );
}

/** Concentrando: anillo rúnico + espiral de energía mental + halo respirante. */
export function FocusFx({ scale, bounds, topY }: { scale: number; bounds: TokenBounds; topY: number }) {
  const haloRef = useRef<THREE.Mesh>(null);
  const haloMat = useRef<THREE.MeshBasicMaterial>(null);
  const lightRef = useRef<THREE.PointLight>(null);
  const runeMat = useMemo(() => new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    uniforms: { uTime: { value: 0 } },
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform float uTime;
      varying vec2 vUv;
      void main() {
        vec2 c = vUv - 0.5;
        float r = length(c) * 2.0;
        float ang = atan(c.y, c.x);
        if (r > 1.0) discard;
        float rot = uTime * 0.12;
        // anillos finos concéntricos
        float rings = 0.0;
        rings += smoothstep(0.03, 0.0, abs(r - 0.97));
        rings += smoothstep(0.025, 0.0, abs(r - 0.82)) * 0.8;
        rings += smoothstep(0.02, 0.0, abs(r - 0.6)) * 0.6;
        rings += smoothstep(0.015, 0.0, abs(r - 0.38)) * 0.5;
        // ticks radiales girando (geometría sagrada)
        float ticks = step(0.82, fract(ang / 6.2831 * 36.0 + rot * 2.2)) * step(fract(ang / 6.2831 * 36.0 + rot * 2.2), 0.86);
        float tickR = smoothstep(0.1, 0.0, abs(r - 0.7)) + smoothstep(0.1, 0.0, abs(r - 0.45));
        // runas internas: segmentos cortos rotando lento
        float runes = step(0.55, fract(ang / 6.2831 * 12.0 - rot * 1.4)) * step(fract(ang / 6.2831 * 12.0 - rot * 1.4), 0.8);
        float runeR = smoothstep(0.16, 0.0, abs(r - 0.24));
        float breathe = 0.75 + 0.25 * sin(uTime * 1.6);
        float a = (rings + ticks * tickR * 0.7 + runes * runeR * 0.5) * breathe;
        vec3 col = mix(vec3(0.25, 0.65, 1.0), vec3(0.85, 0.95, 1.0), rings * 0.6 + runes * 0.4);
        gl_FragColor = vec4(col * (0.8 + 0.8 * a), a * 0.55);
      }
    `,
  }), []);
  useEffect(() => () => runeMat.dispose(), [runeMat]);
  const haloGeo = useMemo(() => new THREE.TorusGeometry(bounds.radius * 1.05, 0.006 * scale, 6, 48), [bounds.radius, scale]);
  useEffect(() => () => haloGeo.dispose(), [haloGeo]);
  useFrame(({ clock }) => {
    const t = clock.elapsedTime;
    runeMat.uniforms.uTime.value = t;
    if (haloRef.current) haloRef.current.rotation.z = t * 0.4;
    // respiración profunda: halo y luz pulsan en fase lenta
    const b = 0.7 + 0.3 * Math.sin(t * 1.4);
    if (haloMat.current) haloMat.current.opacity = 0.22 * b + 0.1;
    if (lightRef.current) lightRef.current.intensity = 0.9 * b;
  });
  return (
    <group>
      {/* anillo rúnico en el suelo */}
      <mesh
        rotation={[-Math.PI / 2, 0, 0]}
        position={[0, 0.015, 0]}
        scale={bounds.radius * 1.15}
        renderOrder={54}
      >
        <circleGeometry args={[1, 64]} />
        <primitive object={runeMat} attach="material" />
      </mesh>
      {/* flujo ascendente en espiral: capa exterior lenta + núcleo brillante */}
      <AmbientPoints
        count={30}
        scale={scale}
        radius={0.55}
        baseY={0.04 * scale}
        height={topY * 0.95}
        dir={1}
        rate={0.09}
        sway={0.1}
        turb={1.6}
        orbit={0.9}
        size={0.045}
        colors={[0x1a4fd6, 0x22b8ff, 0xffffff]}
        opacity={0.85}
        additive
        twinkle={0.4}
      />
      <AmbientPoints
        count={16}
        scale={scale}
        radius={0.3}
        baseY={topY * 0.15}
        height={topY * 0.8}
        dir={1}
        rate={0.14}
        sway={0.06}
        turb={2}
        orbit={1.5}
        size={0.03}
        colors={[0x3fa9ff, 0xbfeaff, 0xffffff]}
        opacity={0.9}
        additive
        twinkle={0.6}
      />
      {/* halo de enfoque alrededor de la cabeza */}
      <mesh ref={haloRef} geometry={haloGeo} position={[0, bounds.headY + 0.04 * scale, 0]} renderOrder={56}>
        <meshBasicMaterial ref={haloMat} color="#9fdcff" transparent opacity={0.3} blending={THREE.AdditiveBlending} depthWrite={false} side={THREE.DoubleSide} />
      </mesh>
      <pointLight ref={lightRef} color="#55bbff" position={[0, bounds.headY, 0]} distance={2.4 * scale} decay={2} intensity={0.9} />
    </group>
  );
}

/** Silenciado: ondas que se frenan contra una barrera + domo fresnel + polvo estático. */
function MuteDome({ scale, bounds, domeMatRef }: { scale: number; bounds: TokenBounds; domeMatRef: { current: THREE.ShaderMaterial | null } }) {
  const geo = useMemo(() => new THREE.SphereGeometry(bounds.radius * 1.15, 20, 14), [bounds.radius]);
  const mat = useMemo(() => new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.BackSide,
    uniforms: { uFlash: { value: 0 } },
    vertexShader: `
      varying vec3 vN;
      varying vec3 vV;
      void main() {
        vN = normalize(normalMatrix * normal);
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vV = normalize(-mv.xyz);
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: `
      uniform float uFlash;
      varying vec3 vN;
      varying vec3 vV;
      void main() {
        float fres = pow(1.0 - abs(dot(normalize(vN), normalize(vV))), 2.2);
        float a = fres * (0.03 + uFlash * 0.4);
        gl_FragColor = vec4(vec3(0.75, 0.8, 0.9) * (0.6 + uFlash), a);
      }
    `,
  }), []);
  useEffect(() => {
    domeMatRef.current = mat;
    return () => { geo.dispose(); mat.dispose(); if (domeMatRef.current === mat) domeMatRef.current = null; };
  }, [geo, mat, domeMatRef]);
  return (
    <mesh
      geometry={geo}
      material={mat}
      position={[0, bounds.headY + 0.05 * scale, 0]}
      renderOrder={55}
    />
  );
}

function MuteWaves({ scale, bounds }: { scale: number; bounds: TokenBounds }) {
  const ringsRef = useRef<(THREE.Mesh | null)[]>([]);
  const matsRef = useRef<(THREE.MeshBasicMaterial | null)[]>([]);
  const domeMatRef = useRef<THREE.ShaderMaterial | null>(null);
  const Rmax = bounds.radius * 1.25 + 0.15 * scale;
  const geo = useMemo(() => new THREE.RingGeometry(0.86, 1, 48), []);
  useEffect(() => () => geo.dispose(), [geo]);
  const waves = useMemo(() => [0, 1, 2].map((i) => ({ off: i * 0.55, T: 1.7 })), []);
  const ease = (x: number) => 1 - Math.pow(1 - x, 3);
  useFrame(({ clock }) => {
    const t = clock.elapsedTime;
    let flash = 0;
    waves.forEach((w, i) => {
      const u = ((t + w.off) % w.T) / w.T;
      const mesh = ringsRef.current[i];
      const mat = matsRef.current[i];
      if (!mesh || !mat) return;
      // expansión rápida que se frena contra la barrera (~62% del ciclo)
      const reach = Math.min(u / 0.62, 1);
      const r = Rmax * ease(reach);
      // aparece, tiembla al frenarse y se corta bruscamente
      const stall = u > 0.62 ? (u - 0.62) / 0.13 : 0;
      const jitter = stall > 0 ? Math.sin(t * 42 + i * 9) * 0.06 * stall : 0;
      mesh.scale.set(r * (1 + jitter), r * (1 - jitter * 0.5), 1);
      const env = Math.min(u / 0.12, 1) * (1 - smooth01(stall));
      mat.opacity = env * (0.5 + 0.2 * Math.sin(t * 30 + i));
      if (stall > 0.4) flash = Math.max(flash, (stall - 0.4) * 2);
    });
    if (domeMatRef.current) domeMatRef.current.uniforms.uFlash.value = Math.min(flash, 1) * 0.8;
  });
  return (
    <group>
      <MuteDome scale={scale} bounds={bounds} domeMatRef={domeMatRef} />
      {waves.map((_, i) => (
        <mesh
          key={i}
          ref={(el) => { ringsRef.current[i] = el; }}
          geometry={geo}
          rotation={[-Math.PI / 2, 0, 0]}
          position={[0, bounds.headY + 0.02 * scale, 0]}
          renderOrder={56}
        >
          <meshBasicMaterial
            ref={(el) => { matsRef.current[i] = el; }}
            color="#c9d2e2"
            transparent
            opacity={0}
            blending={THREE.AdditiveBlending}
            depthWrite={false}
            side={THREE.DoubleSide}
          />
        </mesh>
      ))}
    </group>
  );
}
function smooth01(x: number) { return x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x); }

export function SilencedFx({ scale, bounds }: { scale: number; bounds: TokenBounds }) {
  return (
    <group>
      <MuteWaves scale={scale} bounds={bounds} />
      {/* polvo estático plateado suspendido en el cuello/cabeza */}
      <AmbientPoints
        count={16}
        scale={scale}
        radius={0.35}
        baseY={bounds.headY - 0.15 * scale}
        height={0.3 * scale}
        dir={1}
        rate={0.05}
        sway={0.03}
        turb={0.6}
        orbit={0.15}
        size={0.03}
        colors={[0xb9c2cf, 0x77808e, 0xe4e9f2]}
        opacity={0.55}
        twinkle={0.7}
      />
    </group>
  );
}

/** Encantado: filamentos de feromonas + cristales corazón + aura rosada. */
function PheromoneFilaments({ scale, bounds }: { scale: number; bounds: TokenBounds }) {
  const groupRef = useRef<THREE.Group>(null);
  const { geoA, geoB, matA, matB } = useMemo(() => {
    const mk = (phase: number) => {
      const pts: THREE.Vector3[] = [];
      const turns = 1.6;
      for (let i = 0; i <= 40; i++) {
        const t = i / 40;
        const y = 0.05 + (bounds.headY - 0.1 * scale - 0.05) * t;
        const a = phase + t * turns * Math.PI * 2;
        const r = bounds.radius * (1.25 - 0.45 * t);
        pts.push(new THREE.Vector3(Math.cos(a) * r, y, Math.sin(a) * r));
      }
      const curve = new THREE.CatmullRomCurve3(pts);
      const geo = new THREE.TubeGeometry(curve, 64, 0.005 * scale, 6, false);
      const mat = new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        uniforms: { uTime: { value: 0 } },
        vertexShader: `
          varying vec2 vUv;
          void main() {
            vUv = uv;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }
        `,
        fragmentShader: `
          uniform float uTime;
          varying vec2 vUv;
          void main() {
            float flow = 0.5 + 0.5 * sin(vUv.x * 26.0 - uTime * 1.8);
            float across = sin(vUv.y * 3.14159);
            float a = across * (0.3 + 0.5 * flow * flow);
            vec3 col = mix(vec3(1.0, 0.45, 0.85), vec3(1.0, 0.9, 0.97), vUv.x);
            gl_FragColor = vec4(col * (0.7 + 0.7 * flow), a * 0.6);
          }
        `,
      });
      return { geo, mat };
    };
    const a = mk(0);
    const b = mk(Math.PI);
    return { geoA: a.geo, geoB: b.geo, matA: a.mat, matB: b.mat };
  }, [bounds.radius, bounds.headY, scale]); // bounds: recrear si cambia el token
  useEffect(() => () => {
    geoA.dispose(); geoB.dispose(); matA.dispose(); matB.dispose();
  }, [geoA, geoB, matA, matB]);
  useFrame(({ clock }) => {
    const t = clock.elapsedTime;
    matA.uniforms.uTime.value = t;
    matB.uniforms.uTime.value = t;
    if (groupRef.current) groupRef.current.rotation.y = Math.sin(t * 0.4) * 0.15;
  });
  return (
    <group ref={groupRef}>
      <mesh geometry={geoA} material={matA} renderOrder={56} />
      <mesh geometry={geoB} material={matB} renderOrder={56} />
    </group>
  );
}

function HeartCrystals({ scale, bounds }: { scale: number; bounds: TokenBounds }) {
  const refs = useRef<(THREE.Mesh | null)[]>([]);
  const geo = useMemo(() => new THREE.OctahedronGeometry(0.032 * scale, 0), [scale]);
  const mat = useMemo(() => new THREE.MeshStandardMaterial({
    color: '#7a2050', emissive: '#ff9ecf', emissiveIntensity: 1.8, roughness: 0.25, metalness: 0.3,
  }), []);
  useEffect(() => () => { geo.dispose(); mat.dispose(); }, [geo, mat]);
  const N = 5;
  useFrame(({ clock }) => {
    const t = clock.elapsedTime;
    for (let i = 0; i < N; i++) {
      const m = refs.current[i];
      if (!m) continue;
      const cyc = (t * 0.22 + i * 0.37) % 1;
      const a = i * 1.9 + t * 0.5;
      const r = bounds.radius * (0.7 + 0.4 * Math.sin(i * 3.3));
      m.position.set(
        Math.cos(a) * r + Math.sin(cyc * Math.PI * 3 + i) * 0.06 * scale,
        bounds.headY - 0.15 * scale + cyc * 0.55 * scale,
        Math.sin(a) * r,
      );
      const s = Math.sin(Math.PI * cyc);
      m.scale.setScalar(Math.max(s, 0.001));
      m.rotation.y = t * 1.5 + i;
      m.rotation.x = 0.4 + i * 0.3;
    }
  });
  return (
    <group>
      {Array.from({ length: N }, (_, i) => (
        <mesh key={i} ref={(el) => { refs.current[i] = el; }} geometry={geo} material={mat} renderOrder={57} />
      ))}
    </group>
  );
}

export function CharmedFx({ scale, bounds }: { scale: number; bounds: TokenBounds }) {
  const ringRef = useRef<THREE.Mesh>(null);
  const ringMat = useRef<THREE.MeshBasicMaterial>(null);
  const lightRef = useRef<THREE.PointLight>(null);
  const ringGeo = useMemo(() => new THREE.RingGeometry(0.75, 1, 40), []);
  useEffect(() => () => ringGeo.dispose(), [ringGeo]);
  useFrame(({ clock }) => {
    const t = clock.elapsedTime;
    const b = 0.6 + 0.4 * Math.sin(t * 1.1);
    if (ringMat.current) ringMat.current.opacity = 0.16 * b + 0.06;
    if (lightRef.current) lightRef.current.intensity = 0.7 * b;
    if (ringRef.current) ringRef.current.rotation.z = t * 0.25;
  });
  return (
    <group>
      <PheromoneFilaments scale={scale} bounds={bounds} />
      <HeartCrystals scale={scale} bounds={bounds} />
      {/* aura rosada difusa en la base */}
      <mesh ref={ringRef} geometry={ringGeo} rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.02, 0]} scale={bounds.radius * 1.3} renderOrder={54}>
        <meshBasicMaterial ref={ringMat} color="#ff7ad9" transparent opacity={0.2} blending={THREE.AdditiveBlending} depthWrite={false} side={THREE.DoubleSide} />
      </mesh>
      {/* estela de polvo rosado brillante */}
      <AmbientPoints
        count={18}
        scale={scale}
        radius={0.45}
        baseY={bounds.headY - 0.1 * scale}
        height={0.4 * scale}
        dir={1}
        rate={0.2}
        sway={0.14}
        turb={2}
        orbit={0.8}
        size={0.04}
        colors={[0xff9ecf, 0xffc4e2, 0xfff0f7]}
        opacity={0.7}
        additive
        twinkle={0.5}
      />
      <pointLight ref={lightRef} color="#ff8ecf" position={[0, bounds.headY + 0.1 * scale, 0]} distance={2.2 * scale} decay={2} intensity={0.7} />
    </group>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Maldito / Bendecido: estados sobrenaturales con geometría propia.
// ─────────────────────────────────────────────────────────────────────────────

/** Sello sagrado 1024²: dos anillos finos, marcas radiales y arcos simétricos. */
function blessedSealTexture(): THREE.Texture {
  return cachedTex('blessedseal', () => canvasTexture(1024, (g) => {
    const c = 512;
    const ring = (r: number, w: number, style: string) => {
      g.strokeStyle = style;
      g.lineWidth = w;
      g.beginPath();
      g.arc(c, c, r, 0, Math.PI * 2);
      g.stroke();
    };
    // dos anillos concéntricos delgados
    ring(468, 4, 'rgba(245,184,65,0.9)');
    ring(372, 3, 'rgba(255,233,168,0.75)');
    // marcas radiales entre ambos anillos (ticks alternados)
    g.lineWidth = 3;
    for (let i = 0; i < 32; i++) {
      const a = (i / 32) * Math.PI * 2;
      const long = i % 4 === 0;
      const r0 = long ? 384 : 396;
      const r1 = 456;
      g.strokeStyle = long ? 'rgba(255,233,168,0.85)' : 'rgba(245,184,65,0.6)';
      g.beginPath();
      g.moveTo(c + Math.cos(a) * r0, c + Math.sin(a) * r0);
      g.lineTo(c + Math.cos(a) * r1, c + Math.sin(a) * r1);
      g.stroke();
    }
    // arcos simétricos internos
    for (let k = 0; k < 8; k++) {
      const a0 = (k / 8) * Math.PI * 2;
      g.strokeStyle = 'rgba(245,184,65,0.55)';
      g.lineWidth = 3;
      g.beginPath();
      g.arc(c, c, 296, a0, a0 + Math.PI / 10);
      g.stroke();
    }
    // centro: anillo pequeño + 4 puntos cardinales
    ring(64, 3, 'rgba(255,233,168,0.8)');
    g.fillStyle = 'rgba(255,233,168,0.9)';
    for (const [dx, dy] of [[0, -1], [0, 1], [-1, 0], [1, 0]] as const) {
      g.beginPath();
      g.arc(c + dx * 108, c + dy * 108, 7, 0, Math.PI * 2);
      g.fill();
    }
  }));
}

/** Sello de suelo: malla texturizada con pulso suave (líneas solamente). */
function blessedSealMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    toneMapped: false,
    uniforms: {
      uTime: { value: 0 },
      uMap: { value: blessedSealTexture() },
      uOpacity: { value: 0.55 },
    },
    vertexShader: `varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }`,
    fragmentShader: `
      uniform sampler2D uMap;
      uniform float uTime;
      uniform float uOpacity;
      varying vec2 vUv;
      void main() {
        vec4 tex = texture2D(uMap, vUv);
        float pulse = 0.85 + 0.15 * sin(uTime * 0.9);
        vec3 grade = vec3(1.0, 0.92, 0.62);
        gl_FragColor = vec4(tex.rgb * grade, tex.a * uOpacity * pulse);
      }
    `,
  });
}

/** Halo ceremonial: núcleo delgado #fff5d6 + banda exterior difusa #d99226. */
function blessedHaloMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    toneMapped: false,
    uniforms: { uTime: { value: 0 } },
    vertexShader: `varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }`,
    fragmentShader: `
      uniform float uTime;
      varying vec2 vUv;
      void main() {
        vec2 c = vUv - 0.5;
        float r = length(c) * 2.0; // 0.55 (borde interno) → 1.0 (borde externo)
        float ang = atan(c.y, c.x);
        // variación angular orgánica (ruido de senos, nada de alambre uniforme)
        float n = sin(ang * 5.0 + uTime * 0.6) * 0.5
                + sin(ang * 11.0 - uTime * 0.9) * 0.3
                + sin(ang * 23.0 + uTime * 1.7) * 0.2;
        n = n * 0.5 + 0.5;
        // núcleo delgado luminoso
        float core = smoothstep(0.70, 0.78, r) * (1.0 - smoothstep(0.80, 0.87, r));
        // banda exterior difusa en ámbar
        float band = (1.0 - smoothstep(0.85, 1.0, r)) * (0.30 + 0.35 * n);
        float edgeIn = smoothstep(0.55, 0.62, r);
        float breathe = 0.8 + 0.2 * sin(uTime * 1.1);
        float a = (core * 0.95 + band) * edgeIn * breathe;
        vec3 col = mix(vec3(0.85, 0.57, 0.15), vec3(1.0, 0.96, 0.84), core);
        gl_FragColor = vec4(col * (0.75 + 0.5 * core), a * 0.85);
      }
    `,
  });
}

/** Haz de contraluz diagonal: fade vertical en ambos extremos + bordes suaves. */
function blessedBeamMaterial(seed: number, peak: number): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    toneMapped: false,
    uniforms: {
      uTime: { value: 0 },
      uSeed: { value: seed },
      uOpacity: { value: peak },
    },
    vertexShader: `varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }`,
    fragmentShader: `
      uniform float uTime;
      uniform float uSeed;
      uniform float uOpacity;
      varying vec2 vUv;
      void main() {
        // bordes laterales muy caídos
        float ex = smoothstep(0.0, 0.35, vUv.x) * (1.0 - smoothstep(0.65, 1.0, vUv.x));
        // fade vertical en ambos extremos (nace y muere en aire)
        float vf = pow(sin(vUv.y * 3.14159), 1.6);
        float shim = 0.8 + 0.2 * sin(uTime * 0.8 + uSeed + vUv.y * 5.0);
        float a = ex * vf * shim * uOpacity;
        vec3 col = mix(vec3(1.0, 0.82, 0.48), vec3(1.0, 0.97, 0.85), vUv.y);
        gl_FragColor = vec4(col, a);
      }
    `,
  });
}

/**
 * Bendecido (rebuild): sello sagrado en el suelo + halo elevado con aire +
 * haces de contraluz tenues por detrás + motas en espiral + rim light.
 * Todo en espacio mundo vía portal (getVisualTokenBounds), como CursedFx.
 */
export function BlessedFx({ bounds, rootRef }: { bounds: TokenBounds; rootRef?: React.RefObject<THREE.Group | null> }) {
  const scene = useThree((s) => s.scene);
  const camera = useThree((s) => s.camera);
  const portalRef = useRef<THREE.Group>(null);
  const sealRef = useRef<THREE.Group>(null);
  const haloRef = useRef<THREE.Mesh>(null);
  const beamRefs = useRef<(THREE.Group | null)[]>([]);
  const lightRef = useRef<THREE.PointLight>(null);
  const [vb, setVb] = useState<VisualTokenBounds | null>(null);
  const vbRef = useRef<VisualTokenBounds | null>(null);
  const groundYRef = useRef(0);
  const frameRef = useRef(0);

  const sealMat = useMemo(() => blessedSealMaterial(), []);
  const haloMat = useMemo(() => blessedHaloMaterial(), []);
  const beamMats = useMemo(() => [blessedBeamMaterial(0, 0.09), blessedBeamMaterial(2.1, 0.065)], []);
  useEffect(() => () => {
    sealMat.dispose();
    haloMat.dispose();
    beamMats.forEach((m) => m.dispose());
    // texturas cachedTex: compartidas entre tokens, no disponer
  }, [sealMat, haloMat, beamMats]);

  // medidas derivadas de los bounds visuales (mundo → local del portal)
  const isModel = vb ? !vb.isSpherical : bounds.isModel;
  const radiusXZ = vb ? vb.radiusXZ : bounds.radius;
  const height = vb ? vb.height : bounds.topY;
  const sizeY = vb ? vb.worldSize.y : bounds.topY;
  const sealR = radiusXZ * (isModel ? 1.55 : 1.5);
  const haloR = radiusXZ * (isModel ? 0.62 : 0.72);
  const beamH = Math.max(height, radiusXZ * 1.6);
  const beamW = radiusXZ * 1.5;
  const moteSize = Math.min(0.09, Math.max(0.035, radiusXZ * 0.08));
  const groundLocalY = vb ? groundYRef.current - vb.worldCenter.y : -bounds.centerY;

  useFrame(({ clock }) => {
    const t = clock.elapsedTime;
    sealMat.uniforms.uTime.value = t;
    haloMat.uniforms.uTime.value = t;
    beamMats.forEach((m) => { m.uniforms.uTime.value = t; });
    // bounds vivos: recalcular cada ~12 frames (~5/s, solo con el estado activo)
    frameRef.current += 1;
    const root = rootRef?.current;
    if (root && (frameRef.current % 12 === 1 || !vbRef.current)) {
      const nvb = getVisualTokenBounds(root);
      if (nvb) {
        vbRef.current = nvb;
        setVb(nvb);
      } else if (!vbRef.current) {
        const p = root.getWorldPosition(new THREE.Vector3());
        groundYRef.current = p.y;
        const fb: VisualTokenBounds = {
          worldCenter: new THREE.Vector3(p.x, p.y + bounds.centerY, p.z),
          worldSize: new THREE.Vector3(bounds.radius * 2, bounds.topY, bounds.radius * 2),
          radiusXZ: bounds.radius,
          height: bounds.topY,
          isSpherical: !bounds.isModel,
        };
        vbRef.current = fb;
        setVb(fb);
      }
    }
    const cur = vbRef.current;
    const portal = portalRef.current;
    if (!cur || !portal) return;
    portal.position.copy(cur.worldCenter);
    if (root) groundYRef.current = root.getWorldPosition(_tmpV).y;
    const gY = groundYRef.current - cur.worldCenter.y;
    const maxY = cur.worldSize.y * 0.5;
    const h = cur.height;
    const r = cur.radiusXZ;
    const mdl = !cur.isSpherical;

    // sello: plano del tamaño del radio sellado, a ras del suelo, giro ultra lento
    if (sealRef.current) {
      sealRef.current.position.set(0, gY + 0.015, 0);
      sealRef.current.rotation.y = t * 0.045;
    }
    // halo: por encima del punto más alto real + oscilación mínima
    if (haloRef.current) {
      const hy = mdl ? maxY + h * 0.22 : r * 1.38;
      haloRef.current.position.set(0, hy + Math.sin(t * 0.8) * h * 0.025, 0);
    }
    // haces de contraluz: detrás y arriba respecto a la cámara (rim light)
    _tmpV2.copy(camera.position).sub(cur.worldCenter);
    _tmpV2.y = 0;
    if (_tmpV2.lengthSq() > 1e-6) _tmpV2.normalize(); else _tmpV2.set(0, 0, 1);
    const bx = -_tmpV2.x, bz = -_tmpV2.z; // dirección "hacia atrás"
    const px = -bz, pz = bx;             // perpendicular horizontal
    for (let i = 0; i < 2; i++) {
      const g = beamRefs.current[i];
      if (!g) continue;
      const lat = (i === 0 ? -1 : 1) * r * 0.45;
      const back = r * (0.8 + i * 0.3);
      g.position.set(
        bx * back + px * lat,
        h * 0.38 + i * h * 0.06,
        bz * back + pz * lat,
      );
    }
    // rim light: un punto ámbar arriba y levemente detrás, respirando lento
    if (lightRef.current) {
      lightRef.current.position.set(bx * r * 0.35, maxY + h * 0.35, bz * r * 0.35);
      lightRef.current.intensity = 0.55 + 0.3 * Math.sin(t * 1.4);
    }
  });

  return createPortal(
    <group ref={portalRef}>
      {/* 1. sello sagrado en el suelo */}
      <group ref={sealRef}>
        <mesh rotation={[-Math.PI / 2, 0, 0]} material={sealMat} renderOrder={53} scale={sealR}>
          <planeGeometry args={[2, 2]} />
        </mesh>
      </group>
      <mesh ref={haloRef} material={haloMat} rotation={[-Math.PI / 2, 0, 0]} renderOrder={55} scale={haloR}>
        <ringGeometry args={[0.55, 1, 96]} />
      </mesh>
      {/* 3. haces de contraluz diagonales (billboard + tilt en pantalla) */}
      {[0, 1].map((i) => (
        <group key={i} ref={(el) => { beamRefs.current[i] = el; }}>
          <Billboard>
            <mesh material={beamMats[i]} rotation={[0, 0, i === 0 ? 0.45 : -0.45]} renderOrder={54}>
              <planeGeometry args={[beamW, beamH]} />
            </mesh>
          </Billboard>
        </group>
      ))}
      {/* 4. motas ascendentes en el anillo exterior del sello */}
      <ParticleField
        count={20}
        color="#ffd76a"
        size={moteSize}
        scale={1}
        additive
        spawn={(p) => {
          const a = Math.random() * Math.PI * 2;
          p.phase = a;
          p.vx = radiusXZ * (0.95 + Math.random() * 0.5); // radio del anillo
          p.vz = (Math.random() < 0.5 ? -1 : 1) * (0.25 + Math.random() * 0.35); // omega
          p.vy = height * (0.1 + Math.random() * 0.08);   // velocidad de subida
          p.y = groundLocalY + 0.05 + Math.random() * 0.2; // altura base
          p.maxLife = 6 + Math.random() * 4;
          p.sizeMul = 0.6 + Math.random() * 0.6;
        }}
        step={(p, _dt, t) => {
          const k = Math.min(p.age / p.maxLife, 1);
          const ang = p.phase + p.age * p.vz;
          const rad = p.vx * (1 + k * 0.3); // espiral abierta: el radio crece al subir
          const wob = Math.sin(t * 1.3 + p.phase) * 0.06 * radiusXZ;
          const s = Math.sin(Math.PI * k) * (0.7 + 0.3 * Math.sin(t * 3 + p.phase));
          return {
            x: Math.cos(ang) * rad + Math.cos(ang + Math.PI / 2) * wob,
            y: p.y + p.age * p.vy,
            z: Math.sin(ang) * rad + Math.sin(ang + Math.PI / 2) * wob,
            s,
          };
        }}
      />
      {/* 5. rim light cálido arriba y detrás */}
      <pointLight
        ref={lightRef}
        color="#ffcf73"
        position={[0, sizeY * 0.5 + height * 0.35, 0]}
        distance={Math.max(2.5, radiusXZ * 5)}
        decay={2}
        intensity={0.6}
      />
    </group>,
    scene,
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Muerto (rebuild): desaturación fría del token + escape del alma one-shot +
// mancha de reposo + bruma baja + cenizas/ecos + luz fría. Espacio mundo vía
// portal (getVisualTokenBounds), como CursedFx/BlessedFx.
// ─────────────────────────────────────────────────────────────────────────────

const DEAD_ASH = new THREE.Color('#8a929e'); // tinte pizarra frío

/** Mancha de reposo 512²: centro carbón con bordes orgánicos deshilachados. */
function deadStainTexture(): THREE.Texture {
  return cachedTex('deadstain', () => canvasTexture(512, (g) => {
    const img = g.createImageData(512, 512);
    for (let y = 0; y < 512; y++) {
      for (let x = 0; x < 512; x++) {
        const dx = (x - 256) / 256, dy = (y - 256) / 256;
        const d = Math.sqrt(dx * dx + dy * dy);
        // ruido orgánico para bordes deshilachados
        const n = Math.sin(x * 0.045) * Math.cos(y * 0.05) * 0.5
                + Math.sin(x * 0.013 + y * 0.021) * 0.5;
        const edge = 0.72 + n * 0.22;
        const a = Math.max(0, 1 - d / edge);
        const i = (y * 512 + x) * 4;
        img.data[i] = 11;      // #0b0c10
        img.data[i + 1] = 12;
        img.data[i + 2] = 16;
        img.data[i + 3] = Math.min(255, a * a * 200); // ~0.55 en el centro
      }
    }
    g.putImageData(img, 0, 0);
  }));
}

const DEAD_MIST_GLSL_NOISE = `
float dHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float dNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(dHash(i), dHash(i + vec2(1,0)), f.x),
             mix(dHash(i + vec2(0,1)), dHash(i + vec2(1,1)), f.x), f.y);
}
float dFbm(vec2 p) {
  float v = 0.0, a = 0.5;
  for (int i = 0; i < 4; i++) { v += a * dNoise(p); p *= 2.03; a *= 0.5; }
  return v;
}
`;

/** Bruma baja: quads billboard con fBm oscuro que se desplaza despacio. */
function deadMistMaterial(seed: number): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: THREE.DoubleSide,
    toneMapped: false,
    uniforms: {
      uTime: { value: 0 },
      uSeed: { value: seed },
      uOpacity: { value: 0.3 },
    },
    vertexShader: `varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }`,
    fragmentShader: `
      uniform float uTime;
      uniform float uSeed;
      uniform float uOpacity;
      varying vec2 vUv;
      ${DEAD_MIST_GLSL_NOISE}
      void main() {
        vec2 p = vUv * vec2(2.6, 1.5);
        float n = dFbm(p + vec2(uSeed * 7.0 + uTime * 0.045, uSeed * 3.0 - uTime * 0.02));
        float n2 = dFbm(p * 1.9 - vec2(uTime * 0.03, uSeed * 5.0));
        float body = smoothstep(0.32, 0.78, n * 0.68 + n2 * 0.32);
        // fade en los 4 bordes del quad
        float ex = smoothstep(0.0, 0.3, vUv.x) * (1.0 - smoothstep(0.7, 1.0, vUv.x));
        float ey = smoothstep(0.0, 0.35, vUv.y) * (1.0 - smoothstep(0.65, 1.0, vUv.y));
        float a = body * ex * ey * uOpacity;
        vec3 col = mix(vec3(0.11, 0.12, 0.15), vec3(0.36, 0.39, 0.44), n);
        gl_FragColor = vec4(col, a);
      }
    `,
  });
}

/** Estela del alma: tubo sobre espiral ascendente, scroll + revelado por uProgress. */
function deadTrailMaterial(seed: number): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    toneMapped: false,
    uniforms: {
      uTime: { value: 0 },
      uSeed: { value: seed },
      uProgress: { value: 0 },
      uOpacity: { value: 0.85 },
    },
    vertexShader: `varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }`,
    fragmentShader: `
      uniform float uTime;
      uniform float uSeed;
      uniform float uProgress;
      uniform float uOpacity;
      varying vec2 vUv;
      void main() {
        float along = vUv.x;
        if (along > uProgress + 0.03) discard;
        float lead = smoothstep(uProgress - 0.1, uProgress, along);
        float tail = pow(1.0 - along, 1.5);
        float flow = 0.65 + 0.35 * sin(along * 34.0 - uTime * 10.0 + uSeed);
        float a = tail * lead * flow * uOpacity;
        vec3 col = mix(vec3(0.416, 0.373, 0.659), vec3(0.859, 0.902, 1.0), pow(1.0 - along, 1.3));
        gl_FragColor = vec4(col * 1.25, a);
      }
    `,
  });
}

/** Tubo en espiral ascendente desde el origen local (y=0 = centro del portal). */
function deadTrailGeometry(seed: number, radiusXZ: number, height: number): THREE.BufferGeometry {
  const pts: THREE.Vector3[] = [];
  const N = 30;
  for (let i = 0; i <= N; i++) {
    const t = i / N;
    const ang = t * Math.PI * 2 * 1.7 + seed * 2.1;
    const rad = radiusXZ * (1.05 * (1 - t) + 0.12);
    pts.push(new THREE.Vector3(
      Math.cos(ang) * rad,
      t * height * 1.15,
      Math.sin(ang) * rad,
    ));
  }
  const curve = new THREE.CatmullRomCurve3(pts);
  return new THREE.TubeGeometry(curve, 56, Math.max(0.016, radiusXZ * 0.045), 6, false);
}

interface DeadMatPair { orig: THREE.Material; clone: THREE.Material }
interface DeadMatSnap { c: THREE.Color; e: THREE.Color; ei: number }
interface DeadMatRecord { mesh: THREE.Mesh; pairs: DeadMatPair[]; wasArray: boolean }

/**
 * Muerto: `active` controla el estado; el componente queda montado para poder
 * disolver (~0.35s) bruma/sombra/materiales al quitarlo. tiltOnDeath (off por
 * defecto) ladea levemente el token y restaura su rotación exacta.
 */
export function DeadFx({
  bounds,
  rootRef,
  active,
  tiltOnDeath = false,
}: {
  bounds: TokenBounds;
  rootRef?: React.RefObject<THREE.Group | null>;
  active: boolean;
  tiltOnDeath?: boolean;
}) {
  const scene = useThree((s) => s.scene);
  const portalRef = useRef<THREE.Group>(null);
  const stainRef = useRef<THREE.Mesh>(null);
  const mistRefs = useRef<(THREE.Mesh | null)[]>([]);
  const trailRefs = useRef<(THREE.Mesh | null)[]>([]);
  const burstRef = useRef<THREE.InstancedMesh>(null);
  const lightRef = useRef<THREE.PointLight>(null);
  const [vb, setVb] = useState<VisualTokenBounds | null>(null);
  const vbRef = useRef<VisualTokenBounds | null>(null);
  const groundYRef = useRef(0);
  const frameRef = useRef(0);
  const [mounted, setMounted] = useState(false);

  // desaturación: clones por mesh + snapshot de originales en WeakMap
  const recordsRef = useRef(new Map<THREE.Mesh, DeadMatRecord>());
  const snapsRef = useRef(new WeakMap<THREE.Material, DeadMatSnap>());
  const amtRef = useRef(0);          // 0..1, fade de "se apaga la vida"
  const wasActiveRef = useRef(false);
  const burstTRef = useRef(-1);      // -1 = sin burst; 0..1.4s one-shot
  const burstParts = useRef<Float32Array | null>(null);
  const tiltRef = useRef<{ x: number; y: number; z: number } | null>(null);

  const mistMats = useMemo(() => [0, 1, 2, 3, 4].map((i) => deadMistMaterial(i * 1.7)), []);
  const trailMats = useMemo(() => [0, 1, 2].map((i) => deadTrailMaterial(i * 2.3)), []);
  const stainMat = useMemo(() => new THREE.MeshBasicMaterial({
    map: deadStainTexture(),
    transparent: true,
    opacity: 0.9,
    depthWrite: false,
    depthTest: true,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
    toneMapped: false,
  }), []);
  const burstGeo = useMemo(() => new THREE.SphereGeometry(1, 5, 4), []);
  const burstMat = useMemo(() => new THREE.MeshBasicMaterial({
    color: '#2b2e3a', transparent: true, opacity: 0.85,
    depthWrite: false, toneMapped: false,
  }), []);
  useEffect(() => () => {
    mistMats.forEach((m) => m.dispose());
    trailMats.forEach((m) => m.dispose());
    stainMat.dispose();
    burstGeo.dispose();
    burstMat.dispose();
    restoreDeadMaterials(recordsRef.current);
    // texturas cachedTex: compartidas, no disponer
  }, [mistMats, trailMats, stainMat, burstGeo, burstMat]);

  // medidas derivadas
  const radiusXZ = vb ? vb.radiusXZ : bounds.radius;
  const height = vb ? vb.height : bounds.topY;
  const groundLocalY = vb ? groundYRef.current - vb.worldCenter.y : -bounds.centerY;
  const trailRadius = vb?.radiusXZ ?? bounds.radius;
  const trailHeight = vb?.height ?? bounds.topY;

  /** Clona materiales del cuerpo del token (poda isVfx; meshes nuevos se agregan). */
  const ensureRecords = () => {
    const root = rootRef?.current;
    if (!root) return;
    const snaps = snapsRef.current;
    const cloneOne = (m: THREE.Material): DeadMatPair => {
      let snap = snaps.get(m);
      if (!snap && 'color' in m) {
        const std = m as THREE.MeshStandardMaterial;
        snap = {
          c: (std.color as THREE.Color).clone(),
          e: std.emissive ? std.emissive.clone() : new THREE.Color(0, 0, 0),
          ei: std.emissiveIntensity ?? 0,
        };
        snaps.set(m, snap);
      }
      const clone = m.clone();
      clone.userData.deadClone = true;
      return { orig: m, clone };
    };
    const walk = (obj: THREE.Object3D) => {
      if (obj.userData?.isVfx) return; // poda: VFX, textos, proxies, sombras
      const mesh = obj as THREE.Mesh;
      if (recordsRef.current.has(mesh)) return;
      if (mesh.isMesh && mesh.geometry && mesh.visible !== false) {
        const src = mesh.material as THREE.Material | THREE.Material[] | undefined;
        if (src) {
          if (Array.isArray(src)) {
            const pairs = src.map(cloneOne);
            recordsRef.current.set(mesh, { mesh, pairs, wasArray: true });
            mesh.material = pairs.map((p) => p.clone) as unknown as THREE.Material[];
          } else if (!src.userData?.deadClone) {
            const pairs = [cloneOne(src)];
            recordsRef.current.set(mesh, { mesh, pairs, wasArray: false });
            mesh.material = pairs[0].clone;
          }
        }
      }
      for (const child of obj.children) walk(child);
    };
    walk(root);
  };

  /** Aplica el grado de "muerte" (amt 0..1) sobre los clones. */
  const applyDeadLook = (amt: number) => {
    if (recordsRef.current.size === 0) return;
    const k = amt * amt * (3 - 2 * amt); // smoothstep
    const tmp = _tmpC1, gray = _tmpC2, cold = _tmpC3;
    recordsRef.current.forEach((rec) => {
      rec.pairs.forEach((pair) => {
        const snap = snapsRef.current.get(pair.orig);
        const cm = pair.clone as THREE.MeshStandardMaterial;
        if (!snap || !cm.color) return;
        tmp.copy(snap.c);
        const lum = tmp.r * 0.299 + tmp.g * 0.587 + tmp.b * 0.114;
        gray.setScalar(lum);
        tmp.lerp(gray, 0.8 * k);               // drenar saturación ~80%
        tmp.lerp(cold.copy(DEAD_ASH), 0.16 * k); // tinte pizarra frío
        tmp.multiplyScalar(1 - 0.15 * k);      // -15% brillo
        cm.color.copy(tmp);
        if (cm.emissive) {
          cm.emissive.copy(snap.e).multiplyScalar(1 - 0.55 * k);
          cm.emissiveIntensity = snap.ei * (1 - 0.5 * k);
        }
      });
    });
  };

  const initBurst = () => {
    const n = 14;
    const arr = new Float32Array(n * 8); // x,y,z,vx,vy,vz,life,age
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = radiusXZ * (0.5 + Math.random() * 0.7);
      const o = i * 8;
      arr[o] = Math.cos(a) * r;
      arr[o + 1] = groundLocalY + 0.05;
      arr[o + 2] = Math.sin(a) * r;
      const sp = (0.5 + Math.random() * 0.9) * radiusXZ;
      arr[o + 3] = Math.cos(a) * sp;
      arr[o + 4] = 0.8 + Math.random() * 1.4;
      arr[o + 5] = Math.sin(a) * sp;
      arr[o + 6] = 0.7 + Math.random() * 0.5;
      arr[o + 7] = 0;
    }
    burstParts.current = arr;
  };

  useFrame(({ clock }, dt) => {
    const d = Math.min(dt, 0.05);
    const t = clock.elapsedTime;
    mistMats.forEach((m) => { m.uniforms.uTime.value = t; });
    trailMats.forEach((m) => { m.uniforms.uTime.value = t; });
    stainMat.opacity = 0.9 * amtRef.current;

    // bounds vivos: recalcular cada ~12 frames (~5/s)
    frameRef.current += 1;
    const root = rootRef?.current;
    if (root && (frameRef.current % 12 === 1 || !vbRef.current)) {
      const nvb = getVisualTokenBounds(root);
      if (nvb) {
        vbRef.current = nvb;
        setVb(nvb);
      } else if (!vbRef.current) {
        const p = root.getWorldPosition(new THREE.Vector3());
        groundYRef.current = p.y;
        const fb: VisualTokenBounds = {
          worldCenter: new THREE.Vector3(p.x, p.y + bounds.centerY, p.z),
          worldSize: new THREE.Vector3(bounds.radius * 2, bounds.topY, bounds.radius * 2),
          radiusXZ: bounds.radius,
          height: bounds.topY,
          isSpherical: !bounds.isModel,
        };
        vbRef.current = fb;
        setVb(fb);
      }
    }

    // máquina de estados: activación → fade-in 0.6s; quita → fade-out 0.35s
    if (active && !wasActiveRef.current) {
      ensureRecords();
      initBurst();
      burstTRef.current = 0;
      if (tiltOnDeath && root && !tiltRef.current) {
        const r = root.rotation;
        tiltRef.current = { x: r.x, y: r.y, z: r.z };
      }
    }
    wasActiveRef.current = active;

    if (active) {
      amtRef.current = Math.min(1, amtRef.current + d / 0.6);
      // meshes que terminan de cargar a mitad del fade-in también se clonan
      if (amtRef.current < 1) ensureRecords();
      if (burstTRef.current >= 0 && burstTRef.current < 1.4) burstTRef.current += d;
    } else if (amtRef.current > 0) {
      amtRef.current = Math.max(0, amtRef.current - d / 0.35);
      if (amtRef.current === 0) {
        restoreDeadMaterials(recordsRef.current);
        recordsRef.current.clear();
        if (tiltRef.current && root) {
          root.rotation.set(tiltRef.current.x, tiltRef.current.y, tiltRef.current.z);
          tiltRef.current = null;
        }
        setMounted(false);
      }
    }
    applyDeadLook(amtRef.current);

    // tiltOnDeath: ladeo senoidal muy leve mientras dure el estado
    if (tiltOnDeath && active && tiltRef.current && root) {
      root.rotation.z = tiltRef.current.z + Math.sin(t * 0.9) * 0.045;
      root.rotation.x = tiltRef.current.x + 0.05;
    }

    const cur = vbRef.current;
    const portal = portalRef.current;
    // burst de ceniza: corre aunque aún no haya bounds medidos
    if (burstRef.current && burstParts.current && burstTRef.current >= 0 && burstTRef.current < 1.4) {
      burstRef.current.visible = mounted;
      updateBurst(burstRef.current, burstParts.current, burstTRef.current, d, _tmpO);
    } else if (burstRef.current) {
      burstRef.current.visible = false;
    }
    if (!cur || !portal || !mounted) return;
    portal.position.copy(cur.worldCenter);
    if (root) groundYRef.current = root.getWorldPosition(_tmpV).y;
    const gY = groundYRef.current - cur.worldCenter.y;
    const maxY = cur.worldSize.y * 0.5;
    const h = cur.height;
    const r = cur.radiusXZ;
    const mdl = !cur.isSpherical;

    // stain + bruma + estelas
    if (stainRef.current) {
      stainRef.current.position.set(0, gY + 0.012, 0);
      stainRef.current.scale.setScalar(r * (mdl ? 1.45 : 1.38));
    }
    for (let i = 0; i < mistRefs.current.length; i++) {
      const m = mistRefs.current[i];
      if (!m) continue;
      const a = (i / 4) * Math.PI * 2 + 0.6;
      const rr = r * (0.75 + (i % 3) * 0.28);
      m.position.set(Math.cos(a) * rr, gY + h * (0.04 + 0.055 * i), Math.sin(a) * rr);
      const ms = r * (1.1 + (i % 2) * 0.5);
      m.scale.set(ms, ms * 0.55, 1);
    }
    // estelas del burst: progreso 0→1 en ~1s, fade-out hasta 1.4s
    const bt = burstTRef.current;
    const prog = bt < 0 ? 0 : Math.min(1, bt / 1.0);
    const fade = bt < 0 ? 0 : bt < 1.0 ? Math.min(1, bt / 0.12) : Math.max(0, 1 - (bt - 1.0) / 0.4);
    trailRefs.current.forEach((m, i) => {
      if (!m) return;
      m.visible = mounted && fade > 0;
      trailMats[i].uniforms.uProgress.value = prog;
      trailMats[i].uniforms.uOpacity.value = 0.85 * fade;
      if (m.visible) {
        // cada estela nace desfasada desde la mitad del cuerpo
        m.position.y = mdl ? maxY * 0.4 : r * 0.9;
        m.rotation.y = i * 2.1;
      }
    });
    // light frío junto a la base
    if (lightRef.current) {
      lightRef.current.position.set(0, gY + h * 0.25, 0);
      lightRef.current.intensity = (0.35 + 0.2 * Math.sin(t * 0.7)) * amtRef.current;
    }
  });

  const hasVb = vb != null;
  const trailGeos = useMemo(() => {
    if (!hasVb) return null;
    return [0, 1, 2].map((i) => deadTrailGeometry(i, trailRadius, trailHeight));
  }, [hasVb, trailRadius, trailHeight]);
  useEffect(() => () => { trailGeos?.forEach((g) => g.dispose()); }, [trailGeos]);

  useEffect(() => {
    if (active) setMounted(true);
  }, [active]);

  if (!mounted) return null;

  return createPortal(
    <group ref={portalRef}>
      {/* 3. mancha de reposo en el suelo */}
      <mesh ref={stainRef} rotation={[-Math.PI / 2, 0, 0]} material={stainMat} renderOrder={52}>
        <planeGeometry args={[2, 2]} />
      </mesh>
      {/* 4. bruma baja pesada (fBm, NormalBlending, tonos carbón/ceniza) */}
      {mistMats.map((m, i) => (
        <Billboard key={i}>
          <mesh ref={(el) => { mistRefs.current[i] = el; }} material={m} renderOrder={53}>
            <planeGeometry args={[1, 1]} />
          </mesh>
        </Billboard>
      ))}
      {/* 2. estelas del escape del alma (one-shot ~1.4s) */}
      {trailGeos?.map((g, i) => (
        <mesh
          key={i}
          ref={(el) => { trailRefs.current[i] = el; }}
          geometry={g}
          material={trailMats[i]}
          renderOrder={56}
          visible={false}
        />
      ))}
      {/* ráfaga radial breve de ceniza desde la base */}
      <instancedMesh
        ref={burstRef}
        args={[burstGeo, burstMat, 14]}
        frustumCulled={false}
        renderOrder={57}
        visible={false}
      />
      {/* 5. cenizas en suspensión + ecos de alma */}
      <ParticleField
        count={22}
        color="#8d97a8"
        size={Math.min(0.07, Math.max(0.03, radiusXZ * 0.07))}
        scale={1}
        spawn={(p) => {
          const a = Math.random() * Math.PI * 2;
          const r = radiusXZ * (1.0 + Math.random() * 0.3);
          p.phase = a;
          p.vx = Math.cos(a) * r;
          p.vz = Math.sin(a) * r;
          p.vy = 0.92 + Math.random() * 0.08; // deriva hacia abajo muy lenta
          p.y = groundLocalY + Math.random() * height * 0.75;
          p.maxLife = 6 + Math.random() * 3;
          p.sizeMul = 0.5 + Math.random() * 0.9;
        }}
        step={(p, _dt, t) => {
          const k = Math.min(p.age / p.maxLife, 1);
          const sway = Math.sin(t * 0.7 + p.phase) * 0.08 * radiusXZ;
          const sway2 = Math.cos(t * 0.55 + p.phase * 1.3) * 0.08 * radiusXZ;
          return {
            x: p.vx + sway,
            y: p.y - p.age * p.vy * height * 0.12,
            z: p.vz + sway2,
            s: Math.sin(Math.PI * k) * 0.8,
          };
        }}
      />
      <ParticleField
        count={8}
        color="#8c82e6"
        size={Math.min(0.06, Math.max(0.025, radiusXZ * 0.06))}
        scale={1}
        additive
        spawn={(p) => {
          const a = Math.random() * Math.PI * 2;
          const r = radiusXZ * (0.1 + Math.random() * 0.3);
          p.phase = a;
          p.vx = Math.cos(a) * r;
          p.vz = Math.sin(a) * r;
          p.vy = height * (0.45 + Math.random() * 0.2); // suben pero no superan la cabeza
          p.y = groundLocalY + 0.1 + Math.random() * height * 0.2;
          p.maxLife = 5 + Math.random() * 3;
          p.sizeMul = 0.6 + Math.random() * 0.7;
        }}
        step={(p, _dt, t) => {
          const k = Math.min(p.age / p.maxLife, 1);
          const wob = Math.sin(t * 1.1 + p.phase) * 0.05 * radiusXZ;
          return {
            x: p.vx + Math.cos(p.phase + Math.PI / 2) * wob,
            y: p.y + k * p.vy,
            z: p.vz + Math.sin(p.phase + Math.PI / 2) * wob,
            s: Math.sin(Math.PI * k) * (0.6 + 0.4 * Math.sin(t * 2.4 + p.phase)),
          };
        }}
      />
      {/* 6. luz fría tenue junto a la base */}
      <pointLight
        ref={lightRef}
        color="#6f7ea8"
        position={[0, groundLocalY + height * 0.25, 0]}
        distance={Math.max(2.5, radiusXZ * 4)}
        decay={2}
        intensity={0.4}
      />
    </group>,
    scene,
  );
}

function restoreDeadMaterials(records: Map<THREE.Mesh, DeadMatRecord>) {
  records.forEach((rec) => {
    if (rec.wasArray) {
      rec.mesh.material = rec.pairs.map((p) => p.orig) as unknown as THREE.Material[];
    } else {
      rec.mesh.material = rec.pairs[0].orig;
    }
    rec.pairs.forEach((p) => p.clone.dispose());
  });
  records.clear();
}

function updateBurst(
  mesh: THREE.InstancedMesh,
  parts: Float32Array,
  burstT: number,
  dt: number,
  dummy: THREE.Object3D,
) {
  if (burstT < 0 || burstT >= 1.4) {
    mesh.visible = false;
    return;
  }
  mesh.visible = true;
  const n = parts.length / 8;
  for (let i = 0; i < n; i++) {
    const o = i * 8;
    parts[o + 7] += dt;
    const age = parts[o + 7];
    const life = parts[o + 6];
    if (age < life) {
      parts[o] += parts[o + 3] * dt;
      parts[o + 1] += parts[o + 4] * dt;
      parts[o + 2] += parts[o + 5] * dt;
      parts[o + 4] -= 1.4 * dt; // gravedad suave: la ceniza cae
    }
    const k = Math.min(age / life, 1);
    const s = 0.05 * (1 - k * 0.7);
    dummy.position.set(parts[o], parts[o + 1], parts[o + 2]);
    dummy.scale.setScalar(Math.max(s, 0.0001));
    dummy.updateMatrix();
    mesh.setMatrixAt(i, dummy.matrix);
  }
  mesh.instanceMatrix.needsUpdate = true;
}

const _tmpO = new THREE.Object3D();
const _tmpC1 = new THREE.Color();
const _tmpC2 = new THREE.Color();
const _tmpC3 = new THREE.Color('#8a929e');
// Aturdido (rebuild): orbitadores-estela dorados coronando la cabeza.
// Cada orbitador = sprite de estrella (núcleo + spikes de difracción) con un
// tubo de estela que lo sigue por su plano orbital inclinado.
// ─────────────────────────────────────────────────────────────────────────────

/** Textura de estrella: núcleo incandescente + cruz de difracción. */
function stunStarTexture(): THREE.Texture {
  return cachedTex('stunstar', () => canvasTexture(128, (g) => {
    const cx = 64, cy = 64;
    // halo radial dorado
    const grad = g.createRadialGradient(cx, cy, 0, cx, cy, 62);
    grad.addColorStop(0, 'rgba(255,255,240,1)');
    grad.addColorStop(0.18, 'rgba(255,230,150,0.95)');
    grad.addColorStop(0.45, 'rgba(255,190,60,0.35)');
    grad.addColorStop(1, 'rgba(255,150,20,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, 128, 128);
    // spikes vertical/horizontal (difracción de lente)
    const spike = (x0: number, y0: number, x1: number, y1: number, w: number) => {
      const lg = g.createLinearGradient(x0, y0, x1, y1);
      lg.addColorStop(0, 'rgba(255,240,200,0)');
      lg.addColorStop(0.5, 'rgba(255,246,214,0.85)');
      lg.addColorStop(1, 'rgba(255,220,130,0)');
      g.strokeStyle = lg;
      g.lineWidth = w;
      g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.stroke();
    };
    spike(cx, 2, cx, 126, 3);
    spike(2, cy, 126, cy, 3);
    spike(cx - 44, cy - 44, cx + 44, cy + 44, 1.4);
    spike(cx + 44, cy - 44, cx - 44, cy + 44, 1.4);
  }));
}

/** Estela del orbitador: tubo con gradiente cabeza(brillante)→cola(invisible). */
function stunTrailMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    toneMapped: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    uniforms: { uTime: { value: 0 } },
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform float uTime;
      varying vec2 vUv;
      void main() {
        float head = smoothstep(0.0, 0.9, vUv.x);
        float flow = 0.65 + 0.35 * sin(vUv.x * 24.0 - uTime * 4.0);
        float across = sin(vUv.y * 3.14159);
        vec3 col = mix(vec3(0.9, 0.45, 0.05), vec3(1.0, 0.92, 0.6), vUv.x);
        gl_FragColor = vec4(col * (0.5 + 1.1 * head) * flow, across * head * head * 0.8);
      }
    `,
  });
}

export function StunnedFx({ scale, bounds }: { scale: number; bounds: TokenBounds }) {
  const spinRefs = useRef<(THREE.Group | null)[]>([]);
  const spriteRefs = useRef<(THREE.Sprite | null)[]>([]);
  const pulseRef = useRef<THREE.Mesh>(null);
  const pulseMat = useRef<THREE.MeshBasicMaterial>(null);
  const lightRef = useRef<THREE.PointLight>(null);

  // órbita esférica: sobre el polo; modelo 3D: coronando la cabeza
  const isSphere = !bounds.isModel;
  const nucY = isSphere ? bounds.centerY + bounds.radius * 1.02 : bounds.headY - 0.12 * scale;
  const orbitY = isSphere ? bounds.centerY + bounds.radius * 1.12 : bounds.headY + 0.08 * scale;
  const orbR = Math.max(0.28, bounds.radius * (isSphere ? 0.62 : 0.55));

  const starTex = useMemo(() => stunStarTexture(), []);
  const starMat = useMemo(() => new THREE.SpriteMaterial({
    map: starTex, color: '#fff3c8', transparent: true, opacity: 0.95,
    blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false,
  }), [starTex]);
  useEffect(() => () => { starTex.dispose(); starMat.dispose(); }, [starTex, starMat]);

  // 3 orbitadores: plano inclinado + órbita elíptica + estela de tubo
  const orbiters = useMemo(() => Array.from({ length: 3 }, (_, i) => {
    const arc = 1.5;
    const pts: THREE.Vector3[] = [];
    for (let k = 0; k <= 26; k++) {
      const a = -arc + (k / 26) * arc;
      pts.push(new THREE.Vector3(Math.cos(a) * orbR, 0, Math.sin(a) * orbR));
    }
    const curve = new THREE.CatmullRomCurve3(pts);
    return {
      r: orbR * (0.9 + (i % 2) * 0.18),
      dy: (i - 1) * 0.07 * scale,
      speed: (1.9 + i * 0.4) * (i === 1 ? -1 : 1),
      phase: i * 2.1,
      tiltX: 1.15 + i * 0.35,
      tiltZ: (i - 1) * 0.3,
      squash: 0.55 + (i % 2) * 0.15,
      size: 0.085 + (i % 2) * 0.03,
      trailGeo: new THREE.TubeGeometry(curve, 36, 0.0055 * scale, 5, false),
      trailMat: stunTrailMaterial(),
    };
  }), [orbR, scale]);
  useEffect(() => () => orbiters.forEach((o) => { o.trailGeo.dispose(); o.trailMat.dispose(); }), [orbiters]);

  const pulseGeo = useMemo(() => new THREE.RingGeometry(bounds.radius * 0.8, bounds.radius, 40), [bounds.radius]);
  useEffect(() => () => pulseGeo.dispose(), [pulseGeo]);

  useFrame(({ clock }) => {
    const t = clock.elapsedTime;
    orbiters.forEach((o, i) => {
      o.trailMat.uniforms.uTime.value = t;
      const g = spinRefs.current[i];
      if (g) g.rotation.y = t * o.speed + o.phase;
      const s = o.size * scale * (1 + 0.12 * Math.sin(t * 7 + i * 2.4));
      const sp = spriteRefs.current[i];
      if (sp) sp.scale.set(s * 2.2, s * 2.2, 1);
    });
    if (pulseRef.current && pulseMat.current) {
      const u = (t % 1.5) / 1.5;
      const e = 1 - Math.pow(1 - u, 2);
      pulseRef.current.scale.setScalar(0.5 + e * 1.6);
      pulseMat.current.opacity = (1 - u) * 0.28;
    }
    if (lightRef.current) {
      lightRef.current.intensity = 0.8 + Math.sin(t * 8.5) * 0.22 + Math.sin(t * 13.1) * 0.14;
    }
  });

  return (
    <group position={[0, orbitY, 0]}>
      {orbiters.map((o, i) => (
        <group key={i} rotation={[o.tiltX, 0, o.tiltZ]}>
          <group ref={(el) => { spinRefs.current[i] = el; }}>
            {/* órbita elíptica: squash en Z local */}
            <group scale={[1, 1, o.squash]}>
              <group position={[0, nucY - orbitY + o.dy, 0]}>
                {/* estrella en la cabeza del arco */}
                <sprite
                  ref={(el) => { spriteRefs.current[i] = el; }}
                  position={[o.r, 0, 0]}
                  material={starMat}
                  renderOrder={58}
                />
                {/* estela: arco de tubo detrás de la estrella */}
                <mesh geometry={o.trailGeo} material={o.trailMat} renderOrder={56} />
              </group>
            </group>
          </group>
        </group>
      ))}
      {/* halo dorado tenue alrededor de la cabeza */}
      <mesh position={[0, nucY - orbitY, 0]} renderOrder={55}>
        <sphereGeometry args={[bounds.radius * 0.9, 16, 12]} />
        <meshBasicMaterial color="#ffb830" transparent opacity={0.05} blending={THREE.AdditiveBlending} depthWrite={false} side={THREE.BackSide} />
      </mesh>
      {/* chispas doradas residuales */}
      <AmbientPoints
        count={12}
        scale={scale}
        radius={(bounds.radius / scale) * 0.8}
        baseY={nucY - orbitY - 0.1 * scale}
        height={0.3 * scale}
        dir={1}
        rate={0.4}
        sway={0.1}
        turb={2}
        orbit={1.6}
        size={0.03}
        colors={[0xfff2c0, 0xffd76a, 0xff9a1a]}
        opacity={0.7}
        additive
        twinkle={0.5}
      />
      {/* pulso de confusión en el suelo */}
      <mesh ref={pulseRef} rotation={[-Math.PI / 2, 0, 0]} position={[0, -orbitY + 0.03, 0]} renderOrder={54}>
        <primitive object={pulseGeo} attach="geometry" />
        <meshBasicMaterial ref={pulseMat} color="#ffe9a8" transparent opacity={0} blending={THREE.AdditiveBlending} depthWrite={false} side={THREE.DoubleSide} />
      </mesh>
      <pointLight ref={lightRef} color="#ffc95e" position={[0, nucY - orbitY + 0.1 * scale, 0]} distance={2.2 * scale} decay={2} intensity={1.0} />
    </group>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Maldito (rebuild v2): máscaras Ghostface espectrales en órbita.
// ─────────────────────────────────────────────────────────────────────────────

/** Textura de la máscara Ghostface: SVG rasterizado a Canvas 512x640 con
 *  capucha de humo violeta detrás, glow magenta y sombras de pómulos. */
function ghostfaceTexture(): THREE.Texture {
  return cachedTex('ghostface', () => canvasTexture(512, (g) => {
    const S = 1.7;
    const TX = (512 - 256 * S) / 2;
    const TY = (640 - 320 * S) / 2;
    g.save();
    g.translate(TX, TY);
    g.scale(S, S);
    const P = (d: string) => new Path2D(d);
    const FACE = 'M 128 22 C 182 22, 206 60, 202 108 C 198 145, 180 172, 168 214 C 158 250, 146 278, 128 282 C 110 278, 98 250, 88 214 C 76 172, 58 145, 54 108 C 50 60, 74 22, 128 22 Z';
    const EYE_L = 'M 114 108 C 104 92, 76 100, 70 132 C 66 154, 82 162, 92 146 C 102 130, 118 122, 114 108 Z';
    const EYE_R = 'M 142 108 C 152 92, 180 100, 186 132 C 190 154, 174 162, 164 146 C 154 130, 138 122, 142 108 Z';
    const NOSE = 'M 128 134 C 134 144, 138 158, 134 166 C 131 170, 129 162, 128 162 C 127 162, 125 170, 122 166 C 118 158, 122 144, 128 134 Z';
    const MOUTH = 'M 128 180 C 144 180, 148 196, 144 218 C 140 240, 138 260, 128 262 C 118 260, 116 240, 112 218 C 108 196, 112 180, 128 180 Z';
    // 1) capucha: misma silueta agrandada, violeta casi negro → púrpura
    g.save();
    g.translate(128, 150);
    g.scale(1.14, 1.14);
    g.translate(-128, -150);
    const hoodGrad = g.createRadialGradient(128, 140, 30, 128, 150, 190);
    hoodGrad.addColorStop(0, '#2a0a45');
    hoodGrad.addColorStop(0.6, '#160024');
    hoodGrad.addColorStop(1, '#4a0072');
    g.fillStyle = hoodGrad;
    g.fill(P(FACE));
    g.restore();
    // 2) máscara facial: pálido espectral → magenta neón, con glow magenta
    g.save();
    g.shadowColor = '#e83cff';
    g.shadowBlur = 24;
    const faceGrad = g.createRadialGradient(128, 120, 20, 128, 150, 175);
    faceGrad.addColorStop(0, '#fff0ff');
    faceGrad.addColorStop(0.45, '#f7d9ff');
    faceGrad.addColorStop(0.8, '#e83cff');
    faceGrad.addColorStop(1, '#c218ff');
    g.fillStyle = faceGrad;
    g.fill(P(FACE));
    g.restore();
    // sombras de pómulos (volumen hundido)
    if ('filter' in g) (g as CanvasRenderingContext2D & { filter: string }).filter = 'blur(7px)';
    g.fillStyle = 'rgba(122,0,184,0.35)';
    g.beginPath(); g.ellipse(96, 185, 20, 30, -0.15, 0, Math.PI * 2); g.fill();
    g.beginPath(); g.ellipse(160, 185, 20, 30, 0.15, 0, Math.PI * 2); g.fill();
    if ('filter' in g) (g as CanvasRenderingContext2D & { filter: string }).filter = 'none';
    // 3) facciones: vacío abisal #090012
    g.fillStyle = '#090012';
    g.fill(P(EYE_L));
    g.fill(P(EYE_R));
    g.fill(P(NOSE));
    g.fill(P(MOUTH));
    g.restore();
  }, 640));
}

/** Halo radial magenta para el sprite detrás de cada máscara. */
function cursedHaloTexture(): THREE.Texture {
  return cachedTex('cursedhalo', () => canvasTexture(128, (g) => {
    const grad = g.createRadialGradient(64, 64, 4, 64, 64, 62);
    grad.addColorStop(0, 'rgba(232,60,255,0.55)');
    grad.addColorStop(0.5, 'rgba(160,40,220,0.22)');
    grad.addColorStop(1, 'rgba(120,20,180,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, 128, 128);
  }));
}

/** Shader de la máscara: distorsión sutil solo en la mitad inferior (la
 *  capucha se deshilacha en humo) + disolución en el borde inferior.
 *  NormalBlending: los ojos/boca negros deben leerse, no lavarse. */
function ghostMaskMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    toneMapped: false,
    side: THREE.DoubleSide,
    uniforms: { uTime: { value: 0 }, uMap: { value: ghostfaceTexture() }, uOpacity: { value: 1 } },
    vertexShader: `
      uniform float uTime;
      varying vec2 vUv;
      void main() {
        vUv = uv;
        vec3 p = position;
        // vaivén orgánico solo en la mitad inferior (capucha → humo)
        float lower = smoothstep(0.5, 0.0, uv.y);
        p.x += sin(uTime * 2.1 + uv.y * 9.0) * 0.014 * lower;
        p.y += cos(uTime * 1.7 + uv.x * 7.0) * 0.009 * lower;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
      }
    `,
    fragmentShader: `
      uniform sampler2D uMap;
      uniform float uTime;
      uniform float uOpacity;
      varying vec2 vUv;
      void main() {
        vec4 tex = texture2D(uMap, vUv);
        if (tex.a < 0.02) discard;
        // la base de la capucha se deshace en humo
        float edge = smoothstep(0.0, 0.12, vUv.y + sin(vUv.x * 34.0 + uTime * 2.4) * 0.025);
        float shimmer = 0.92 + 0.08 * sin(uTime * 2.0 + vUv.y * 18.0);
        gl_FragColor = vec4(tex.rgb, tex.a * edge * shimmer * uOpacity);
      }
    `,
  });
}


/** Maldito: 4 máscaras Ghostface en órbita 360° real alrededor del centro
 *  visual del token. Se renderiza vía portal en la escena (espacio mundo,
 *  escala 1) para que la posición/tamaño salgan de getVisualTokenBounds y la
 *  oclusión sea la del depth buffer, no de renderOrder. */
export function CursedFx({ bounds, rootRef }: { bounds: TokenBounds; rootRef?: React.RefObject<THREE.Group | null> }) {
  const scene = useThree((s) => s.scene);
  const camera = useThree((s) => s.camera);
  const portalRef = useRef<THREE.Group>(null);
  const ghostRefs = useRef<(THREE.Group | null)[]>([]);
  const lightRef = useRef<THREE.PointLight>(null);
  const [vb, setVb] = useState<VisualTokenBounds | null>(null);
  const vbRef = useRef<VisualTokenBounds | null>(null);
  const groundYRef = useRef(0);
  const frameRef = useRef(0);

  const maskMats = useMemo(() => [0, 1, 2, 3].map(() => ghostMaskMaterial()), []);
  const haloMat = useMemo(() => new THREE.SpriteMaterial({
    map: cursedHaloTexture(), color: '#d946ef', transparent: true, opacity: 0.35,
    blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false,
  }), []);
  // estela de humo: PUFFS sprites por fantasma, cabeza magenta → cola humo
  // oscuro. Materiales compartidos por índice k entre los 4 fantasmas.
  const PUFFS = 18;
  const puffMats = useMemo(() => Array.from({ length: PUFFS }, (_, k) => {
    const f = k / (PUFFS - 1);
    const mat = new THREE.SpriteMaterial({
      map: smokeTexture(), transparent: true, depthWrite: false, depthTest: true,
      blending: THREE.NormalBlending, toneMapped: false,
    });
    mat.color.set('#e83cff').lerp(new THREE.Color('#160024'), Math.pow(f, 0.8));
    mat.opacity = 0.95 * Math.pow(1 - f, 1.1);
    return mat;
  }), [PUFFS]);
  const puffJitter = useMemo(() => Array.from({ length: PUFFS }, () => ({
    jx: (Math.random() - 0.5) * 0.22,
    jz: (Math.random() - 0.5) * 0.22,
    ms: 0.8 + Math.random() * 0.5,
  })), [PUFFS]);
  const puffRefs = useRef<(THREE.Sprite | null)[]>([]);
  useEffect(() => () => {
    maskMats.forEach((m) => m.dispose());
    haloMat.dispose(); // la textura es cachedTex compartida: no disponerla
    puffMats.forEach((m) => m.dispose());
  }, [maskMats, haloMat, puffMats]);

  // medidas derivadas de los bounds visuales (mundo)
  const isModel = vb ? !vb.isSpherical : bounds.isModel;
  const radiusXZ = vb ? vb.radiusXZ : bounds.radius;
  const height = vb ? vb.height : bounds.topY;
  const orbitR = radiusXZ * (isModel ? 1.1 : 1.15);
  const yOff = isModel ? height * 0.08 : 0;
  const vertWave = isModel ? height * 0.14 : radiusXZ * 0.25;
  const ghostH = isModel ? height * 0.28 : radiusXZ * 0.65;
  const ghostW = ghostH * 0.8;

  const ghosts = useMemo(() => [0, 1, 2, 3].map((i) => ({
    phase: (i / 4) * Math.PI * 2,
    speed: 0.85 + i * 0.14,
  })), []);

  useFrame(({ clock }) => {
    const t = clock.elapsedTime;
    maskMats.forEach((m) => { m.uniforms.uTime.value = t; });
    // bounds vivos: recalcular cada ~12 frames (~5/s, solo con el estado activo)
    frameRef.current += 1;
    const root = rootRef?.current;
    if (root && (frameRef.current % 12 === 1 || !vbRef.current)) {
      const nvb = getVisualTokenBounds(root);
      if (nvb) {
        vbRef.current = nvb;
        setVb(nvb);
      } else if (!vbRef.current) {
        // fallback proxy: raíz del token + bounds calculados a mano
        const p = root.getWorldPosition(new THREE.Vector3());
        groundYRef.current = p.y;
        const fb: VisualTokenBounds = {
          worldCenter: new THREE.Vector3(p.x, p.y + bounds.centerY, p.z),
          worldSize: new THREE.Vector3(bounds.radius * 2, bounds.topY, bounds.radius * 2),
          radiusXZ: bounds.radius,
          height: bounds.topY,
          isSpherical: !bounds.isModel,
        };
        vbRef.current = fb;
        setVb(fb);
      }
    }
    const cur = vbRef.current;
    const portal = portalRef.current;
    if (!cur || !portal) return;
    portal.position.copy(cur.worldCenter);
    if (root) groundYRef.current = root.getWorldPosition(_tmpV).y;
    const camDir = _tmpV2.copy(camera.position).sub(cur.worldCenter).normalize();

    ghosts.forEach((g, i) => {
      const angle = g.phase + t * g.speed;
      const lx = Math.cos(angle) * orbitR;
      const lz = Math.sin(angle) * orbitR;
      const ly = yOff + Math.sin(angle * 2 + g.phase) * vertWave;
      const gm = ghostRefs.current[i];
      if (gm) gm.position.set(lx, ly, lz);
      // estela de humo: anillas de sprites detrás del fantasma sobre el mismo
      // arco orbital; cada una con su ángulo/altura propios (oleaje orgánico)
      for (let k = 0; k < PUFFS; k++) {
        const sp = puffRefs.current[i * PUFFS + k];
        if (!sp) continue;
        const ak = angle - 0.13 * k;
        const rr = orbitR * (0.965 - 0.05 * (k / PUFFS));
        const j = puffJitter[k];
        const py = yOff + Math.sin(ak * 2 + g.phase) * vertWave
          + Math.sin(t * 1.3 + k * 2.1 + i * 1.7) * 0.035 * radiusXZ;
        sp.position.set(
          Math.cos(ak) * rr + j.jx * ghostH,
          py,
          Math.sin(ak) * rr + j.jz * ghostH,
        );
        const s = ghostH * (0.5 + 0.6 * (k / PUFFS)) * j.ms
          * (1 + 0.08 * Math.sin(t * 2.2 + k * 1.3));
        sp.scale.set(s, s, 1);
      }
      // dim al pasar por la mitad trasera respecto a la cámara
      _tmpV.set(lx, ly * 0.4, lz).normalize();
      const behind = _tmpV.dot(camDir) < 0;
      const target = behind ? 0.78 : 1;
      const u = maskMats[i].uniforms.uOpacity;
      u.value += (target - u.value) * 0.08;
    });
    if (lightRef.current) {
      lightRef.current.intensity = 0.7 + Math.sin(t * 1.8) * 0.25 + Math.sin(t * 4.3) * 0.1;
    }
  });

  return createPortal(
    <group ref={portalRef}>
      {ghosts.map((_, i) => (
        <group key={i} ref={(el) => { ghostRefs.current[i] = el; }}>
          <Billboard>
            <sprite material={haloMat} scale={[ghostH * 1.5, ghostH * 1.9, 1]} />
            <mesh material={maskMats[i]}>
              <planeGeometry args={[ghostW, ghostH]} />
            </mesh>
          </Billboard>
        </group>
      ))}
      {/* estelas de humo: 14 sprites por fantasma siguiendo el arco orbital */}
      {ghosts.map((_, i) => (
        <group key={`p${i}`}>
          {Array.from({ length: PUFFS }, (_, k) => (
            <sprite
              key={k}
              ref={(el) => { puffRefs.current[i * PUFFS + k] = el; }}
              material={puffMats[k]}
            />
          ))}
        </group>
      ))}
      {/* chispas de alma residuales (coords mundo) */}
      <AmbientPoints
        count={14}
        scale={1}
        radius={radiusXZ * 1.1}
        baseY={(vb ? groundYRef.current - vb.worldCenter.y : -bounds.centerY) + 0.05}
        height={Math.max(height, radiusXZ) * 1.1}
        dir={1}
        rate={0.28}
        sway={0.1}
        turb={2.4}
        orbit={1.1}
        size={0.045}
        colors={[0xd946ef, 0xf0abfc, 0x7c3aed]}
        opacity={0.65}
        additive
        twinkle={0.5}
      />
      <pointLight
        ref={lightRef}
        color="#d946ef"
        position={[0, isModel ? height * 0.45 : 0, 0]}
        distance={Math.max(2.2, radiusXZ * 4)}
        decay={2}
        intensity={0.7}
      />
    </group>,
    scene,
  );
}

const _tmpV = new THREE.Vector3();
const _tmpV2 = new THREE.Vector3();
