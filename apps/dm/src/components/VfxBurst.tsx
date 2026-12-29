import { useEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { MELEE_VFX, memoByKey, seededRandom, type VfxType } from '../lib/vfxParticles';
import { playVfxSound } from '../lib/vfxSound';

export interface VfxEffect {
  id: number;
  type: VfxType;
  from: [number, number, number];
  to: [number, number, number];
  duration: number;
  startedAt?: number;
  /** Puntos [x,z] de tokens dentro del área (lluvia de flechas): destellos por impacto. */
  areaPoints?: [number, number][];
  /** Altura Y del medio del modelo 3D en `from`/`to` (coords locales del efecto). Solo si el token es GLTF medido; si no, undefined y se usa la altura fija. */
  anchorFromY?: number;
  anchorToY?: number;
  /** Altura del piso bajo `from`/`to` (coords locales del efecto): los decalcos
   *  de suelo (discos, anillos, manchas) se apoyan acá en vez de en y=0, así un
   *  submapa elevado no los deja enterrados. Sin definir → offsetY (mapa base). */
  groundFromY?: number;
  groundToY?: number;
}

/** Radio del área de efecto used para areaPoints (lluvia de flechas). */
export const VFX_AREA_RADIUS = 3;

export type VfxPose = {
  position: [number, number, number];
  direction: [number, number, number];
};

export function vfxEmitterPose(
  type: VfxType,
  t: number,
  from: [number, number, number],
  to: [number, number, number],
  offsetY = 0,
): VfxPose {
  const preset = MOTION[type];
  const flight = FLIGHT[type] ?? 1;
  const k = Math.min(1, Math.max(0, t / flight));
  const dx = to[0] - from[0];
  const dz = to[2] - from[2];
  if (preset === 'impact' || preset === 'strike') {
    return { position: [to[0], to[1] + offsetY, to[2]], direction: [0, 1, 0] };
  }
  if (preset === 'stream') {
    const len = Math.hypot(dx, dz) || 1;
    return {
      position: [from[0], from[1] + offsetY, from[2]],
      direction: [dx / len, 0, dz / len],
    };
  }
  const flat = Math.hypot(dx, dz) || 1;
  const arc = ARC[type];
  return {
    position: [
      from[0] + dx * k,
      from[1] + offsetY + (to[1] - from[1]) * k + Math.sin(k * Math.PI) * arc,
      from[2] + dz * k,
    ],
    direction: [dx / flat, (Math.cos(k * Math.PI) * arc * Math.PI) / (flat * flight), dz / flat],
  };
}

const MOTION: Record<VfxType, 'projectile' | 'impact' | 'stream' | 'strike'> = {
  fire: 'projectile', ice: 'projectile', lightning: 'projectile', heal: 'impact', void: 'impact',
  flamethrower: 'stream', thunder: 'strike', meteor: 'projectile', frostnova: 'impact',
  poison: 'projectile', holy: 'impact', shadow: 'impact', arcane: 'impact',
  arrow: 'projectile', arrowrain: 'impact', throwingknife: 'projectile', javelin: 'projectile',
  slash: 'projectile', cleave: 'projectile', punch: 'projectile', slam: 'projectile',
  gunshot: 'projectile', burstfire: 'stream',
  chainlightning: 'stream', icespear: 'projectile', hail: 'impact', earthquake: 'impact',
  vines: 'impact', bleed: 'impact', toxiccloud: 'impact', sonicwave: 'impact',
  forcepush: 'stream', gravityfield: 'impact', barrier: 'impact', lifedrain: 'impact', hex: 'impact',
  torch: 'impact',
};

const ARC: Record<VfxType, number> = {
  fire: 1.6, ice: 0.9, lightning: 0.15, heal: 0, void: 0, flamethrower: 0,
  thunder: 0, meteor: 2.6, frostnova: 0, poison: 0.7, holy: 0, shadow: 0, arcane: 0,
  arrow: 0.22, arrowrain: 0, throwingknife: 0.5, javelin: 1.3,
  slash: 0.1, cleave: 0.15, punch: 0.05, slam: 0.2, gunshot: 0, burstfire: 0,
  chainlightning: 0, icespear: 0.7, hail: 0, earthquake: 0, vines: 0, bleed: 0,
  toxiccloud: 0, sonicwave: 0, forcepush: 0, gravityfield: 0, barrier: 0, lifedrain: 0, hex: 0,
  torch: 0,
};

const FLIGHT: Partial<Record<VfxType, number>> = { arrow: 0.62, javelin: 0.7, icespear: 0.68, gunshot: 0.14 };

type SpriteKind = 'soft' | 'flame' | 'smoke' | 'spark' | 'shard' | 'rune' | 'arrow' | 'blade' | 'bullet' | 'dart';

function makeSprite(kind: SpriteKind): THREE.Texture {
  const atlas = (kind === 'soft' || kind === 'smoke') ? 2 : 1; // 2x2 variants
  const size = atlas === 2 ? 128 : 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const rnd = seededRandom(kind.length * 7919);

  if (kind === 'soft' || kind === 'smoke') {
    const tile = size / 2;
    for (let ty = 0; ty < 2; ty++) {
      for (let tx = 0; tx < 2; tx++) {
        ctx.save();
        ctx.translate(tx * tile + tile / 2, ty * tile + tile / 2);
        const puffs = kind === 'soft' ? 6 : 9;
        for (let i = 0; i < puffs; i++) {
          const x = (rnd() - 0.5) * (kind === 'soft' ? 14 : 18);
          const y = (rnd() - 0.5) * (kind === 'soft' ? 14 : 18);
          const r = kind === 'soft' ? (8 + rnd() * 14) : (8 + rnd() * 12);
          const g = ctx.createRadialGradient(x, y, 0, x, y, r);
          g.addColorStop(0, 'rgba(255,255,255,1)');
          g.addColorStop(0.25, 'rgba(255,255,255,0.92)');
          g.addColorStop(0.6, 'rgba(255,255,255,0.32)');
          g.addColorStop(1, 'rgba(255,255,255,0)');
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.arc(x, y, r, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      }
    }
    const img = ctx.getImageData(0, 0, size, size);
    const d = img.data;
    for (let i = 0; i < d.length; i += 4) {
      const n = 0.68 + rnd() * 0.32;
      d[i + 3] = Math.floor(d[i + 3] * n);
    }
    ctx.putImageData(img, 0, 0);
  } else if (kind === 'flame') {
    for (let i = 0; i < 10; i++) {
      const x = (rnd() - 0.5) * 10;
      const y = -10 + rnd() * 26;
      const r = 10 + rnd() * 14;
      const g = ctx.createRadialGradient(x, y - r * 0.25, 0, x, y, r);
      g.addColorStop(0, 'rgba(255,255,255,0.95)');
      g.addColorStop(0.35, 'rgba(255,255,255,0.55)');
      g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }
    const hot = ctx.createRadialGradient(0, -8, 0, 0, -2, 18);
    hot.addColorStop(0, 'rgba(255,255,255,0.95)');
    hot.addColorStop(0.45, 'rgba(255,255,255,0.35)');
    hot.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = hot;
    ctx.beginPath();
    ctx.arc(0, -2, 18, 0, Math.PI * 2);
    ctx.fill();
  } else if (kind === 'spark') {
    const g = ctx.createLinearGradient(0, -31, 0, 31);
    g.addColorStop(0, '#ffffff00');
    g.addColorStop(0.42, '#ffffff66');
    g.addColorStop(0.5, '#ffffff');
    g.addColorStop(0.58, '#ffffff66');
    g.addColorStop(1, '#ffffff00');
    ctx.fillStyle = g;
    ctx.fillRect(-2.5, -31, 5, 62);
    const h = ctx.createRadialGradient(0, 0, 0, 0, 0, 16);
    h.addColorStop(0, '#ffffffee');
    h.addColorStop(1, '#ffffff00');
    ctx.fillStyle = h;
    ctx.beginPath();
    ctx.arc(0, 0, 16, 0, Math.PI * 2);
    ctx.fill();
  } else if (kind === 'shard') {
    const g = ctx.createLinearGradient(-10, -28, 12, 26);
    g.addColorStop(0, '#ffffff');
    g.addColorStop(0.45, '#ffffffcc');
    g.addColorStop(1, '#ffffff44');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(0, -30);
    ctx.lineTo(10, -6);
    ctx.lineTo(5, 26);
    ctx.lineTo(-7, 10);
    ctx.lineTo(-9, -8);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1.4;
    ctx.stroke();
  } else if (kind === 'arrow') {
    const shaft = ctx.createLinearGradient(0, -28, 0, 22);
    shaft.addColorStop(0, '#ffffff');
    shaft.addColorStop(0.55, '#ffffffcc');
    shaft.addColorStop(1, '#ffffff44');
    ctx.fillStyle = shaft;
    ctx.fillRect(-2, -18, 4, 40);
    ctx.beginPath();
    ctx.moveTo(0, -31);
    ctx.lineTo(7, -15);
    ctx.lineTo(-7, -15);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(-2, 16);
    ctx.lineTo(-9, 24);
    ctx.moveTo(2, 16);
    ctx.lineTo(9, 24);
    ctx.stroke();
  } else if (kind === 'blade') {
    const g = ctx.createLinearGradient(-24, -18, 24, 18);
    g.addColorStop(0, '#ffffff44');
    g.addColorStop(0.5, '#ffffff');
    g.addColorStop(1, '#ffffff66');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(-25, 16);
    ctx.quadraticCurveTo(0, -32, 25, 16);
    ctx.quadraticCurveTo(0, -6, -25, 16);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1.5;
    ctx.stroke();
  } else if (kind === 'bullet') {
    // trazador horizontal centrado: brillante a lo largo de casi toda la longitud, cabeza más intensa a la derecha (u=1 = frente de vuelo)
    ctx.save();
    ctx.translate(size / 2, size / 2);
    const g = ctx.createLinearGradient(-26, 0, 26, 0);
    g.addColorStop(0, '#ffffff00');
    g.addColorStop(0.15, '#ffffff60');
    g.addColorStop(0.5, '#ffffffcc');
    g.addColorStop(0.82, '#ffffff');
    g.addColorStop(1, '#ffffff');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.ellipse(0, 0, 27, 17, 0, 0, Math.PI * 2);
    ctx.fill();
    const h = ctx.createRadialGradient(15, 0, 0, 15, 0, 15);
    h.addColorStop(0, '#ffffff');
    h.addColorStop(1, '#ffffff00');
    ctx.fillStyle = h;
    ctx.beginPath();
    ctx.arc(15, 0, 15, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  } else if (kind === 'dart') {
    // flecha horizontal centrada: punta a la derecha (u=1), asta y plumas a la izquierda
    ctx.save();
    ctx.translate(size / 2, size / 2);
    ctx.globalAlpha = 0.28;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(-27, -11, 52, 22);
    ctx.globalAlpha = 1;
    const shaft = ctx.createLinearGradient(-27, 0, 20, 0);
    shaft.addColorStop(0, '#ffffff66');
    shaft.addColorStop(0.6, '#ffffffdd');
    shaft.addColorStop(1, '#ffffff');
    ctx.fillStyle = shaft;
    ctx.fillRect(-27, -5.5, 46, 11);
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.moveTo(24, 0);
    ctx.lineTo(8, -8);
    ctx.lineTo(8, 8);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = '#ffffffbb';
    ctx.lineWidth = 3;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(-27, 0);
    ctx.lineTo(-36, -8);
    ctx.moveTo(-27, 0);
    ctx.lineTo(-36, 8);
    ctx.stroke();
    ctx.restore();
  } else {
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 4;
    ctx.beginPath();
    for (let i = 0; i <= 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      const x = Math.cos(a) * 24;
      const y = Math.sin(a) * 24;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(-24, 0);
    ctx.lineTo(24, 0);
    ctx.moveTo(0, -24);
    ctx.lineTo(0, 24);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

function getSprite(kind: SpriteKind): THREE.Texture {
  return memoByKey(`vfx-sprite-${kind}`, () => makeSprite(kind));
}

/** Une geometrías indexadas en una sola (position/normal/uv + index con offset). */
function mergeGeoms(geos: THREE.BufferGeometry[]): THREE.BufferGeometry {
  let vCount = 0;
  let iCount = 0;
  for (const g of geos) {
    vCount += g.attributes.position.count;
    iCount += g.index ? g.index.count : 0;
  }
  const pos = new Float32Array(vCount * 3);
  const norm = new Float32Array(vCount * 3);
  const uv = new Float32Array(vCount * 2);
  const idx = new Uint32Array(iCount);
  let vo = 0;
  let io = 0;
  for (const g of geos) {
    pos.set(g.attributes.position.array as Float32Array, vo * 3);
    norm.set(g.attributes.normal.array as Float32Array, vo * 3);
    if (g.attributes.uv) uv.set(g.attributes.uv.array as Float32Array, vo * 2);
    const gi = g.index!;
    for (let i = 0; i < gi.count; i++) idx[io + i] = gi.getX(i) + vo;
    vo += g.attributes.position.count;
    io += gi.count;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(norm, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  out.setIndex(new THREE.BufferAttribute(idx, 1));
  return out;
}

/** Geometrías de hielo: base en y=0, altura ~1 (se escala por instancia). */
function meshGeometry(kind: MeshKind): THREE.BufferGeometry {
  switch (kind) {
    case 'crystal': {
      const body = new THREE.CylinderGeometry(0.36, 0.55, 0.72, 6);
      body.translate(0, 0.36, 0);
      const tip = new THREE.ConeGeometry(0.36, 0.5, 6);
      tip.translate(0, 0.97, 0);
      return mergeGeoms([body, tip]);
    }
    case 'spear': {
      const shaft = new THREE.CylinderGeometry(0.05, 0.085, 0.85, 6);
      shaft.translate(0, 0.425, 0);
      const tip = new THREE.ConeGeometry(0.05, 0.42, 6);
      tip.translate(0, 1.06, 0);
      return mergeGeoms([shaft, tip]);
    }
    case 'hail':
      return new THREE.IcosahedronGeometry(0.5, 0);
    case 'chip':
      return new THREE.TetrahedronGeometry(0.4);
    case 'frag':
      return new THREE.ConeGeometry(0.3, 0.75, 5);
    case 'tendril': {
      // zarcillo oscuro: tubo curvo que nace en el piso y se enrosca hacia arriba
      const pts: THREE.Vector3[] = [];
      const trnd = seededRandom(555);
      for (let i = 0; i <= 10; i++) {
        const t = i / 10;
        const wob = Math.sin(t * 9 + trnd() * 6) * 0.16 * t;
        pts.push(new THREE.Vector3(wob, t * 1.25, Math.cos(t * 7 + trnd() * 4) * 0.14 * t));
      }
      return new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 14, 0.045, 5, false);
    }
  }
}

/** Material de hielo: flatShading + clearcoat (especular) + leve emisivo frío. */
function meshMaterial(cfg: LayerCfg): THREE.MeshPhysicalMaterial {
  return new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(cfg.colors[0]),
    transparent: true,
    opacity: cfg.opacity,
    roughness: 0.28,
    metalness: 0.06,
    flatShading: true,
    clearcoat: 0.9,
    clearcoatRoughness: 0.22,
    emissive: new THREE.Color(cfg.colors[1] ?? cfg.colors[0]),
    emissiveIntensity: 0.3,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
}

/** Textura procedural de escarcha (copo de 6 brazos con ramificaciones), blanco-cian. */
function makeFrostTexture(): THREE.Texture {
  return memoByKey('vfx-frost-tex', () => {
    const size = 256;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d')!;
    const cx = size / 2;
    const cy = size / 2;
    const rnd = seededRandom(20260214);
    ctx.lineCap = 'round';
    const arms = 6 + Math.floor(rnd() * 3);
    for (let a = 0; a < arms; a++) {
      const ang = (a / arms) * Math.PI * 2 + rnd() * 0.12;
      const len = size * (0.36 + rnd() * 0.1);
      const dx = Math.cos(ang);
      const dy = Math.sin(ang);
      // brazo principal
      ctx.strokeStyle = 'rgba(255,255,255,0.9)';
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx + dx * len, cy + dy * len);
      ctx.stroke();
      // ramificaciones a 60°
      for (let k = 1; k <= 3; k++) {
        const t = 0.35 + k * 0.18;
        const bx = cx + dx * len * t;
        const by = cy + dy * len * t;
        const bl = len * (0.34 - k * 0.07) * (0.8 + rnd() * 0.4);
        for (const s of [-1, 1]) {
          const ba = ang + s * (Math.PI / 3) + (rnd() - 0.5) * 0.2;
          ctx.strokeStyle = `rgba(255,255,255,${0.75 - k * 0.14})`;
          ctx.lineWidth = Math.max(1.5, 4 - k);
          ctx.beginPath();
          ctx.moveTo(bx, by);
          ctx.lineTo(bx + Math.cos(ba) * bl, by + Math.sin(ba) * bl);
          ctx.stroke();
        }
      }
      // gemación central del brazo
      ctx.fillStyle = 'rgba(255,255,255,0.85)';
      ctx.beginPath();
      ctx.arc(cx + dx * len * 0.55, cy + dy * len * 0.55, 3.2, 0, Math.PI * 2);
      ctx.fill();
    }
    // hexágono tenue
    ctx.strokeStyle = 'rgba(255,255,255,0.35)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    for (let i = 0; i <= 6; i++) {
      const ang = (i / 6) * Math.PI * 2 - Math.PI / 2;
      const x = cx + Math.cos(ang) * size * 0.3;
      const y = cy + Math.sin(ang) * size * 0.3;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  });
}

function getFrostTexture(): THREE.Texture {
  return makeFrostTexture();
}

/** Manchas orgánicas (sangre): gradiente radial + lóbulos desplazados + satélites. */
function makeStainTexture(): THREE.Texture {
  return memoByKey('vfx-stain-tex', () => {
    const size = 256;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d')!;
    const cx = size / 2;
    const cy = size / 2;
    const rnd = seededRandom(77123);
    // cuerpo principal: gradiente suave
    const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, size * 0.42);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.55, 'rgba(255,255,255,0.85)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(cx, cy, size * 0.42, 0, Math.PI * 2);
    ctx.fill();
    // lóbulos irregulares (mancha no circular)
    for (let i = 0; i < 7; i++) {
      const a = rnd() * Math.PI * 2;
      const d = size * (0.1 + rnd() * 0.22);
      const r = size * (0.05 + rnd() * 0.12);
      const lg = ctx.createRadialGradient(cx + Math.cos(a) * d, cy + Math.sin(a) * d, 0, cx + Math.cos(a) * d, cy + Math.sin(a) * d, r);
      lg.addColorStop(0, 'rgba(255,255,255,0.9)');
      lg.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = lg;
      ctx.beginPath();
      ctx.arc(cx + Math.cos(a) * d, cy + Math.sin(a) * d, r, 0, Math.PI * 2);
      ctx.fill();
    }
    // satélites pequeños alrededor
    for (let i = 0; i < 10; i++) {
      const a = rnd() * Math.PI * 2;
      const d = size * (0.3 + rnd() * 0.16);
      const r = size * (0.015 + rnd() * 0.03);
      ctx.fillStyle = 'rgba(255,255,255,0.85)';
      ctx.beginPath();
      ctx.arc(cx + Math.cos(a) * d, cy + Math.sin(a) * d, r, 0, Math.PI * 2);
      ctx.fill();
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  });
}

function getStainTexture(): THREE.Texture {
  return makeStainTexture();
}

/** Fibra vegetal vertical para el bump de las enredaderas (streaks + motas). */
function makeFiberTexture(): THREE.Texture {
  return memoByKey('vfx-fiber-tex', () => {
    const w = 128, h = 128;
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#808080';
    ctx.fillRect(0, 0, w, h);
    const rnd = seededRandom(90210);
    // vetas verticales onduladas (fibra de tallo)
    for (let i = 0; i < 90; i++) {
      const x0 = rnd() * w;
      const amp = 1 + rnd() * 4;
      const per = 30 + rnd() * 60;
      const dark = rnd() > 0.45;
      ctx.strokeStyle = dark ? 'rgba(40,40,40,0.5)' : 'rgba(210,210,210,0.4)';
      ctx.lineWidth = 0.6 + rnd() * 1.6;
      ctx.beginPath();
      for (let y = 0; y <= h; y += 4) {
        const x = x0 + Math.sin((y / per) * Math.PI * 2 + x0) * amp;
        if (y === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
    }
    // motas/orgános
    for (let i = 0; i < 220; i++) {
      ctx.fillStyle = `rgba(${rnd() > 0.5 ? '230,230,230' : '30,30,30'},${0.15 + rnd() * 0.3})`;
      ctx.fillRect(rnd() * w, rnd() * h, 1 + rnd() * 2, 1 + rnd() * 3);
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(3, 6);
    return tex;
  });
}

function getFiberTexture(): THREE.Texture {
  return makeFiberTexture();
}

/** Círculo de runas/polígonos sagrados o arcanos sobre el piso (blanco, se tinta por material). */
function makeGlyphTexture(kind: 'runes' | 'sigil'): THREE.Texture {
  return memoByKey(`vfx-glyph-${kind}`, () => {
    const size = 512;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d')!;
    const cx = size / 2;
    const cy = size / 2;
    const rnd = seededRandom(kind === 'runes' ? 4242 : 9090);
    ctx.strokeStyle = 'rgba(255,255,255,0.95)';
    ctx.fillStyle = 'rgba(255,255,255,0.95)';
    ctx.lineCap = 'round';
    // anillos concéntricos
    for (const rr of [0.46, 0.36, 0.2]) {
      ctx.lineWidth = rr === 0.2 ? 5 : 7;
      ctx.beginPath();
      ctx.arc(cx, cy, size * rr, 0, Math.PI * 2);
      ctx.stroke();
    }
    // runas alrededor del anillo medio
    const runes = kind === 'runes' ? 16 : 12;
    for (let i = 0; i < runes; i++) {
      const a = (i / runes) * Math.PI * 2;
      const x = cx + Math.cos(a) * size * 0.41;
      const y = cy + Math.sin(a) * size * 0.41;
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(a + Math.PI / 2);
      ctx.lineWidth = 6;
      // glifo: 2-4 trazos aleatorios tipo runa
      const strokes = 2 + Math.floor(rnd() * 3);
      ctx.beginPath();
      for (let s = 0; s < strokes; s++) {
        const x1 = (rnd() - 0.5) * 26;
        const y1 = -14 + rnd() * 8;
        const x2 = (rnd() - 0.5) * 26;
        const y2 = 14 - rnd() * 8;
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
      }
      ctx.stroke();
      ctx.restore();
    }
    if (kind === 'sigil') {
      // hexagrama + líneas radiales (magia geométrica)
      ctx.lineWidth = 6;
      for (const off of [0, Math.PI / 3]) {
        ctx.beginPath();
        for (let i = 0; i <= 3; i++) {
          const a = off + (i / 3) * Math.PI * 2 - Math.PI / 2;
          const x = cx + Math.cos(a) * size * 0.3;
          const y = cy + Math.sin(a) * size * 0.3;
          if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
        }
        ctx.stroke();
      }
      // radios
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2;
        ctx.beginPath();
        ctx.moveTo(cx + Math.cos(a) * size * 0.2, cy + Math.sin(a) * size * 0.2);
        ctx.lineTo(cx + Math.cos(a) * size * 0.36, cy + Math.sin(a) * size * 0.36);
        ctx.stroke();
      }
    } else {
      // estrella central sagrada
      ctx.lineWidth = 5;
      ctx.beginPath();
      for (let i = 0; i <= 8; i++) {
        const a = (i / 8) * Math.PI * 4 - Math.PI / 2;
        const r = i % 2 === 0 ? size * 0.13 : size * 0.05;
        const x = cx + Math.cos(a) * r;
        const y = cy + Math.sin(a) * r;
        if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.stroke();
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  });
}

function getGlyphTexture(kind: 'runes' | 'sigil'): THREE.Texture {
  return makeGlyphTexture(kind);
}

type Mode = 'head' | 'trail' | 'burst' | 'recoil' | 'stream' | 'rise' | 'riseFrom' | 'implode' | 'orbit' | 'rain' | 'siphon' | 'chain' | 'shot' | 'fall' | 'burstArea' | 'burstPoints' | 'grow' | 'bounce' | 'spiralIn' | 'blood';

/** Geometrías 3D instanciadas (cristales, piedritas, lanza, zarcillos). Si está, la capa usa InstancedMesh en vez de Points. */
type MeshKind = 'crystal' | 'chip' | 'hail' | 'spear' | 'frag' | 'tendril';

type LayerCfg = {
  kind: SpriteKind;
  mode: Mode;
  count: number;
  colors: [number, number, number];
  birth: [number, number];
  birthSec?: [number, number]; // override absoluto en segundos (pulsos de sangre, bruma)
  life: [number, number];
  size: [number, number];
  speed: [number, number];
  spread: number;
  rise: number;
  gravity: number;
  drag: number;
  radius: number;
  spin: number;
  glow: number;
  opacity: number;
  endScale: number;
  additive: boolean;
  oriented: boolean;
  spawnHeight: number;
  arrival: boolean;
  fadeIn: number;
  fadeOut: number;
  turbulence?: number;
  cone?: number;      // stream: apertura inicial (0..1 aprox rad factor); shot: fracción de distancia de dispersión
  nozzle?: number;    // stream: radio origen en boquilla
  stretch?: number;   // elongación fija del sprite (trazadores/flechas)
  minPx?: number;     // tamaño mínimo en pantalla (px), zoom-out legible
  flight?: [number, number]; // shot/fall: segundos de vuelo
  stagger?: boolean;  // births uniformemente espaciados en birth[] (cadencia)
  echoes?: number;    // fantasmas detrás del proyectil (estela), nacen ~13ms después
  stick?: [number, number]; // fall: segundos extra clavada en el suelo
  disc?: number;      // burstArea: radio de dispersión de impactos
  mesh?: MeshKind;    // capa de InstancedMesh (cristales/hielo/zarcillos) en vez de sprites
  anchor?: 'from' | 'to'; // grow: desde dónde nacen los cristales (default 'to')
  wet?: boolean;      // borde líquido nítido (metaball) para sangre
  flat?: boolean;     // color plano sin rampa de temperatura (sangre)
  bias?: number;      // 0-1: sesgo direccional del burst hacia from→to (salpicón de sangre)
  lift?: number;      // orbit/head: altura extra sobre el token (marcas flotantes)
  pulse?: number;     // amplitud de pulso de alfa (0..1) para capas (ojos, marcas)
};

type LayerInput = Partial<LayerCfg> & Pick<LayerCfg, 'kind' | 'mode' | 'count' | 'colors'>;

function def(input: LayerInput): LayerCfg {
  return {
    birth: [0, 0.45], life: [0.3, 0.65], size: [0.18, 0.45], speed: [0.8, 2],
    spread: 0.5, rise: 0, gravity: 0, drag: 0, radius: 0.6, spin: 0,
    glow: 2.2, opacity: 0.85, endScale: 1.6, additive: true, oriented: false, spawnHeight: 0, arrival: false,
    fadeIn: 0.08, fadeOut: 0.55, turbulence: 0, cone: 0.35, nozzle: 0.08, ...input,
  };
}

const FIRE_SMOKE = [0x7a7068, 0x4a4540, 0x2a2826] as [number, number, number];

/** Config fuego (VFX habilidades). Ajustar ací para tuning rápido. */
export const FIRE_VFX_CONFIG = {
  cantidad: 1,          // multiplicador de partículas
  altura: 2.4,          // rise base
  radio: 0.2,           // spread base (radio nacimiento/deriva)
  turbulencia: 0.24,    // wobble lateral
  colores: {
    hot: 0xffffee,      // blanco-amarillo (nace)
    mid: 0xff8a20,      // naranja
    cool: 0x6a1000,     // rojo oscuro
  },
  intensidadLuz: 3.0,
};

export const FLAMETHROWER_VFX_CONFIG = {
  particulasPorSegundo: 1800, // densidad objetivo (alta)
  anguloConoDeg: 20,          // apertura cono (15-25)
  velocidad: [11, 22] as [number, number],
  tamanoBase: [0.18, 0.78] as [number, number],  // 1.5-2x
  tamanoFinalScale: [2.2, 3.2] as [number, number],
  turbulencia: 0.30,
  opacidad: 0.42,             // 0.35-0.6 (compensada con tone-map)
  estiramiento: [1.0, 1.6] as [number, number],
  erosionInicio: 0.40,        // % vida donde empieza a deshilacharse
  vidaMul: 1.3,               // +30% alcance/cuerpo
  nozzleRadius: 0.13,         // emisión desde círculo (no punto)
  anchoPuntaMul: 3.0,         // ensanche boquilla->punta
  pulso: { amp: 0.15, hz: 1.8 }, // respiración intensidad ±15%
  colores: {
    hot: 0xfffff2,
    mid: 0xffa830,
    cool: 0x4a0800,
  },
  luz: { intensidad: 3.6, viajaConChorro: true },
};
const FT = FLAMETHROWER_VFX_CONFIG;
const FT_CONE = (FT.anguloConoDeg * Math.PI) / 180;
const FT_DENSITY = FT.particulasPorSegundo / 1800;

/**
 * Config Sangrado (brota de sangre balística real).
 * Unidades de mundo/segundo. La gota nace en la herida (to, altura torso),
 * sale en cono opuesto al atacante con elevación, cae al piso por gravedad
 * y deja una mancha persistente que se seca y se desvanece.
 */
export const BLEED_VFX_CONFIG = {
  pulseTimes: [0, 0.2, 0.5, 0.85, 1.25] as number[],   // s: ráfaga inicial + pulsos decrecientes
  pulseIntensity: [1.0, 1.0, 0.7, 0.45, 0.25] as number[],
  dropsPerPulse: [26, 14, 12, 9, 7] as number[],
  initialBurstMs: 120,          // la primera "pulso" se reparte en 0-120ms
  dripStart: 1.4,               // goteo continuo: una gota cada ~250-500ms
  dripEnd: 4.4,
  dripCount: 10,
  mistPerPulse: [5, 4, 3, 3, 2] as number[], // bruma de microgotas por pulso
  speedRange: [2.1, 5.0] as [number, number],
  gravity: -24,                 // u/s² (caída real de las gotas)
  drag: 0.9,                    // resistencia del aire (solo horizontal)
  coneDeg: 22,                  // dispersión lateral del chorro
  elevDeg: [30, 50] as [number, number], // elevación inicial del chorro
  dripElevDeg: 14,              // goteo casi vertical
  stretchMax: 4,                // estiramiento máximo del hilo cerca del origen
  sizeBase: [0.045, 0.15] as [number, number],
  stainLen: [5.5, 10] as [number, number],  // largo de mancha = size * factor
  stainSatelliteChance: 0.4,
  stainMax: 120,
  stainMinSize: 0.02,
  poolMaxScale: 1.45,           // charco hasta ~1.5x el ancho del token
  poolGrowTime: 4.2,
  colorFresh: [0xb01212, 0x9b0a0a, 0x7a0505] as [number, number, number],
  colorDry: 0x3b0505,
  dryStart: 3.0,                // s tras el impacto: oscurece y pierde brillo
  dryEnd: 6.0,
  fadeStart: 8.0,               // s: empieza a desvanecerse
  fadeEnd: 11.5,                // s: fuera del todo
};
const BLD = BLEED_VFX_CONFIG;
const BLD_TOTAL_DROPS = BLD.dropsPerPulse.reduce((a, b) => a + b, 0) + BLD.dripCount;
const ICE = [0xffffff, 0x8fe8ff, 0x103c9c] as [number, number, number];
const ICE_MIST = [0xcdeeff, 0x7ab6d8, 0x24405c] as [number, number, number];
const VOLT = [0xffffff, 0x9fd0ff, 0x4030b0] as [number, number, number];
const HEAL = [0xffffe8, 0xa0ffb0, 0x1a8040] as [number, number, number];
const POISON = [0xd8ff90, 0x60c020, 0x0b3008] as [number, number, number];
const ARCANE = [0xd0f0ff, 0x6050ff, 0xa020d0] as [number, number, number];
const STEEL = [0xffffff, 0xb8c6d4, 0x3a4452] as [number, number, number];
const BRASS = [0xffffff, 0xd8b060, 0x4a3010] as [number, number, number];
const IMPACT = [0xffffff, 0xffd0a0, 0x8a3018] as [number, number, number];
// paleta saturada para legibilidad sobre fondos claros (blending normal)
const SPARK_HOT = [0xffd080, 0xff7a18, 0x6a2008] as [number, number, number];
const MUZZLE = [0xffffff, 0xffc860, 0x603010] as [number, number, number];
const CHAIN = [0xffffff, 0x5fffd8, 0x08306e] as [number, number, number];
const EARTH = [0xe0c4a0, 0x8a6848, 0x2a1c12] as [number, number, number];
const DUST = [0xb09a78, 0x6a5642, 0x241a12] as [number, number, number];
const SONIC = [0xffffff, 0xa8e4ff, 0x2a50a0] as [number, number, number];
const GRAVITY = [0xc0a0ff, 0x4020a0, 0x060010] as [number, number, number];
const DRAIN = [0xf0c8ff, 0x9020d0, 0x18002a] as [number, number, number];
const HEX = [0xd0a0ff, 0x6a20a0, 0x080014] as [number, number, number];

type BoltCfg = {
  hops?: number;       // saltos encadenados entre objetivos (chainlightning)
  sky?: boolean;       // el rayo cae del cielo (thunder)
  branches?: number;   // ramas por rayo
  width?: number;      // grosor del núcleo en unidades de mundo
  dur?: number;        // vida del rayo como fracción de la duración total
  delayStep?: number;  // retardo entre saltos en segundos
  dimStep?: number;    // atenuación de brillo/grosor por salto
};

type Look = {
  layers: LayerCfg[];
  bolts?: BoltCfg;
  shockRings?: { count: number; stagger: number; radius: number; color: number; at?: number; dur?: number; origin?: 'to' | 'from' }; // anillos de choque rápidos (trueno/sonic)
  arrivalRing?: boolean;
  ring?: { color: number; radius: number; at: number };
  impactFrom?: { color: number; radius: number; at: number };
  decal?: { color: number; radius: number; fill?: number; rim?: number; fillColor?: number; rimColor?: number };
  frost?: { radius: number; color?: number; opacity?: number; fadeSec?: number; growSec?: number; dry?: boolean; tex?: 'frost' | 'stain' }; // decal de escarcha/mancha texturizada
  frostPatches?: { count: number; radius: number; spread: number; birth: [number, number]; fadeSec?: number; color?: number; tex?: 'frost' | 'stain' }; // parches/manchas en impactos
  glyphs?: { tex: 'runes' | 'sigil'; radius: number; color: number; opacity?: number; spin: number }[]; // círculos rúnicos en el piso (sagrado/arcano)
  column?: { color: number; radius: number; height: number; intensity: number }; // haz vertical de luz (sagrado)
  contractRings?: { color: number; radius: number; count: number }; // anillos que se contraen al centro (vacío)
  halo?: { color: number; radius: number; height: number; intensity: number }; // anillo de luz pulsante sobre el token (sagrado)
  siphons?: { strands?: number; turns?: number; braid?: number; core?: number; mid?: number; edge?: number; scroll?: number }; // filamentos de energía trenzados objetivo→lanzador (drenaje)
  vineTendrils?: { count?: number; height?: number; baseRadius?: number; turns?: number; growTime?: number; stagger?: number; sway?: number }; // enredaderas 3D que brotan y abrazan (enredaderas)
  shadows?: boolean;
  light?: { color: number; intensity: number; at?: 'from' | 'to' };
  rock?: boolean;
};

const LOOKS: Record<VfxType, Look> = {
  fire: {
    layers: [
      def({ kind: 'soft', mode: 'head', count: 1, birth: [0, 0.7], life: [9, 9], size: [0.3, 0.3], speed: [0, 0], spread: 0, colors: [0xfffff0, 0xffd070, 0xff7a20], glow: 5.2, opacity: 0.95, endScale: 1, fadeIn: 0.02, fadeOut: 0.9 }),
      def({ kind: 'soft', mode: 'trail', count: 90, birth: [0, 0.7], life: [0.18, 0.42], size: [0.1, 0.28], speed: [0.8, 2.2], spread: 0.18, rise: 2.4, turbulence: 0.18, colors: [0xffffee, 0xff9a28, 0x7a1200], glow: 3.8, opacity: 0.9, endScale: 1.9, fadeIn: 0.03, fadeOut: 0.35 }),
      def({ kind: 'soft', mode: 'trail', count: 70, birth: [0, 0.7], life: [0.22, 0.5], size: [0.14, 0.38], speed: [0.6, 1.8], spread: 0.26, rise: 1.9, turbulence: 0.24, colors: [0xfff2b0, 0xff6a18, 0x4a0800], glow: 2.8, opacity: 0.72, endScale: 2.2, fadeIn: 0.05, fadeOut: 0.3 }),
      def({ kind: 'spark', mode: 'trail', count: 28, birth: [0, 0.72], life: [0.14, 0.32], size: [0.02, 0.06], speed: [1.8, 4.2], spread: 0.35, rise: 3.2, turbulence: 0.35, gravity: -1.2, colors: [0xffffff, 0xffd060, 0xff5a10], glow: 5.2, opacity: 0.95, spin: 10, fadeIn: 0.01, fadeOut: 0.5 }),
      def({ kind: 'smoke', mode: 'trail', count: 18, birth: [0.1, 0.68], life: [0.7, 1.3], size: [0.28, 0.75], speed: [0.12, 0.35], spread: 0.28, rise: 1.6, turbulence: 0.12, colors: [0x7a7068, 0x4a4540, 0x2a2826], glow: 1, opacity: 0.16, additive: false, endScale: 3.2, spin: 0.4, fadeIn: 0.12, fadeOut: 0.25 }),
      def({ kind: 'soft', mode: 'burst', count: 90, birth: [0.7, 0.78], life: [0.24, 0.58], size: [0.16, 0.5], speed: [2.2, 6.2], spread: 0.55, rise: 2.8, turbulence: 0.32, colors: [0xffffee, 0xff8a20, 0x6a1000], glow: 3.8, opacity: 0.92, endScale: 2.4, fadeIn: 0.03, fadeOut: 0.32 }),
      def({ kind: 'spark', mode: 'burst', count: 26, birth: [0.72, 0.8], life: [0.16, 0.4], size: [0.02, 0.06], speed: [2.5, 6], spread: 0.65, rise: 3.4, turbulence: 0.45, gravity: -0.8, colors: [0xffffff, 0xffd070, 0xff6010], glow: 5.4, opacity: 0.95, spin: 12, fadeIn: 0.01, fadeOut: 0.45 }),
      def({ kind: 'smoke', mode: 'burst', count: 20, birth: [0.76, 0.84], life: [0.9, 1.5], size: [0.4, 1.0], speed: [0.35, 1.0], spread: 0.55, rise: 1.8, turbulence: 0.16, colors: [0x7a7068, 0x4a4540, 0x2a2826], glow: 1, opacity: 0.18, additive: false, endScale: 3.6, fadeIn: 0.15, fadeOut: 0.2 }),
    ],
    ring: { color: 0xff8a20, radius: 2.2, at: 0.74 },
    light: { color: 0xff8a20, intensity: 3.0 },
  },
  ice: {
    layers: [
      // cristales hexagonales que crecen desde el piso del objetivo
      def({ kind: 'soft', mode: 'grow', count: 9, birth: [0.3, 0.5], life: [0.95, 1.15], size: [0.3, 0.72], speed: [0, 0], spread: 0.85, mesh: 'crystal', colors: [0xd8f6ff, 0x9fe0ff, 0x3a90c8] }),
      // fragmentos que saltan cuando los cristales se agrietan (final de su vida)
      def({ kind: 'shard', mode: 'burst', count: 14, birth: [0.8, 0.9], life: [0.3, 0.6], size: [0.05, 0.15], speed: [1.5, 4], spread: 0.9, gravity: -7, colors: ICE, glow: 2.2, opacity: 0.9, spin: 10 }),
      def({ kind: 'soft', mode: 'burst', count: 10, birth: [0.82, 0.9], life: [0.3, 0.55], size: [0.08, 0.2], speed: [1, 3], spread: 0.9, gravity: -6, mesh: 'frag', colors: [0xd8f6ff, 0x9fe0ff, 0x3a90c8] }),
      // neblina fría baja y clara
      def({ kind: 'smoke', mode: 'rise', count: 16, birth: [0.25, 0.6], life: [0.9, 1.4], size: [0.4, 1.0], speed: [0.15, 0.45], spread: 1.1, rise: 0.55, colors: ICE_MIST, glow: 1, opacity: 0.15, additive: false, endScale: 2.8, radius: 0.8 }),
      def({ kind: 'smoke', mode: 'burst', count: 14, birth: [0.4, 0.8], life: [0.7, 1.1], size: [0.5, 1.2], speed: [0.3, 0.9], spread: 1, rise: 0.4, colors: ICE_MIST, glow: 1, opacity: 0.13, additive: false, endScale: 2.6 }),
      // destellos de cristal que titilan sobre los cristales
      def({ kind: 'spark', mode: 'burst', count: 22, birth: [0.35, 0.92], life: [0.14, 0.38], size: [0.025, 0.08], speed: [0.8, 2.6], spread: 0.9, rise: 0.8, gravity: -1.5, colors: [0xffffff, 0xcdf2ff, 0x6fc4f0], glow: 4, opacity: 0.95, spin: 11 }),
    ],
    frost: { radius: 2.3, color: 0xd8f2ff, opacity: 0.6, fadeSec: 0.55 },
    light: { color: 0x9fe8ff, intensity: 1.1 },
  },
  lightning: {
    // rayo real: midpoint displacement, núcleo blanco 2-4px + halo cian-violeta,
    // regenera cada ~50ms, destellos en ambos extremos, chispas y quemado
    bolts: { branches: 3, width: 0.05, dur: 0.55 },
    frost: { radius: 0.85, color: 0x0a0c12, opacity: 0.8, fadeSec: 0.5, growSec: 0.12, tex: 'stain' }, // marca de quemado
    layers: [
      // destello en el origen (sin humo negro)
      def({ kind: 'spark', mode: 'head', count: 1, birth: [0, 0.1], life: [9, 9], size: [0.3, 0.42], speed: [0, 0], spread: 0, colors: [0xffffff, 0xbfe0ff, 0x4060d0], glow: 5, opacity: 0.9, endScale: 1, fadeOut: 0.5 }),
      // destello en el impacto
      def({ kind: 'spark', mode: 'burst', count: 8, birth: [0, 0.08], life: [0.1, 0.25], size: [0.05, 0.16], speed: [0.5, 2], spread: 0.4, colors: [0xffffff, 0xcfe4ff, 0x5070e0], glow: 5, opacity: 0.95, spin: 10 }),
      // chispas blanco-azuladas cortas en el impacto
      def({ kind: 'spark', mode: 'burst', count: 18, birth: [0, 0.15], life: [0.14, 0.34], size: [0.02, 0.07], speed: [3, 8], spread: 1, gravity: -7, colors: VOLT, glow: 4.5, opacity: 0.95, spin: 14 }),
      def({ kind: 'spark', mode: 'burst', count: 14, birth: [0.05, 0.2], life: [0.1, 0.28], size: [0.02, 0.06], speed: [2, 6], spread: 0.9, gravity: -8, colors: [0xd8ecff, 0x6090e0, 0x2040a0], glow: 3.5, opacity: 0.8, spin: 10 }),
    ],
    light: { color: 0xbfe0ff, intensity: 5 },
  },
  thunder: {
    // descarga vertical del cielo + flash de pantalla + shake + onda de choque + scorch
    bolts: { sky: true, branches: 3, width: 0.1, dur: 0.5 },
    shockRings: { count: 4, stagger: 0.13, radius: 4, color: 0xcfe4ff, at: 0.04, dur: 0.34 },
    frost: { radius: 1, color: 0x0b0d12, opacity: 0.85, fadeSec: 0.9, growSec: 0.1, tex: 'stain' }, // scorch con grietas
    layers: [
      // chispas que saltan del suelo
      def({ kind: 'spark', mode: 'burst', count: 40, birth: [0.03, 0.3], life: [0.18, 0.55], size: [0.03, 0.12], speed: [3, 9], spread: 1.3, gravity: -11, colors: VOLT, glow: 4.5, opacity: 0.95, spin: 15 }),
      // polvo gris claro de baja opacidad (nada de humo negro)
      def({ kind: 'smoke', mode: 'burst', count: 16, birth: [0.05, 0.3], life: [0.5, 0.9], size: [0.5, 1.3], speed: [1, 3], spread: 1.3, rise: 0.7, colors: [0xb8bcc4, 0x8a8f99, 0x5a5f68], glow: 1, opacity: 0.16, additive: false, endScale: 2.6, spin: 1 }),
      // fragmentos de suelo levantados
      def({ kind: 'shard', mode: 'burst', count: 14, birth: [0.04, 0.22], life: [0.35, 0.7], size: [0.06, 0.2], speed: [3, 8], spread: 1, rise: 1.5, gravity: -10, colors: [0x9fa8b8, 0x6a7280, 0x3a4048], glow: 1, opacity: 0.7, spin: 9 }),
    ],
    light: { color: 0xd8e8ff, intensity: 8 },
  },
  heal: {
    layers: [
      def({ kind: 'soft', mode: 'head', count: 1, birth: [0, 1], life: [9, 9], size: [0.3, 0.3], speed: [0, 0], spread: 0, colors: HEAL, glow: 2.2, opacity: 0.45, endScale: 1 }),
      def({ kind: 'spark', mode: 'rise', count: 72, birth: [0, 0.65], life: [0.5, 1], size: [0.04, 0.14], speed: [0.9, 2.4], spread: 0.8, rise: 1.8, colors: HEAL, glow: 3.2, opacity: 0.95, spin: 6, radius: 0.6 }),
      def({ kind: 'soft', mode: 'rise', count: 28, birth: [0, 0.7], life: [0.6, 1.1], size: [0.15, 0.45], speed: [0.3, 0.9], spread: 0.7, rise: 1.3, colors: HEAL, glow: 2, opacity: 0.3, endScale: 2.2, radius: 0.45 }),
      def({ kind: 'spark', mode: 'burst', count: 34, birth: [0.02, 0.1], life: [0.4, 0.75], size: [0.03, 0.11], speed: [1.5, 4], spread: 0.7, rise: 1.6, colors: HEAL, glow: 3.2, opacity: 0.85, spin: 7 }),
    ],
    ring: { color: 0xa0ffb0, radius: 1.8, at: 0.03 },
    light: { color: 0xa0ffb0, intensity: 1.2 },
  },
  void: {
    // singularidad: disco casi negro con borde violeta-magenta + espiral que absorbe
    decal: { color: 0xc060ff, radius: 1.7, fill: 0.92, rim: 0.85, fillColor: 0x03000c, rimColor: 0xe060ff },
    contractRings: { color: 0xc060ff, radius: 2.1, count: 3 },
    layers: [
      def({ kind: 'spark', mode: 'spiralIn', count: 80, birth: [0, 0.5], life: [0.7, 1.1], size: [0.05, 0.16], speed: [0, 0], spread: 0, colors: [0xffffff, 0xd080ff, 0x5a10b0], glow: 3.2, opacity: 0.95, spin: 9, radius: 2.3 }),
      def({ kind: 'spark', mode: 'spiralIn', count: 40, birth: [0.05, 0.55], life: [0.6, 1], size: [0.03, 0.09], speed: [0, 0], spread: 0, colors: [0xe0a0ff, 0x8a30d0, 0x200040], glow: 2.6, opacity: 0.8, spin: -7, radius: 1.7 }),
      def({ kind: 'soft', mode: 'spiralIn', count: 22, birth: [0, 0.5], life: [0.7, 1.1], size: [0.14, 0.34], speed: [0, 0], spread: 0, colors: [0x2a0840, 0x120420, 0x000000], glow: 1, opacity: 0.4, additive: false, endScale: 0.4, radius: 2 }),
      // colapso: destello violeta breve + onda hacia afuera
      def({ kind: 'spark', mode: 'burst', count: 46, birth: [0.78, 0.85], life: [0.18, 0.4], size: [0.04, 0.13], speed: [3, 7], spread: 0.5, colors: [0xffffff, 0xe080ff, 0x8a30d0], glow: 4, opacity: 0.95, spin: 12 }),
      def({ kind: 'soft', mode: 'burst', count: 18, birth: [0.78, 0.86], life: [0.3, 0.6], size: [0.2, 0.5], speed: [1.5, 3.5], spread: 0.6, colors: [0xd080ff, 0x6a20b0, 0x100020], glow: 2.4, opacity: 0.5, endScale: 2.2 }),
    ],
    ring: { color: 0xd080ff, radius: 2.6, at: 0.8 },
    light: { color: 0x9a40e0, intensity: 2.2 },
  },
  flamethrower: {
    layers: [
      // boquilla: flare + núcleo caliente denso (primer 15%, sin hueco)
      def({ kind: 'spark', mode: 'burst', count: Math.round(36 * FT_DENSITY), birth: [0, 0.08], life: [0.05, 0.14], size: [0.10, 0.26], speed: [0.6, 2.2], spread: 0.28, rise: 0.8, turbulence: 0.1, colors: [0xffffff, 0xfff0a0, 0xffa030], glow: 2.8, opacity: 0.50, endScale: 1.5, fadeIn: 0.01, fadeOut: 0.35 }),
      def({ kind: 'soft', mode: 'stream', count: Math.round(180 * FT_DENSITY), birth: [0, 0.18], life: [0.12, 0.26], size: [0.20, 0.52], speed: [12, 20], spread: 0.06, rise: 0.6, turbulence: 0.10, cone: FT_CONE * 0.6, nozzle: FT.nozzleRadius, drag: 0.25, colors: [0xffffff, 0xffe080, 0xffa020], glow: 2.2, opacity: 0.52, endScale: 1.9, fadeIn: 0.01, fadeOut: 0.26, spin: 1.2 }),
      // núcleo caliente (masa principal)
      def({ kind: 'soft', mode: 'stream', count: Math.round(620 * FT_DENSITY), birth: [0, 0.76], life: [0.24, 0.52], size: [FT.tamanoBase[0], FT.tamanoBase[1] * 0.78], speed: FT.velocidad, spread: 0.10, rise: 1.0, turbulence: FT.turbulencia * 0.6, cone: FT_CONE, nozzle: FT.nozzleRadius, drag: 0.30, colors: [FT.colores.hot, 0xffc040, 0x7a1a00], glow: 2.0, opacity: FT.opacidad, endScale: FT.tamanoFinalScale[0], fadeIn: 0.02, fadeOut: 0.24, spin: 1.2 }),
      // cuerpo amarillo/naranja
      def({ kind: 'soft', mode: 'stream', count: Math.round(520 * FT_DENSITY), birth: [0, 0.76], life: [0.30, 0.66], size: [FT.tamanoBase[0] * 1.1, FT.tamanoBase[1]], speed: [10, 19], spread: 0.16, rise: 1.2, turbulence: FT.turbulencia, cone: FT_CONE * 1.15, nozzle: FT.nozzleRadius, drag: 0.40, colors: [0xfff0a8, FT.colores.mid, 0x551000], glow: 1.7, opacity: FT.opacidad * 0.9, endScale: FT.tamanoFinalScale[1], fadeIn: 0.04, fadeOut: 0.20, spin: 0.8 }),
      // capa exterior roja (grande, blanda, da cuerpo)
      def({ kind: 'soft', mode: 'stream', count: Math.round(320 * FT_DENSITY), birth: [0.02, 0.78], life: [0.40, 0.86], size: [FT.tamanoBase[1] * 0.55, FT.tamanoBase[1] * 1.35], speed: [8, 15], spread: 0.26, rise: 1.7, turbulence: FT.turbulencia * 1.6, cone: FT_CONE * 1.35, nozzle: FT.nozzleRadius * 1.2, drag: 0.55, colors: [0xffd070, 0xff4a10, 0x2a0600], glow: 1.2, opacity: FT.opacidad * 0.65, endScale: 3.6, fadeIn: 0.06, fadeOut: 0.16, spin: 0.55 }),
      // chispas
      def({ kind: 'spark', mode: 'stream', count: Math.round(70 * FT_DENSITY), birth: [0, 0.74], life: [0.12, 0.32], size: [0.02, 0.06], speed: [10, 20], spread: 0.20, rise: 2.8, turbulence: 0.55, cone: FT_CONE * 1.1, nozzle: 0.07, gravity: -1.0, colors: [0xffffff, 0xffd060, 0xff5010], glow: 2.2, opacity: 0.45, spin: 10, fadeIn: 0.01, fadeOut: 0.45 }),
      // humo punta
      def({ kind: 'smoke', mode: 'stream', count: Math.round(50 * FT_DENSITY), birth: [0.22, 0.82], life: [1.0, 1.9], size: [0.45, 1.2], speed: [2.6, 6.0], spread: 0.44, rise: 2.8, turbulence: 0.26, cone: FT_CONE * 1.5, nozzle: FT.nozzleRadius * 1.2, drag: 0.65, colors: [0x6a6662, 0x3e3c3a, 0x1a1918], glow: 1, opacity: 0.14, additive: false, endScale: 4.4, spin: 0.35, fadeIn: 0.16, fadeOut: 0.18 }),
      // impacto
      def({ kind: 'soft', mode: 'burst', count: Math.round(70 * FT_DENSITY), birth: [0.46, 0.86], life: [0.20, 0.48], size: [0.20, 0.60], speed: [1.0, 3.4], spread: 0.60, rise: 2.6, turbulence: 0.32, colors: [0xffffe8, 0xff8a20, 0x6a1000], glow: 2.0, opacity: 0.32, endScale: 2.8, fadeIn: 0.03, fadeOut: 0.26 }),
      def({ kind: 'smoke', mode: 'burst', count: Math.round(20 * FT_DENSITY), birth: [0.62, 0.90], life: [1.1, 2.0], size: [0.55, 1.3], speed: [0.4, 1.2], spread: 0.70, rise: 2.6, turbulence: 0.20, colors: [0x6a6662, 0x3e3c3a, 0x1a1918], glow: 1, opacity: 0.13, additive: false, endScale: 4.2, spin: 0.35, fadeIn: 0.18, fadeOut: 0.16 }),
    ],
    light: { color: 0xff8a20, intensity: FT.luz.intensidad },
  },
  meteor: {
    layers: [
      def({ kind: 'soft', mode: 'head', count: 1, birth: [0, 0.72], life: [9, 9], size: [0.36, 0.36], speed: [0, 0], spread: 0, colors: [0xfffff0, 0xffd070, 0xff7a10], glow: 4.8, opacity: 0.98, endScale: 1, fadeIn: 0.02, fadeOut: 0.9 }),
      def({ kind: 'soft', mode: 'trail', count: 70, birth: [0, 0.72], life: [0.2, 0.45], size: [0.14, 0.4], speed: [1.2, 2.8], spread: 0.28, rise: 2.2, turbulence: 0.26, colors: [0xffffee, 0xff9a28, 0x7a1200], glow: 3.6, opacity: 0.9, endScale: 2.0, fadeIn: 0.03, fadeOut: 0.35 }),
      def({ kind: 'soft', mode: 'trail', count: 50, birth: [0, 0.72], life: [0.24, 0.55], size: [0.2, 0.55], speed: [0.8, 2.2], spread: 0.4, rise: 1.8, turbulence: 0.32, colors: [0xfff2b0, 0xff6a18, 0x4a0800], glow: 2.8, opacity: 0.72, endScale: 2.4, fadeIn: 0.05, fadeOut: 0.3 }),
      def({ kind: 'spark', mode: 'trail', count: 30, birth: [0, 0.72], life: [0.16, 0.38], size: [0.03, 0.08], speed: [2.2, 5.2], spread: 0.45, rise: 3.0, turbulence: 0.4, gravity: -1.6, colors: [0xffffff, 0xffc050, 0xff4000], glow: 5.2, opacity: 0.95, spin: 10, fadeIn: 0.01, fadeOut: 0.45 }),
      def({ kind: 'smoke', mode: 'trail', count: 18, birth: [0.05, 0.7], life: [0.8, 1.4], size: [0.45, 1.1], speed: [0.35, 0.9], spread: 0.45, rise: 1.8, turbulence: 0.16, colors: [0x7a7068, 0x4a4540, 0x2a2826], glow: 1, opacity: 0.18, additive: false, endScale: 3.2, fadeIn: 0.12, fadeOut: 0.25 }),
      def({ kind: 'soft', mode: 'burst', count: 90, birth: [0.73, 0.8], life: [0.28, 0.65], size: [0.2, 0.65], speed: [4.0, 9.0], spread: 0.85, rise: 2.8, turbulence: 0.38, colors: [0xffffee, 0xff8a20, 0x6a1000], glow: 3.8, opacity: 0.94, endScale: 2.6, fadeIn: 0.03, fadeOut: 0.32 }),
      def({ kind: 'shard', mode: 'burst', count: 28, birth: [0.74, 0.79], life: [0.45, 0.9], size: [0.1, 0.3], speed: [4, 8], spread: 0.9, rise: 0.8, gravity: -11, colors: [0x8a7060, 0x40302a, 0x120c0a], glow: 1.1, opacity: 0.92, spin: 10, fadeIn: 0.02, fadeOut: 0.4 }),
      def({ kind: 'smoke', mode: 'burst', count: 22, birth: [0.75, 0.84], life: [0.9, 1.5], size: [0.6, 1.5], speed: [0.7, 2.2], spread: 0.8, rise: 2.0, turbulence: 0.16, colors: [0x7a7068, 0x4a4540, 0x2a2826], glow: 1, opacity: 0.22, additive: false, endScale: 3.4, fadeIn: 0.15, fadeOut: 0.2 }),
    ],
    rock: true,
    ring: { color: 0xff9a2a, radius: 3.6, at: 0.76 },
    light: { color: 0xff9020, intensity: 3.8 },
  },
  frostnova: {
    layers: [
      def({ kind: 'shard', mode: 'burst', count: 44, birth: [0.02, 0.08], life: [0.45, 0.85], size: [0.18, 0.5], speed: [4, 8], spread: 0.8, rise: 0.5, gravity: -4, colors: ICE, glow: 2.5, opacity: 0.95, spin: 8 }),
      def({ kind: 'shard', mode: 'orbit', count: 64, birth: [0, 0.14], life: [0.55, 0.95], size: [0.18, 0.6], speed: [0, 0], spread: 0, rise: 0.25, colors: ICE, glow: 2.5, opacity: 0.95, spin: 4, radius: 1.8 }),
      def({ kind: 'spark', mode: 'orbit', count: 80, birth: [0, 0.2], life: [0.45, 0.85], size: [0.04, 0.14], speed: [0, 0], spread: 0, rise: 0.5, colors: [0xffffff, 0x9fe8ff, 0x2050c0], glow: 3.8, opacity: 0.95, spin: 6, radius: 2.2 }),
      def({ kind: 'smoke', mode: 'orbit', count: 34, birth: [0, 0.2], life: [0.75, 1.15], size: [0.6, 1.5], speed: [0, 0], spread: 0, rise: 0.35, colors: ICE_MIST, glow: 1, opacity: 0.34, additive: false, endScale: 2.6, radius: 1.6 }),
    ],
    ring: { color: 0x9fe8ff, radius: 3.6, at: 0.02 },
    light: { color: 0x9fe8ff, intensity: 1.6 },
  },
  poison: {
    layers: [
      def({ kind: 'soft', mode: 'head', count: 1, birth: [0, 0.72], life: [9, 9], size: [0.6, 0.6], speed: [0, 0], spread: 0, colors: POISON, glow: 1.1, opacity: 0.5, additive: false, endScale: 1.6, radius: 0.9 }),
      def({ kind: 'smoke', mode: 'trail', count: 44, birth: [0, 0.7], life: [0.5, 1], size: [0.5, 1.3], speed: [0.7, 1.8], spread: 1.3, rise: 1, colors: POISON, glow: 1.1, opacity: 0.42, additive: false, endScale: 2.8, spin: 1 }),
      def({ kind: 'soft', mode: 'trail', count: 18, birth: [0, 0.68], life: [0.4, 0.85], size: [0.3, 0.8], speed: [0.5, 1.2], spread: 1.1, rise: 0.9, colors: POISON, glow: 1.2, opacity: 0.28, additive: false, endScale: 2.4 }),
      def({ kind: 'spark', mode: 'trail', count: 26, birth: [0, 0.7], life: [0.3, 0.7], size: [0.04, 0.12], speed: [1.2, 3], spread: 1.3, gravity: -2.5, colors: POISON, glow: 2.6, opacity: 0.8, spin: 7 }),
      def({ kind: 'smoke', mode: 'burst', count: 52, birth: [0.72, 0.79], life: [0.8, 1.3], size: [0.8, 2], speed: [1, 3.2], spread: 1, rise: 1.4, colors: POISON, glow: 1.1, opacity: 0.48, additive: false, endScale: 3.2, spin: 1 }),
      def({ kind: 'spark', mode: 'burst', count: 30, birth: [0.73, 0.8], life: [0.45, 0.85], size: [0.04, 0.13], speed: [2, 5], spread: 1, gravity: -3, colors: POISON, glow: 2.8, opacity: 0.85, spin: 9 }),
    ],
    ring: { color: 0x60c020, radius: 3.2, at: 0.75 },
    light: { color: 0x60c020, intensity: 1.3 },
  },
  holy: {
    // columna de luz blanco-dorada + círculo rúnico + motas/plumas + halo pulsante
    column: { color: 0xffe9b0, radius: 0.6, height: 3.4, intensity: 1 },
    halo: { color: 0xfff2c8, radius: 0.8, height: 1.05, intensity: 0.85 },
    glyphs: [
      { tex: 'runes', radius: 1.55, color: 0xffe9a8, opacity: 0.9, spin: 0.18 },
      { tex: 'runes', radius: 1.1, color: 0xfff6e0, opacity: 0.7, spin: -0.28 },
    ],
    layers: [
      // destello blanco breve al comenzar
      def({ kind: 'spark', mode: 'burst', count: 34, birth: [0, 0.05], life: [0.15, 0.4], size: [0.04, 0.13], speed: [2, 5], spread: 0.6, colors: [0xffffff, 0xfff0c0, 0xffd060], glow: 4.2, opacity: 0.95, spin: 10 }),
      // motas doradas que suben flotando con vaivén
      def({ kind: 'spark', mode: 'rise', count: 44, birth: [0, 0.7], life: [0.7, 1.3], size: [0.04, 0.14], speed: [0.6, 1.8], spread: 0.75, rise: 2.1, colors: [0xfff6d8, 0xffd060, 0xfff0a8], glow: 3.6, opacity: 0.95, spin: 5, radius: 0.85 }),
      // plumas pequeñas doradas
      def({ kind: 'soft', mode: 'rise', count: 22, birth: [0.05, 0.75], life: [0.9, 1.5], size: [0.1, 0.26], speed: [0.3, 0.9], spread: 0.7, rise: 1.5, colors: [0xfff8e0, 0xffe0a0, 0xd8a040], glow: 2.2, opacity: 0.4, endScale: 1.6, radius: 0.7 }),
      // brillo sostenido del núcleo bajo la columna
      def({ kind: 'soft', mode: 'head', count: 1, birth: [0, 0.9], life: [9, 9], size: [0.4, 0.4], speed: [0, 0], spread: 0, colors: [0xffffff, 0xffedb8, 0xffd888], glow: 3.4, opacity: 0.55, endScale: 1 }),
      // onda dorada leve al terminar
      def({ kind: 'spark', mode: 'burst', count: 30, birth: [0.8, 0.88], life: [0.3, 0.6], size: [0.03, 0.1], speed: [1.5, 3.5], spread: 0.7, colors: [0xfff0c0, 0xffd060, 0xa07020], glow: 3, opacity: 0.7, spin: 8 }),
    ],
    light: { color: 0xffe0a0, intensity: 2.6 },
  },
  shadow: {
    // tentáculos oscuros que se enroscan + volutas translúcidas en el suelo + ojos magenta
    layers: [
      def({ kind: 'soft', mode: 'grow', count: 7, birth: [0, 0.18], life: [1.15, 1.35], size: [0.4, 0.7], speed: [0, 0], spread: 0.95, mesh: 'tendril', colors: [0x0a0614, 0x2a1040, 0x000000] }),
      def({ kind: 'soft', mode: 'grow', count: 3, birth: [0.1, 0.25], life: [1, 1.2], size: [0.55, 0.8], speed: [0, 0], spread: 0.6, mesh: 'tendril', colors: [0x140a20, 0x3a1850, 0x000000] }),
      // volutas/jirones finos que se arrastran por el suelo (no mancha sólida)
      def({ kind: 'smoke', mode: 'orbit', count: 26, birth: [0, 0.5], life: [0.7, 1.2], size: [0.5, 1.3], speed: [0, 0], spread: 0, rise: 0.12, colors: [0x1c0a2e, 0x0d0418, 0x000000], glow: 1, opacity: 0.3, additive: false, endScale: 2.2, radius: 1.7, spin: 1.6 }),
      def({ kind: 'smoke', mode: 'burst', count: 18, birth: [0, 0.4], life: [0.6, 1], size: [0.4, 1], speed: [0.4, 1.2], spread: 1.3, rise: 0.08, colors: [0x160826, 0x080410, 0x000000], glow: 1, opacity: 0.24, additive: false, endScale: 2.6, spin: 0.8 }),
      // ojos/chispas magenta que parpadean entre las sombras
      def({ kind: 'spark', mode: 'orbit', count: 12, birth: [0.1, 0.6], life: [0.4, 0.8], size: [0.05, 0.13], speed: [0, 0], spread: 0, rise: 0.9, colors: [0xff5fd0, 0xd020a0, 0x40001e], glow: 3.4, opacity: 0.9, spin: 4, radius: 0.55, lift: 0.55, pulse: 0.55 }),
      def({ kind: 'spark', mode: 'burst', count: 16, birth: [0.15, 0.6], life: [0.25, 0.5], size: [0.03, 0.09], speed: [0.8, 2.4], spread: 0.8, colors: [0xff7ae0, 0xb02090, 0x20001c], glow: 3, opacity: 0.75, spin: 8 }),
      // disolución final: ceniza oscura que sube
      def({ kind: 'smoke', mode: 'rise', count: 22, birth: [0.55, 0.85], life: [0.6, 1.1], size: [0.3, 0.8], speed: [0.4, 1], spread: 0.9, rise: 1.7, colors: [0x241038, 0x10041c, 0x000000], glow: 1, opacity: 0.4, additive: false, endScale: 2.2, spin: 1.2 }),
      def({ kind: 'spark', mode: 'rise', count: 24, birth: [0.55, 0.85], life: [0.5, 0.9], size: [0.03, 0.08], speed: [0.6, 1.6], spread: 0.9, rise: 2, colors: [0x8a70c0, 0x402060, 0x0a0412], glow: 2, opacity: 0.6, spin: 6 }),
    ],
    ring: { color: 0x6a30a0, radius: 2.2, at: 0.02 },
    light: { color: 0x4a2060, intensity: 0.8 },
  },
  arcane: {
    // magia geométrica: 3 círculos rúnicos contrarrotantes + energía orbital + estallido final
    decal: { color: 0x12082a, radius: 1.9, fill: 0.5, rim: 0.5, fillColor: 0x0a0418, rimColor: 0x6a40c8 },
    glyphs: [
      { tex: 'sigil', radius: 1.85, color: 0x8a6aff, opacity: 0.85, spin: 0.4 },
      { tex: 'sigil', radius: 1.4, color: 0xb0a0ff, opacity: 0.75, spin: -0.55 },
      { tex: 'runes', radius: 1.0, color: 0xd8ccff, opacity: 0.7, spin: 0.8 },
    ],
    layers: [
      // motas brillantes que orbitan y suben en espiral
      def({ kind: 'spark', mode: 'orbit', count: 60, birth: [0, 0.5], life: [0.6, 1.1], size: [0.04, 0.13], speed: [0, 0], spread: 0, rise: 0.9, colors: [0xffffff, 0x8a70ff, 0xd060ff], glow: 3.8, opacity: 0.95, spin: 6, radius: 1.9, lift: 0.35 }),
      // runas/símbolos orbitando (energía entre puntos del círculo)
      def({ kind: 'rune', mode: 'orbit', count: 22, birth: [0, 0.4], life: [0.7, 1.2], size: [0.1, 0.24], speed: [0, 0], spread: 0, rise: 0.5, colors: [0xd0c8ff, 0x7050e0, 0x30105a], glow: 2.8, opacity: 0.9, spin: -3, radius: 1.55, lift: 0.15 }),
      def({ kind: 'rune', mode: 'orbit', count: 14, birth: [0.05, 0.45], life: [0.7, 1.2], size: [0.08, 0.2], speed: [0, 0], spread: 0, rise: 0.4, colors: [0xe8e0ff, 0x9070ff, 0x4018a0], glow: 3, opacity: 0.85, spin: 4, radius: 2.2, lift: 0.3 }),
      // núcleos de energía suaves en los anillos
      def({ kind: 'soft', mode: 'orbit', count: 20, birth: [0, 0.45], life: [0.6, 1], size: [0.14, 0.36], speed: [0, 0], spread: 0, rise: 0.6, colors: [0x6050ff, 0x3820a0, 0x100828], glow: 2.2, opacity: 0.34, endScale: 2, radius: 1.3, lift: 0.2 }),
      // estallido en chispas al completar el dibujo
      def({ kind: 'spark', mode: 'burst', count: 50, birth: [0.68, 0.78], life: [0.3, 0.6], size: [0.03, 0.11], speed: [2.5, 6], spread: 0.9, rise: 0.6, colors: [0xffffff, 0x9070ff, 0xd060ff], glow: 3.8, opacity: 0.92, spin: 10 }),
    ],
    light: { color: 0x7050e0, intensity: 1.7 },
  },
  arrow: {
    layers: [
      def({ kind: 'arrow', mode: 'head', count: 1, birth: [0, 0.04], life: [9, 9], size: [0.5, 0.5], speed: [0, 0], spread: 0, colors: STEEL, glow: 2.4, opacity: 1, endScale: 1, spin: 0, oriented: true }),
      def({ kind: 'soft', mode: 'head', count: 1, birth: [0, 0.04], life: [9, 9], size: [0.14, 0.14], speed: [0, 0], spread: 0, colors: [0xffffff, 0xffe0a0, 0x804010], glow: 2.6, opacity: 0.5, endScale: 1 }),
      def({ kind: 'spark', mode: 'trail', count: 14, birth: [0, 0.6], life: [0.1, 0.26], size: [0.025, 0.07], speed: [0.5, 1.2], spread: 0.28, colors: BRASS, glow: 2.6, opacity: 0.65, spin: 6 }),
      def({ kind: 'shard', mode: 'burst', count: 30, birth: [0.62, 0.68], life: [0.25, 0.5], size: [0.1, 0.3], speed: [3, 7], spread: 0.7, gravity: -7, colors: IMPACT, glow: 2.4, opacity: 0.9, spin: 9 }),
      def({ kind: 'spark', mode: 'burst', count: 36, birth: [0.62, 0.69], life: [0.16, 0.4], size: [0.04, 0.12], speed: [4, 9], spread: 0.9, gravity: -6, colors: [0xffffff, 0xffd0a0, 0x803010], glow: 3.6, opacity: 0.95, spin: 12 }),
      def({ kind: 'smoke', mode: 'burst', count: 14, birth: [0.62, 0.7], life: [0.5, 0.9], size: [0.4, 1], speed: [0.6, 1.6], spread: 0.8, rise: 0.8, colors: FIRE_SMOKE, glow: 1, opacity: 0.3, additive: false, endScale: 2.4 }),
      def({ kind: 'smoke', mode: 'burst', count: 16, birth: [0.63, 0.7], life: [0.5, 0.9], size: [0.5, 1.1], speed: [1, 2.2], spread: 1.1, rise: 0.2, colors: FIRE_SMOKE, glow: 1, opacity: 0.34, additive: false, endScale: 2.6 }),
    ],
    ring: { color: 0xffc890, radius: 1.2, at: 0.63 },
    light: { color: 0xffd0a0, intensity: 0.7 },
  },
  arrowrain: {
    decal: { color: 0xd86a4a, radius: 2.6, fill: 0.1, rim: 0.55 },
    shadows: true,
    layers: [
      // telegraph: decal circular persistente (ver Look.decal) + flechas en caída a 65-75°
      def({ kind: 'dart', mode: 'fall', count: 30, birth: [0, 0.55], flight: [0.25, 0.4], stick: [0.45, 0.7], size: [0.4, 0.6], stretch: 14, minPx: 42, spread: 2.6, spawnHeight: 5.8, colors: [0xe8c898, 0x8a6848, 0x3a2812], glow: 2.2, opacity: 0.95, spin: 0, oriented: true, additive: false, fadeOut: 0.3 }),
      def({ kind: 'dart', mode: 'fall', count: 14, birth: [0.08, 0.62], flight: [0.25, 0.4], stick: [0.45, 0.7], size: [0.34, 0.5], stretch: 14, minPx: 38, spread: 2.6, spawnHeight: 6.2, colors: [0xc8a878, 0x6a4c30, 0x2a1c10], glow: 2, opacity: 0.9, spin: 0, oriented: true, additive: false, fadeOut: 0.3 }),
      // impactos: chispas + tierra + polvo claro, repartidos en la ventana de caídas
      def({ kind: 'spark', mode: 'burstArea', count: 60, birth: [0.2, 0.9], life: [0.15, 0.4], size: [0.03, 0.1], speed: [2, 6], spread: 1, disc: 2.6, gravity: -8, colors: SPARK_HOT, glow: 3.4, opacity: 0.9, spin: 10, additive: false }),
      def({ kind: 'shard', mode: 'burstArea', count: 40, birth: [0.22, 0.92], life: [0.25, 0.55], size: [0.07, 0.2], speed: [1.5, 4], spread: 0.8, disc: 2.6, gravity: -10, colors: EARTH, glow: 1.8, opacity: 0.85, spin: 9, additive: false }),
      def({ kind: 'smoke', mode: 'burstArea', count: 30, birth: [0.25, 0.95], life: [0.5, 0.9], size: [0.4, 0.9], speed: [0.5, 1.4], spread: 0.9, disc: 2.4, rise: 0.7, colors: DUST, glow: 1, opacity: 0.24, additive: false, endScale: 2.4 }),
      // destello breve en cada objetivo dentro del área
      def({ kind: 'spark', mode: 'burstPoints', count: 24, birth: [0.25, 0.9], life: [0.12, 0.3], size: [0.04, 0.12], speed: [2, 5], spread: 0.3, gravity: -4, colors: SPARK_HOT, glow: 3.6, opacity: 0.9, spin: 12, additive: false }),
    ],
    light: { color: 0xffc890, intensity: 0.9 },
  },
  throwingknife: {
    layers: [
      def({ kind: 'blade', mode: 'head', count: 1, birth: [0, 0.72], life: [9, 9], size: [0.5, 0.5], speed: [0, 0], spread: 0, colors: STEEL, glow: 2.8, opacity: 1, endScale: 1, spin: 18 }),
      def({ kind: 'spark', mode: 'trail', count: 12, birth: [0, 0.7], life: [0.1, 0.26], size: [0.03, 0.09], speed: [0.8, 1.6], spread: 0.4, colors: STEEL, glow: 2.8, opacity: 0.7, spin: 10 }),
      def({ kind: 'shard', mode: 'burst', count: 26, birth: [0.7, 0.78], life: [0.22, 0.46], size: [0.08, 0.24], speed: [3.5, 8], spread: 0.8, gravity: -6, colors: STEEL, glow: 2.4, opacity: 0.9, spin: 12 }),
      def({ kind: 'spark', mode: 'burst', count: 34, birth: [0.7, 0.79], life: [0.16, 0.38], size: [0.03, 0.1], speed: [4, 9], spread: 0.9, gravity: -5, colors: IMPACT, glow: 3.6, opacity: 0.95, spin: 14 }),
      def({ kind: 'smoke', mode: 'burst', count: 12, birth: [0.72, 0.82], life: [0.45, 0.85], size: [0.35, 0.9], speed: [0.6, 1.5], spread: 0.8, rise: 0.7, colors: FIRE_SMOKE, glow: 1, opacity: 0.28, additive: false, endScale: 2.2 }),
    ],
    ring: { color: 0xb8c6d4, radius: 1.1, at: 0.71 },
    light: { color: 0xdfe8f0, intensity: 0.7 },
  },
  javelin: {
    layers: [
      def({ kind: 'arrow', mode: 'head', count: 1, birth: [0, 0.04], life: [9, 9], size: [0.85, 0.85], speed: [0, 0], spread: 0, colors: BRASS, glow: 2.4, opacity: 1, endScale: 1, spin: 0, oriented: true }),
      def({ kind: 'soft', mode: 'head', count: 1, birth: [0, 0.04], life: [9, 9], size: [0.2, 0.2], speed: [0, 0], spread: 0, colors: [0xffffff, 0xffdca0, 0x804010], glow: 2.6, opacity: 0.45, endScale: 1 }),
      def({ kind: 'spark', mode: 'trail', count: 20, birth: [0, 0.68], life: [0.14, 0.3], size: [0.035, 0.09], speed: [0.8, 1.6], spread: 0.4, colors: BRASS, glow: 2.8, opacity: 0.7, spin: 7 }),
      def({ kind: 'shard', mode: 'burst', count: 38, birth: [0.7, 0.77], life: [0.32, 0.62], size: [0.14, 0.4], speed: [4, 8], spread: 0.9, gravity: -8, colors: IMPACT, glow: 2.6, opacity: 0.92, spin: 10 }),
      def({ kind: 'spark', mode: 'burst', count: 44, birth: [0.7, 0.78], life: [0.2, 0.46], size: [0.04, 0.13], speed: [5, 10], spread: 1, gravity: -7, colors: [0xffffff, 0xffcf90, 0x803010], glow: 3.6, opacity: 0.95, spin: 13 }),
      def({ kind: 'smoke', mode: 'burst', count: 20, birth: [0.7, 0.8], life: [0.6, 1], size: [0.6, 1.4], speed: [0.8, 2], spread: 1, rise: 1, colors: FIRE_SMOKE, glow: 1, opacity: 0.34, additive: false, endScale: 2.6 }),
      def({ kind: 'shard', mode: 'burst', count: 24, birth: [0.71, 0.79], life: [0.4, 0.8], size: [0.12, 0.34], speed: [2, 5], spread: 1.3, gravity: -11, colors: [0x8a7060, 0x40302a, 0x120c0a], glow: 1.4, opacity: 0.92, spin: 12 }),
      def({ kind: 'smoke', mode: 'burst', count: 22, birth: [0.71, 0.8], life: [0.6, 1.1], size: [0.7, 1.5], speed: [1.2, 2.6], spread: 1.3, rise: 0.15, colors: FIRE_SMOKE, glow: 1, opacity: 0.4, additive: false, endScale: 2.8 }),
    ],
    ring: { color: 0xffc080, radius: 1.7, at: 0.71 },
    light: { color: 0xffcf90, intensity: 1 },
  },
  slash: {
    layers: [
      def({ kind: 'blade', mode: 'trail', count: 8, birth: [0, 0.6], life: [0.12, 0.26], size: [0.5, 0.9], speed: [0.5, 1.2], spread: 0.5, colors: [0xffffff, 0xcfe4f0, 0x405060], glow: 2.6, opacity: 0.7, endScale: 1.4, spin: 3 }),
      def({ kind: 'spark', mode: 'burst', count: 46, birth: [0.6, 0.72], life: [0.18, 0.42], size: [0.04, 0.13], speed: [4, 9], spread: 0.9, gravity: -4, colors: [0xffffff, 0xffd0a0, 0x8a3018], glow: 3.8, opacity: 0.95, spin: 13 }),
      def({ kind: 'shard', mode: 'burst', count: 22, birth: [0.61, 0.74], life: [0.24, 0.5], size: [0.1, 0.28], speed: [3, 7], spread: 0.8, gravity: -5, colors: IMPACT, glow: 2.4, opacity: 0.9, spin: 11 }),
      def({ kind: 'spark', mode: 'recoil', count: 18, birth: [0.58, 0.7], life: [0.15, 0.35], size: [0.04, 0.1], speed: [2, 5], spread: 0.6, colors: IMPACT, glow: 3, opacity: 0.8, spin: 9 }),
    ],
    ring: { color: 0xdfefff, radius: 1.4, at: 0.62 },
    impactFrom: { color: 0xffd0a0, radius: 0.7, at: 0.6 },
    light: { color: 0xdfefff, intensity: 1.2 },
  },
  cleave: {
    layers: [
      def({ kind: 'blade', mode: 'trail', count: 12, birth: [0, 0.6], life: [0.14, 0.3], size: [0.7, 1.2], speed: [0.6, 1.4], spread: 0.7, colors: BRASS, glow: 2.8, opacity: 0.8, endScale: 1.6, spin: 2 }),
      def({ kind: 'spark', mode: 'burst', count: 64, birth: [0.58, 0.72], life: [0.22, 0.5], size: [0.05, 0.15], speed: [5, 11], spread: 1, gravity: -5, colors: [0xffffff, 0xffc890, 0x803010], glow: 4, opacity: 0.95, spin: 14 }),
      def({ kind: 'shard', mode: 'burst', count: 32, birth: [0.6, 0.74], life: [0.3, 0.6], size: [0.14, 0.4], speed: [4, 8], spread: 1, gravity: -6, colors: IMPACT, glow: 2.6, opacity: 0.92, spin: 12 }),
      def({ kind: 'smoke', mode: 'burst', count: 18, birth: [0.62, 0.78], life: [0.5, 0.95], size: [0.6, 1.4], speed: [0.8, 2], spread: 1, rise: 1, colors: FIRE_SMOKE, glow: 1, opacity: 0.3, additive: false, endScale: 2.6 }),
      def({ kind: 'spark', mode: 'recoil', count: 24, birth: [0.56, 0.68], life: [0.16, 0.38], size: [0.05, 0.12], speed: [2.5, 6], spread: 0.7, colors: IMPACT, glow: 3.2, opacity: 0.85, spin: 11 }),
    ],
    ring: { color: 0xffd090, radius: 2, at: 0.6 },
    impactFrom: { color: 0xffb070, radius: 0.9, at: 0.58 },
    light: { color: 0xffd090, intensity: 1.6 },
  },
  gunshot: {
    layers: [
      // trazador: núcleo blanco-amarillo en blending normal (legible sobre fondo claro)
      def({ kind: 'bullet', mode: 'shot', count: 1, birth: [0, 0.01], flight: [0.15, 0.25], cone: 0.01, size: [0.5, 0.68], stretch: 10, minPx: 42, colors: [0xffd98a, 0xffa030, 0x8a3c10], glow: 2.4, opacity: 0.95, endScale: 1, additive: false, oriented: true, fadeOut: 0.88 }),
      // brillo naranja aditivo + estela de ecos detrás del proyectil
      def({ kind: 'bullet', mode: 'shot', count: 1, birth: [0, 0.01], flight: [0.15, 0.25], cone: 0.01, size: [0.6, 0.8], stretch: 11, minPx: 48, echoes: 8, colors: [0xffc060, 0xff8830, 0x501800], glow: 3.2, opacity: 0.55, endScale: 1.1, oriented: true, fadeOut: 0.88 }),
      // boca de cañón: flash 60-80ms + chispas + humo gris que sube y se disipa
      def({ kind: 'soft', mode: 'recoil', count: 10, birth: [0, 0.03], life: [0.06, 0.09], size: [0.3, 0.65], speed: [1.5, 3.5], spread: 0.4, colors: [0xffffff, 0xffd070, 0x603010], glow: 4.4, opacity: 0.95, endScale: 1.9 }),
      def({ kind: 'spark', mode: 'recoil', count: 14, birth: [0, 0.04], life: [0.1, 0.22], size: [0.03, 0.09], speed: [4, 8], spread: 0.55, gravity: -5, colors: MUZZLE, glow: 4, opacity: 0.95, spin: 13 }),
      def({ kind: 'smoke', mode: 'recoil', count: 8, birth: [0.02, 0.1], life: [0.5, 0.9], size: [0.3, 0.7], speed: [0.5, 1.2], spread: 0.5, rise: 1.3, colors: FIRE_SMOKE, glow: 1, opacity: 0.22, additive: false, endScale: 2.6 }),
      // impacto al llegar la bala (arrivalT = vuelo del proyectil)
      def({ kind: 'spark', mode: 'burst', count: 14, birth: [0, 0.05], life: [0.14, 0.32], size: [0.035, 0.11], speed: [4, 9], spread: 0.4, gravity: -6, colors: SPARK_HOT, glow: 4, opacity: 0.95, spin: 13, arrival: true, additive: false }),
      def({ kind: 'shard', mode: 'burst', count: 8, birth: [0, 0.05], life: [0.18, 0.4], size: [0.05, 0.14], speed: [3, 6], spread: 0.45, gravity: -7, colors: [0xffd0a0, 0xff8830, 0x501800], glow: 2.4, opacity: 0.9, spin: 10, arrival: true, additive: false }),
      def({ kind: 'smoke', mode: 'burst', count: 8, birth: [0, 0.05], life: [0.4, 0.8], size: [0.3, 0.7], speed: [0.5, 1.2], spread: 0.5, rise: 0.9, colors: FIRE_SMOKE, glow: 1, opacity: 0.24, additive: false, endScale: 2.4, arrival: true }),
    ],
    arrivalRing: true,
    ring: { color: 0xffb070, radius: 0.9, at: 0.14 },
    impactFrom: { color: 0xffd070, radius: 0.6, at: 0.02 },
    light: { color: 0xffc060, intensity: 1.6 },
  },
  burstfire: {
    layers: [
      // ráfaga: ~11 disparos individuales escalonados (cadencia ~68ms), núcleo normal + brillo aditivo
      def({ kind: 'bullet', mode: 'shot', count: 11, birth: [0, 0.5], stagger: true, flight: [0.1, 0.16], cone: 0.09, size: [0.45, 0.6], stretch: 9, minPx: 36, colors: [0xffd98a, 0xffa030, 0x8a3c10], glow: 2.4, opacity: 0.95, endScale: 1, additive: false, oriented: true, fadeOut: 0.88 }),
      def({ kind: 'bullet', mode: 'shot', count: 11, birth: [0, 0.5], stagger: true, flight: [0.1, 0.16], cone: 0.09, size: [0.55, 0.75], stretch: 10, minPx: 42, echoes: 3, colors: [0xffc060, 0xff8830, 0x501800], glow: 3.2, opacity: 0.5, endScale: 1.1, oriented: true, fadeOut: 0.88 }),
      // boca de cañón por bala (flash ~40-70ms escalonado)
      def({ kind: 'soft', mode: 'recoil', count: 11, birth: [0, 0.5], stagger: true, life: [0.04, 0.07], size: [0.25, 0.55], speed: [1.5, 3.5], spread: 0.4, colors: [0xffffff, 0xffd070, 0x603010], glow: 4.4, opacity: 0.95, endScale: 1.9 }),
      def({ kind: 'spark', mode: 'recoil', count: 30, birth: [0, 0.55], life: [0.1, 0.26], size: [0.03, 0.09], speed: [4, 8], spread: 0.7, gravity: -5, colors: MUZZLE, glow: 4, opacity: 0.95, spin: 14 }),
      // casquillos dorados despedidos
      def({ kind: 'shard', mode: 'recoil', count: 14, birth: [0.02, 0.6], life: [0.35, 0.65], size: [0.05, 0.13], speed: [2.5, 4.5], spread: 1, gravity: -12, colors: BRASS, glow: 1.6, opacity: 0.9, spin: 16 }),
      // humo gris claro que se acumula durante la ráfaga
      def({ kind: 'smoke', mode: 'recoil', count: 16, birth: [0.03, 0.65], life: [0.5, 1], size: [0.3, 0.8], speed: [0.6, 1.8], spread: 0.8, rise: 1.4, colors: [0x8a8478, 0x5a564e, 0x2e2c28], glow: 1, opacity: 0.26, additive: false, endScale: 2.8 }),
      // impactos dispersos en el cono de la ráfaga
      def({ kind: 'spark', mode: 'burstArea', count: 60, birth: [0.12, 0.8], life: [0.14, 0.36], size: [0.035, 0.12], speed: [4, 10], spread: 0.9, disc: 1.4, gravity: -6, colors: SPARK_HOT, glow: 4, opacity: 0.95, spin: 14, additive: false }),
      def({ kind: 'shard', mode: 'burstArea', count: 26, birth: [0.14, 0.82], life: [0.2, 0.45], size: [0.06, 0.2], speed: [3, 7], spread: 0.8, disc: 1.3, gravity: -7, colors: [0xffd0a0, 0xff8830, 0x501800], glow: 2.4, opacity: 0.88, spin: 12, additive: false }),
      def({ kind: 'smoke', mode: 'burstArea', count: 18, birth: [0.16, 0.85], life: [0.5, 0.95], size: [0.4, 0.9], speed: [0.6, 1.5], spread: 0.9, disc: 1.4, rise: 0.9, colors: [0x8a8478, 0x5a564e, 0x2e2c28], glow: 1, opacity: 0.26, additive: false, endScale: 2.4 }),
    ],
    ring: { color: 0xffb070, radius: 1.6, at: 0.62 },
    impactFrom: { color: 0xffd070, radius: 0.9, at: 0.02 },
    light: { color: 0xffc060, intensity: 2 },
  },
  punch: {
    layers: [
      def({ kind: 'spark', mode: 'burst', count: 40, birth: [0.62, 0.74], life: [0.16, 0.38], size: [0.04, 0.12], speed: [3, 7], spread: 0.8, gravity: -4, colors: IMPACT, glow: 3.6, opacity: 0.95, spin: 12 }),
      def({ kind: 'smoke', mode: 'burst', count: 16, birth: [0.64, 0.78], life: [0.4, 0.8], size: [0.4, 1], speed: [1, 2.5], spread: 0.9, rise: 0.9, colors: FIRE_SMOKE, glow: 1, opacity: 0.3, additive: false, endScale: 2.4 }),
      def({ kind: 'spark', mode: 'recoil', count: 16, birth: [0.6, 0.72], life: [0.14, 0.32], size: [0.04, 0.1], speed: [1.5, 4], spread: 0.5, colors: IMPACT, glow: 3, opacity: 0.8, spin: 9 }),
    ],
    ring: { color: 0xffc090, radius: 1, at: 0.63 },
    impactFrom: { color: 0xffb080, radius: 0.6, at: 0.62 },
    light: { color: 0xffc090, intensity: 0.8 },
  },
  slam: {
    layers: [
      def({ kind: 'spark', mode: 'burst', count: 80, birth: [0.66, 0.78], life: [0.22, 0.55], size: [0.05, 0.16], speed: [5, 12], spread: 1, gravity: -8, colors: [0xffffff, 0xffb070, 0x703010], glow: 4, opacity: 0.95, spin: 14 }),
      def({ kind: 'shard', mode: 'burst', count: 42, birth: [0.67, 0.8], life: [0.35, 0.75], size: [0.16, 0.46], speed: [4, 9], spread: 1, gravity: -12, colors: [0x8a7060, 0x40302a, 0x120c0a], glow: 1.4, opacity: 0.92, spin: 12 }),
      def({ kind: 'smoke', mode: 'burst', count: 40, birth: [0.68, 0.84], life: [0.7, 1.3], size: [0.9, 2.2], speed: [1.2, 3.4], spread: 1.1, rise: 1.3, colors: FIRE_SMOKE, glow: 1, opacity: 0.45, additive: false, endScale: 3.2 }),
      def({ kind: 'spark', mode: 'recoil', count: 28, birth: [0.64, 0.76], life: [0.18, 0.42], size: [0.05, 0.13], speed: [2, 6], spread: 0.8, colors: IMPACT, glow: 3.4, opacity: 0.85, spin: 11 }),
    ],
    ring: { color: 0xffa060, radius: 2.6, at: 0.68 },
    impactFrom: { color: 0xffb080, radius: 1, at: 0.66 },
    light: { color: 0xffa060, intensity: 2 },
  },
  chainlightning: {
    // el arco salta entre N objetivos: 60-80ms entre saltos, cada arco más fino y tenue
    bolts: { hops: 3, branches: 1, width: 0.055, dur: 0.42, delayStep: 0.11, dimStep: 0.28 },
    layers: [
      // chispas en cada nodo (3 salvas escalonadas)
      def({ kind: 'spark', mode: 'burst', count: 16, birth: [0, 0.06], life: [0.1, 0.26], size: [0.03, 0.1], speed: [2, 6], spread: 0.5, gravity: -4, colors: CHAIN, glow: 4, opacity: 0.95, spin: 12 }),
      def({ kind: 'spark', mode: 'burst', count: 16, birth: [0.16, 0.24], life: [0.1, 0.26], size: [0.03, 0.1], speed: [2, 6], spread: 0.5, gravity: -4, colors: CHAIN, glow: 4, opacity: 0.95, spin: 12 }),
      def({ kind: 'spark', mode: 'burst', count: 16, birth: [0.32, 0.4], life: [0.1, 0.26], size: [0.03, 0.1], speed: [2, 6], spread: 0.5, gravity: -4, colors: CHAIN, glow: 4, opacity: 0.95, spin: 12 }),
      // destello corto en el origen (sin humo)
      def({ kind: 'spark', mode: 'head', count: 1, birth: [0, 0.08], life: [9, 9], size: [0.26, 0.36], speed: [0, 0], spread: 0, colors: [0xffffff, 0xcfffe8, 0x2070c0], glow: 4.5, opacity: 0.85, endScale: 1, fadeOut: 0.4 }),
      // chispas del arco principal
      def({ kind: 'spark', mode: 'trail', count: 40, birth: [0, 0.6], life: [0.1, 0.26], size: [0.02, 0.08], speed: [6, 13], spread: 0.8, gravity: -4, colors: CHAIN, glow: 4, opacity: 0.9, spin: 12 }),
    ],
    light: { color: 0x7fffe8, intensity: 3.5 },
  },
  icespear: {
    layers: [
      // carga (150-200ms): cristales que se concentran en el tirador + destellos
      def({ kind: 'soft', mode: 'grow', count: 6, birth: [0, 0.12], life: [0.45, 0.6], size: [0.09, 0.18], speed: [0, 0], spread: 0.32, mesh: 'crystal', anchor: 'from', colors: [0xd8f6ff, 0x9fe0ff, 0x3a90c8] }),
      def({ kind: 'spark', mode: 'burst', count: 16, birth: [0, 0.14], life: [0.15, 0.4], size: [0.03, 0.1], speed: [0.8, 2.4], spread: 0.32, gravity: -1, colors: [0xffffff, 0xcdf2ff, 0x6fc4f0], glow: 4, opacity: 0.95, spin: 10 }),
      // lanza: prisma alargado que vuela 400-480ms (tras la carga)
      def({ kind: 'soft', mode: 'shot', count: 1, birth: [0.1, 0.14], life: [1, 1], size: [0.55, 0.68], speed: [0, 0], spread: 0, flight: [0.4, 0.48], cone: 0.015, mesh: 'spear', colors: [0xe8f8ff, 0xbfeaff, 0x4aa8d8] }),
      // estela de la lanza: chispas con ecos
      def({ kind: 'spark', mode: 'shot', count: 1, birth: [0.1, 0.14], life: [1, 1], size: [0.045, 0.065], speed: [0, 0], spread: 0, flight: [0.47, 0.55], cone: 0.015, echoes: 7, colors: [0xffffff, 0xcdf2ff, 0x6fc4f0], glow: 3.8, opacity: 0.9 }),
      // impacto al llegar: fragmentos radiales + astillas + neblina fría
      def({ kind: 'soft', mode: 'burst', count: 14, birth: [0, 0], life: [0.4, 0.7], size: [0.08, 0.2], speed: [2, 5], spread: 0.8, gravity: -9, mesh: 'frag', colors: [0xd8f6ff, 0x9fe0ff, 0x3a90c8], arrival: true }),
      def({ kind: 'shard', mode: 'burst', count: 20, birth: [0, 0], life: [0.3, 0.6], size: [0.06, 0.18], speed: [2.5, 6], spread: 0.9, gravity: -8, colors: ICE, glow: 2.3, opacity: 0.9, spin: 11, arrival: true }),
      def({ kind: 'spark', mode: 'burst', count: 24, birth: [0, 0], life: [0.16, 0.4], size: [0.035, 0.11], speed: [3, 7], spread: 1, gravity: -5, colors: [0xffffff, 0xcdf2ff, 0x6fc4f0], glow: 4, opacity: 0.95, spin: 12, arrival: true }),
      def({ kind: 'smoke', mode: 'burst', count: 16, birth: [0, 0], life: [0.7, 1.1], size: [0.5, 1.2], speed: [0.4, 1.1], spread: 0.9, rise: 0.5, colors: ICE_MIST, glow: 1, opacity: 0.18, additive: false, endScale: 2.6, arrival: true }),
    ],
    arrivalRing: true,
    ring: { color: 0x9fe8ff, radius: 1.7, at: 0 },
    impactFrom: { color: 0x9fe8ff, radius: 0.8, at: 0.14 },
    frostPatches: { count: 12, radius: 0.24, spread: 1.1, birth: [0.38, 0.55], fadeSec: 0.5 },
    light: { color: 0x9fe8ff, intensity: 1.6 },
  },
  hail: {
    layers: [
      // granizo: icosaedros blanco-azulados que caen con 1-2 rebotes
      def({ kind: 'soft', mode: 'bounce', count: 58, birth: [0, 0.42], life: [1, 1], size: [0.1, 0.18], speed: [0, 0], spread: 2.3, spawnHeight: 4.4, gravity: -55, mesh: 'hail', colors: [0xeaf6ff, 0xbfe4ff, 0x6fa8d8] }),
      // astillas de hielo en cada impacto
      def({ kind: 'shard', mode: 'burst', count: 42, birth: [0.38, 0.92], life: [0.25, 0.55], size: [0.06, 0.18], speed: [1.8, 5], spread: 2.0, gravity: -9, colors: ICE, glow: 2.2, opacity: 0.9, spin: 10 }),
      def({ kind: 'soft', mode: 'burst', count: 16, birth: [0.42, 0.94], life: [0.25, 0.5], size: [0.06, 0.16], speed: [1.5, 4], spread: 2.0, gravity: -8, mesh: 'chip', colors: [0xd8f6ff, 0x9fe0ff, 0x3a90c8] }),
      // destellos blancos en los objetivos del área
      def({ kind: 'spark', mode: 'burstPoints', count: 14, birth: [0.4, 0.9], life: [0.12, 0.3], size: [0.03, 0.09], speed: [1.5, 4], spread: 0.4, gravity: -4, colors: [0xffffff, 0xdff4ff, 0x9fd8f0], glow: 3.8, opacity: 0.95, spin: 10 }),
      // neblina fría residual
      def({ kind: 'smoke', mode: 'burst', count: 18, birth: [0.55, 0.95], life: [0.8, 1.2], size: [0.5, 1.2], speed: [0.3, 0.9], spread: 2.2, rise: 0.5, colors: ICE_MIST, glow: 1, opacity: 0.15, additive: false, endScale: 2.6 }),
    ],
    ring: { color: 0xcfeaff, radius: 3.1, at: 0.05 },
    frostPatches: { count: 26, radius: 0.2, spread: 2.1, birth: [0.3, 0.75], fadeSec: 0.5 },
    shadows: true,
    light: { color: 0xcfeaff, intensity: 1 },
  },
  earthquake: {
    layers: [
      def({ kind: 'shard', mode: 'burst', count: 54, birth: [0.02, 0.16], life: [0.4, 0.85], size: [0.2, 0.6], speed: [4, 9], spread: 1.2, rise: -0.4, gravity: -14, colors: EARTH, glow: 1.6, opacity: 0.95, spin: 9 }),
      def({ kind: 'smoke', mode: 'burst', count: 48, birth: [0, 0.2], life: [0.7, 1.3], size: [0.9, 2.4], speed: [1.5, 4], spread: 2, rise: 0.4, colors: DUST, glow: 1, opacity: 0.5, additive: false, endScale: 3.2, spin: 1 }),
      def({ kind: 'spark', mode: 'burst', count: 62, birth: [0.02, 0.3], life: [0.2, 0.5], size: [0.05, 0.15], speed: [5, 12], spread: 1.6, gravity: -9, colors: [0xffffff, 0xd8b890, 0x6a4020], glow: 3.4, opacity: 0.9, spin: 13 }),
      def({ kind: 'shard', mode: 'orbit', count: 40, birth: [0, 0.2], life: [0.6, 1], size: [0.18, 0.5], speed: [0, 0], spread: 0, rise: 0.2, gravity: -4, colors: EARTH, glow: 1.3, opacity: 0.85, spin: 4, radius: 2.4 }),
      def({ kind: 'smoke', mode: 'burst', count: 30, birth: [0.3, 0.7], life: [0.7, 1.2], size: [1, 2.6], speed: [1, 2.6], spread: 2.2, rise: 0.15, colors: DUST, glow: 1, opacity: 0.36, additive: false, endScale: 3.4 }),
    ],
    ring: { color: 0xc8a878, radius: 5, at: 0.02 },
    light: { color: 0xd8b890, intensity: 1 },
  },
  vines: {
    // Enredaderas 3D: tallos TubeGeometry que brotan del suelo en espiral,
    // abrazan el token con sway orgánico y se retraen al final. Paleta verde
    // bosque/musgo/casi negra, sin brillo mágico.
    vineTendrils: { count: 8, height: 1.45, baseRadius: 0.05, turns: 1.5, growTime: 0.6, stagger: 0.1, sway: 1 },
    // mancha de tierra/grieta vegetal bajo el objetivo
    frost: { radius: 1.05, color: 0x171008, opacity: 0.75, growSec: 0.25, fadeSec: 1.5, tex: 'stain' },
    layers: [
      // tierra y polvo al brotar
      def({ kind: 'smoke', mode: 'burst', count: 26, birth: [0, 0.25], life: [0.4, 0.8], size: [0.2, 0.5], speed: [0.8, 2.2], spread: 0.9, rise: 0.5, colors: [0x4a3a22, 0x2e2414, 0x120c06], glow: 1, opacity: 0.5, additive: false, endScale: 2, spin: 2 }),
      // astillas y hojas que saltan
      def({ kind: 'shard', mode: 'burst', count: 30, birth: [0.05, 0.4], life: [0.3, 0.6], size: [0.04, 0.12], speed: [1.5, 3.5], spread: 1, gravity: -8, colors: [0x2e5c26, 0x1d3a1a, 0x0a1408], glow: 1.6, opacity: 0.9, spin: 9 }),
      def({ kind: 'soft', mode: 'burst', count: 18, birth: [0.1, 0.5], life: [0.4, 0.8], size: [0.06, 0.16], speed: [0.8, 2], spread: 0.9, gravity: -5, colors: [0x3f6b2a, 0x1d3a1a, 0x0e1c0c], glow: 1.4, opacity: 0.85, spin: 6 }),
      // esporas que ascienden al final
      def({ kind: 'soft', mode: 'rise', count: 16, birth: [0.7, 0.95], life: [0.5, 0.9], size: [0.08, 0.2], speed: [0.2, 0.6], spread: 0.9, rise: 1.6, colors: [0x3f6b2a, 0x1d3a1a, 0x0a1408], glow: 1.6, opacity: 0.4, endScale: 1.8, radius: 0.9 }),
    ],
  },
  bleed: {
    // Sangrado real: brote balístico en pulsos decrecientes desde la herida.
    // Gotas con física (gravedad+drag), manchas persistentes que se secan,
    // charco que crece lento. SIN luz, aros, runas ni aditivo.
    frost: { radius: 0.72, color: 0x330404, opacity: 0.92, growSec: BLD.poolGrowTime, fadeSec: 3.0, dry: true, tex: 'stain' },
    layers: [
      // tinte rojo sutil sobre el token mientras brota
      def({ kind: 'soft', mode: 'head', count: 1, birth: [0, 0.3], life: [5.2, 5.2], size: [0.55, 0.55], speed: [0, 0], spread: 0, colors: [0x5a0808, 0x2a0202, 0x000000], glow: 1, opacity: 0.2, additive: false, endScale: 1, pulse: 0.3 }),
      // gotas balísticas: ráfaga 0-120ms + pulsos 0.20/0.50/0.85/1.25s + goteo
      def({ kind: 'soft', mode: 'blood', count: BLD_TOTAL_DROPS, birth: [0, 0], life: [1, 1], size: BLD.sizeBase, speed: [1, 1], spread: 0, colors: BLD.colorFresh, glow: 1.15, opacity: 0.95, additive: false, wet: true, flat: true, fadeOut: 0.4 }),
      // bruma de microgotas en cada pulso (alfa muy baja, vida corta)
      ...BLD.pulseTimes.map((pt, i) => def({
        kind: 'soft', mode: 'burst', count: BLD.mistPerPulse[i],
        birth: [0, 0], birthSec: [Math.max(0, pt - 0.04), pt + (i === 0 ? 0.12 : 0.05)],
        life: [0.15, 0.3], size: [0.025, 0.07], speed: [0.4, 1.1], spread: 0.45, bias: 0.5,
        colors: [0x6a0404, 0x3a0202, 0x1a0101], glow: 1, opacity: 0.15, additive: false, flat: true, fadeOut: 0.5,
      })),
    ],
  },
  toxiccloud: {
    layers: [
      def({ kind: 'soft', mode: 'head', count: 1, birth: [0, 1], life: [9, 9], size: [0.85, 0.85], speed: [0, 0], spread: 0, colors: [0x2a5008, 0x183008, 0x081004], glow: 1, opacity: 0.8, additive: false, endScale: 1.4, radius: 1.2 }),
      def({ kind: 'smoke', mode: 'orbit', count: 56, birth: [0, 0.5], life: [0.8, 1.3], size: [0.7, 1.8], speed: [0, 0], spread: 0, rise: 0.5, colors: POISON, glow: 1, opacity: 0.5, additive: false, endScale: 2.6, radius: 1.8, spin: 2 }),
      def({ kind: 'smoke', mode: 'burst', count: 44, birth: [0, 0.6], life: [0.8, 1.4], size: [0.8, 2], speed: [0.6, 2], spread: 1.4, rise: 0.7, colors: POISON, glow: 1, opacity: 0.44, additive: false, endScale: 3, spin: 1 }),
      def({ kind: 'soft', mode: 'orbit', count: 26, birth: [0, 0.5], life: [0.6, 1.1], size: [0.25, 0.7], speed: [0, 0], spread: 0, rise: 0.65, colors: [0xc8ff70, 0x58a018, 0x183008], glow: 1.4, opacity: 0.35, additive: false, endScale: 2.4, radius: 1.4 }),
      def({ kind: 'spark', mode: 'orbit', count: 40, birth: [0, 0.7], life: [0.4, 0.9], size: [0.03, 0.1], speed: [0, 0], spread: 0, rise: 0.7, colors: [0xe0ff90, 0x80d020, 0x204008], glow: 2.6, opacity: 0.75, spin: 5, radius: 1.6 }),
    ],
    ring: { color: 0x60c020, radius: 3.2, at: 0.02 },
    light: { color: 0x60c020, intensity: 1 },
  },
  sonicwave: {
    // 4 anillos concéntricos escalonados cada ~100ms, borde brillante + relleno interior
    shockRings: { count: 4, stagger: 0.1, radius: 5.4, color: 0xa8e4ff, at: 0.02, dur: 0.32 },
    layers: [
      // polvo claro empujado hacia afuera por el frente de la onda
      def({ kind: 'soft', mode: 'burst', count: 34, birth: [0, 0.3], life: [0.4, 0.8], size: [0.14, 0.4], speed: [4, 9], spread: 1.4, rise: 0.15, colors: [0xd8e4f0, 0xa8b8c8, 0x6a7888], glow: 1.2, opacity: 0.3, additive: false, endScale: 1.8, spin: 2 }),
      def({ kind: 'rune', mode: 'orbit', count: 30, birth: [0, 0.25], life: [0.3, 0.6], size: [0.1, 0.26], speed: [0, 0], spread: 0, rise: 0.15, colors: SONIC, glow: 3, opacity: 0.85, spin: 3, radius: 2.2 }),
      def({ kind: 'spark', mode: 'burst', count: 60, birth: [0, 0.2], life: [0.16, 0.4], size: [0.02, 0.09], speed: [5, 12], spread: 1.5, rise: 0.2, gravity: -1.5, colors: [0xffffff, 0xa8e4ff, 0x2a50a0], glow: 4, opacity: 0.92, spin: 8 }),
    ],
    light: { color: 0xa8e4ff, intensity: 1.8 },
  },
  forcepush: {
    layers: [
      def({ kind: 'soft', mode: 'head', count: 1, birth: [0, 0.3], life: [9, 9], size: [0.3, 0.3], speed: [0, 0], spread: 0, colors: [0xffffff, 0x8060ff, 0x3010a0], glow: 3, opacity: 0.6, endScale: 1 }),
      def({ kind: 'rune', mode: 'stream', count: 44, birth: [0, 0.6], life: [0.14, 0.34], size: [0.16, 0.42], speed: [9, 15], spread: 0.8, colors: ARCANE, glow: 2.8, opacity: 0.85, spin: 4, oriented: true }),
      def({ kind: 'spark', mode: 'stream', count: 62, birth: [0, 0.66], life: [0.16, 0.4], size: [0.04, 0.13], speed: [10, 18], spread: 1, colors: [0xffffff, 0x8060ff, 0xa020d0], glow: 3.8, opacity: 0.9, spin: 9 }),
      def({ kind: 'soft', mode: 'stream', count: 28, birth: [0, 0.6], life: [0.12, 0.3], size: [0.2, 0.55], speed: [8, 14], spread: 0.7, colors: ARCANE, glow: 2.4, opacity: 0.45, endScale: 1.8 }),
      def({ kind: 'spark', mode: 'recoil', count: 20, birth: [0, 0.1], life: [0.14, 0.34], size: [0.04, 0.12], speed: [2, 5], spread: 0.6, colors: ARCANE, glow: 3.2, opacity: 0.8, spin: 10 }),
      def({ kind: 'shard', mode: 'burst', count: 36, birth: [0.5, 0.62], life: [0.24, 0.5], size: [0.1, 0.3], speed: [4, 9], spread: 1, gravity: -6, colors: ARCANE, glow: 2.6, opacity: 0.85, spin: 10 }),
    ],
    ring: { color: 0x8060ff, radius: 2.4, at: 0.55 },
    impactFrom: { color: 0x8060ff, radius: 1.1, at: 0.02 },
    light: { color: 0x8060ff, intensity: 1.8 },
  },
  gravityfield: {
    layers: [
      def({ kind: 'rune', mode: 'implode', count: 48, birth: [0, 0.6], life: [0.5, 0.95], size: [0.12, 0.34], speed: [1.6, 3.6], spread: 0.5, colors: GRAVITY, glow: 3, opacity: 0.9, spin: -9, radius: 2.6 }),
      def({ kind: 'spark', mode: 'implode', count: 72, birth: [0, 0.6], life: [0.4, 0.85], size: [0.03, 0.12], speed: [2.5, 5.5], spread: 0.6, colors: [0xffffff, 0x8060ff, 0x100030], glow: 3.6, opacity: 0.9, spin: -12, radius: 2.4 }),
      def({ kind: 'shard', mode: 'implode', count: 36, birth: [0.1, 0.65], life: [0.5, 1], size: [0.1, 0.32], speed: [1.4, 3], spread: 0.7, colors: [0x8a70b0, 0x302060, 0x080410], glow: 1.5, opacity: 0.85, spin: -7, radius: 2.8 }),
      def({ kind: 'smoke', mode: 'implode', count: 32, birth: [0, 0.6], life: [0.7, 1.2], size: [0.6, 1.6], speed: [0.8, 2], spread: 0.7, colors: [0x201038, 0x0c0418, 0x000000], glow: 1, opacity: 0.5, additive: false, endScale: 1.4, radius: 2.6, spin: -4 }),
      def({ kind: 'rune', mode: 'orbit', count: 26, birth: [0.1, 0.5], life: [0.5, 0.95], size: [0.1, 0.26], speed: [0, 0], spread: 0, rise: -0.4, colors: GRAVITY, glow: 2.6, opacity: 0.8, spin: -5, radius: 1.7 }),
    ],
    ring: { color: 0x8060ff, radius: 3.4, at: 0.02 },
    light: { color: 0x8060ff, intensity: 1.3 },
  },
  barrier: {
    layers: [
      def({ kind: 'soft', mode: 'head', count: 1, birth: [0, 1], life: [9, 9], size: [0.9, 0.9], speed: [0, 0], spread: 0, colors: [0x184060, 0x2060a0, 0x081828], glow: 1.2, opacity: 0.35, additive: false, endScale: 1, radius: 1.2 }),
      def({ kind: 'rune', mode: 'orbit', count: 44, birth: [0, 0.35], life: [0.7, 1.1], size: [0.12, 0.3], speed: [0, 0], spread: 0, rise: 1.5, colors: [0xffffff, 0x60d0ff, 0x1040a0], glow: 3, opacity: 0.9, spin: 2, radius: 1.5 }),
      def({ kind: 'spark', mode: 'orbit', count: 66, birth: [0, 0.4], life: [0.5, 1], size: [0.03, 0.11], speed: [0, 0], spread: 0, rise: 1.9, colors: SONIC, glow: 3.6, opacity: 0.9, spin: 5, radius: 1.7 }),
      def({ kind: 'shard', mode: 'orbit', count: 30, birth: [0, 0.3], life: [0.6, 1], size: [0.1, 0.3], speed: [0, 0], spread: 0, rise: 1.2, colors: [0xffffff, 0x90d8ff, 0x103880], glow: 2.4, opacity: 0.8, spin: 3, radius: 1.4 }),
      def({ kind: 'soft', mode: 'orbit', count: 22, birth: [0, 0.35], life: [0.6, 1.1], size: [0.18, 0.5], speed: [0, 0], spread: 0, rise: 1.4, colors: [0xffffff, 0x60d0ff, 0x1040a0], glow: 2, opacity: 0.3, endScale: 2, radius: 1.3 }),
    ],
    ring: { color: 0x60d0ff, radius: 2.2, at: 0.02 },
    light: { color: 0x60d0ff, intensity: 1.2 },
  },
  lifedrain: {
    // Drenaje de vida: hebras de energía trenzadas que fluyen del objetivo al
    // lanzador, esencia succionada, pulso oscuro en el objetivo y ondas de
    // absorción + luz magenta pulsante en el lanzador. Paleta magenta/violeta.
    siphons: { strands: 3, turns: 2.6, braid: 0.075, core: 0xffd8f2, mid: 0xe040ff, edge: 0x2a0a4a, scroll: 1.15 },
    // disco oscuro con borde magenta bajo el objetivo (le drenan la energía)
    decal: { color: 0x14041f, radius: 0.95, fillColor: 0x12031c, rimColor: 0xc04fff },
    contractRings: { color: 0xc060ff, radius: 1.5, count: 2 },
    layers: [
      // esencia arrancada del objetivo y succionada hacia el lanzador
      def({ kind: 'spark', mode: 'siphon', count: 90, birth: [0, 0.5], life: [0.75, 1.05], size: [0.04, 0.13], speed: [0, 0], spread: 0.9, colors: [0xffffff, 0xe070ff, 0x400080], glow: 3.8, opacity: 0.95, spin: 10 }),
      def({ kind: 'soft', mode: 'siphon', count: 34, birth: [0, 0.45], life: [0.8, 1.1], size: [0.14, 0.34], speed: [0, 0], spread: 0.7, colors: DRAIN, glow: 2.4, opacity: 0.4, endScale: 1.5 }),
      // implosión en el objetivo
      def({ kind: 'spark', mode: 'implode', count: 48, birth: [0, 0.55], life: [0.4, 0.8], size: [0.03, 0.11], speed: [2, 4.5], spread: 0.6, colors: DRAIN, glow: 3, opacity: 0.9, spin: 11, radius: 1.5 }),
      def({ kind: 'shard', mode: 'implode', count: 24, birth: [0.05, 0.6], life: [0.5, 0.95], size: [0.08, 0.24], speed: [1.5, 3.5], spread: 0.6, colors: [0xc090e0, 0x6020a0, 0x100020], glow: 2, opacity: 0.8, spin: 8, radius: 1.7 }),
      // recepción en el lanzador: runas y chispas que ascienden
      def({ kind: 'rune', mode: 'riseFrom', count: 18, birth: [0.4, 0.9], life: [0.55, 0.95], size: [0.1, 0.24], speed: [0.3, 0.8], spread: 0.6, rise: 1.5, colors: DRAIN, glow: 2.6, opacity: 0.8, spin: -4 }),
      def({ kind: 'spark', mode: 'riseFrom', count: 60, birth: [0.35, 0.95], life: [0.45, 0.85], size: [0.04, 0.12], speed: [0.8, 2.2], spread: 0.7, rise: 1.9, colors: [0xffffff, 0xe070ff, 0x400080], glow: 3.2, opacity: 0.95, spin: 7 }),
      def({ kind: 'soft', mode: 'riseFrom', count: 24, birth: [0.35, 0.95], life: [0.55, 1], size: [0.15, 0.4], speed: [0.3, 0.9], spread: 0.55, rise: 1.3, colors: DRAIN, glow: 2.2, opacity: 0.3, endScale: 2 }),
    ],
    impactFrom: { color: 0xe070ff, radius: 1.3, at: 0.5 },
    shockRings: { count: 2, stagger: 0.2, radius: 1.9, color: 0xd080ff, at: 0.45, dur: 0.35, origin: 'from' },
    light: { color: 0xc040ff, intensity: 1.8, at: 'from' },
  },
  hex: {
    // maldición: tentáculos + marca rúnica oscura flotante con brillo magenta pulsante + ojos + runas
    layers: [
      def({ kind: 'soft', mode: 'grow', count: 6, birth: [0, 0.2], life: [1.3, 1.5], size: [0.35, 0.65], speed: [0, 0], spread: 1, mesh: 'tendril', colors: [0x0d0516, 0x2a1040, 0x000000] }),
      // marca oscura flotante sobre el token con brillo magenta que pulsa lento
      def({ kind: 'rune', mode: 'orbit', count: 1, birth: [0.15, 0.3], life: [9, 9], size: [0.5, 0.62], speed: [0, 0], spread: 0, rise: 0, colors: [0x1a0a28, 0x8a20d0, 0x30004a], glow: 3.2, opacity: 0.95, spin: 0.6, radius: 0.05, lift: 1.35, pulse: 0.4 }),
      def({ kind: 'rune', mode: 'orbit', count: 1, birth: [0.15, 0.3], life: [9, 9], size: [0.56, 0.68], speed: [0, 0], spread: 0, rise: 0, colors: [0x0a0414, 0xd060ff, 0x50008a], glow: 2.4, opacity: 0.4, spin: -0.9, radius: 0.02, lift: 1.35, pulse: 0.5 }),
      // ojos magenta que parpadean
      def({ kind: 'spark', mode: 'orbit', count: 10, birth: [0.1, 0.6], life: [0.4, 0.8], size: [0.05, 0.12], speed: [0, 0], spread: 0, rise: 0.8, colors: [0xff5fd0, 0xd020a0, 0x40001e], glow: 3.4, opacity: 0.9, spin: 4, radius: 0.6, lift: 0.5, pulse: 0.6 }),
      // runas que caen (identidad del hex)
      def({ kind: 'rune', mode: 'rain', count: 26, birth: [0, 0.55], life: [0.7, 0.75], size: [0.16, 0.36], speed: [3, 5], spread: 1.5, spawnHeight: 5.5, gravity: -10, colors: HEX, glow: 2.8, opacity: 0.9, spin: 4, oriented: true }),
      // volutas oscuras en el suelo
      def({ kind: 'smoke', mode: 'orbit', count: 22, birth: [0, 0.5], life: [0.7, 1.2], size: [0.5, 1.2], speed: [0, 0], spread: 0, rise: 0.1, colors: [0x1c0a2e, 0x0d0418, 0x000000], glow: 1, opacity: 0.28, additive: false, endScale: 2.2, radius: 1.6, spin: -1.4 }),
      // ceniza final
      def({ kind: 'smoke', mode: 'rise', count: 20, birth: [0.6, 0.88], life: [0.6, 1.1], size: [0.3, 0.75], speed: [0.4, 1], spread: 0.9, rise: 1.7, colors: [0x241038, 0x10041c, 0x000000], glow: 1, opacity: 0.38, additive: false, endScale: 2.2, spin: -1.2 }),
      def({ kind: 'spark', mode: 'implode', count: 40, birth: [0, 0.6], life: [0.4, 0.85], size: [0.03, 0.12], speed: [2, 4.5], spread: 0.6, colors: [0xe0b0ff, 0x8a20d0, 0x100020], glow: 3.4, opacity: 0.9, spin: -10, radius: 1.8 }),
    ],
    ring: { color: 0x8a20d0, radius: 2.6, at: 0.02 },
    light: { color: 0x8a20d0, intensity: 1.2 },
  },
  torch: {
    layers: [
      def({ kind: 'soft', mode: 'head', count: 1, birth: [0, 1], life: [9, 9], size: [0.2, 0.2], speed: [0, 0], spread: 0, colors: [0xfffff0, 0xffd070, 0xff8a20], glow: 5.0, opacity: 0.95, endScale: 1, fadeIn: 0.02, fadeOut: 0.9 }),
      def({ kind: 'soft', mode: 'burst', count: 40, birth: [0, 0.9], life: [0.16, 0.34], size: [0.08, 0.22], speed: [0.3, 1.0], spread: 0.1, rise: 2.6, turbulence: 0.14, colors: [0xffffee, 0xff9a28, 0x7a1200], glow: 3.8, opacity: 0.9, endScale: 1.8, fadeIn: 0.03, fadeOut: 0.35 }),
      def({ kind: 'soft', mode: 'burst', count: 28, birth: [0, 0.9], life: [0.2, 0.42], size: [0.1, 0.28], speed: [0.2, 0.8], spread: 0.14, rise: 2.0, turbulence: 0.18, colors: [0xfff2b0, 0xff6a18, 0x4a0800], glow: 2.8, opacity: 0.7, endScale: 2.1, fadeIn: 0.05, fadeOut: 0.3 }),
      def({ kind: 'spark', mode: 'burst', count: 10, birth: [0, 0.9], life: [0.14, 0.32], size: [0.015, 0.04], speed: [0.5, 1.4], spread: 0.16, rise: 3.2, turbulence: 0.25, gravity: -0.6, colors: [0xffffff, 0xffd070, 0xff6010], glow: 5.0, opacity: 0.9, spin: 8, fadeIn: 0.01, fadeOut: 0.45 }),
      def({ kind: 'smoke', mode: 'burst', count: 6, birth: [0.15, 0.9], life: [0.6, 1.1], size: [0.2, 0.55], speed: [0.08, 0.25], spread: 0.14, rise: 1.8, turbulence: 0.1, colors: [0x7a7068, 0x4a4540, 0x2a2826], glow: 1, opacity: 0.14, additive: false, endScale: 2.8, spin: 0.3, fadeIn: 0.12, fadeOut: 0.25 }),
    ],
    light: { color: 0xff9a30, intensity: 1.6 },
  },
};

const VERTEX = `
attribute float aAge;
attribute float aSize;
attribute float aSeed;
attribute float aRot;
attribute float aStretch;
uniform float uPixelScale;
uniform float uEndScale;
uniform float uMinPx;
varying float vAge;
varying float vSeed;
varying float vRot;
varying float vStretch;
void main() {
  vAge = aAge;
  vSeed = aSeed;
  vRot = aRot;
  vStretch = aStretch;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  float t = clamp(aAge, 0.0, 1.0);
  float grow = mix(0.35, 1.0, smoothstep(0.0, 0.25, t));
  float shrink = 1.0 - 0.35 * smoothstep(0.72, 1.0, t);
  float s = aSize * mix(1.0, uEndScale, t) * grow * shrink;
  gl_PointSize = clamp(max(s * uPixelScale / max(0.25, -mv.z), uMinPx), 1.0, 160.0);
  gl_Position = projectionMatrix * mv;
}`;

const FRAGMENT = `
uniform sampler2D uMap;
uniform vec3 uColorA;
uniform vec3 uColorB;
uniform vec3 uColorC;
uniform float uOpacity;
uniform float uGlow;
uniform float uSpin;
uniform float uFadeIn;
uniform float uFadeOut;
uniform float uAtlas; // 1.0 = 2x2 atlas, 0.0 = single
uniform float uErodeStart;
uniform float uPulse;
uniform float uStreak;
uniform float uHardEdge;
uniform float uFlat;
varying float vAge;
varying float vSeed;
varying float vRot;
varying float vStretch;

float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7))) * 43758.5453123); }
float noise(vec2 p){
  vec2 i=floor(p); vec2 f=fract(p);
  float a=hash(i), b=hash(i+vec2(1.0,0.0)), c=hash(i+vec2(0.0,1.0)), d=hash(i+vec2(1.0,1.0));
  vec2 u=f*f*(3.0-2.0*f);
  return mix(a,b,u.x)+(c-a)*u.y*(1.0-u.x)+(d-b)*u.x*u.y;
}
float fbm(vec2 p){
  float v=0.0; float a=0.55;
  for(int i=0;i<4;i++){ v+=a*noise(p); p*=2.1; a*=0.55; }
  return v;
}

void main() {
  if (vAge < 0.0 || vAge > 1.0) discard;
  vec2 uv;
  float radial;
  if (uStreak > 0.5) {
    // estela alineada al movimiento en pantalla: rotar el offset del punto al marco de vuelo.
    // q.x = perpendicular (grosor), q.y = a lo largo del vuelo (largo). vRot = ángulo de pantalla.
    vec2 d = gl_PointCoord - 0.5;
    float c = cos(vRot), s = sin(vRot);
    float along = -s * d.x + c * d.y;
    float across = c * d.x + s * d.y;
    float halfW = 0.5 / max(1.0, vStretch);
    if (abs(across) > halfW * 1.6) discard;
    uv = vec2(clamp(along + 0.5, 0.0, 1.0), clamp(across / (halfW * 3.0) + 0.5, 0.0, 1.0));
    radial = 1.0 - smoothstep(halfW * 0.25, halfW * 1.1, abs(across));
  } else {
    // estiramiento en eje de movimiento (billboard): encoger perpendicular
    vec2 p = (gl_PointCoord - 0.5) * vec2(1.0 / max(1.0, vStretch * 0.55), vStretch);
    float ang = vRot + vAge * uSpin;
    float ca = cos(ang), sa = sin(ang);
    uv = vec2(ca * p.x - sa * p.y, sa * p.x + ca * p.y) + 0.5;
    if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) discard;
    radial = 1.0 - smoothstep(0.18, 0.52, length(p * vec2(1.0, 0.85)));
  }

  float t = clamp(vAge, 0.0, 1.0);
  // atlas 2x2: variante por partícula
  vec2 uvA = uv;
  if (uAtlas > 0.5) {
    float vi = floor(mod(vSeed * 100.0, 4.0));
    vec2 off = vec2(mod(vi, 2.0), floor(vi / 2.0)) * 0.5;
    uvA = off + uv * 0.5;
  }

  // distorsión UV animada + semilla por partícula (bordes irregulares / deshilachado)
  vec2 nUv = uv * 3.4 + vec2(vSeed * 11.3, t * 2.8 - vSeed * 3.0);
  float n = fbm(nUv);
  vec2 warp = (vec2(n, fbm(nUv + 7.3)) - 0.5) * (0.10 + 0.22 * t);
  vec2 uv2 = uvA + warp * (uAtlas > 0.5 ? 0.5 : 1.0);
  float tex = texture2D(uMap, uv2).a;

  // erosión tardía: cuerpo sólido hasta ~erodeStart, luego se deshilacha
  float erodeStart = uErodeStart;
  float erodeT = clamp((t - erodeStart) / max(0.001, 1.0 - erodeStart), 0.0, 1.0);
  float erode = mix(1.0, smoothstep(erodeT * 0.72, erodeT * 0.72 + 0.30, n * 0.75 + radial * 0.35), smoothstep(erodeStart - 0.05, erodeStart + 0.15, t));
  float alpha = tex * radial * erode * uOpacity * uPulse;
  alpha *= smoothstep(0.0, uFadeIn, t) * (1.0 - smoothstep(uFadeOut, 1.0, t));
  // borde líquido nítido (sangre): umbral de alfa con perturbación de ruido
  if (uHardEdge > 0.5) {
    float th = 0.40 + 0.14 * n;
    alpha = smoothstep(th, th + 0.14, alpha);
  }
  if (alpha < 0.006) discard;

  // temperatura: caliente al nacer, enfría con edad (ruido modula)
  float heat = clamp((1.0 - t) * (0.62 + 0.38 * n), 0.0, 1.0);
  vec3 dark = vec3(0.06, 0.025, 0.02);
  vec3 col;
  float glowK;
  if (uFlat > 0.5) {
    // color plano por partícula (sangre): sin rampa de temperatura, variación por seed
    col = mix(uColorC, uColorA, vSeed);
    glowK = 0.85;
  } else {
    col = heat < 0.22
      ? mix(dark, uColorC, heat / 0.22)
      : (heat < 0.52 ? mix(uColorC, uColorB, (heat - 0.22) / 0.30)
                     : mix(uColorB, uColorA, (heat - 0.52) / 0.48));
    glowK = 0.28 + 0.72 * heat;
  }

  // limitar saturación aditiva (ACES-ish) para no blanquear
  vec3 outCol = col * (uGlow * glowK);
  outCol = (outCol * (2.51 * outCol + 0.03)) / (outCol * (2.43 * outCol + 0.59) + 0.14);
  gl_FragColor = vec4(clamp(outCol, 0.0, 1.0), clamp(alpha, 0.0, 1.0));
}`;

// ── Manchas de sangre (decals en el piso) ──────────────────
// InstancedMesh de planos tirados en el suelo. aInfo = (birthSec, seed, 0, 0).
// El ciclo de vida corre en el shader: aparece rápido, se seca (oscurece y
// pierde el especular) y se desvanece — todo en segundos relativos al impacto.
const STAIN_VERTEX = `
attribute vec4 aInfo;
uniform float uTime;
varying vec2 vUv;
varying float vSeed;
varying float vAge;
void main() {
  vUv = uv;
  vSeed = aInfo.y;
  vAge = uTime - aInfo.x;
  vec4 mv = modelViewMatrix * instanceMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
}`;

const STAIN_FRAGMENT = `
uniform sampler2D uMap;
uniform vec3 uColA;
uniform vec3 uColB;
uniform vec3 uColC;
uniform vec3 uDry;
uniform float uOpacity;
uniform float uDryStart;
uniform float uDryEnd;
uniform float uFadeStart;
uniform float uFadeEnd;
varying vec2 vUv;
varying float vSeed;
varying float vAge;

float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7))) * 43758.5453123); }
float noise(vec2 p){
  vec2 i=floor(p); vec2 f=fract(p);
  float a=hash(i), b=hash(i+vec2(1.0,0.0)), c=hash(i+vec2(0.0,1.0)), d=hash(i+vec2(1.0,1.0));
  vec2 u=f*f*(3.0-2.0*f);
  return mix(a,b,u.x)+(c-a)*u.y*(1.0-u.x)+(d-b)*u.x*u.y;
}

void main() {
  if (vAge < 0.0) discard;
  float tex = texture2D(uMap, vUv).a;
  if (tex < 0.02) discard;
  float age = vAge;
  float inK = smoothstep(0.0, 0.16, age);
  float dryK = smoothstep(uDryStart, uDryEnd, age);
  float fadeK = 1.0 - smoothstep(uFadeStart, uFadeEnd, age);
  if (fadeK <= 0.001) discard;
  // tono fresco variable por mancha → mezcla al seco
  float h = hash(vec2(vSeed, vSeed * 3.71));
  vec3 fresh = h < 0.34 ? uColA : (h < 0.67 ? uColB : uColC);
  vec3 col = mix(fresh, uDry, dryK);
  // centro más oscuro, borde apenas más claro (volumen falso)
  float d = length(vUv - 0.5) * 2.0;
  col *= 0.80 + 0.24 * smoothstep(0.95, 0.15, d);
  // brillo húmedo: punto especular chico que se apaga al secarse
  float sp = smoothstep(0.20, 0.0, length(vUv - vec2(0.38, 0.62))) * (1.0 - dryK);
  col += vec3(0.5, 0.46, 0.46) * sp;
  // borde orgánico: ruido sobre el alfa de la textura
  float n = noise(vUv * 6.0 + vSeed * 19.0);
  float alpha = tex * (0.72 + 0.42 * n) * inK * fadeK * uOpacity;
  alpha = smoothstep(0.04, 0.30, alpha);
  if (alpha < 0.008) discard;
  gl_FragColor = vec4(col, clamp(alpha, 0.0, 1.0));
}`;

// ── Sifones de energía (drenaje de vida) ──────────────────
// Hebras trenzadas (TubeGeometry a lo largo de una curva CatmullRom) con
// flujo scrolling hacia el lanzador, fresnel para núcleo brillante y
// corte progresivo desde el objetivo en la fase de disipación.
const SIPHON_VERTEX = `
varying vec2 vUv;
varying vec3 vN;
varying vec3 vV;
uniform float uTime;
uniform float uPhase;
uniform float uSway;
uniform float uPinch;
void main() {
  vUv = uv;
  vec3 p = position;
  // se afina hacia el lanzador (uv.y=1): el filamento "se succiona"
  p -= normal * (uv.y * uv.y) * uPinch;
  float w = sin(uv.y * 14.0 - uTime * 4.0 + uPhase) * 0.6
          + sin(uv.y * 27.0 + uTime * 6.5 + uPhase * 1.7) * 0.4;
  p += normal * w * uSway * 0.02;
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  vN = normalize(normalMatrix * normal);
  vV = normalize(-mv.xyz);
  gl_Position = projectionMatrix * mv;
}`;

const SIPHON_FRAGMENT = `
uniform vec3 uCore;
uniform vec3 uMid;
uniform vec3 uEdge;
uniform float uTime;
uniform float uScroll;
uniform float uCut;
uniform float uEnv;
varying vec2 vUv;
varying vec3 vN;
varying vec3 vV;
void main() {
  float v = vUv.y;
  // tren de pulsos que viaja objetivo → lanzador (v crece en esa dirección)
  float flow = fract(v * 3.0 - uTime * uScroll);
  float band = smoothstep(0.02, 0.38, flow) * (1.0 - smoothstep(0.55, 0.98, flow));
  // la hebra se corta desde el objetivo (v≈0) hacia el lanzador al disipar
  float cut = smoothstep(uCut - 0.05, uCut + 0.12, v);
  if (cut <= 0.001) discard;
  float fres = pow(clamp(1.0 - abs(dot(normalize(vN), normalize(vV))), 0.0, 1.0), 1.5);
  vec3 col = mix(uEdge, uMid, 0.15 + 0.85 * band);
  col = mix(col, uCore, (1.0 - fres) * (0.6 + 0.4 * band));
  float a = uEnv * cut * (0.30 + 0.70 * fres + 0.4 * band);
  if (a < 0.004) discard;
  gl_FragColor = vec4(col * (0.8 + 1.7 * band), clamp(a, 0.0, 1.0));
}`;

type Particle = {
  birth: number;
  life: number;
  size: number;
  speed: number;
  seed: number;
  ox: number; oy: number; oz: number;
  dx: number; dy: number; dz: number;
  rx: number; ry: number; rz: number;
  ux: number; uy: number; uz: number;
  stretch: number;
  ex: number; ey: number; ez: number; // punto de llegada (shot/fall)
  flight: number;                      // segundos de vuelo (shot/fall)
};

type StainRt = {
  mesh: THREE.InstancedMesh;
  mat: THREE.ShaderMaterial;
};

type Layer = {
  cfg: LayerCfg;
  particles: Particle[];
  geometry: THREE.BufferGeometry;
  material: THREE.Material;
  points: THREE.Points | null;
  inst: THREE.InstancedMesh | null;
  stains: StainRt | null;
  positions: Float32Array;
  ages: Float32Array;
  sizes: Float32Array;
  seeds: Float32Array;
  rots: Float32Array;
  stretches: Float32Array;
  params: Float32Array; // 4 floats por partícula (extras de mesh: tilt, growDur, tiempos de bote...)
};

function basis(dx: number, dy: number, dz: number): [number, number, number, number, number, number, number, number, number] {
  const len = Math.hypot(dx, dy, dz) || 1;
  const nx = dx / len, ny = dy / len, nz = dz / len;
  const ax = Math.abs(ny) > 0.9 ? 1 : 0;
  const ay = Math.abs(ny) > 0.9 ? 0 : 1;
  let rx = ny * 0 - nz * ay;
  let ry = nz * ax - nx * 0;
  let rz = nx * ay - ny * ax;
  const rl = Math.hypot(rx, ry, rz) || 1;
  rx /= rl; ry /= rl; rz /= rl;
  return [nx, ny, nz, rx, ry, rz, ry * nz - rz * ny, rz * nx - rx * nz, rx * ny - ry * nx];
}

function buildLayer(
  cfg: LayerCfg,
  seed: number,
  durationSec: number,
  type: VfxType,
  from: [number, number, number],
  to: [number, number, number],
  offsetY: number,
  arrivalT: number,
  areaPoints?: [number, number][],
  anchorFromY?: number,
  anchorToY?: number,
  groundY?: number,
): Layer {
  const gy = groundY ?? offsetY;
  const particles: Particle[] = [];
  const paramList: number[] = [];
  const flow = basis(to[0] - from[0], 0, to[2] - from[2]);
  const fallPoints = areaPoints && areaPoints.length ? areaPoints : [[to[0], to[2]] as [number, number]];
  for (let i = 0; i < cfg.count; i++) {
    const rnd = seededRandom((seed ^ Math.imul(i + 1, 2654435761)) >>> 0);
    let birth = cfg.arrival
      ? Math.min(0.94, Math.max(0.04, arrivalT + (rnd() - 0.5) * 0.05))
      : cfg.stagger
        ? cfg.birth[0] + (cfg.birth[1] - cfg.birth[0]) * (cfg.count > 1 ? i / (cfg.count - 1) : 0.5) + (rnd() - 0.5) * 0.015
        : cfg.birth[0] + (cfg.birth[1] - cfg.birth[0]) * rnd();
    if (cfg.birthSec) birth = (cfg.birthSec[0] + (cfg.birthSec[1] - cfg.birthSec[0]) * rnd()) / durationSec;
    const pose = vfxEmitterPose(type, birth, from, to, offsetY);
    const jitterA = (rnd() - 0.5) * cfg.spread;
    let ox: number, oy: number, oz: number;
    let dirX: number, dirY: number, dirZ: number;
    let ex = 0, ey = 0, ez = 0;
    let flight = 0;
    let curParams = [0, 0, 0, 0];
    let extraLife = 0;
    let sizeOverride = 0;

    if (cfg.mode === 'shot') {
      // proyectil individual: spawn en el tirador, llega a to + dispersión cónica
      const dxs = to[0] - from[0];
      const dzs = to[2] - from[2];
      const dist = Math.hypot(dxs, dzs) || 1;
      const cone = cfg.cone ?? 0.06;
      const miss = cone > 0.03 && rnd() < 0.2;
      const spreadR = dist * cone * (miss ? 3.2 : 0.4 + rnd() * 0.8);
      const sa = rnd() * Math.PI * 2;
      ex = to[0] + Math.cos(sa) * spreadR;
      ey = to[1];
      ez = to[2] + Math.sin(sa) * spreadR;
      ox = from[0] + (rnd() - 0.5) * 0.06;
      oy = from[1] + offsetY + (rnd() - 0.5) * 0.06;
      oz = from[2] + (rnd() - 0.5) * 0.06;
      dirX = ex - ox; dirY = ey - oy; dirZ = ez - oz;
      const dl = Math.hypot(dirX, dirY, dirZ) || 1;
      dirX /= dl; dirY /= dl; dirZ /= dl;
      flight = cfg.flight ? cfg.flight[0] + (cfg.flight[1] - cfg.flight[0]) * rnd() : 0.15;
    } else if (cfg.mode === 'fall') {
      // flecha en caída: spawn alto, recta a 65-75° sobre el suelo, hasta un punto del disco
      const theta = rnd() * Math.PI * 2;
      const rr = Math.sqrt(rnd()) * cfg.spread;
      ex = to[0] + Math.cos(theta) * rr;
      ey = to[1] + offsetY;
      ez = to[2] + Math.sin(theta) * rr;
      const ang = ((65 + rnd() * 10) * Math.PI) / 180;
      const h = (cfg.spawnHeight ?? 5.5) * (0.85 + rnd() * 0.3);
      const compass = rnd() * Math.PI * 2;
      const dx = Math.cos(ang) * Math.cos(compass);
      const dy = -Math.sin(ang);
      const dz = Math.cos(ang) * Math.sin(compass);
      const pathLen = h / Math.sin(ang);
      ox = ex - dx * pathLen;
      oy = ey - dy * pathLen;
      oz = ez - dz * pathLen;
      dirX = dx; dirY = dy; dirZ = dz;
      flight = cfg.flight ? cfg.flight[0] + (cfg.flight[1] - cfg.flight[0]) * rnd() : 0.3;
    } else if (cfg.mode === 'grow') {
      // cristal que crece desde el piso (o se concentra en el tirador si anchor='from')
      const anchor = cfg.anchor === 'from' ? from : to;
      const theta = rnd() * Math.PI * 2;
      const rr = Math.sqrt(rnd()) * (cfg.spread || 1);
      ox = anchor[0] + Math.cos(theta) * rr + (rnd() - 0.5) * 0.15;
      oz = anchor[2] + Math.sin(theta) * rr + (rnd() - 0.5) * 0.15;
      oy = cfg.anchor === 'from' ? from[1] + offsetY + 0.3 : gy + 0.05;
      dirX = 0; dirY = 1; dirZ = 0;
      curParams = [(rnd() - 0.5) * 0.55, (rnd() - 0.5) * 0.55, 0.24 + rnd() * 0.22, rnd() * Math.PI * 2];
    } else if (cfg.mode === 'bounce') {
      // piedrita de granizo: cae desde spawnHeight, 1-2 rebotes elásticos, queda en el piso
      const theta = rnd() * Math.PI * 2;
      const rr = Math.sqrt(rnd()) * (cfg.spread || 1);
      ex = to[0] + Math.cos(theta) * rr;
      ez = to[2] + Math.sin(theta) * rr;
      ey = to[1] + offsetY + 0.06;
      ox = ex + (rnd() - 0.5) * 0.1;
      oz = ez + (rnd() - 0.5) * 0.1;
      const h = (cfg.spawnHeight || 4) * (0.85 + rnd() * 0.3);
      oy = ey + h;
      dirX = 0; dirY = -1; dirZ = 0;
      const g = Math.abs(cfg.gravity) || 60;
      const t1 = Math.sqrt((2 * h) / g); // caída desde reposo
      const vyImpact = g * t1;
      const vyUp = vyImpact * 0.38;      // restitución ~0.38
      const tFlight2 = (2 * vyUp) / g;   // segundo bote (sube y vuelve)
      curParams = [t1, tFlight2, vyUp, rnd() * Math.PI * 2];
      extraLife = t1 + tFlight2 + 0.3;
    } else if (cfg.mode === 'blood') {
      // ── Gota de sangre balística ──
      // Nace en la herida (to, torso), sale opuesta al atacante en cono con
      // elevación, cae por gravedad y deja mancha en el punto de impacto.
      // params = [vx0, vy0, vz0, 0]; ex/ez/ey/flight = impacto y tiempo de vuelo.
      const B = BLD;
      const g = Math.abs(B.gravity);
      const k = B.drag;
      // schedule: pulsos decrecientes + goteo continuo
      const pulseTotal = B.dropsPerPulse.reduce((a, b) => a + b, 0);
      let pulseIdx = -1;
      let birthT: number;
      let inten: number;
      let drip = false;
      if (i < pulseTotal) {
        let acc = 0;
        for (let pi = 0; pi < B.pulseTimes.length; pi++) {
          acc += B.dropsPerPulse[pi];
          if (i < acc) { pulseIdx = pi; break; }
        }
        const pt = B.pulseTimes[pulseIdx];
        birthT = pulseIdx === 0
          ? rnd() * (B.initialBurstMs / 1000)
          : pt + (rnd() - 0.5) * 0.09;
        inten = B.pulseIntensity[pulseIdx];
      } else {
        drip = true;
        const di = i - pulseTotal;
        birthT = B.dripStart + ((B.dripEnd - B.dripStart) * di) / Math.max(1, B.dripCount - 1) + (rnd() - 0.5) * 0.12;
        inten = 0.8;
      }
      birth = Math.min(0.98, Math.max(0.001, birthT / durationSec));
      // origen: herida a la altura del torso (~0.6 del token), jitter chico
      ox = to[0] + (rnd() - 0.5) * 0.22;
      oy = (anchorToY ?? to[1] + 0.55) + offsetY + (rnd() - 0.5) * 0.18;
      oz = to[2] + (rnd() - 0.5) * 0.22;
      // dirección: opuesta al atacante (from→to), cono + elevación
      let ax = to[0] - from[0];
      let az = to[2] - from[2];
      const al = Math.hypot(ax, az);
      if (al < 0.01) { ax = Math.cos(rnd() * Math.PI * 2); az = Math.sin(rnd() * Math.PI * 2); }
      else { ax /= al; az /= al; }
      const coneR = (B.coneDeg * Math.PI) / 180;
      const azim = (rnd() - 0.5) * 2 * coneR;
      const ca = Math.cos(azim), sa = Math.sin(azim);
      const px = -az, pz = ax; // perpendicular horizontal
      const hx = ax * ca + px * sa;
      const hz = az * ca + pz * sa;
      const el = ((drip ? B.dripElevDeg : B.elevDeg[0] + (B.elevDeg[1] - B.elevDeg[0]) * rnd()) * Math.PI) / 180;
      const spd = (B.speedRange[0] + (B.speedRange[1] - B.speedRange[0]) * Math.pow(rnd(), 0.72)) * inten;
      const vy0 = spd * Math.sin(el);
      const vh = spd * Math.cos(el);
      const vx0 = hx * vh;
      const vz0 = hz * vh;
      // impacto: y(t) = oy + vy0 t - ½ g t² = piso → raíz positiva de la caída
      const floorY = gy + 0.02;
      const disc = vy0 * vy0 + 2 * g * (oy - floorY);
      const tImpact = Math.min(1.4, (vy0 + Math.sqrt(Math.max(0, disc))) / g);
      const ek = (1 - Math.exp(-k * tImpact)) / k;
      ex = ox + vx0 * ek;
      ez = oz + vz0 * ek;
      ey = floorY;
      flight = tImpact;
      extraLife = tImpact + 0.07; // muere al tocar el piso (la mancha queda)
      curParams = [vx0, vy0, vz0, 0];
      // tamaño: muchas gotas diminutas, pocas grandes (fórmula del spec)
      sizeOverride = B.sizeBase[0] * (0.25 + Math.pow(rnd(), 2.5) * 1.5) * (drip ? 1.25 : 1) * (0.8 + inten * 0.25);
      dirX = vx0; dirY = vy0; dirZ = vz0;
    } else if (cfg.mode === 'trail' || cfg.mode === 'head') {
      const anchor = MELEE_VFX.has(type) ? to : pose.position;
      ox = anchor[0]; oy = anchor[1]; oz = anchor[2];
      dirX = -pose.direction[0]; dirY = -pose.direction[1]; dirZ = -pose.direction[2];
    } else if (cfg.mode === 'stream') {
      const dxs = to[0] - from[0];
      const dzs = to[2] - from[2];
      const ls = Math.hypot(dxs, dzs) || 1;
      const bx = dxs / ls, bz = dzs / ls;
      const pxs = -bz, pzs = bx;
      const nr = (cfg.nozzle ?? 0.08) * Math.sqrt(rnd());
      const na = rnd() * Math.PI * 2;
      ox = from[0] + pxs * Math.cos(na) * nr;
      oy = from[1] + offsetY + (rnd() - 0.5) * (cfg.nozzle ?? 0.08) * 0.6;
      oz = from[2] + pzs * Math.sin(na) * nr;
      const cone = cfg.cone ?? 0.35;
      const tongue = rnd() > 0.86 ? (1.8 + rnd() * 1.6) : 1;
      const ang = (rnd() - 0.5) * cone * tongue;
      const ca = Math.cos(ang), sa = Math.sin(ang);
      dirX = bx * ca - bz * sa;
      dirY = 0;
      dirZ = bx * sa + bz * ca;
    } else if (cfg.mode === 'rise' || cfg.mode === 'riseFrom') {
      const anchor = cfg.mode === 'riseFrom' ? from : to;
      ox = anchor[0] + flow[3] * jitterA;
      oy = (cfg.mode === 'riseFrom' ? (anchorFromY ?? from[1]) : (anchorToY ?? to[1])) + offsetY;
      oz = anchor[2] + flow[5] * jitterA;
      dirX = 0; dirY = 1; dirZ = 0;
    } else if (cfg.mode === 'rain') {
      const theta = rnd() * Math.PI * 2;
      const r = Math.sqrt(rnd()) * cfg.spread;
      ox = to[0] + Math.cos(theta) * r;
      oz = to[2] + Math.sin(theta) * r;
      oy = to[1] + offsetY + cfg.spawnHeight;
      dirX = 0; dirY = -1; dirZ = 0;
    } else if (cfg.mode === 'siphon') {
      const theta = rnd() * Math.PI * 2;
      const r = Math.sqrt(rnd()) * cfg.spread;
      ox = to[0] + Math.cos(theta) * r;
      oz = to[2] + Math.sin(theta) * r;
      oy = (anchorToY ?? to[1] + 0.35) + offsetY + (rnd() - 0.5) * 0.7;
      dirX = from[0] - to[0]; dirY = 0.25; dirZ = from[2] - to[2];
    } else if (cfg.mode === 'chain') {
      const node = (i % 4) / 3;
      ox = from[0] + (to[0] - from[0]) * node;
      oz = from[2] + (to[2] - from[2]) * node;
      oy = from[1] + offsetY + (to[1] - from[1]) * node + 0.3 + (rnd() - 0.5) * 0.5;
      dirX = to[0] - from[0]; dirY = 0; dirZ = to[2] - from[2];
    } else if (cfg.mode === 'implode' || cfg.mode === 'spiralIn') {
      const theta = rnd() * Math.PI * 2;
      const phi = Math.acos(2 * rnd() - 1);
      const ux = Math.sin(phi) * Math.cos(theta);
      const uy = Math.cos(phi) * 0.5;
      const uz = Math.sin(phi) * Math.sin(theta);
      ox = to[0] + ux * cfg.radius;
      oy = (anchorToY ?? to[1]) + offsetY + uy * cfg.radius;
      oz = to[2] + uz * cfg.radius;
      dirX = -ux; dirY = -uy; dirZ = -uz;
    } else if (cfg.mode === 'orbit') {
      ox = to[0]; oy = to[1] + offsetY; oz = to[2];
      dirX = 0; dirY = 1; dirZ = 0;
    } else {
      const theta = rnd() * Math.PI * 2;
      const phi = Math.acos(2 * rnd() - 1);
      let cx = cfg.mode === 'recoil' ? from[0] : to[0];
      let cz = cfg.mode === 'recoil' ? from[2] : to[2];
      if (cfg.mode === 'burstArea') {
        const rr = Math.sqrt(rnd()) * (cfg.disc ?? cfg.spread);
        cx += Math.cos(theta) * rr;
        cz += Math.sin(theta) * rr;
      } else if (cfg.mode === 'burstPoints') {
        const pt = fallPoints[Math.floor(rnd() * fallPoints.length)];
        cx = pt[0] + (rnd() - 0.5) * 0.4;
        cz = pt[1] + (rnd() - 0.5) * 0.4;
      }
      ox = cx;
      oy = (cfg.mode === 'recoil' ? from[1] : to[1]) + offsetY + (cfg.mode === 'burstArea' || cfg.mode === 'burstPoints' ? (rnd() - 0.5) * 0.25 : 0);
      oz = cz;
      dirX = Math.sin(phi) * Math.cos(theta);
      dirY = Math.cos(phi) * 0.75 + 0.25;
      dirZ = Math.sin(phi) * Math.sin(theta);
    }
    // sesgo direccional: mezcla la dirección radial con el eje from→to (abanico opuesto al golpe)
    if (cfg.bias && (cfg.mode === 'burst' || cfg.mode === 'burstArea' || cfg.mode === 'burstPoints')) {
      const k = cfg.bias;
      const bx = to[0] - from[0], bz = to[2] - from[2];
      const bl = Math.hypot(bx, bz) || 1;
      dirX = dirX * (1 - k) + (bx / bl) * k;
      dirZ = dirZ * (1 - k) + (bz / bl) * k;
      dirY *= 1 - k * 0.7;
    }
    const b = basis(dirX, dirY, dirZ);
    const biased = Math.pow(rnd(), 2.4); // muchas chicas, pocas grandes
    // 15% grandes/blandas para cuerpo interior
    const big = rnd() < 0.15 ? (1.35 + rnd() * 0.55) : 1.0;
    const size = sizeOverride > 0
      ? sizeOverride
      : (cfg.size[0] + (cfg.size[1] - cfg.size[0]) * (0.4 + biased * 1.6)) * big;
    const speed = (cfg.speed[0] + (cfg.speed[1] - cfg.speed[0]) * rnd()) * (0.75 + rnd() * 0.5);
    const ft = type === 'flamethrower';
    const stretchMax = cfg.mode === 'stream' ? (ft ? FLAMETHROWER_VFX_CONFIG.estiramiento[1] : 1.6) : 1.0;
    const stretchMin = ft ? FLAMETHROWER_VFX_CONFIG.estiramiento[0] : 1.0;
    const stretch = cfg.stretch ?? (cfg.mode === 'stream' ? (stretchMin + Math.min(stretchMax - stretchMin, (speed / Math.max(1, cfg.speed[1])) * 0.55) + rnd() * 0.1) : 1);
    const lifeMul = (cfg.mode === 'stream' && ft) ? FLAMETHROWER_VFX_CONFIG.vidaMul : (cfg.mode === 'stream' ? 1.15 : 1.0);
    const lifeSec = extraLife > 0
      ? extraLife
      : cfg.mode === 'shot'
        ? flight + 0.04
        : cfg.mode === 'fall'
          ? flight + (cfg.stick ? cfg.stick[0] + (cfg.stick[1] - cfg.stick[0]) * rnd() : 0.5)
          : (cfg.life[0] + (cfg.life[1] - cfg.life[0]) * rnd()) * lifeMul;
    const birthSec = birth * durationSec;
    const emit = (bSec: number, sizeMul: number, lifeOverride?: number) => {
      paramList.push(curParams[0], curParams[1], curParams[2], curParams[3]);
      particles.push({
        birth: bSec,
        life: lifeOverride ?? lifeSec,
        size: size * sizeMul,
        speed,
        seed: rnd(),
        ox, oy, oz,
        dx: b[0], dy: b[1], dz: b[2],
        rx: b[3], ry: b[4], rz: b[5],
        ux: b[6], uy: b[7], uz: b[8],
        stretch,
        ex, ey, ez,
        flight,
      });
    };
    emit(birthSec, 1);
    // ecos: fantasmas ~13ms detrás (misma trayectoria, más chicos) = estela del proyectil
    for (let e = 1; e <= (cfg.echoes ?? 0); e++) emit(birthSec + e * 0.013, Math.max(0.3, 0.62 - e * 0.05), Math.max(0.05, lifeSec - e * 0.013));
  }

  const count = particles.length;
  const positions = new Float32Array(count * 3);
  const ages = new Float32Array(count).fill(-1);
  const sizes = new Float32Array(count);
  const seeds = new Float32Array(count);
  const rots = new Float32Array(count);
  const stretches = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    seeds[i] = particles[i].seed;
    rots[i] = particles[i].seed * Math.PI * 2;
    stretches[i] = particles[i].stretch;
  }
  const params = new Float32Array(paramList);

  // ── Manchas de impacto (sangre): una por gota + satélites, persistentes ──
  // Se hornean estáticas; el shader maneja aparición/secado/desvanecido por uTime.
  let stains: StainRt | null = null;
  if (cfg.mode === 'blood' && particles.length) {
    const B = BLD;
    const k = B.drag;
    const floorY = gy + 0.045;
    const mains: { x: number; z: number; yaw: number; sx: number; sy: number; birth: number; seed: number }[] = [];
    const sats: typeof mains = [];
    const rndSt = seededRandom((seed ^ 0x51ab) >>> 0);
    for (let i = 0; i < particles.length; i++) {
      const p = particles[i];
      if (p.size < B.stainMinSize || p.flight <= 0) continue;
      const pi = i * 4;
      const vh0 = Math.hypot(params[pi], params[pi + 2]);
      const vhImpact = vh0 * Math.exp(-k * p.flight);
      const elong = Math.min(1.9, Math.max(0.55, vhImpact / 2.6));
      const len = Math.min(0.5, Math.max(0.07, p.size * (B.stainLen[0] + (B.stainLen[1] - B.stainLen[0]) * rndSt()) * elong));
      const wid = len * (0.4 + rndSt() * 0.35);
      const yaw = Math.atan2(-p.dz, p.dx);
      const jx = (rndSt() - 0.5) * p.size * 0.8;
      const jz = (rndSt() - 0.5) * p.size * 0.8;
      mains.push({ x: p.ex + jx, z: p.ez + jz, yaw, sx: len, sy: wid, birth: p.birth + p.flight + 0.015, seed: rndSt() });
      if (rndSt() < B.stainSatelliteChance && sats.length + mains.length < B.stainMax) {
        const sa = yaw + (rndSt() - 0.5) * 1.6;
        const so = 0.08 + rndSt() * 0.16;
        const ss = len * (0.3 + rndSt() * 0.3);
        sats.push({
          x: p.ex + Math.cos(sa) * so, z: p.ez - Math.sin(sa) * so,
          yaw: sa, sx: ss, sy: ss * 0.6, birth: p.birth + p.flight + 0.03 + rndSt() * 0.05, seed: rndSt(),
        });
      }
    }
    const list = [...mains, ...sats].slice(0, B.stainMax);
    if (list.length) {
      const stainGeo = new THREE.PlaneGeometry(1, 1);
      const info = new Float32Array(list.length * 4);
      list.forEach((s, i) => {
        info[i * 4] = s.birth;
        info[i * 4 + 1] = s.seed;
      });
      stainGeo.setAttribute('aInfo', new THREE.InstancedBufferAttribute(info, 4));
      const stainMat = new THREE.ShaderMaterial({
        uniforms: {
          uMap: { value: getStainTexture() },
          uTime: { value: 0 },
          uColA: { value: new THREE.Color(B.colorFresh[0]) },
          uColB: { value: new THREE.Color(B.colorFresh[1]) },
          uColC: { value: new THREE.Color(B.colorFresh[2]) },
          uDry: { value: new THREE.Color(B.colorDry) },
          uOpacity: { value: 0.92 },
          uDryStart: { value: B.dryStart },
          uDryEnd: { value: B.dryEnd },
          uFadeStart: { value: B.fadeStart },
          uFadeEnd: { value: B.fadeEnd },
        },
        vertexShader: STAIN_VERTEX,
        fragmentShader: STAIN_FRAGMENT,
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        toneMapped: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      });
      const stainMesh = new THREE.InstancedMesh(stainGeo, stainMat, list.length);
      stainMesh.frustumCulled = false;
      const qFlat = new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI / 2, 0, 0));
      const qYaw = new THREE.Quaternion();
      const qm = new THREE.Quaternion();
      const vm = new THREE.Vector3();
      const sm = new THREE.Vector3();
      const mm = new THREE.Matrix4();
      list.forEach((s, i) => {
        qYaw.setFromAxisAngle(_Y3, s.yaw);
        qm.copy(qYaw).multiply(qFlat);
        mm.compose(vm.set(s.x, floorY, s.z), qm, sm.set(s.sx, s.sy, 1));
        stainMesh.setMatrixAt(i, mm);
      });
      stainMesh.instanceMatrix.needsUpdate = true;
      stains = { mesh: stainMesh, mat: stainMat };
    }
  }

  const isMesh = !!cfg.mesh;
  let geometry: THREE.BufferGeometry;
  let material: THREE.Material;
  let points: THREE.Points | null = null;
  let inst: THREE.InstancedMesh | null = null;
  if (isMesh) {
    geometry = meshGeometry(cfg.mesh!);
    material = meshMaterial(cfg);
    inst = new THREE.InstancedMesh(geometry, material, count);
    inst.frustumCulled = false;
    inst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    const m = new THREE.Matrix4().makeScale(0, 0, 0);
    for (let i = 0; i < count; i++) inst.setMatrixAt(i, m);
    // leve variación de tono por instancia (blanco-cian, nunca saturado)
    const col = new THREE.Color();
    for (let i = 0; i < count; i++) {
      const j = 0.85 + ((i * 37) % 30) / 100;
      col.setRGB(j, Math.min(1, j * 1.02), Math.min(1, j * 1.06));
      inst.setColorAt(i, col);
    }
    if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
  } else {
    geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute('aAge', new THREE.BufferAttribute(ages, 1));
    geometry.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
    geometry.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 1));
    geometry.setAttribute('aRot', new THREE.BufferAttribute(rots, 1));
    geometry.setAttribute('aStretch', new THREE.BufferAttribute(stretches, 1));
    material = new THREE.ShaderMaterial({
      uniforms: {
        uMap: { value: getSprite(cfg.kind) },
        uColorA: { value: new THREE.Color(cfg.colors[0]) },
        uColorB: { value: new THREE.Color(cfg.colors[1]) },
        uColorC: { value: new THREE.Color(cfg.colors[2]) },
        uOpacity: { value: cfg.opacity },
        uGlow: { value: cfg.glow },
        uSpin: { value: cfg.spin },
        uPixelScale: { value: 600 },
        uEndScale: { value: cfg.endScale },
        uFadeIn: { value: cfg.fadeIn },
        uFadeOut: { value: cfg.fadeOut },
        uAtlas: { value: (cfg.kind === 'soft' || cfg.kind === 'smoke') ? 1 : 0 },
        uErodeStart: { value: (cfg.mode === 'shot' || cfg.mode === 'fall') ? 1.2 : 0.4 },
        uPulse: { value: 1.0 },
        uMinPx: { value: cfg.minPx ?? 0 },
        uStreak: { value: (cfg.mode === 'shot' || cfg.mode === 'fall') ? 1 : 0 },
        uHardEdge: { value: cfg.wet ? 1 : 0 },
        uFlat: { value: cfg.flat ? 1 : 0 },
      },
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      transparent: true,
      depthWrite: false,
      depthTest: true,
      blending: cfg.additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      toneMapped: false,
    });
    points = new THREE.Points(geometry, material);
    points.frustumCulled = false;
  }
  return { cfg, particles, geometry, material, points, inst, stains, positions, ages, sizes, seeds, rots, stretches, params };
}

type Ribbon = {
  geometry: THREE.BufferGeometry;
  positions: Float32Array;
  glowGeometry: THREE.BufferGeometry;
  glowPositions: Float32Array;
  core: THREE.MeshBasicMaterial;
  glow: THREE.MeshBasicMaterial;
  coreMesh: THREE.Mesh;
  glowMesh: THREE.Mesh;
  strand: number;
};

const RIBBON_NODES = 26;

const _shadowQ = new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI / 2, 0, 0));
const _shadowM = new THREE.Matrix4();
const _shadowV = new THREE.Vector3();
const _shadowS = new THREE.Vector3();
const _m4 = new THREE.Matrix4();
const _v3m = new THREE.Vector3();
const _q4 = new THREE.Quaternion();
const _s3 = new THREE.Vector3();
const _e3 = new THREE.Euler();
const _dirV = new THREE.Vector3();
const _Y3 = new THREE.Vector3(0, 1, 0);
const _qSpin = new THREE.Quaternion();

function buildRibbon(strand: number, segs: number = RIBBON_NODES): Ribbon {
  const size = (segs + 1) * 2 * 3;
  const positions = new Float32Array(size);
  const glowPositions = new Float32Array(size);
  const indices: number[] = [];
  for (let i = 0; i < segs; i++) {
    const a = i * 2;
    indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  const glowGeometry = new THREE.BufferGeometry();
  glowGeometry.setAttribute('position', new THREE.BufferAttribute(glowPositions, 3));
  glowGeometry.setIndex(indices);
  const core = new THREE.MeshBasicMaterial({
    color: new THREE.Color(3, 3.2, 3.6), transparent: true, opacity: 1,
    blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false,
  });
  const glow = new THREE.MeshBasicMaterial({
    color: new THREE.Color(0.35, 0.6, 2.4), transparent: true, opacity: 0.32,
    blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false,
  });
  const glowMesh = new THREE.Mesh(glowGeometry, glow);
  const coreMesh = new THREE.Mesh(geometry, core);
  glowMesh.frustumCulled = false;
  coreMesh.frustumCulled = false;
  glowMesh.renderOrder = 10;
  coreMesh.renderOrder = 11;
  return { geometry, positions, glowGeometry, glowPositions, core, glow, coreMesh, glowMesh, strand };
}

// ── Rayos (midpoint displacement) ──────────────────────────────────────────
const BOLT_SEG = 32;      // segmentos del rayo principal (20-40 pedido)
const BOLT_BRANCH_SEG = 14;
const _boltA = new THREE.Vector3();
const _boltB = new THREE.Vector3();
const _boltP1 = new THREE.Vector3();
const _boltP2 = new THREE.Vector3();
const _boltDir = new THREE.Vector3();
const _bloodVel = new THREE.Vector3();

/** Desplazamiento de punto medio: señal 1D con offsets que decrecen. */
function boltOffsets(seed: number, out: Float64Array): void {
  const rnd = seededRandom(seed);
  out[0] = 0;
  out[BOLT_SEG] = (rnd() * 2 - 1) * 0.6;
  let step = BOLT_SEG;
  let amp = 1;
  while (step > 1) {
    step >>= 1;
    for (let i = step; i < BOLT_SEG; i += step * 2) {
      out[i] = (out[i - step] + out[i + step]) * 0.5 + (rnd() * 2 - 1) * amp * 0.85;
    }
    amp *= 0.5;
  }
}

/**
 * Genera una polilínea quebrada entre a y b (en coords locales del efecto).
 * Escribe en `out` (Vector3[] prealocado, se reusa entre regeneraciones).
 */
function genBoltPath(
  ax: number, ay: number, az: number,
  bx: number, by: number, bz: number,
  seed: number, jag: number, out: THREE.Vector3[],
): THREE.Vector3[] {
  _boltA.set(ax, ay, az);
  _boltB.set(bx, by, bz);
  _boltDir.subVectors(_boltB, _boltA);
  const len = _boltDir.length() || 1;
  _boltDir.divideScalar(len);
  const up = Math.abs(_boltDir.y) > 0.92 ? _boltP2.set(1, 0, 0) : _boltP2.set(0, 1, 0);
  _boltP1.crossVectors(_boltDir, up).normalize();
  _boltP2.crossVectors(_boltDir, _boltP1).normalize();
  const o1 = new Float64Array(BOLT_SEG + 1);
  const o2 = new Float64Array(BOLT_SEG + 1);
  boltOffsets(seed, o1);
  boltOffsets(seed ^ 0x9e3779b9, o2);
  const amp = len * jag;
  for (let i = 0; i <= BOLT_SEG; i++) {
    const s = i / BOLT_SEG;
    const v = out[i];
    v.set(
      ax + (bx - ax) * s + (_boltP1.x * o1[i] + _boltP2.x * o2[i] * 0.7) * amp,
      ay + (by - ay) * s + (_boltP1.y * o1[i] + _boltP2.y * o2[i] * 0.7) * amp,
      az + (bz - az) * s + (_boltP1.z * o1[i] + _boltP2.z * o2[i] * 0.7) * amp,
    );
  }
  out[0].set(ax, ay, az);
  out[BOLT_SEG].set(bx, by, bz);
  return out;
}

type BoltRt = {
  delay: number;   // segundos desde el inicio del efecto
  life: number;    // segundos que vive el rayo
  width: number;
  dim: number;
  paths: THREE.Vector3[][];  // [0]=principal, [1..]=ramas
  ribbons: Ribbon[];        // mismo orden que paths
  lastGen: number;
};

type ShockRingRt = {
  group: THREE.Group;
  rim: THREE.MeshBasicMaterial;
  fill: THREE.MeshBasicMaterial;
  at: number;   // fracción de la duración
  dur: number;  // fracción de la duración
  stagger: number; // segundos entre anillos
  radius: number;
};

/** Textura radial para el relleno de los anillos de choque: brillante al borde, se apaga hacia el centro. */
let _ringFillTex: THREE.CanvasTexture | null = null;
function getRingFillTexture(): THREE.CanvasTexture {
  if (_ringFillTex) return _ringFillTex;
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(128, 128, 0, 128, 128, 128);
  g.addColorStop(0, 'rgba(255,255,255,0)');
  g.addColorStop(0.45, 'rgba(255,255,255,0.10)');
  g.addColorStop(0.72, 'rgba(255,255,255,0.45)');
  g.addColorStop(0.9, 'rgba(255,255,255,0.9)');
  g.addColorStop(1, 'rgba(255,255,255,1)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 256, 256);
  _ringFillTex = new THREE.CanvasTexture(c);
  return _ringFillTex;
}

export function VfxBurst({ effect, offsetY = 0, sizeScale = 1 }: { effect: VfxEffect; offsetY?: number; sizeScale?: number }) {
  const startedRef = useRef<number | null>(effect.startedAt ?? null);
  const soundPlayedRef = useRef(false);
  const camera = useThree((s) => s.camera);
  const size = useThree((s) => s.size);
  const look = LOOKS[effect.type];
  const durationSec = effect.duration / 1000;
  // Piso bajo cada extremo (submapas elevados). Sin dato → offsetY, que es la
  // altura del mapa base: el comportamiento en el mapa principal no cambia.
  const gFrom = effect.groundFromY ?? offsetY;
  const gTo = effect.groundToY ?? offsetY;

  const engine = useMemo(() => {
    const seed = effect.id >>> 0;
    const shotLayer = look.layers.find((cfg) => cfg.mode === 'shot' || cfg.mode === 'fall');
    const bullet = shotLayer ?? look.layers.find((cfg) => cfg.kind === 'bullet');
    const streamDist = Math.hypot(effect.to[0] - effect.from[0], effect.to[2] - effect.from[2]);
    let arrivalT = 1;
    if (shotLayer?.flight) {
      const fMid = (shotLayer.flight[0] + shotLayer.flight[1]) / 2;
      const bMid = shotLayer.birth[0] + (shotLayer.birth[1] - shotLayer.birth[0]) / 2;
      arrivalT = Math.min(0.94, (bMid * durationSec + fMid) / durationSec);
    } else if (bullet) {
      const bulletSpeed = (bullet.speed[0] + bullet.speed[1]) / 2;
      arrivalT = bulletSpeed ? Math.min(0.92, streamDist / (bulletSpeed * durationSec)) : 1;
    }
    const layers = look.layers.map((cfg, i) =>
      buildLayer(cfg, (seed ^ Math.imul(i + 1, 40503)) >>> 0, durationSec, effect.type, effect.from, effect.to, offsetY, arrivalT, effect.areaPoints, effect.anchorFromY, effect.anchorToY, gTo),
    );
    // ── Rayos: saltos encadenados (from→to→areaPoints) o caída del cielo ──
    const boltEnds: Array<{ ax: number; ay: number; az: number; bx: number; by: number; bz: number }> = [];
    if (look.bolts) {
      const bc = look.bolts;
      const hops = Math.max(1, bc.hops ?? 1);
      // puntos del recorrido: from → to → targets cercanos (areaPoints [x,z] locales)
      const pts: Array<[number, number, number]> = [
        [effect.from[0], effect.from[1] + offsetY, effect.from[2]],
        [effect.to[0], effect.to[1] + offsetY, effect.to[2]],
      ];
      if (hops > 1 && effect.areaPoints?.length) {
        const extra = [...effect.areaPoints]
          .sort((p, q) =>
            ((p[0] - effect.to[0]) ** 2 + (p[1] - effect.to[2]) ** 2) -
            ((q[0] - effect.to[0]) ** 2 + (q[1] - effect.to[2]) ** 2))
          .slice(0, hops - 1);
        for (const [x, z] of extra) pts.push([x, effect.to[1] + offsetY, z]);
      }
      const nBolts = Math.min(hops, pts.length - 1);
      for (let i = 0; i < nBolts; i++) {
        let ax = pts[i][0], ay = pts[i][1], az = pts[i][2];
        const bx = pts[i + 1][0], by = pts[i + 1][1], bz = pts[i + 1][2];
        if (bc.sky) { ay = by + 5.2; ax = bx; az = bz; }
        boltEnds.push({ ax, ay, az, bx, by, bz });
      }
    }
    const bolts: BoltRt[] = [];
    if (look.bolts) {
      const bc = look.bolts;
      const width0 = bc.width ?? 0.055;
      const life = (bc.dur ?? 0.3) * durationSec;
      boltEnds.forEach((_e, i) => {
        const nRibbons = 1 + (bc.branches ?? 2);
        const paths: THREE.Vector3[][] = [];
        const ribbons: Ribbon[] = [];
        for (let r = 0; r < nRibbons; r++) {
          const segs = r === 0 ? BOLT_SEG : BOLT_BRANCH_SEG;
          paths.push(Array.from({ length: segs + 1 }, () => new THREE.Vector3()));
          ribbons.push(buildRibbon(bolts.length * 8 + r, segs));
        }
        const dim = Math.max(0.25, 1 - i * (bc.dimStep ?? 0.25));
        bolts.push({
          delay: i * (bc.delayStep ?? 0.075),
          life,
          width: width0 * dim,
          dim,
          paths,
          ribbons,
          lastGen: -1,
        });
      });
    }
    // anillos de choque (borde brillante + relleno que se apaga hacia adentro)
    const shockRings: ShockRingRt[] = [];
    if (look.shockRings) {
      const sc = look.shockRings;
      const fillTex = getRingFillTexture();
      for (let i = 0; i < sc.count; i++) {
        const group = new THREE.Group();
        const ringPos = sc.origin === 'from' ? effect.from : effect.to;
        group.position.set(ringPos[0], (sc.origin === 'from' ? gFrom : gTo) + 0.05, ringPos[2]);
        const rim = new THREE.Mesh(
          new THREE.RingGeometry(0.9, 1, 80),
          new THREE.MeshBasicMaterial({ color: sc.color, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false }),
        );
        rim.rotation.x = -Math.PI / 2;
        const fill = new THREE.Mesh(
          new THREE.CircleGeometry(1, 64),
          new THREE.MeshBasicMaterial({ color: sc.color, map: fillTex, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false }),
        );
        fill.rotation.x = -Math.PI / 2;
        fill.position.y = 0.005;
        group.add(rim, fill);
        shockRings.push({ group, rim: rim.material as THREE.MeshBasicMaterial, fill: fill.material as THREE.MeshBasicMaterial, at: sc.at ?? 0.02, dur: sc.dur ?? 0.3, stagger: sc.stagger, radius: sc.radius });
      }
    }
    const ring = look.ring
      ? new THREE.Mesh(
          new THREE.RingGeometry(0.82, 1, 64),
          new THREE.MeshBasicMaterial({
            color: look.ring.color, transparent: true, opacity: 0,
            blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false,
          }),
        )
      : null;
    if (ring) {
      ring.rotation.x = -Math.PI / 2;
      ring.position.set(effect.to[0], gTo + 0.04, effect.to[2]);
      ring.frustumCulled = false;
    }
    const impactFrom = look.impactFrom
      ? new THREE.Mesh(
          new THREE.RingGeometry(0.82, 1, 48),
          new THREE.MeshBasicMaterial({
            color: look.impactFrom.color, transparent: true, opacity: 0,
            blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false,
          }),
        )
      : null;
    if (impactFrom) {
      impactFrom.rotation.x = -Math.PI / 2;
      impactFrom.position.set(effect.from[0], gFrom + 0.05, effect.from[2]);
      impactFrom.frustumCulled = false;
    }
    const decalFill = look.decal
      ? new THREE.Mesh(
          new THREE.CircleGeometry(look.decal.radius, 48),
          new THREE.MeshBasicMaterial({
            color: look.decal.fillColor ?? look.decal.color, transparent: true, opacity: 0,
            depthWrite: false, side: THREE.DoubleSide, toneMapped: false,
          }),
        )
      : null;
    const decalRim = look.decal
      ? new THREE.Mesh(
          new THREE.RingGeometry(look.decal.radius * 0.94, look.decal.radius, 64),
          new THREE.MeshBasicMaterial({
            color: look.decal.rimColor ?? look.decal.color, transparent: true, opacity: 0,
            blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false,
          }),
        )
      : null;
    for (const d of [decalFill, decalRim]) {
      if (!d) continue;
      d.rotation.x = -Math.PI / 2;
      d.position.set(effect.to[0], gTo + 0.035, effect.to[2]);
      d.frustumCulled = false;
    }
    // sombras elípticas bajo cada punto de impacto de las flechas (fall)
    const shadowLayers = look.shadows ? layers.filter((l) => l.cfg.mode === 'fall' || l.cfg.mode === 'bounce') : [];
    const shadowCount = shadowLayers.reduce((n, l) => n + l.particles.length, 0);
    const shadowMesh = shadowCount
      ? new THREE.InstancedMesh(
          new THREE.CircleGeometry(0.5, 20),
          new THREE.MeshBasicMaterial({
            color: 0x000000, transparent: true, opacity: 0,
            depthWrite: false, side: THREE.DoubleSide, toneMapped: false,
          }),
          shadowCount,
        )
      : null;
    if (shadowMesh) {
      shadowMesh.rotation.x = -Math.PI / 2;
      shadowMesh.frustumCulled = false;
      shadowMesh.count = 0;
    }
    // decal de escarcha/mancha texturizada: crece desde el centro y se apaga al final
    let frost: { mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial; baseColor: THREE.Color } | null = null;
    if (look.frost) {
      const mesh = new THREE.Mesh(
        new THREE.CircleGeometry(look.frost.radius, 48),
        new THREE.MeshBasicMaterial({
          map: look.frost.tex === 'stain' ? getStainTexture() : getFrostTexture(),
          color: look.frost.color ?? 0xdff4ff,
          transparent: true, opacity: 0, depthWrite: false,
          side: THREE.DoubleSide, toneMapped: false,
        }),
      );
      mesh.rotation.x = -Math.PI / 2;
      mesh.position.set(effect.to[0], gTo + 0.05, effect.to[2]);
      mesh.frustumCulled = false;
      frost = { mesh, mat: mesh.material as THREE.MeshBasicMaterial, baseColor: (mesh.material as THREE.MeshBasicMaterial).color.clone() };
    }
    // parches de escarcha en puntos de impacto (granizo/lanza)
    let frostPatches: { mesh: THREE.InstancedMesh; mat: THREE.MeshBasicMaterial; births: Float32Array; scales: Float32Array; pos: Float32Array; baseColor: THREE.Color } | null = null;
    if (look.frostPatches) {
      const fp = look.frostPatches;
      const rnd = seededRandom((seed ^ 0x5f3a) >>> 0);
      const births = new Float32Array(fp.count);
      const scales = new Float32Array(fp.count * 3);
      const pos = new Float32Array(fp.count * 3);
      const m = new THREE.Matrix4();
      const mesh = new THREE.InstancedMesh(
        new THREE.PlaneGeometry(1, 1),
        new THREE.MeshBasicMaterial({
          map: fp.tex === 'stain' ? getStainTexture() : getFrostTexture(),
          color: fp.color ?? 0xe8f8ff,
          transparent: true, opacity: 0, depthWrite: false,
          side: THREE.DoubleSide, toneMapped: false,
        }),
        fp.count,
      );
      mesh.frustumCulled = false;
      const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI / 2, 0, 0));
      for (let i = 0; i < fp.count; i++) {
        const theta = rnd() * Math.PI * 2;
        const rr = Math.sqrt(rnd()) * fp.spread;
        const s = fp.radius * (0.55 + rnd() * 0.9);
        births[i] = (fp.birth[0] + (fp.birth[1] - fp.birth[0]) * rnd()) * durationSec;
        pos[i * 3] = effect.to[0] + Math.cos(theta) * rr;
        pos[i * 3 + 1] = gTo + 0.045;
        pos[i * 3 + 2] = effect.to[2] + Math.sin(theta) * rr;
        _shadowV.set(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]);
        _shadowS.set(s, s, s);
        m.compose(_shadowV, q, _shadowS);
        mesh.setMatrixAt(i, m);
        scales[i * 3] = s;
      }
      mesh.instanceMatrix.needsUpdate = true;
      frostPatches = { mesh, mat: mesh.material as THREE.MeshBasicMaterial, births, scales, pos, baseColor: (mesh.material as THREE.MeshBasicMaterial).color.clone() };
    }
    // columna de luz vertical (sagrado): cilindro aditivo + núcleo más brillante
    let column: { group: THREE.Group; mats: THREE.ShaderMaterial[] } | null = null;
    if (look.column) {
      const cl = look.column;
      const group = new THREE.Group();
      group.position.set(effect.to[0], gTo, effect.to[2]);
      const mats: THREE.ShaderMaterial[] = [];
      // haz sin "tapa": alpha con degradado vertical (fade arriba/abajo) + borde suave (fresnel)
      const columnMat = (color: THREE.ColorRepresentation, opacity: number) => new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        toneMapped: false,
        uniforms: {
          uColor: { value: new THREE.Color(color) },
          uOpacity: { value: opacity },
        },
        vertexShader: `
          varying vec2 vUv;
          varying vec3 vN;
          varying vec3 vV;
          void main() {
            vUv = uv;
            vN = normalize(normalMatrix * normal);
            vec4 mv = modelViewMatrix * vec4(position, 1.0);
            vV = normalize(-mv.xyz);
            gl_Position = projectionMatrix * mv;
          }`,
        fragmentShader: `
          uniform vec3 uColor;
          uniform float uOpacity;
          varying vec2 vUv;
          varying vec3 vN;
          varying vec3 vV;
          void main() {
            // fade vertical: nace del piso y se disipa hacia arriba
            float vert = smoothstep(0.0, 0.22, vUv.y) * (1.0 - smoothstep(0.55, 1.0, vUv.y));
            // borde suave: el centro del haz brilla, la silueta se desvanece
            float rim = pow(1.0 - abs(dot(normalize(vN), normalize(vV))), 1.4);
            float a = uOpacity * vert * (0.35 + 0.65 * rim);
            gl_FragColor = vec4(uColor, a);
          }`,
      });
      const outer = new THREE.Mesh(
        new THREE.CylinderGeometry(cl.radius * 1.35, cl.radius * 1.6, cl.height, 24, 1, true),
        columnMat(cl.color, 0.16),
      );
      outer.position.y = cl.height / 2;
      const core = new THREE.Mesh(
        new THREE.CylinderGeometry(cl.radius * 0.45, cl.radius * 0.6, cl.height, 16, 1, true),
        columnMat(0xfff6d8, 0.3),
      );
      core.position.y = cl.height / 2;
      group.add(outer, core);
      group.frustumCulled = false;
      mats.push(outer.material as THREE.ShaderMaterial, core.material as THREE.ShaderMaterial);
      // god rays: láminas finas aditivas que cruzan el haz
      for (let ri = 0; ri < 4; ri++) {
        const ray = new THREE.Mesh(
          new THREE.PlaneGeometry(cl.radius * 0.5, cl.height),
          columnMat(cl.color, 0.05),
        );
        ray.position.y = cl.height / 2;
        ray.rotation.y = (ri / 4) * Math.PI + 0.4;
        ray.rotation.z = 0.12 * (ri - 1.5);
        group.add(ray);
        mats.push(ray.material as THREE.ShaderMaterial);
      }
      column = { group, mats };
    }
    // círculos rúnicos en el piso (sagrado/arcano): decals que giran lento en sentidos opuestos
    const glyphs = (look.glyphs ?? []).map((g, gi) => {
      const mesh = new THREE.Mesh(
        new THREE.CircleGeometry(g.radius, 64),
        new THREE.MeshBasicMaterial({
          map: getGlyphTexture(g.tex), color: g.color,
          transparent: true, opacity: 0, depthWrite: false,
          blending: THREE.AdditiveBlending, side: THREE.DoubleSide, toneMapped: false,
        }),
      );
      mesh.rotation.x = -Math.PI / 2;
      mesh.position.set(effect.to[0], gTo + 0.055 + gi * 0.002, effect.to[2]);
      mesh.frustumCulled = false;
      return { mesh, mat: mesh.material as THREE.MeshBasicMaterial, spec: g };
    });
    // anillos que se contraen hacia el centro (vacío)
    const contractRings = (look.contractRings ? Array.from({ length: look.contractRings.count }, (_, i) => {
      const mesh = new THREE.Mesh(
        new THREE.RingGeometry(0.86, 1, 64),
        new THREE.MeshBasicMaterial({
          color: look.contractRings!.color, transparent: true, opacity: 0,
          blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false,
        }),
      );
      mesh.rotation.x = -Math.PI / 2;
      mesh.position.set(effect.to[0], gTo + 0.06 + i * 0.004, effect.to[2]);
      mesh.frustumCulled = false;
      return { mesh, mat: mesh.material as THREE.MeshBasicMaterial, idx: i };
    }) : []);
    // halo pulsante sobre el token (sagrado)
    let halo: { mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial } | null = null;
    if (look.halo) {
      const h = look.halo;
      const mesh = new THREE.Mesh(
        new THREE.RingGeometry(h.radius * 0.78, h.radius, 48),
        new THREE.MeshBasicMaterial({
          color: h.color, transparent: true, opacity: 0,
          blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false,
        }),
      );
      mesh.rotation.x = -Math.PI / 2;
      mesh.position.set(effect.to[0], effect.to[1] + offsetY + h.height, effect.to[2]);
      mesh.frustumCulled = false;
      halo = { mesh, mat: mesh.material as THREE.MeshBasicMaterial };
    }
    // ── Sifones de energía (drenaje): hebras trenzadas TubeGeometry objetivo→lanzador ──
    let siphons: { mesh: THREE.Mesh; mat: THREE.ShaderMaterial }[] | null = null;
    if (look.siphons) {
      const sc = look.siphons;
      const strands = sc.strands ?? 3;
      const turns = sc.turns ?? 2.4;
      const braid = sc.braid ?? 0.07;
      const _T = new THREE.Vector3(effect.to[0], (effect.anchorToY ?? effect.to[1] + 0.55) + offsetY, effect.to[2]);
      const _C = new THREE.Vector3(effect.from[0], (effect.anchorFromY ?? effect.from[1] + 0.55) + offsetY, effect.from[2]);
      const _dir = new THREE.Vector3().subVectors(_C, _T);
      const _len = _dir.length() || 1;
      _dir.divideScalar(_len);
      const _up = Math.abs(_dir.y) > 0.92 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
      const _p1 = new THREE.Vector3().crossVectors(_dir, _up).normalize();
      const _p2 = new THREE.Vector3().crossVectors(_dir, _p1).normalize();
      const _rndS = seededRandom((seed ^ 0x51f0) >>> 0);
      siphons = [];
      for (let s = 0; s < strands; s++) {
        const phase = (s / strands) * Math.PI * 2 + _rndS() * 0.6;
        const br = braid * (s === 0 ? 0.45 : 1) * (0.85 + _rndS() * 0.3);
        const pts: THREE.Vector3[] = [];
        const N = 9;
        for (let i = 0; i <= N; i++) {
          const t = i / N;
          const base = new THREE.Vector3().lerpVectors(_T, _C, t);
          const arch = Math.sin(t * Math.PI) * (0.1 + _rndS() * 0.08);
          const tw = t * turns * Math.PI * 2 + phase;
          const ox = Math.cos(tw) * br;
          const oz = Math.sin(tw) * br;
          pts.push(base
            .addScaledVector(_p1, ox)
            .addScaledVector(_p2, oz)
            .add(new THREE.Vector3(0, arch, 0)));
        }
        const curve = new THREE.CatmullRomCurve3(pts);
        const strandRadius = 0.026 * (s === 0 ? 1.55 : 1);
        const geo = new THREE.TubeGeometry(curve, 42, strandRadius, 6, false);
        const mat = new THREE.ShaderMaterial({
          uniforms: {
            uTime: { value: 0 },
            uPhase: { value: phase },
            uSway: { value: 1 },
            uPinch: { value: strandRadius * 0.62 },
            uScroll: { value: sc.scroll ?? 2.4 },
            uCut: { value: 0 },
            uEnv: { value: 0 },
            uOpacity: { value: 0.9 },
            uCore: { value: new THREE.Color(sc.core ?? 0xffd8f2) },
            uMid: { value: new THREE.Color(sc.mid ?? 0xe040ff) },
            uEdge: { value: new THREE.Color(sc.edge ?? 0x2a0a4a) },
          },
          vertexShader: SIPHON_VERTEX,
          fragmentShader: SIPHON_FRAGMENT,
          transparent: true,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
          side: THREE.DoubleSide,
          toneMapped: false,
        });
        const mesh = new THREE.Mesh(geo, mat);
        mesh.frustumCulled = false;
        mesh.renderOrder = 9;
        siphons.push({ mesh, mat });
      }
    }
    // ── Enredaderas 3D (vines): tallos TubeGeometry que brotan en espiral ──
    type VineRt = {
      mesh: THREE.Mesh;
      mat: THREE.MeshStandardMaterial;
      uni: { uTime: { value: number }; uPhase: { value: number }; uSway: { value: number } };
      indexCount: number;
      delay: number;
      growDur: number;
      retractAt: number;
      retractDur: number;
      swayBase: number;
    };
    let vineTendrils: VineRt[] | null = null;
    let vineSpikes: THREE.InstancedMesh | null = null;
    if (look.vineTendrils) {
      const vc = look.vineTendrils;
      const count = vc.count ?? 8;
      const height = vc.height ?? 1.4;
      const baseR = vc.baseRadius ?? 0.05;
      const turns = vc.turns ?? 1.5;
      const growTime = vc.growTime ?? 0.6;
      const stagger = vc.stagger ?? 0.1;
      const swayK = vc.sway ?? 1;
      const _rndV = seededRandom((seed ^ 0x7a11) >>> 0);
      const floorY = gTo + 0.02;
      vineTendrils = [];
      const spikeMats: THREE.Matrix4[] = [];
      const spikeCols: THREE.Color[] = [];
      const _spikeQ = new THREE.Quaternion();
      const _spikeUp = new THREE.Vector3(0, 1, 0);
      const _tan = new THREE.Vector3();
      const _pos = new THREE.Vector3();
      const _scl = new THREE.Vector3();
      const _m4v = new THREE.Matrix4();
      for (let vi = 0; vi < count; vi++) {
        const a0 = (vi / count) * Math.PI * 2 + _rndV() * 0.7;
        const rb = 0.5 + _rndV() * 0.35;
        const h = height * (0.82 + _rndV() * 0.38);
        const vTurns = turns * (0.75 + _rndV() * 0.6);
        const dirSign = vi % 2 === 0 ? 1 : -1;
        const wobSeed = _rndV() * 6.28;
        const pts: THREE.Vector3[] = [];
        const K = 11;
        for (let k = 0; k <= K; k++) {
          const t = k / K;
          const ang = a0 + t * vTurns * Math.PI * 2 * dirSign;
          const r = rb * (1.02 - 0.42 * t) + Math.sin(t * 9 + wobSeed) * 0.06;
          const y = floorY + t * h + Math.sin(t * 5 + wobSeed * 2) * 0.05;
          pts.push(new THREE.Vector3(
            effect.to[0] + Math.cos(ang) * r,
            y,
            effect.to[2] + Math.sin(ang) * r,
          ));
        }
        const curve = new THREE.CatmullRomCurve3(pts);
        const geo = new THREE.TubeGeometry(curve, 56, baseR * (0.75 + _rndV() * 0.5), 7, false);
        // aAxis = (punto del eje, t): taper radial + sway en el shader sin necesitar uv
        const axis = new Float32Array(geo.attributes.position.count * 4);
        const uvAttr = geo.attributes.uv as THREE.BufferAttribute;
        const posAttr = geo.attributes.position as THREE.BufferAttribute;
        const colAttr = new Float32Array(posAttr.count * 3);
        const cBark = new THREE.Color(0x241608);
        const cBark2 = new THREE.Color(0x3d2c12);
        const cLeaf = new THREE.Color(0x16301a);
        const cMoss = new THREE.Color(0x2e5c26);
        const cTmp = new THREE.Color();
        for (let vi2 = 0; vi2 < posAttr.count; vi2++) {
          const tv = Math.min(1, Math.max(0, uvAttr.getY(vi2)));
          const ap = curve.getPoint(tv);
          axis[vi2 * 4] = ap.x;
          axis[vi2 * 4 + 1] = ap.y;
          axis[vi2 * 4 + 2] = ap.z;
          axis[vi2 * 4 + 3] = tv;
          // color por altura: corteza marrón → verde bosque → musgo en la punta
          if (tv < 0.3) cTmp.copy(cBark).lerp(cBark2, tv / 0.3);
          else if (tv < 0.75) cTmp.copy(cBark2).lerp(cLeaf, (tv - 0.3) / 0.45);
          else cTmp.copy(cLeaf).lerp(cMoss, (tv - 0.75) / 0.25);
          const shade = 0.85 + ((vi2 * 31) % 30) / 100;
          colAttr[vi2 * 3] = cTmp.r * shade;
          colAttr[vi2 * 3 + 1] = cTmp.g * shade;
          colAttr[vi2 * 3 + 2] = cTmp.b * shade;
        }
        geo.setAttribute('aAxis', new THREE.BufferAttribute(axis, 4));
        geo.setAttribute('color', new THREE.BufferAttribute(colAttr, 3));
        const phase = _rndV() * 6.28;
        const swayBase = swayK * (0.7 + _rndV() * 0.6);
        const uni = {
          uTime: { value: 0 },
          uPhase: { value: phase },
          uSway: { value: swayBase },
        };
        const mat = new THREE.MeshStandardMaterial({
          vertexColors: true,
          roughness: 0.94,
          metalness: 0,
          bumpMap: getFiberTexture(),
          bumpScale: 0.35,
          transparent: true,
          opacity: 1,
          side: THREE.DoubleSide,
        });
        mat.onBeforeCompile = (shader) => {
          Object.assign(shader.uniforms, uni);
          shader.vertexShader = 'attribute vec4 aAxis;\nuniform float uTime;\nuniform float uPhase;\nuniform float uSway;\n' + shader.vertexShader.replace(
            '#include <begin_vertex>',
            `vec3 transformed = vec3( position );
            {
              float tv = aAxis.w;
              float taperK = mix(1.0, 0.28, tv);
              float swayW = sin(tv * 6.0 + uTime * 1.6 + uPhase) * 0.6
                          + sin(tv * 13.0 - uTime * 2.3 + uPhase * 1.7) * 0.4;
              transformed = aAxis.xyz + (position - aAxis.xyz) * taperK
                          + objectNormal * swayW * uSway * 0.045 * smoothstep(0.05, 0.7, tv);
            }`,
          );
        };
        const mesh = new THREE.Mesh(geo, mat);
        mesh.frustumCulled = false;
        const growDur = growTime * (0.8 + _rndV() * 0.4);
        const delay = vi * stagger + _rndV() * stagger * 0.5;
        const retractAt = durationSec * 0.74 + vi * 0.015;
        vineTendrils.push({
          mesh, mat, uni,
          indexCount: (geo.index ? geo.index.count : posAttr.count),
          delay, growDur, retractAt,
          retractDur: Math.max(0.2, durationSec * 0.22),
          swayBase,
        });
        // espinas a lo largo del tallo (acopladas a la curva)
        const nSpikes = 6 + Math.floor(_rndV() * 3);
        for (let si = 0; si < nSpikes; si++) {
          const st = 0.18 + (si / nSpikes) * 0.72 + _rndV() * 0.05;
          curve.getPoint(st, _pos);
          curve.getTangent(st, _tan).normalize();
          _spikeQ.setFromUnitVectors(_spikeUp, _tan);
          const side = _rndV() * 6.28;
          _pos.x += Math.cos(side) * baseR * 1.4;
          _pos.z += Math.sin(side) * baseR * 1.4;
          _scl.setScalar(0.7 + _rndV() * 0.7);
          _m4v.compose(_pos, _spikeQ, _scl);
          spikeMats.push(_m4v.clone());
          spikeCols.push(cTmp.set(vi % 3 === 0 ? 0x0e1c0c : vi % 3 === 1 ? 0x1d3a1a : 0x0a1208).clone());
        }
      }
      if (spikeMats.length) {
        vineSpikes = new THREE.InstancedMesh(
          new THREE.ConeGeometry(0.022, 0.1, 5),
          new THREE.MeshStandardMaterial({ roughness: 0.9, metalness: 0, transparent: true, opacity: 0 }),
          spikeMats.length,
        );
        spikeMats.forEach((m, i) => {
          vineSpikes!.setMatrixAt(i, m);
          vineSpikes!.setColorAt(i, spikeCols[i]);
        });
        vineSpikes.instanceMatrix.needsUpdate = true;
        if (vineSpikes.instanceColor) vineSpikes.instanceColor.needsUpdate = true;
        vineSpikes.frustumCulled = false;
      }
    }
    const rock = look.rock
      ? new THREE.Mesh(
          new THREE.IcosahedronGeometry(0.26, 1),
          new THREE.MeshStandardMaterial({
            color: 0x2a1b14, emissive: 0xff5a10, emissiveIntensity: 1.8,
            flatShading: true, roughness: 0.9,
          }),
        )
      : null;
    const light = look.light ? new THREE.PointLight(look.light.color, look.light.intensity, 7, 2) : null;
    if (light) light.position.set(effect.to[0], effect.to[1] + offsetY + 0.45, effect.to[2]);
    return { layers, bolts, boltEnds, shockRings, ring, impactFrom, decalFill, decalRim, shadowMesh, shadowLayers, rock, light, arrivalT, frost, frostPatches, column, glyphs, contractRings, halo, siphons, vineTendrils, vineSpikes };
  }, [effect.id, effect.type, effect.from, effect.to, effect.areaPoints, durationSec, look, offsetY]);

  useEffect(
    () => () => {
      for (const layer of engine.layers) {
        layer.geometry.dispose();
        layer.material.dispose();
        layer.inst?.dispose();
        layer.stains?.mesh.dispose();
        layer.stains?.mat.dispose();
      }
      for (const bolt of engine.bolts) {
        for (const ribbon of bolt.ribbons) {
          ribbon.geometry.dispose();
          ribbon.glowGeometry.dispose();
          ribbon.core.dispose();
          ribbon.glow.dispose();
        }
      }
      for (const sr of engine.shockRings) {
        sr.group.traverse((o) => {
          if (o instanceof THREE.Mesh) {
            o.geometry.dispose();
            (o.material as THREE.Material).dispose();
          }
        });
      }
      engine.ring?.geometry.dispose();
      (engine.ring?.material as THREE.Material | undefined)?.dispose();
      engine.impactFrom?.geometry.dispose();
      (engine.impactFrom?.material as THREE.Material | undefined)?.dispose();
      engine.rock?.geometry.dispose();
      (engine.rock?.material as THREE.Material | undefined)?.dispose();
      for (const d of [engine.decalFill, engine.decalRim]) {
        d?.geometry.dispose();
        (d?.material as THREE.Material | undefined)?.dispose();
      }
      engine.shadowMesh?.geometry.dispose();
      (engine.shadowMesh?.material as THREE.Material | undefined)?.dispose();
      engine.frost?.mesh.geometry.dispose();
      (engine.frost?.mat as THREE.Material | undefined)?.dispose();
      engine.frostPatches?.mesh.geometry.dispose();
      (engine.frostPatches?.mat as THREE.Material | undefined)?.dispose();
      engine.column?.group.traverse((o) => {
        if (o instanceof THREE.Mesh) {
          o.geometry.dispose();
          (o.material as THREE.Material).dispose();
        }
      });
      for (const g of engine.glyphs) {
        g.mesh.geometry.dispose();
        g.mat.dispose();
      }
      for (const cr of engine.contractRings) {
        cr.mesh.geometry.dispose();
        cr.mat.dispose();
      }
      engine.halo?.mesh.geometry.dispose();
      (engine.halo?.mat as THREE.Material | undefined)?.dispose();
      for (const s of engine.siphons ?? []) {
        s.mesh.geometry.dispose();
        s.mat.dispose();
      }
      for (const v of engine.vineTendrils ?? []) {
        v.mesh.geometry.dispose();
        v.mat.dispose();
      }
      engine.vineSpikes?.geometry.dispose();
      (engine.vineSpikes?.material as THREE.Material | undefined)?.dispose();
    },
    [engine],
  );

  useEffect(() => {
    if (soundPlayedRef.current) return;
    soundPlayedRef.current = true;
    playVfxSound(effect.type);
  }, [effect.type]);

  useFrame(() => {
    if (startedRef.current === null) startedRef.current = performance.now();
    const t = Math.min(1, (performance.now() - startedRef.current) / effect.duration);
    const tSec = t * durationSec;
    const pose = vfxEmitterPose(effect.type, t, effect.from, effect.to, offsetY);
    const cam = camera as THREE.PerspectiveCamera;
    const fov = cam.isPerspectiveCamera ? cam.fov : 50;
    const pixelScale = size.height / (2 * Math.tan(THREE.MathUtils.degToRad(fov) / 2));

    const streamDist = Math.hypot(effect.to[0] - effect.from[0], effect.to[2] - effect.from[2]);
    const pa = new THREE.Vector3();
    const pb = new THREE.Vector3();

    for (const layer of engine.layers) {
      const { cfg, particles, positions, ages, sizes, rots, params, inst } = layer;
      for (let i = 0; i < particles.length; i++) {
        const p = particles[i];
        const ageSec = tSec - p.birth;
        if (ageSec < 0 || ageSec > p.life) {
          ages[i] = -1;
          if (inst) {
            _m4.compose(_v3m.set(0, -999, 0), _q4.identity(), _s3.set(0, 0, 0));
            inst.setMatrixAt(i, _m4);
          }
          continue;
        }
        const a = ageSec / p.life;
        const travel = cfg.drag
          ? (p.speed * (1 - Math.exp(-cfg.drag * ageSec))) / cfg.drag
          : p.speed * ageSec;
        const turb = cfg.turbulence ?? 0;
        const wob = Math.sin(ageSec * (7 + p.seed * 11) + p.seed * 37) * cfg.spread * (0.18 + a * 0.8)
          + Math.sin(ageSec * (13 + p.seed * 7) + p.seed * 53) * turb * (0.2 + a * 0.8);
        const wob2 = Math.cos(ageSec * (6 + p.seed * 9) + p.seed * 19) * cfg.spread * (0.18 + a * 0.8)
          + Math.cos(ageSec * (11 + p.seed * 5) + p.seed * 41) * turb * (0.2 + a * 0.8);
        let x: number, y: number, z: number;
        if (cfg.mode === 'head') {
          x = pose.position[0]; y = pose.position[1]; z = pose.position[2];
        } else if (cfg.mode === 'trail') {
          x = p.ox + p.dx * travel + p.rx * wob + p.ux * wob2;
          y = p.oy + p.dy * travel + p.ry * wob + p.uy * wob2;
          z = p.oz + p.dz * travel + p.rz * wob + p.uz * wob2;
        } else if (cfg.mode === 'stream') {
          const reach = cfg.drag
            ? (p.speed * (1 - Math.exp(-cfg.drag * ageSec))) / cfg.drag
            : p.speed * ageSec;
          if (reach > streamDist * 1.10) {
            ages[i] = -1;
            continue;
          }
          const n1 = Math.sin(ageSec * 4.8 + p.seed * 17.0);
          const n2 = Math.cos(ageSec * 3.2 + p.seed * 29.0);
          const turb = cfg.turbulence ?? 0;
          const dist01 = Math.min(1, reach / Math.max(0.001, streamDist));
          const wobbleScale = 0.45 + dist01 * (FT.anchoPuntaMul - 0.45); // crece hacia punta (~3x)
          const serp = Math.sin(ageSec * 2.0 + p.seed * 6.283) * turb * 0.26 * wobbleScale;
          const noiseSide = (n1 * 0.7 + n2 * 0.3) * turb * 0.40 * wobbleScale;
          const side = (wob * 0.40 + noiseSide + serp);
          const side2 = (wob2 * 0.40 + serp * 0.5);
          x = p.ox + p.dx * reach + p.rx * side + p.ux * side2;
          y = p.oy + p.dy * reach + p.ry * side + p.uy * side2;
          z = p.oz + p.dz * reach + p.rz * side + p.uz * side2;
        } else if (cfg.mode === 'shot' || cfg.mode === 'fall') {
          // vuelo en línea recta con easing lineal; fall se clava al llegar (u=1)
          const u = Math.min(1, ageSec / Math.max(0.001, p.flight));
          x = p.ox + (p.ex - p.ox) * u + p.rx * wob * 0.15;
          y = p.oy + (p.ey - p.oy) * u;
          z = p.oz + (p.ez - p.oz) * u + p.rz * wob * 0.15;
        } else if (cfg.mode === 'bounce') {
          // balística con 1-2 rebotes: params = [t1, tFlight2, vyUp, fase]
          const pi = i * 4;
          const t1 = params[pi];
          const tf = params[pi + 1];
          const vyUp = params[pi + 2];
          const g = Math.abs(cfg.gravity) || 60;
          x = p.ox;
          z = p.oz;
          if (ageSec < t1) {
            y = p.oy - 0.5 * g * ageSec * ageSec;
          } else if (ageSec < t1 + tf) {
            const t2 = ageSec - t1;
            y = p.ey + vyUp * t2 - 0.5 * g * t2 * t2;
          } else {
            y = p.ey;
          }
        } else if (cfg.mode === 'grow') {
          x = p.ox;
          y = p.oy;
          z = p.oz;
        } else if (cfg.mode === 'burst' || cfg.mode === 'recoil' || cfg.mode === 'burstArea' || cfg.mode === 'burstPoints') {
          x = p.ox + p.dx * travel + p.rx * wob + p.ux * wob2;
          y = p.oy + p.dy * travel + p.ry * wob + p.uy * wob2;
          z = p.oz + p.dz * travel + p.rz * wob + p.uz * wob2;
        } else if (cfg.mode === 'siphon') {
          const u = Math.max(0, Math.min(1, a));
          const fan = 1 - u;
          x = effect.to[0] + (effect.from[0] - effect.to[0]) * u + (p.ox - effect.to[0]) * fan + p.rx * wob + p.ux * wob2;
          z = effect.to[2] + (effect.from[2] - effect.to[2]) * u + (p.oz - effect.to[2]) * fan + p.rz * wob + p.uz * wob2;
          const sy = effect.anchorToY ?? (effect.to[1] + offsetY + 0.35);
          y = sy + Math.sin(u * Math.PI) * 0.35 +
            (p.oy - sy) * fan + p.ry * wob + p.uy * wob2;
        } else if (cfg.mode === 'chain') {
          x = p.ox + p.rx * wob + p.ux * wob2;
          y = p.oy + p.ry * wob + p.uy * wob2;
          z = p.oz + p.rz * wob + p.uz * wob2;
        } else if (cfg.mode === 'rise' || cfg.mode === 'riseFrom') {
          x = p.ox + p.rx * wob * 1.4 + p.dx * travel * 0.35;
          y = p.oy + cfg.rise * ageSec + p.dy * travel * 0.35;
          z = p.oz + p.rz * wob * 1.4 + p.dz * travel * 0.35;
        } else if (cfg.mode === 'rain') {
          x = p.ox + p.rx * wob * 0.4;
          z = p.oz + p.rz * wob * 0.4;
          y = p.oy + p.dy * travel;
        } else if (cfg.mode === 'implode') {
          const k = Math.max(0, 1 - a);
          const spin = a * cfg.spin;
          const cs = Math.cos(spin), sn = Math.sin(spin);
          const vx = (p.ox - effect.to[0]) * k;
          const vz = (p.oz - effect.to[2]) * k;
          x = effect.to[0] + vx * cs - vz * sn + p.rx * wob;
          z = effect.to[2] + vx * sn + vz * cs + p.rz * wob;
          const iy = effect.anchorToY ?? effect.to[1];
          y = iy + offsetY + (p.oy - iy - offsetY) * k;
        } else if (cfg.mode === 'spiralIn') {
          // absorción: espiral hacia el centro, acelera y se achica
          const u = Math.min(1, a);
          const r0 = cfg.radius * (0.55 + p.seed * 0.5);
          const r = r0 * Math.pow(1 - u, 1.55);
          const th = p.seed * Math.PI * 2 + u * cfg.spin * (1.5 + u * 7);
          const bob = Math.sin(u * 12 + p.seed * 20) * 0.06 * (1 - u);
          x = effect.to[0] + Math.cos(th) * r;
          z = effect.to[2] + Math.sin(th) * r;
          y = effect.to[1] + offsetY + (p.oy - effect.to[1] - offsetY) * (1 - u) * 0.4 + bob;
        } else if (cfg.mode === 'blood') {
          // balística: params = [vx0, vy0, vz0]; drag solo horizontal, gravedad en y.
          // Cerca del origen el estiramiento es máximo (hilo) y decrece → gotas separadas.
          const pi = i * 4;
          const vx0 = params[pi];
          const vy0 = params[pi + 1];
          const vz0 = params[pi + 2];
          const g = Math.abs(BLD.gravity);
          const k = BLD.drag;
          const ek = (1 - Math.exp(-k * ageSec)) / k;
          x = p.ox + vx0 * ek;
          z = p.oz + vz0 * ek;
          y = p.oy + vy0 * ageSec - 0.5 * g * ageSec * ageSec;
          if (y < p.ey) y = p.ey;
          _bloodVel.set(vx0 * Math.exp(-k * ageSec), vy0 - g * ageSec, vz0 * Math.exp(-k * ageSec));
          layer.stretches[i] = 1 + (BLD.stretchMax - 1) * Math.exp(-ageSec * 5.5);
          pa.set(x, y, z).project(camera);
          pb.set(x + _bloodVel.x * 0.05, y + _bloodVel.y * 0.05, z + _bloodVel.z * 0.05).project(camera);
          rots[i] = Math.atan2(-(pb.x - pa.x), pb.y - pa.y);
        } else {
          const ang = p.seed * Math.PI * 2 + ageSec * cfg.spin;
          x = effect.to[0] + Math.cos(ang) * cfg.radius;
          z = effect.to[2] + Math.sin(ang) * cfg.radius;
          y = effect.to[1] + offsetY + (cfg.lift ?? 0) + cfg.rise * ageSec + Math.sin(ageSec * 4 + p.seed * 9) * 0.1;
        }
        if (cfg.gravity) y += cfg.gravity * ageSec * ageSec * 0.5;
        if (cfg.mode === 'rain' && y < effect.to[1] + offsetY) y = effect.to[1] + offsetY;
        if (cfg.oriented) {
          let vx: number, vy: number, vz: number;
          if (cfg.mode === 'head' || cfg.mode === 'trail') {
            vx = pose.direction[0]; vy = pose.direction[1]; vz = pose.direction[2];
          } else if (cfg.mode === 'stream') {
            vx = p.dx; vy = 0; vz = p.dz;
          } else if (cfg.mode === 'rain') {
            vx = 0; vy = -1; vz = 0;
          } else {
            vx = p.dx; vy = p.dy; vz = p.dz;
          }
          pa.set(x, y, z).project(camera);
          pb.set(x + vx, y + vy, z + vz).project(camera);
          rots[i] = Math.atan2(-(pb.x - pa.x), pb.y - pa.y);
          const flight = FLIGHT[effect.type];
          if (cfg.mode === 'head' && flight !== undefined && t > flight) {
            const q = Math.min(1, (t - flight) / (1 - flight));
            const damp = 1 - q;
            rots[i] += Math.sin(q * 34) * 0.11 * damp;
            y += Math.sin(q * 26) * 0.035 * damp;
          }
        }
        if (inst) {
          // instancia de malla: matriz según modo
          const pi = i * 4;
          const p0 = params[pi];
          const p1 = params[pi + 1];
          const p2 = params[pi + 2];
          const p3 = params[pi + 3];
          _v3m.set(x, y, z);
          if (cfg.mode === 'grow') {
            // crecimiento elástico con overshoot + agrietamiento final
            const growU = Math.min(1, ageSec / Math.max(0.001, p2));
            const c = 1.70158;
            const g = 1 + (c + 1) * Math.pow(growU - 1, 3) + c * Math.pow(growU - 1, 2);
            const crack = Math.max(0, Math.min(1, (ageSec - (p.life - 0.16)) / 0.16));
            const s = p.size * Math.max(0.001, g * (1 - crack * 0.9));
            const jit = crack * 0.12;
            if (cfg.mesh === 'tendril') {
              // zarcillo: nace del piso, se balancea y se enrosca hacia el token
              const sway = Math.sin(ageSec * 1.9 + p3 * 6.28) * 0.34 * growU;
              const curl = ageSec * 1.4 + p3 * 6.28;
              const dx = effect.to[0] - p.ox;
              const dz = effect.to[2] - p.oz;
              const dl = Math.hypot(dx, dz) || 1;
              // leve órbita hacia el centro mientras crece
              _v3m.set(
                x + (dx / dl) * Math.sin(growU * Math.PI) * 0.18,
                y,
                z + (dz / dl) * Math.sin(growU * Math.PI) * 0.18,
              );
              _e3.set(p0 + sway * 0.5, curl, p1 + sway);
              _q4.setFromEuler(_e3);
              const ts = s * 1.9;
              _s3.set(ts, ts * 1.15, ts);
            } else {
              _e3.set(p0 + Math.sin(ageSec * 31 + p3) * jit, p3 + ageSec * 0.5, p1 + Math.cos(ageSec * 27 + p3) * jit);
              _q4.setFromEuler(_e3);
              _s3.set(s * 0.85, s * 1.3, s * 0.85);
            }
          } else if (cfg.mode === 'bounce') {
            // estirada al caer (estela de movimiento), redonda al botar/reposar
            const falling = ageSec < p0 + p1;
            const sy = falling ? 1.9 : 1;
            _e3.set(p3 * 6.28 + ageSec * 3.2, p3 * 13.7, ageSec * 2.1);
            _q4.setFromEuler(_e3);
            const s = p.size * (0.75 + (p3 / Math.PI) * 0.5);
            _s3.set(s, s * sy, s);
          } else if (cfg.mode === 'shot') {
            // alineada a la dirección de vuelo + giro lento sobre su eje
            _dirV.set(p.dx, p.dy, p.dz).normalize();
            _q4.setFromUnitVectors(_Y3, _dirV);
            _qSpin.setFromAxisAngle(_Y3, ageSec * 2.4 + p3 * 6.28);
            _q4.multiply(_qSpin);
            const s = p.size * (0.85 + (p3 / Math.PI) * 0.3);
            _s3.set(s, s, s);
          } else {
            // genérico: pop-in rápido, rotación lenta, encogido en los últimos ~0.14s
            const pop = Math.min(1, ageSec / 0.07);
            const fadeK = 1 - Math.max(0, Math.min(1, (ageSec - (p.life - 0.14)) / 0.14));
            const s = p.size * pop * fadeK;
            _e3.set(p3 * 6.28, p3 * 11.3 + ageSec * (cfg.spin || 1.5), p3 * 5.1);
            _q4.setFromEuler(_e3);
            _s3.set(s, s, s);
          }
          _m4.compose(_v3m, _q4, _s3);
          inst.setMatrixAt(i, _m4);
        } else {
          positions[i * 3] = x;
          positions[i * 3 + 1] = y;
          positions[i * 3 + 2] = z;
          ages[i] = a;
          sizes[i] = cfg.mode === 'spiralIn' ? p.size * (1 - a * 0.85) : p.size;
        }
      }
      if (inst) {
        inst.instanceMatrix.needsUpdate = true;
      } else {
        layer.geometry.attributes.position.needsUpdate = true;
        layer.geometry.attributes.aAge.needsUpdate = true;
        layer.geometry.attributes.aSize.needsUpdate = true;
        layer.geometry.attributes.aRot.needsUpdate = true;
        if (cfg.mode === 'blood') layer.geometry.attributes.aStretch.needsUpdate = true;
        if (layer.stains) layer.stains.mat.uniforms.uTime.value = tSec;
        const sm = layer.material as THREE.ShaderMaterial;
        sm.uniforms.uPixelScale.value = pixelScale * sizeScale;
        if (effect.type === 'flamethrower') {
          const pulse = 1 + Math.sin(tSec * (FLAMETHROWER_VFX_CONFIG.pulso.hz * Math.PI * 2)) * FLAMETHROWER_VFX_CONFIG.pulso.amp;
          if (sm.uniforms.uPulse) sm.uniforms.uPulse.value = pulse;
          if (sm.uniforms.uErodeStart) sm.uniforms.uErodeStart.value = FLAMETHROWER_VFX_CONFIG.erosionInicio;
        } else if (layer.cfg.pulse) {
          if (sm.uniforms.uPulse) sm.uniforms.uPulse.value = 1 + Math.sin(tSec * 4.4 + layer.cfg.spin) * layer.cfg.pulse;
        } else if (sm.uniforms.uPulse) {
          sm.uniforms.uPulse.value = 1;
        }
      }
    }

    // decal telegraph: aparece rápido, persiste durante la lluvia y se apaga al final
    if (engine.decalFill && engine.decalRim && look.decal) {
      const inK = Math.min(1, t / 0.06);
      const outK = Math.max(0, Math.min(1, (1 - t) / 0.18));
      const pulse = 1 + Math.sin(tSec * 9) * 0.04;
      const fillMat = engine.decalFill.material as THREE.MeshBasicMaterial;
      const rimMat = engine.decalRim.material as THREE.MeshBasicMaterial;
      fillMat.opacity = (look.decal.fill ?? 0.1) * inK * outK;
      rimMat.opacity = (look.decal.rim ?? 0.5) * inK * outK * pulse;
      engine.decalFill.visible = engine.decalRim.visible = t < 1;
    }

    // sombras elípticas bajo cada flecha: crecen y oscurecen al acercarse
    if (engine.shadowMesh && engine.shadowLayers.length) {
      let si = 0;
      for (const layer of engine.shadowLayers) {
        for (let i = 0; i < layer.particles.length; i++) {
          const p = layer.particles[i];
          const ageSec = tSec - p.birth;
          if (ageSec < 0 || ageSec > p.life) {
            _shadowS.set(0, 0, 0);
          } else {
            // fall: u por flight; bounce: u = caída hasta el primer bote (params[0]=t1)
            const u = layer.cfg.mode === 'bounce'
              ? Math.min(1, ageSec / Math.max(0.001, layer.params[i * 4]))
              : Math.min(1, ageSec / Math.max(0.001, p.flight));
            const s = (0.35 + 0.65 * u) * (p.size * 2.2);
            _shadowS.set(s, s * 0.62, 1);
          }
          _shadowM.compose(_shadowV.set(p.ex, gTo + 0.05, p.ez), _shadowQ, _shadowS);
          engine.shadowMesh.setMatrixAt(si++, _shadowM);
        }
      }
      engine.shadowMesh.count = si;
      engine.shadowMesh.instanceMatrix.needsUpdate = true;
      const mat = engine.shadowMesh.material as THREE.MeshBasicMaterial;
      mat.opacity = 0.34 * Math.min(1, t / 0.25) * Math.max(0, Math.min(1, (1 - t) / 0.2));
    }

    // decal de escarcha/mancha: crece (rápido o lento según growSec) y se apaga al final
    if (engine.frost) {
      const fp = look.frost!;
      const growK = Math.min(1, tSec / Math.max(0.05, fp.growSec ?? 0.3));
      const outK = Math.max(0, Math.min(1, (durationSec - tSec) / Math.max(0.01, fp.fadeSec ?? 0.5)));
      const s = fp.radius * (0.12 + 0.88 * growK * (1 - Math.pow(1 - growK, 2)));
      engine.frost.mesh.scale.setScalar(Math.max(0.001, s));
      engine.frost.mat.opacity = (fp.opacity ?? 0.6) * growK * outK;
      engine.frost.mesh.rotation.z = tSec * 0.05;
      if (fp.dry) {
        // la mancha se seca: se oscurece hacia el final
        const dryK = 1 - 0.45 * Math.min(1, tSec / durationSec);
        engine.frost.mat.color.copy(engine.frost.baseColor).multiplyScalar(dryK);
      }
    }
    // parches de escarcha: aparecen escalonados y se desvanecen juntos al final
    if (engine.frostPatches) {
      const fp = look.frostPatches!;
      const outK = Math.max(0, Math.min(1, (durationSec - tSec) / Math.max(0.01, fp.fadeSec ?? 0.45)));
      const m = _m4;
      for (let i = 0; i < fp.count; i++) {
        const bk = Math.max(0, Math.min(1, (tSec - engine.frostPatches.births[i]) / 0.16));
        const s = engine.frostPatches.scales[i * 3] * bk * (0.6 + 0.4 * outK);
        if (s <= 0.001) {
          m.compose(_v3m.set(0, -999, 0), _q4.identity(), _s3.set(0, 0, 0));
        } else {
          m.compose(_v3m.set(engine.frostPatches.pos[i * 3], engine.frostPatches.pos[i * 3 + 1], engine.frostPatches.pos[i * 3 + 2]), _shadowQ, _s3.set(s, s, 1));
        }
        engine.frostPatches.mesh.setMatrixAt(i, m);
      }
      engine.frostPatches.mesh.instanceMatrix.needsUpdate = true;
      engine.frostPatches.mat.opacity = 0.85 * outK;
      if (fp.tex === 'stain') {
        const dryK = 1 - 0.5 * Math.min(1, tSec / durationSec);
        engine.frostPatches.mat.color.copy(engine.frostPatches.baseColor).multiplyScalar(dryK);
      }
    }

    // columna de luz: aparece en ~150ms, se sostiene y se disipa al final
    if (engine.column && look.column) {
      const cl = look.column;
      const inK = Math.min(1, tSec / 0.15);
      const outK = Math.max(0, Math.min(1, (durationSec - tSec) / Math.max(0.01, durationSec * 0.22)));
      const flick = 0.85 + 0.15 * Math.sin(tSec * 23) * Math.sin(tSec * 7.7);
      const baseOp = [0.16, 0.3, 0.05, 0.05, 0.05, 0.05];
      for (let mi = 0; mi < engine.column.mats.length; mi++) {
        engine.column.mats[mi].uniforms.uOpacity.value = cl.intensity * (baseOp[mi] ?? 0.05) * inK * outK * flick;
      }
    }
    // círculos rúnicos: aparecen con "dibujado" rápido (escala+fade) y giran lento
    for (const g of engine.glyphs) {
      const drawK = Math.min(1, tSec / 0.3);
      const outK = Math.max(0, Math.min(1, (durationSec - tSec) / Math.max(0.01, durationSec * 0.25)));
      const s = g.spec.radius * (0.55 + 0.45 * drawK);
      g.mesh.scale.setScalar(Math.max(0.001, s));
      g.mesh.rotation.z = tSec * g.spec.spin;
      g.mat.opacity = (g.spec.opacity ?? 0.8) * drawK * outK;
    }
    // anillos que se contraen hacia el centro y pulsan al final
    for (const cr of engine.contractRings) {
      const u = Math.min(1, Math.max(0, (tSec - cr.idx * 0.12) / Math.max(0.01, durationSec * 0.7)));
      const r = look.contractRings!.radius * (1 - u * 0.88);
      cr.mesh.scale.setScalar(Math.max(0.001, r));
      const fade = Math.min(1, tSec / 0.2) * Math.max(0, Math.min(1, (durationSec - tSec) / Math.max(0.01, durationSec * 0.3)));
      cr.mat.opacity = 0.75 * fade * (1 - u * 0.4);
    }
    // halo: aparece rápido, pulsa suave y se apaga al final
    if (engine.halo && look.halo) {
      const inK = Math.min(1, tSec / 0.2);
      const outK = Math.max(0, Math.min(1, (durationSec - tSec) / Math.max(0.01, durationSec * 0.3)));
      const pulse = 0.72 + 0.28 * Math.sin(tSec * 5.2);
      const breathe = 1 + Math.sin(tSec * 2.6) * 0.05;
      engine.halo.mesh.scale.setScalar(breathe);
      engine.halo.mat.opacity = look.halo.intensity * inK * outK * pulse;
    }

    // ── Rayos: regenerar forma cada ~50ms, flicker, ramas más tenues ──
    if (engine.bolts.length) {
      const bc = look.bolts;
      const boltJitter = bc?.sky ? 0.22 : 0.13;
      for (let bi = 0; bi < engine.bolts.length; bi++) {
        const bolt = engine.bolts[bi];
        const ends = engine.boltEnds[bi];
        const age = tSec - bolt.delay;
        const u = age / bolt.life;
        const active = age >= 0 && u <= 1;
        // regenerar la forma cada ~90ms con nueva semilla (más lento, menos nervioso)
        const gen = Math.floor(age * 11);
        if (active && gen !== bolt.lastGen) {
          bolt.lastGen = gen;
          const baseSeed = (effect.id ^ Math.imul(bi + 1, 747796405) ^ Math.imul(gen + 1, 2891336453)) >>> 0;
          // principal
          genBoltPath(ends.ax, ends.ay, ends.az, ends.bx, ends.by, ends.bz, baseSeed, boltJitter, bolt.paths[0]);
          // ramas: sub-rayos desde puntos medios del principal
          const main = bolt.paths[0];
          for (let r = 1; r < bolt.paths.length; r++) {
            const rnd = seededRandom((baseSeed ^ Math.imul(r, 2246822519)) >>> 0);
            const k = Math.floor(main.length * (0.3 + rnd() * 0.45));
            const p = main[k];
            const q = main[Math.min(main.length - 1, k + 1)];
            _boltDir.subVectors(q, p).normalize();
            _boltP1.set(rnd() - 0.5, rnd() - 0.5, rnd() - 0.5).normalize();
            const bl = Math.hypot(ends.bx - ends.ax, ends.by - ends.ay, ends.bz - ends.az) * (0.16 + rnd() * 0.16);
            const ex = p.x + (_boltDir.x + _boltP1.x * 0.9) * bl;
            const ey = p.y + (_boltDir.y + _boltP1.y * 0.9) * bl;
            const ez = p.z + (_boltDir.z + _boltP1.z * 0.9) * bl;
            genBoltPath(p.x, p.y, p.z, ex, ey, ez, (baseSeed ^ (r * 3266489917)) >>> 0, 0.3, bolt.paths[r]);
          }
        }
        for (let r = 0; r < bolt.ribbons.length; r++) {
          const ribbon = bolt.ribbons[r];
          const isBranch = r > 0;
          const path = bolt.paths[r];
          const segs = path.length - 1;
          for (let i = 0; i <= segs; i++) {
            const p = path[i];
            const pPrev = path[Math.max(0, i - 1)];
            const pNext = path[Math.min(segs, i + 1)];
            _boltDir.subVectors(pNext, pPrev);
            _boltDir.normalize();
            _v3m.set(camera.position.x - p.x, camera.position.y - p.y, camera.position.z - p.z).normalize();
            // lado = tangente × vista (cinta orientada a cámara)
            _boltP1.crossVectors(_boltDir, _v3m).normalize();
            const s = i / segs;
            const taper = 0.12 + 0.88 * Math.sin(Math.PI * s);
            const w = bolt.width * (isBranch ? 0.55 : 1) * taper;
            const gw = w * (isBranch ? 3.2 : 4.2);
            const o = i * 6;
            ribbon.positions[o] = p.x - _boltP1.x * w;
            ribbon.positions[o + 1] = p.y - _boltP1.y * w;
            ribbon.positions[o + 2] = p.z - _boltP1.z * w;
            ribbon.positions[o + 3] = p.x + _boltP1.x * w;
            ribbon.positions[o + 4] = p.y + _boltP1.y * w;
            ribbon.positions[o + 5] = p.z + _boltP1.z * w;
            ribbon.glowPositions[o] = p.x - _boltP1.x * gw;
            ribbon.glowPositions[o + 1] = p.y - _boltP1.y * gw;
            ribbon.glowPositions[o + 2] = p.z - _boltP1.z * gw;
            ribbon.glowPositions[o + 3] = p.x + _boltP1.x * gw;
            ribbon.glowPositions[o + 4] = p.y + _boltP1.y * gw;
            ribbon.glowPositions[o + 5] = p.z + _boltP1.z * gw;
          }
          ribbon.geometry.attributes.position.needsUpdate = true;
          ribbon.glowGeometry.attributes.position.needsUpdate = true;
          ribbon.geometry.setDrawRange(0, segs * 6);
          ribbon.glowGeometry.setDrawRange(0, segs * 6);
          // opacidad: entrada rápida, sostenida con flicker, salida en el último 25%
          const env = active
            ? Math.min(1, age / 0.015) * (u > 0.72 ? Math.max(0, (1 - u) / 0.28) : 1)
            : 0;
          const flicker = 0.55 + 0.45 * Math.abs(Math.sin(tSec * 28 + r * 2.3 + bi));
          const drop = ((Math.sin(tSec * 55 + bi * 31 + r * 7) * 43758.5453) % 1 + 1) % 1 < 0.1 ? 0.3 : 1;
          ribbon.core.opacity = env * flicker * drop * bolt.dim * (isBranch ? 0.65 : 0.95);
          ribbon.glow.opacity = env * flicker * drop * bolt.dim * (isBranch ? 0.22 : 0.4);
        }
      }
    }

    // ── Anillos de choque: borde brillante + relleno interior, expansión rápida ──
    if (engine.shockRings.length) {
      for (let i = 0; i < engine.shockRings.length; i++) {
        const sr = engine.shockRings[i];
        const ringDur = sr.dur * durationSec;
        const u = (tSec - sr.at * durationSec - i * sr.stagger) / ringDur;
        if (u <= 0 || u >= 1) {
          sr.rim.opacity = 0;
          sr.fill.opacity = 0;
          continue;
        }
        const s = 0.25 + sr.radius * u;
        sr.group.scale.set(s, s, s);
        sr.group.visible = true;
        sr.rim.opacity = 0.9 * (1 - u);
        sr.fill.opacity = 0.4 * (1 - u);
      }
    }

    if (engine.ring && look.ring) {
      const ringAt = look.arrivalRing ? engine.arrivalT : look.ring.at;
      const u = Math.max(0, (t - ringAt) / (1 - ringAt));
      const s = 0.2 + look.ring.radius * u;
      engine.ring.scale.set(s, s, s);
      (engine.ring.material as THREE.MeshBasicMaterial).opacity =
        u <= 0 ? 0 : 0.85 * (1 - Math.min(1, u * 1.35)) * Math.min(1, u * 12);
    }

    if (engine.impactFrom && look.impactFrom) {
      const u = Math.max(0, (t - look.impactFrom.at) / (1 - look.impactFrom.at));
      const s = 0.2 + look.impactFrom.radius * u;
      engine.impactFrom.scale.set(s, s, s);
      (engine.impactFrom.material as THREE.MeshBasicMaterial).opacity =
        u <= 0 ? 0 : 0.7 * (1 - Math.min(1, u * 1.4)) * Math.min(1, u * 12);
    }

    if (engine.rock) {
      const impactAt = 0.76;
      engine.rock.visible = t < impactAt;
      engine.rock.position.set(pose.position[0], pose.position[1], pose.position[2]);
      engine.rock.rotation.set(t * 7, t * 11, t * 5);
    }

    // ── Sifones de energía: ataque rápido, canalización sostenida, corte desde el objetivo ──
    if (engine.siphons) {
      const attack = Math.min(1, tSec / 0.12);
      const dissStart = durationSec * 0.72;
      const dissU = tSec > dissStart ? Math.min(1, (tSec - dissStart) / Math.max(0.01, durationSec * 0.26)) : 0;
      const env = attack * (1 - dissU * 0.85);
      const cutU = dissU * 0.92;
      for (const s of engine.siphons) {
        s.mat.uniforms.uTime.value = tSec;
        s.mat.uniforms.uEnv.value = env;
        s.mat.uniforms.uCut.value = cutU;
      }
    }
    // ── Enredaderas: crecimiento escalonado desde el suelo, vaivén orgánico, retracción ──
    if (engine.vineTendrils) {
      let minGrow = 1;
      for (const v of engine.vineTendrils) {
        const g1 = Math.min(1, Math.max(0, (tSec - v.delay) / Math.max(0.01, v.growDur)));
        const g2 = Math.min(1, Math.max(0, (tSec - v.retractAt) / v.retractDur));
        const g = g1 * (1 - g2);
        if (g < minGrow) minGrow = g;
        v.mesh.geometry.setDrawRange(0, Math.floor(v.indexCount * Math.max(0, g)));
        v.mesh.visible = g > 0.002;
        // fade final orgánico
        const outK = Math.max(0, Math.min(1, (durationSec - tSec) / 0.4));
        v.mat.opacity = Math.min(1, outK * 1.4);
        v.uni.uTime.value = tSec;
        // respiración: la amplitud del vaivén pulsa lento (se sienten apretando)
        v.uni.uSway.value = v.swayBase * (0.7 + 0.3 * Math.sin(tSec * 2.1 + v.uni.uPhase.value * 2));
      }
      const fadeK = Math.min(1, Math.max(0, (durationSec - tSec) / 0.4));
      if (engine.vineSpikes) {
        // las espinas emergen cuando las enredaderas ya crecieron y se van con la retracción
        const spikeK = Math.min(1, Math.max(0, (minGrow - 0.45) / 0.35)) * fadeK;
        (engine.vineSpikes.material as THREE.MeshStandardMaterial).opacity = spikeK;
        engine.vineSpikes.visible = spikeK > 0.01;
      }
    }

    if (engine.light && look.light) {
      const fireLike = effect.type === 'fire' || effect.type === 'flamethrower' || effect.type === 'meteor' || effect.type === 'torch';
      const flick = fireLike
        ? (0.7 + 0.18 * Math.sin(tSec * 28 + 0.3) + 0.12 * Math.sin(tSec * 67 + 1.7) + 0.08 * Math.sin(tSec * 113))
        : (0.75 + 0.25 * Math.sin(tSec * 22) + 0.12 * Math.sin(tSec * 53));
      const fade = 1 - Math.max(0, (t - 0.72) / 0.28);
      engine.light.intensity = look.light.intensity * flick * fade;
      const j = fireLike ? Math.sin(tSec * 41) * 0.035 : 0;
      if (effect.type === 'flamethrower') {
        const k = Math.min(1, t / 0.35);
        const lx = effect.from[0] + (effect.to[0] - effect.from[0]) * k;
        const lz = effect.from[2] + (effect.to[2] - effect.from[2]) * k;
        engine.light.position.set(lx + j, effect.from[1] + offsetY + 0.45, lz + j * 0.6);
      } else if (look.light.at === 'from') {
        // luz anclada al lanzador (drenaje de vida)
        engine.light.position.set(effect.from[0] + j, (effect.anchorFromY ?? effect.from[1] + 0.55) + offsetY, effect.from[2] + j * 0.6);
      } else {
        engine.light.position.set(pose.position[0] + j, pose.position[1] + 0.45, pose.position[2] + j * 0.6);
      }
    }

  });

  return (
    <>
      {engine.layers.map((layer, i) => (
        <group key={i}>
          {layer.inst
            ? <primitive object={layer.inst} />
            : layer.points ? <primitive object={layer.points} /> : null}
          {layer.stains && <primitive object={layer.stains.mesh} />}
        </group>
      ))}
      {engine.bolts.map((bolt, i) =>
        bolt.ribbons.map((ribbon, j) => (
          <group key={`${i}-${j}`}>
            <primitive object={ribbon.glowMesh} />
            <primitive object={ribbon.coreMesh} />
          </group>
        )),
      )}
      {engine.shockRings.map((sr, i) => (
        <primitive key={`sr${i}`} object={sr.group} />
      ))}
      {engine.ring && <primitive object={engine.ring} />}
      {engine.impactFrom && <primitive object={engine.impactFrom} />}
      {engine.decalFill && <primitive object={engine.decalFill} />}
      {engine.decalRim && <primitive object={engine.decalRim} />}
      {engine.shadowMesh && <primitive object={engine.shadowMesh} />}
      {engine.frost && <primitive object={engine.frost.mesh} />}
      {engine.frostPatches && <primitive object={engine.frostPatches.mesh} />}
      {engine.column && <primitive object={engine.column.group} />}
      {engine.glyphs.map((g, i) => <primitive key={`g${i}`} object={g.mesh} />)}
      {engine.contractRings.map((cr, i) => <primitive key={`c${i}`} object={cr.mesh} />)}
      {engine.siphons?.map((s, i) => <primitive key={`sy${i}`} object={s.mesh} />)}
      {engine.vineTendrils?.map((v, i) => <primitive key={`vt${i}`} object={v.mesh} />)}
      {engine.vineSpikes && <primitive object={engine.vineSpikes} />}
      {engine.rock && <primitive object={engine.rock} />}
      {engine.light && <primitive object={engine.light} />}
    </>
  );
}
