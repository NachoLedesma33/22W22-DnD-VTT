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
}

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
  gunshot: 'stream', burstfire: 'stream',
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

const FLIGHT: Partial<Record<VfxType, number>> = { arrow: 0.62, javelin: 0.7, icespear: 0.68 };

type SpriteKind = 'soft' | 'flame' | 'smoke' | 'spark' | 'shard' | 'rune' | 'arrow' | 'blade' | 'bullet';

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
    const g = ctx.createLinearGradient(0, 30, 0, -16);
    g.addColorStop(0, '#ffffff00');
    g.addColorStop(0.6, '#ffffff66');
    g.addColorStop(0.85, '#ffffff');
    g.addColorStop(1, '#ffffffcc');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.ellipse(0, 0, 4, 30, 0, 0, Math.PI * 2);
    ctx.fill();
    const h = ctx.createRadialGradient(0, -10, 0, 0, -10, 13);
    h.addColorStop(0, '#ffffff');
    h.addColorStop(1, '#ffffff00');
    ctx.fillStyle = h;
    ctx.beginPath();
    ctx.arc(0, -10, 13, 0, Math.PI * 2);
    ctx.fill();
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

type Mode = 'head' | 'trail' | 'burst' | 'recoil' | 'stream' | 'rise' | 'riseFrom' | 'implode' | 'orbit' | 'rain' | 'siphon' | 'chain';

type LayerCfg = {
  kind: SpriteKind;
  mode: Mode;
  count: number;
  colors: [number, number, number];
  birth: [number, number];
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
  cone?: number;      // stream: apertura inicial (0..1 aprox rad factor)
  nozzle?: number;    // stream: radio origen en boquilla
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
const ICE = [0xffffff, 0x8fe8ff, 0x103c9c] as [number, number, number];
const ICE_MIST = [0xcdeeff, 0x7ab6d8, 0x24405c] as [number, number, number];
const VOLT = [0xffffff, 0x9fd0ff, 0x4030b0] as [number, number, number];
const HEAL = [0xffffe8, 0xa0ffb0, 0x1a8040] as [number, number, number];
const VOID = [0xd0a0ff, 0x6a20c0, 0x080010] as [number, number, number];
const POISON = [0xd8ff90, 0x60c020, 0x0b3008] as [number, number, number];
const HOLY = [0xffffe0, 0xffd060, 0xa05000] as [number, number, number];
const SHADOW = [0x8a70c0, 0x2a1040, 0x000000] as [number, number, number];
const ARCANE = [0xd0f0ff, 0x6050ff, 0xa020d0] as [number, number, number];
const STEEL = [0xffffff, 0xb8c6d4, 0x3a4452] as [number, number, number];
const BRASS = [0xffffff, 0xd8b060, 0x4a3010] as [number, number, number];
const IMPACT = [0xffffff, 0xffd0a0, 0x8a3018] as [number, number, number];
const MUZZLE = [0xffffff, 0xffc860, 0x603010] as [number, number, number];
const CHAIN = [0xffffff, 0x5fffd8, 0x08306e] as [number, number, number];
const EARTH = [0xe0c4a0, 0x8a6848, 0x2a1c12] as [number, number, number];
const DUST = [0xb09a78, 0x6a5642, 0x241a12] as [number, number, number];
const VINE = [0xd8ffb0, 0x4aa020, 0x123808] as [number, number, number];
const BLOOD = [0xff6070, 0xa81020, 0x300408] as [number, number, number];
const BLOOD_MIST = [0x7a2028, 0x3a0c12, 0x140408] as [number, number, number];
const SONIC = [0xffffff, 0xa8e4ff, 0x2a50a0] as [number, number, number];
const GRAVITY = [0xc0a0ff, 0x4020a0, 0x060010] as [number, number, number];
const DRAIN = [0xf0c8ff, 0x9020d0, 0x18002a] as [number, number, number];
const HEX = [0xd0a0ff, 0x6a20a0, 0x080014] as [number, number, number];

type Look = {
  layers: LayerCfg[];
  ribbon?: 'arc' | 'strike';
  arrivalRing?: boolean;
  ring?: { color: number; radius: number; at: number };
  impactFrom?: { color: number; radius: number; at: number };
  light?: { color: number; intensity: number };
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
      def({ kind: 'shard', mode: 'head', count: 1, birth: [0, 0.7], life: [9, 9], size: [0.5, 0.5], speed: [0, 0], spread: 0, colors: ICE, glow: 2.4, opacity: 0.95, endScale: 1, spin: 0 }),
      def({ kind: 'soft', mode: 'head', count: 1, birth: [0, 0.7], life: [9, 9], size: [0.22, 0.22], speed: [0, 0], spread: 0, colors: ICE, glow: 2.8, opacity: 0.55, endScale: 1 }),
      def({ kind: 'shard', mode: 'trail', count: 10, birth: [0, 0.68], life: [0.32, 0.64], size: [0.18, 0.45], speed: [0.2, 0.7], spread: 0.6, colors: ICE, glow: 2.3, opacity: 0.95, spin: 6 }),
      def({ kind: 'spark', mode: 'trail', count: 30, birth: [0, 0.7], life: [0.2, 0.5], size: [0.03, 0.1], speed: [1.8, 4], spread: 1, gravity: -2, colors: [0xffffff, 0x9fe8ff, 0x2050c0], glow: 3.6, opacity: 0.95, spin: 9 }),
      def({ kind: 'smoke', mode: 'trail', count: 18, birth: [0.05, 0.65], life: [0.6, 1], size: [0.5, 1.2], speed: [0.4, 1.2], spread: 0.9, rise: 0.9, colors: ICE_MIST, glow: 1, opacity: 0.24, additive: false, endScale: 2.6 }),
      def({ kind: 'shard', mode: 'burst', count: 48, birth: [0.71, 0.76], life: [0.38, 0.74], size: [0.16, 0.55], speed: [3.5, 8], spread: 0.9, rise: 0.6, gravity: -5, colors: ICE, glow: 2.4, opacity: 0.95, spin: 8 }),
      def({ kind: 'smoke', mode: 'burst', count: 26, birth: [0.73, 0.8], life: [0.7, 1.1], size: [0.7, 1.8], speed: [0.8, 2.4], spread: 1, rise: 0.5, colors: ICE_MIST, glow: 1, opacity: 0.32, additive: false, endScale: 2.8 }),
    ],
    ring: { color: 0x8fe8ff, radius: 2.4, at: 0.74 },
    light: { color: 0x8fe8ff, intensity: 1.4 },
  },
  lightning: {
    layers: [
      def({ kind: 'spark', mode: 'burst', count: 60, birth: [0, 0.04], life: [0.15, 0.45], size: [0.05, 0.18], speed: [4, 10], spread: 1.2, gravity: -5, colors: VOLT, glow: 4, opacity: 1, spin: 12 }),
      def({ kind: 'soft', mode: 'burst', count: 20, birth: [0, 0.05], life: [0.18, 0.42], size: [0.2, 0.6], speed: [1, 4], spread: 1, colors: [0xffffff, 0x9fd0ff, 0x3020a0], glow: 3.4, opacity: 0.7, endScale: 2 }),
      def({ kind: 'smoke', mode: 'burst', count: 12, birth: [0.02, 0.08], life: [0.5, 0.9], size: [0.5, 1.2], speed: [0.5, 1.5], spread: 1, rise: 0.9, colors: [0x303040, 0x181828, 0x080810], glow: 1, opacity: 0.25, additive: false, endScale: 2.6 }),
    ],
    ribbon: 'arc',
    ring: { color: 0x9fd0ff, radius: 2.2, at: 0.02 },
    light: { color: 0xbfe0ff, intensity: 4 },
  },
  thunder: {
    layers: [
      def({ kind: 'spark', mode: 'burst', count: 80, birth: [0, 0.05], life: [0.2, 0.6], size: [0.06, 0.22], speed: [5, 12], spread: 1.3, gravity: -6, colors: VOLT, glow: 4.2, opacity: 1, spin: 14 }),
      def({ kind: 'shard', mode: 'burst', count: 26, birth: [0.01, 0.07], life: [0.4, 0.8], size: [0.1, 0.3], speed: [3, 8], spread: 1, rise: 1, gravity: -9, colors: [0x9fa8b8, 0x505868, 0x181820], glow: 1.2, opacity: 0.8, spin: 10 }),
      def({ kind: 'smoke', mode: 'burst', count: 20, birth: [0.02, 0.1], life: [0.7, 1.2], size: [0.7, 1.8], speed: [0.8, 2.2], spread: 1, rise: 1.4, colors: [0x343440, 0x1a1a26, 0x07070c], glow: 1, opacity: 0.32, additive: false, endScale: 2.8 }),
    ],
    ribbon: 'strike',
    ring: { color: 0xbfe0ff, radius: 3.2, at: 0.04 },
    light: { color: 0xd8e8ff, intensity: 5 },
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
    layers: [
      def({ kind: 'soft', mode: 'head', count: 1, birth: [0, 0.95], life: [9, 9], size: [0.75, 0.75], speed: [0, 0], spread: 0, colors: [0x1a0030, 0x2a0840, 0x000000], glow: 1, opacity: 0.98, additive: false, endScale: 1, radius: 1 }),
      def({ kind: 'soft', mode: 'head', count: 1, birth: [0, 0.95], life: [9, 9], size: [1.05, 1.05], speed: [0, 0], spread: 0, colors: VOID, glow: 1, opacity: 0.16, additive: false, endScale: 1.4, radius: 1 }),
      def({ kind: 'spark', mode: 'implode', count: 60, birth: [0, 0.55], life: [0.45, 0.85], size: [0.04, 0.14], speed: [2.5, 5], spread: 0.5, colors: VOID, glow: 2.6, opacity: 0.85, spin: 9, radius: 2 }),
      def({ kind: 'smoke', mode: 'implode', count: 36, birth: [0, 0.6], life: [0.7, 1.15], size: [0.6, 1.5], speed: [1, 2.6], spread: 0.7, colors: VOID, glow: 1, opacity: 0.48, additive: false, endScale: 1.5, radius: 2.2 }),
    ],
    ring: { color: 0x8a40d0, radius: 2.2, at: 0.02 },
    light: { color: 0x8a40d0, intensity: 1.3 },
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
    layers: [
      def({ kind: 'soft', mode: 'head', count: 1, birth: [0, 0.7], life: [9, 9], size: [0.34, 0.34], speed: [0, 0], spread: 0, colors: [0xffffff, 0xffe080, 0xffc040], glow: 3.2, opacity: 0.7, endScale: 1 }),
      def({ kind: 'spark', mode: 'rise', count: 92, birth: [0, 0.6], life: [0.5, 1], size: [0.04, 0.15], speed: [1.1, 2.8], spread: 0.6, rise: 2.4, colors: HOLY, glow: 3.8, opacity: 0.95, spin: 7, radius: 0.7 }),
      def({ kind: 'soft', mode: 'rise', count: 36, birth: [0, 0.65], life: [0.55, 0.95], size: [0.16, 0.5], speed: [0.5, 1.3], spread: 0.45, rise: 1.9, colors: HOLY, glow: 2.4, opacity: 0.34, endScale: 2.2, radius: 0.5 }),
      def({ kind: 'spark', mode: 'burst', count: 40, birth: [0.01, 0.09], life: [0.4, 0.75], size: [0.03, 0.12], speed: [2, 5], spread: 0.7, rise: 1.8, colors: HOLY, glow: 3.6, opacity: 0.9, spin: 8 }),
      def({ kind: 'shard', mode: 'burst', count: 30, birth: [0, 0.08], life: [0.45, 0.8], size: [0.1, 0.3], speed: [2.5, 6], spread: 0.8, rise: 2.2, colors: [0xfff0b0, 0xffc040, 0xa05000], glow: 2.8, opacity: 0.88, spin: 9 }),
    ],
    ring: { color: 0xffd060, radius: 2.4, at: 0.02 },
    light: { color: 0xffd060, intensity: 2 },
  },
  shadow: {
    layers: [
      def({ kind: 'soft', mode: 'head', count: 1, birth: [0, 0.9], life: [9, 9], size: [0.7, 0.7], speed: [0, 0], spread: 0, colors: [0x000000, 0x140020, 0x000000], glow: 1, opacity: 0.98, additive: false, endScale: 1 }),
      def({ kind: 'soft', mode: 'head', count: 1, birth: [0, 0.9], life: [9, 9], size: [1.1, 1.1], speed: [0, 0], spread: 0, colors: SHADOW, glow: 1, opacity: 0.18, additive: false, endScale: 1.4, radius: 1 }),
      def({ kind: 'smoke', mode: 'implode', count: 56, birth: [0, 0.6], life: [0.6, 1.1], size: [0.6, 1.6], speed: [1.2, 2.8], spread: 0.9, colors: SHADOW, glow: 1, opacity: 0.55, additive: false, endScale: 1.4, radius: 2.3, spin: 2 }),
      def({ kind: 'spark', mode: 'implode', count: 58, birth: [0, 0.6], life: [0.4, 0.85], size: [0.04, 0.14], speed: [2.5, 5], spread: 0.7, colors: [0xa080d0, 0x402060, 0x000000], glow: 2.4, opacity: 0.85, spin: 10, radius: 2 }),
      def({ kind: 'shard', mode: 'burst', count: 28, birth: [0.02, 0.1], life: [0.45, 0.9], size: [0.1, 0.3], speed: [2, 5], spread: 0.9, gravity: -5, colors: SHADOW, glow: 1.4, opacity: 0.8, spin: 8 }),
    ],
    ring: { color: 0x6a30a0, radius: 2.4, at: 0.02 },
    light: { color: 0x6a30a0, intensity: 1.1 },
  },
  arcane: {
    layers: [
      def({ kind: 'soft', mode: 'head', count: 1, birth: [0, 0.7], life: [9, 9], size: [0.3, 0.3], speed: [0, 0], spread: 0, colors: [0xffffff, 0x8060ff, 0x3010a0], glow: 3, opacity: 0.65, endScale: 1 }),
      def({ kind: 'rune', mode: 'orbit', count: 30, birth: [0, 0.3], life: [0.65, 1], size: [0.12, 0.28], speed: [0, 0], spread: 0, rise: 0.55, colors: ARCANE, glow: 3, opacity: 0.95, spin: 5, radius: 1.6 }),
      def({ kind: 'spark', mode: 'orbit', count: 90, birth: [0, 0.45], life: [0.5, 0.95], size: [0.04, 0.15], speed: [0, 0], spread: 0, rise: 1, colors: [0xffffff, 0x6050ff, 0xa020d0], glow: 3.8, opacity: 0.95, spin: 7, radius: 2.1 }),
      def({ kind: 'soft', mode: 'orbit', count: 30, birth: [0, 0.4], life: [0.55, 0.95], size: [0.16, 0.45], speed: [0, 0], spread: 0, rise: 0.75, colors: ARCANE, glow: 2.2, opacity: 0.36, endScale: 2.2, radius: 1.2 }),
      def({ kind: 'spark', mode: 'burst', count: 44, birth: [0.01, 0.09], life: [0.4, 0.8], size: [0.03, 0.12], speed: [2.5, 6], spread: 0.8, rise: 0.8, colors: ARCANE, glow: 3.6, opacity: 0.9, spin: 9 }),
    ],
    ring: { color: 0x6050ff, radius: 2.8, at: 0.02 },
    light: { color: 0x6050ff, intensity: 1.6 },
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
    layers: [
      def({ kind: 'arrow', mode: 'rain', count: 22, birth: [0, 0.55], life: [0.85, 0.85], size: [0.34, 0.5], speed: [3, 5], spread: 2.2, spawnHeight: 5.2, gravity: -12, colors: STEEL, glow: 2, opacity: 0.95, spin: 0, oriented: true }),
      def({ kind: 'arrow', mode: 'rain', count: 12, birth: [0.12, 0.72], life: [0.75, 0.75], size: [0.28, 0.42], speed: [3, 5], spread: 2.6, spawnHeight: 5.2, gravity: -12, colors: BRASS, glow: 1.9, opacity: 0.9, spin: 0, oriented: true }),
      def({ kind: 'spark', mode: 'burst', count: 54, birth: [0.44, 0.95], life: [0.2, 0.45], size: [0.035, 0.1], speed: [3, 7], spread: 1.5, gravity: -9, colors: IMPACT, glow: 3.2, opacity: 0.9, spin: 10 }),
      def({ kind: 'shard', mode: 'burst', count: 30, birth: [0.45, 0.96], life: [0.28, 0.58], size: [0.09, 0.26], speed: [2, 5], spread: 1.3, gravity: -10, colors: STEEL, glow: 1.9, opacity: 0.85, spin: 9 }),
      def({ kind: 'smoke', mode: 'burst', count: 26, birth: [0.46, 0.97], life: [0.7, 1.2], size: [0.6, 1.4], speed: [0.7, 1.8], spread: 1.4, rise: 1, colors: FIRE_SMOKE, glow: 1, opacity: 0.34, additive: false, endScale: 2.6 }),
      def({ kind: 'smoke', mode: 'burst', count: 30, birth: [0.45, 0.97], life: [0.6, 1], size: [0.7, 1.5], speed: [1, 2.4], spread: 2, rise: 0.15, colors: FIRE_SMOKE, glow: 1, opacity: 0.36, additive: false, endScale: 2.8 }),
    ],
    ring: { color: 0xd8b070, radius: 2.8, at: 0.12 },
    light: { color: 0xffc890, intensity: 1.1 },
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
      def({ kind: 'bullet', mode: 'stream', count: 18, birth: [0, 0.12], life: [0.12, 0.24], size: [0.34, 0.55], speed: [28, 36], spread: 0.12, colors: MUZZLE, glow: 3.8, opacity: 0.95, endScale: 1.3, oriented: true }),
      def({ kind: 'soft', mode: 'recoil', count: 14, birth: [0, 0.06], life: [0.07, 0.16], size: [0.3, 0.7], speed: [1.5, 3.5], spread: 0.45, colors: [0xffffff, 0xffd070, 0x603010], glow: 4.4, opacity: 0.95, endScale: 1.9 }),
      def({ kind: 'spark', mode: 'recoil', count: 22, birth: [0, 0.09], life: [0.12, 0.28], size: [0.035, 0.1], speed: [4, 8], spread: 0.6, gravity: -5, colors: MUZZLE, glow: 4, opacity: 0.95, spin: 13 }),
      def({ kind: 'shard', mode: 'recoil', count: 10, birth: [0.03, 0.12], life: [0.35, 0.6], size: [0.06, 0.14], speed: [2.5, 4.5], spread: 0.9, gravity: -12, colors: BRASS, glow: 1.6, opacity: 0.9, spin: 16 }),
      def({ kind: 'smoke', mode: 'recoil', count: 10, birth: [0.04, 0.16], life: [0.4, 0.8], size: [0.3, 0.75], speed: [0.7, 1.6], spread: 0.6, rise: 1.1, colors: FIRE_SMOKE, glow: 1, opacity: 0.3, additive: false, endScale: 2.4 }),
      def({ kind: 'spark', mode: 'burst', count: 40, birth: [0.52, 0.62], life: [0.14, 0.34], size: [0.035, 0.11], speed: [4, 9], spread: 0.75, gravity: -6, colors: IMPACT, glow: 3.8, opacity: 0.95, spin: 13, arrival: true }),
      def({ kind: 'shard', mode: 'burst', count: 18, birth: [0.53, 0.64], life: [0.2, 0.42], size: [0.07, 0.2], speed: [3, 6], spread: 0.75, gravity: -7, colors: [0xffffff, 0xffc890, 0x603010], glow: 2.3, opacity: 0.88, spin: 10, arrival: true }),
      def({ kind: 'smoke', mode: 'burst', count: 12, birth: [0.55, 0.66], life: [0.5, 0.9], size: [0.4, 0.9], speed: [0.6, 1.4], spread: 0.8, rise: 0.8, colors: FIRE_SMOKE, glow: 1, opacity: 0.3, additive: false, endScale: 2.2, arrival: true }),
      def({ kind: 'smoke', mode: 'burst', count: 12, birth: [0.55, 0.66], life: [0.5, 0.9], size: [0.45, 1], speed: [1, 2], spread: 1, rise: 0.15, colors: FIRE_SMOKE, glow: 1, opacity: 0.32, additive: false, endScale: 2.4, arrival: true }),
    ],
    arrivalRing: true,
    ring: { color: 0xffb070, radius: 1, at: 0.55 },
    impactFrom: { color: 0xffd070, radius: 0.7, at: 0.02 },
    light: { color: 0xffc060, intensity: 1.6 },
  },
  burstfire: {
    layers: [
      def({ kind: 'bullet', mode: 'stream', count: 50, birth: [0, 0.68], life: [0.11, 0.23], size: [0.32, 0.52], speed: [27, 36], spread: 0.28, colors: MUZZLE, glow: 3.8, opacity: 0.95, endScale: 1.3, oriented: true }),
      def({ kind: 'soft', mode: 'recoil', count: 10, birth: [0.02, 0.06], life: [0.06, 0.13], size: [0.28, 0.6], speed: [1.5, 3.5], spread: 0.4, colors: [0xffffff, 0xffd070, 0x603010], glow: 4.4, opacity: 0.95, endScale: 1.9 }),
      def({ kind: 'soft', mode: 'recoil', count: 10, birth: [0.24, 0.28], life: [0.06, 0.13], size: [0.28, 0.6], speed: [1.5, 3.5], spread: 0.4, colors: [0xffffff, 0xffd070, 0x603010], glow: 4.4, opacity: 0.95, endScale: 1.9 }),
      def({ kind: 'soft', mode: 'recoil', count: 10, birth: [0.46, 0.5], life: [0.06, 0.13], size: [0.28, 0.6], speed: [1.5, 3.5], spread: 0.4, colors: [0xffffff, 0xffd070, 0x603010], glow: 4.4, opacity: 0.95, endScale: 1.9 }),
      def({ kind: 'spark', mode: 'recoil', count: 52, birth: [0, 0.7], life: [0.12, 0.3], size: [0.035, 0.11], speed: [4, 9], spread: 0.85, gravity: -5, colors: MUZZLE, glow: 4, opacity: 0.95, spin: 14 }),
      def({ kind: 'shard', mode: 'recoil', count: 30, birth: [0.03, 0.72], life: [0.35, 0.65], size: [0.06, 0.15], speed: [2.5, 5], spread: 1.1, gravity: -12, colors: BRASS, glow: 1.6, opacity: 0.9, spin: 16 }),
      def({ kind: 'smoke', mode: 'recoil', count: 22, birth: [0.04, 0.74], life: [0.45, 0.9], size: [0.3, 0.9], speed: [0.8, 2.2], spread: 0.9, rise: 1.3, colors: FIRE_SMOKE, glow: 1, opacity: 0.34, additive: false, endScale: 2.6 }),
      def({ kind: 'spark', mode: 'burst', count: 72, birth: [0.5, 0.84], life: [0.16, 0.42], size: [0.04, 0.13], speed: [5, 11], spread: 1.1, gravity: -6, colors: IMPACT, glow: 4, opacity: 0.95, spin: 14, arrival: true }),
      def({ kind: 'shard', mode: 'burst', count: 34, birth: [0.52, 0.86], life: [0.22, 0.48], size: [0.08, 0.26], speed: [4, 8], spread: 1, gravity: -7, colors: [0xffffff, 0xffc890, 0x603010], glow: 2.4, opacity: 0.88, spin: 12, arrival: true }),
      def({ kind: 'smoke', mode: 'burst', count: 20, birth: [0.54, 0.88], life: [0.5, 1], size: [0.5, 1.1], speed: [0.8, 1.8], spread: 1.1, rise: 1, colors: FIRE_SMOKE, glow: 1, opacity: 0.32, additive: false, endScale: 2.4, arrival: true }),
      def({ kind: 'smoke', mode: 'burst', count: 18, birth: [0.54, 0.88], life: [0.5, 1], size: [0.5, 1], speed: [1, 2.2], spread: 1.2, rise: 0.15, colors: FIRE_SMOKE, glow: 1, opacity: 0.32, additive: false, endScale: 2.4, arrival: true }),
    ],
    arrivalRing: true,
    ring: { color: 0xffb070, radius: 1.5, at: 0.55 },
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
    layers: [
      def({ kind: 'spark', mode: 'chain', count: 24, birth: [0, 0.08], life: [0.12, 0.3], size: [0.05, 0.16], speed: [3, 7], spread: 0.3, gravity: -3, colors: CHAIN, glow: 4.2, opacity: 1, spin: 14 }),
      def({ kind: 'spark', mode: 'chain', count: 24, birth: [0.22, 0.32], life: [0.12, 0.3], size: [0.05, 0.16], speed: [3, 7], spread: 0.3, gravity: -3, colors: CHAIN, glow: 4.2, opacity: 1, spin: 14 }),
      def({ kind: 'spark', mode: 'chain', count: 26, birth: [0.46, 0.56], life: [0.12, 0.3], size: [0.05, 0.16], speed: [3, 7], spread: 0.3, gravity: -3, colors: CHAIN, glow: 4.2, opacity: 1, spin: 14 }),
      def({ kind: 'soft', mode: 'burst', count: 18, birth: [0, 0.6], life: [0.16, 0.38], size: [0.18, 0.5], speed: [1, 4], spread: 0.9, colors: [0xffffff, 0x5fffd8, 0x08306e], glow: 3.4, opacity: 0.6, endScale: 2 }),
      def({ kind: 'spark', mode: 'trail', count: 40, birth: [0, 0.62], life: [0.12, 0.3], size: [0.03, 0.1], speed: [6, 13], spread: 0.8, gravity: -4, colors: [0xffffff, 0x9fffe8, 0x1040a0], glow: 4, opacity: 0.9, spin: 12 }),
      def({ kind: 'smoke', mode: 'burst', count: 12, birth: [0.02, 0.1], life: [0.4, 0.8], size: [0.4, 1], speed: [0.6, 1.6], spread: 0.8, rise: 0.8, colors: [0x304048, 0x182028, 0x080c10], glow: 1, opacity: 0.24, additive: false, endScale: 2.4 }),
    ],
    ribbon: 'arc',
    ring: { color: 0x5fffd8, radius: 2.2, at: 0.58 },
    light: { color: 0x7fffe8, intensity: 3 },
  },
  icespear: {
    layers: [
      def({ kind: 'shard', mode: 'head', count: 1, birth: [0, 0.04], life: [9, 9], size: [0.85, 0.85], speed: [0, 0], spread: 0, colors: ICE, glow: 2.6, opacity: 1, endScale: 1, spin: 0, oriented: true }),
      def({ kind: 'soft', mode: 'head', count: 1, birth: [0, 0.04], life: [9, 9], size: [0.26, 0.26], speed: [0, 0], spread: 0, colors: ICE, glow: 3, opacity: 0.55, endScale: 1 }),
      def({ kind: 'shard', mode: 'trail', count: 16, birth: [0, 0.66], life: [0.3, 0.6], size: [0.16, 0.42], speed: [0.3, 0.9], spread: 0.55, colors: ICE, glow: 2.4, opacity: 0.9, spin: 8 }),
      def({ kind: 'spark', mode: 'trail', count: 30, birth: [0, 0.68], life: [0.18, 0.44], size: [0.03, 0.11], speed: [1.5, 4], spread: 0.9, gravity: -2, colors: [0xffffff, 0x9fe8ff, 0x2050c0], glow: 3.6, opacity: 0.92, spin: 10 }),
      def({ kind: 'shard', mode: 'burst', count: 42, birth: [0.66, 0.72], life: [0.38, 0.8], size: [0.2, 0.6], speed: [4, 9], spread: 0.9, gravity: -8, colors: ICE, glow: 2.5, opacity: 0.95, spin: 10 }),
      def({ kind: 'spark', mode: 'burst', count: 36, birth: [0.67, 0.73], life: [0.2, 0.46], size: [0.04, 0.13], speed: [4, 9], spread: 1, gravity: -6, colors: [0xffffff, 0x9fe8ff, 0x2050c0], glow: 3.8, opacity: 0.95, spin: 12 }),
      def({ kind: 'smoke', mode: 'burst', count: 24, birth: [0.68, 0.76], life: [0.6, 1.1], size: [0.6, 1.6], speed: [0.8, 2.2], spread: 1, rise: 0.5, colors: ICE_MIST, glow: 1, opacity: 0.32, additive: false, endScale: 2.8 }),
    ],
    ring: { color: 0x8fe8ff, radius: 1.8, at: 0.68 },
    light: { color: 0x8fe8ff, intensity: 1.5 },
  },
  hail: {
    layers: [
      def({ kind: 'shard', mode: 'rain', count: 64, birth: [0, 0.6], life: [0.8, 0.8], size: [0.16, 0.34], speed: [3, 5], spread: 2.4, spawnHeight: 6.5, gravity: -16, colors: ICE, glow: 2.5, opacity: 0.95, spin: 6, oriented: true }),
      def({ kind: 'shard', mode: 'rain', count: 36, birth: [0.2, 0.78], life: [0.7, 0.7], size: [0.12, 0.26], speed: [3.5, 5.5], spread: 2.8, spawnHeight: 6.5, gravity: -16, colors: [0xffffff, 0xcdeeff, 0x2050a0], glow: 2.3, opacity: 0.9, spin: 5, oriented: true }),
      def({ kind: 'spark', mode: 'burst', count: 56, birth: [0.4, 0.95], life: [0.12, 0.3], size: [0.03, 0.1], speed: [2, 6], spread: 1.6, gravity: -7, colors: [0xffffff, 0x9fe8ff, 0x2050c0], glow: 3.6, opacity: 0.9, spin: 10 }),
      def({ kind: 'shard', mode: 'burst', count: 34, birth: [0.42, 0.96], life: [0.2, 0.5], size: [0.08, 0.24], speed: [2, 5], spread: 1.5, gravity: -10, colors: ICE, glow: 2.2, opacity: 0.85, spin: 9 }),
      def({ kind: 'smoke', mode: 'burst', count: 26, birth: [0.45, 0.97], life: [0.5, 0.9], size: [0.6, 1.4], speed: [0.6, 1.6], spread: 2, rise: 0.4, colors: ICE_MIST, glow: 1, opacity: 0.3, additive: false, endScale: 2.6 }),
    ],
    ring: { color: 0x9fe8ff, radius: 3, at: 0.06 },
    light: { color: 0x9fe8ff, intensity: 1.2 },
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
    layers: [
      def({ kind: 'shard', mode: 'rise', count: 52, birth: [0, 0.3], life: [0.55, 1], size: [0.14, 0.42], speed: [0.4, 1.2], spread: 1.2, rise: 2.6, colors: VINE, glow: 2, opacity: 0.95, spin: 7, radius: 1.4 }),
      def({ kind: 'rune', mode: 'rise', count: 26, birth: [0.05, 0.4], life: [0.6, 1], size: [0.1, 0.26], speed: [0.3, 0.8], spread: 1, rise: 1.9, colors: [0xd8ffb0, 0x4aa020, 0x123808], glow: 2.4, opacity: 0.8, spin: 3, radius: 1.1 }),
      def({ kind: 'soft', mode: 'rise', count: 24, birth: [0, 0.3], life: [0.6, 1.1], size: [0.2, 0.55], speed: [0.2, 0.7], spread: 1.1, rise: 1.4, colors: VINE, glow: 1.6, opacity: 0.3, additive: false, endScale: 2, radius: 1.3 }),
      def({ kind: 'spark', mode: 'burst', count: 38, birth: [0.04, 0.14], life: [0.3, 0.6], size: [0.03, 0.1], speed: [1.5, 4], spread: 1, rise: 1.5, colors: [0xd8ffb0, 0x60c020, 0x103008], glow: 2.8, opacity: 0.85, spin: 9 }),
      def({ kind: 'smoke', mode: 'burst', count: 20, birth: [0, 0.2], life: [0.6, 1], size: [0.5, 1.2], speed: [0.5, 1.4], spread: 1.2, rise: 0.4, colors: [0x3a5a28, 0x203818, 0x0a1408], glow: 1, opacity: 0.32, additive: false, endScale: 2.4 }),
    ],
    ring: { color: 0x60c020, radius: 2.2, at: 0.02 },
    light: { color: 0x80d040, intensity: 0.9 },
  },
  bleed: {
    layers: [
      def({ kind: 'soft', mode: 'head', count: 1, birth: [0, 0.14], life: [9, 9], size: [0.24, 0.24], speed: [0, 0], spread: 0, colors: BLOOD, glow: 1.8, opacity: 0.7, additive: false, endScale: 1 }),
      def({ kind: 'spark', mode: 'burst', count: 54, birth: [0.02, 0.16], life: [0.3, 0.7], size: [0.05, 0.15], speed: [2, 6], spread: 0.9, gravity: -12, colors: BLOOD, glow: 2.4, opacity: 0.95, spin: 10 }),
      def({ kind: 'soft', mode: 'burst', count: 30, birth: [0.02, 0.2], life: [0.4, 0.9], size: [0.12, 0.36], speed: [1.5, 4], spread: 1, gravity: -9, colors: BLOOD, glow: 1.6, opacity: 0.75, additive: false, endScale: 1.6 }),
      def({ kind: 'shard', mode: 'burst', count: 22, birth: [0.03, 0.18], life: [0.45, 0.9], size: [0.07, 0.2], speed: [2, 5], spread: 0.8, gravity: -14, colors: BLOOD, glow: 1.5, opacity: 0.85, spin: 11 }),
      def({ kind: 'smoke', mode: 'burst', count: 16, birth: [0.06, 0.24], life: [0.5, 1], size: [0.4, 1], speed: [0.5, 1.5], spread: 0.9, rise: 0.3, colors: BLOOD_MIST, glow: 1, opacity: 0.3, additive: false, endScale: 2.2 }),
    ],
    ring: { color: 0xaa1020, radius: 1.4, at: 0.02 },
    light: { color: 0xaa1020, intensity: 0.7 },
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
    layers: [
      def({ kind: 'rune', mode: 'orbit', count: 40, birth: [0, 0.2], life: [0.35, 0.7], size: [0.12, 0.3], speed: [0, 0], spread: 0, rise: 0.15, colors: SONIC, glow: 3, opacity: 0.9, spin: 3, radius: 2.2 }),
      def({ kind: 'spark', mode: 'burst', count: 76, birth: [0, 0.14], life: [0.22, 0.5], size: [0.03, 0.11], speed: [5, 11], spread: 1.5, rise: 0.2, gravity: -1.5, colors: [0xffffff, 0xa8e4ff, 0x2a50a0], glow: 4, opacity: 0.92, spin: 8 }),
      def({ kind: 'soft', mode: 'burst', count: 24, birth: [0, 0.12], life: [0.2, 0.5], size: [0.2, 0.55], speed: [3, 7], spread: 1.3, rise: 0.2, colors: SONIC, glow: 2.6, opacity: 0.4, endScale: 2.6 }),
      def({ kind: 'shard', mode: 'burst', count: 28, birth: [0.02, 0.16], life: [0.3, 0.65], size: [0.08, 0.24], speed: [4, 8], spread: 1.2, gravity: -3, colors: [0xffffff, 0xc0e8ff, 0x2040a0], glow: 2.4, opacity: 0.7, spin: 6 }),
      def({ kind: 'smoke', mode: 'burst', count: 18, birth: [0.04, 0.2], life: [0.5, 0.9], size: [0.6, 1.4], speed: [1, 2.4], spread: 1.4, rise: 0.6, colors: [0x5070a0, 0x283860, 0x0c1020], glow: 1, opacity: 0.24, additive: false, endScale: 2.6 }),
    ],
    ring: { color: 0xa8e4ff, radius: 5, at: 0.02 },
    light: { color: 0xa8e4ff, intensity: 1.4 },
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
    layers: [
      def({ kind: 'soft', mode: 'siphon', count: 36, birth: [0, 0.45], life: [0.8, 1.1], size: [0.12, 0.32], speed: [0, 0], spread: 0.7, colors: DRAIN, glow: 2.6, opacity: 0.45, endScale: 1.6 }),
      def({ kind: 'spark', mode: 'siphon', count: 86, birth: [0, 0.5], life: [0.8, 1.1], size: [0.04, 0.14], speed: [0, 0], spread: 0.9, colors: [0xffffff, 0xc060ff, 0x400080], glow: 3.8, opacity: 0.95, spin: 10 }),
      def({ kind: 'spark', mode: 'implode', count: 52, birth: [0, 0.6], life: [0.4, 0.85], size: [0.03, 0.12], speed: [2, 4.5], spread: 0.6, colors: DRAIN, glow: 3, opacity: 0.9, spin: 11, radius: 1.6 }),
      def({ kind: 'shard', mode: 'implode', count: 28, birth: [0.05, 0.6], life: [0.5, 0.95], size: [0.08, 0.25], speed: [1.5, 3.5], spread: 0.6, colors: [0xc090e0, 0x6020a0, 0x100020], glow: 2, opacity: 0.8, spin: 8, radius: 1.8 }),
      def({ kind: 'smoke', mode: 'burst', count: 24, birth: [0, 0.2], life: [0.6, 1.1], size: [0.5, 1.3], speed: [0.5, 1.6], spread: 1, rise: 0.5, colors: [0x3a1850, 0x1c0830, 0x080010], glow: 1, opacity: 0.38, additive: false, endScale: 2.4 }),
      def({ kind: 'rune', mode: 'riseFrom', count: 20, birth: [0.35, 0.9], life: [0.6, 1], size: [0.1, 0.26], speed: [0.3, 0.9], spread: 0.65, rise: 1.5, colors: DRAIN, glow: 2.8, opacity: 0.85, spin: -4 }),
      def({ kind: 'spark', mode: 'riseFrom', count: 70, birth: [0.3, 0.95], life: [0.5, 0.9], size: [0.04, 0.13], speed: [0.8, 2.2], spread: 0.75, rise: 1.8, colors: [0xffffff, 0xc060ff, 0x400080], glow: 3.2, opacity: 0.95, spin: 7 }),
      def({ kind: 'soft', mode: 'riseFrom', count: 28, birth: [0.3, 0.95], life: [0.6, 1.1], size: [0.15, 0.42], speed: [0.3, 0.9], spread: 0.6, rise: 1.3, colors: DRAIN, glow: 2.2, opacity: 0.32, endScale: 2.2 }),
    ],
    ring: { color: 0x9020d0, radius: 2.2, at: 0.02 },
    impactFrom: { color: 0x9020d0, radius: 1.4, at: 0.45 },
    light: { color: 0x9020d0, intensity: 1.4 },
  },
  hex: {
    layers: [
      def({ kind: 'rune', mode: 'rain', count: 34, birth: [0, 0.6], life: [0.75, 0.75], size: [0.18, 0.4], speed: [3, 5], spread: 1.4, spawnHeight: 5.5, gravity: -10, colors: HEX, glow: 2.8, opacity: 0.9, spin: 4, oriented: true }),
      def({ kind: 'soft', mode: 'head', count: 1, birth: [0, 1], life: [9, 9], size: [0.55, 0.55], speed: [0, 0], spread: 0, colors: [0x180028, 0x2a0840, 0x080010], glow: 1, opacity: 0.8, additive: false, endScale: 1, radius: 0.8 }),
      def({ kind: 'rune', mode: 'orbit', count: 32, birth: [0, 0.35], life: [0.6, 1], size: [0.12, 0.3], speed: [0, 0], spread: 0, rise: 0.4, colors: HEX, glow: 2.8, opacity: 0.88, spin: -4, radius: 1.6 }),
      def({ kind: 'spark', mode: 'implode', count: 46, birth: [0.1, 0.7], life: [0.4, 0.85], size: [0.03, 0.12], speed: [2, 4.5], spread: 0.6, colors: [0xe0b0ff, 0x8a20d0, 0x100020], glow: 3.4, opacity: 0.9, spin: -10, radius: 1.8 }),
      def({ kind: 'smoke', mode: 'implode', count: 30, birth: [0, 0.6], life: [0.7, 1.2], size: [0.5, 1.4], speed: [0.8, 2], spread: 0.7, colors: [0x241038, 0x10041c, 0x000000], glow: 1, opacity: 0.48, additive: false, endScale: 1.5, radius: 1.9, spin: -3 }),
      def({ kind: 'shard', mode: 'burst', count: 24, birth: [0.05, 0.2], life: [0.35, 0.75], size: [0.08, 0.24], speed: [2, 5], spread: 1, gravity: -6, colors: HEX, glow: 1.8, opacity: 0.8, spin: 9 }),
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
  gl_PointSize = clamp(s * uPixelScale / max(0.25, -mv.z), 1.0, 160.0);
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
  // estiramiento en eje de movimiento (billboard): encoger perpendicular
  vec2 p = (gl_PointCoord - 0.5) * vec2(1.0 / max(1.0, vStretch * 0.55), vStretch);
  float ang = vRot + vAge * uSpin;
  float ca = cos(ang), sa = sin(ang);
  vec2 uv = vec2(ca * p.x - sa * p.y, sa * p.x + ca * p.y) + 0.5;
  if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) discard;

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

  float radial = 1.0 - smoothstep(0.18, 0.52, length(p * vec2(1.0, 0.85)));
  // erosión tardía: cuerpo sólido hasta ~erodeStart, luego se deshilacha
  float erodeStart = uErodeStart;
  float erodeT = clamp((t - erodeStart) / max(0.001, 1.0 - erodeStart), 0.0, 1.0);
  float erode = mix(1.0, smoothstep(erodeT * 0.72, erodeT * 0.72 + 0.30, n * 0.75 + radial * 0.35), smoothstep(erodeStart - 0.05, erodeStart + 0.15, t));
  float alpha = tex * radial * erode * uOpacity * uPulse;
  alpha *= smoothstep(0.0, uFadeIn, t) * (1.0 - smoothstep(uFadeOut, 1.0, t));
  if (alpha < 0.006) discard;

  // temperatura: caliente al nacer, enfría con edad (ruido modula)
  float heat = clamp((1.0 - t) * (0.62 + 0.38 * n), 0.0, 1.0);
  vec3 dark = vec3(0.06, 0.025, 0.02);
  vec3 col = heat < 0.22
    ? mix(dark, uColorC, heat / 0.22)
    : (heat < 0.52 ? mix(uColorC, uColorB, (heat - 0.22) / 0.30)
                   : mix(uColorB, uColorA, (heat - 0.52) / 0.48));

  // limitar saturación aditiva (ACES-ish) para no blanquear
  vec3 outCol = col * (uGlow * (0.28 + 0.72 * heat));
  outCol = (outCol * (2.51 * outCol + 0.03)) / (outCol * (2.43 * outCol + 0.59) + 0.14);
  gl_FragColor = vec4(clamp(outCol, 0.0, 1.0), clamp(alpha, 0.0, 1.0));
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
};

type Layer = {
  cfg: LayerCfg;
  particles: Particle[];
  geometry: THREE.BufferGeometry;
  material: THREE.ShaderMaterial;
  points: THREE.Points;
  positions: Float32Array;
  ages: Float32Array;
  sizes: Float32Array;
  seeds: Float32Array;
  rots: Float32Array;
  stretches: Float32Array;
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
): Layer {
  const particles: Particle[] = [];
  const flow = basis(to[0] - from[0], 0, to[2] - from[2]);
  for (let i = 0; i < cfg.count; i++) {
    const rnd = seededRandom((seed ^ Math.imul(i + 1, 2654435761)) >>> 0);
    const birth = cfg.arrival
      ? Math.min(0.94, Math.max(0.04, arrivalT + (rnd() - 0.5) * 0.05))
      : cfg.birth[0] + (cfg.birth[1] - cfg.birth[0]) * rnd();
    const pose = vfxEmitterPose(type, birth, from, to, offsetY);
    const jitterA = (rnd() - 0.5) * cfg.spread;
    let ox: number, oy: number, oz: number;
    let dirX: number, dirY: number, dirZ: number;

    if (cfg.mode === 'trail' || cfg.mode === 'head') {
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
      oy = anchor[1] + offsetY;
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
      oy = to[1] + offsetY + 0.35 + (rnd() - 0.5) * 0.7;
      dirX = from[0] - to[0]; dirY = 0.25; dirZ = from[2] - to[2];
    } else if (cfg.mode === 'chain') {
      const node = (i % 4) / 3;
      ox = from[0] + (to[0] - from[0]) * node;
      oz = from[2] + (to[2] - from[2]) * node;
      oy = from[1] + offsetY + (to[1] - from[1]) * node + 0.3 + (rnd() - 0.5) * 0.5;
      dirX = to[0] - from[0]; dirY = 0; dirZ = to[2] - from[2];
    } else if (cfg.mode === 'implode') {
      const theta = rnd() * Math.PI * 2;
      const phi = Math.acos(2 * rnd() - 1);
      const ux = Math.sin(phi) * Math.cos(theta);
      const uy = Math.cos(phi) * 0.5;
      const uz = Math.sin(phi) * Math.sin(theta);
      ox = to[0] + ux * cfg.radius;
      oy = to[1] + offsetY + uy * cfg.radius;
      oz = to[2] + uz * cfg.radius;
      dirX = -ux; dirY = -uy; dirZ = -uz;
    } else if (cfg.mode === 'orbit') {
      ox = to[0]; oy = to[1] + offsetY; oz = to[2];
      dirX = 0; dirY = 1; dirZ = 0;
    } else {
      const theta = rnd() * Math.PI * 2;
      const phi = Math.acos(2 * rnd() - 1);
      ox = cfg.mode === 'recoil' ? from[0] : to[0];
      oy = (cfg.mode === 'recoil' ? from[1] : to[1]) + offsetY;
      oz = cfg.mode === 'recoil' ? from[2] : to[2];
      dirX = Math.sin(phi) * Math.cos(theta);
      dirY = Math.cos(phi) * 0.75 + 0.25;
      dirZ = Math.sin(phi) * Math.sin(theta);
    }
    const b = basis(dirX, dirY, dirZ);
    const biased = Math.pow(rnd(), 2.4); // muchas chicas, pocas grandes
    // 15% grandes/blandas para cuerpo interior
    const big = rnd() < 0.15 ? (1.35 + rnd() * 0.55) : 1.0;
    const size = (cfg.size[0] + (cfg.size[1] - cfg.size[0]) * (0.4 + biased * 1.6)) * big;
    const speed = (cfg.speed[0] + (cfg.speed[1] - cfg.speed[0]) * rnd()) * (0.75 + rnd() * 0.5);
    const ft = type === 'flamethrower';
    const stretchMax = cfg.mode === 'stream' ? (ft ? FLAMETHROWER_VFX_CONFIG.estiramiento[1] : 1.6) : 1.0;
    const stretchMin = ft ? FLAMETHROWER_VFX_CONFIG.estiramiento[0] : 1.0;
    const stretch = cfg.mode === 'stream' ? (stretchMin + Math.min(stretchMax - stretchMin, (speed / Math.max(1, cfg.speed[1])) * 0.55) + rnd() * 0.1) : 1;
    const lifeMul = (cfg.mode === 'stream' && ft) ? FLAMETHROWER_VFX_CONFIG.vidaMul : (cfg.mode === 'stream' ? 1.15 : 1.0);
    particles.push({
      birth: birth * durationSec,
      life: (cfg.life[0] + (cfg.life[1] - cfg.life[0]) * rnd()) * lifeMul,
      size,
      speed,
      seed: rnd(),
      ox, oy, oz,
      dx: b[0], dy: b[1], dz: b[2],
      rx: b[3], ry: b[4], rz: b[5],
      ux: b[6], uy: b[7], uz: b[8],
      stretch,
    });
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
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('aAge', new THREE.BufferAttribute(ages, 1));
  geometry.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
  geometry.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 1));
  geometry.setAttribute('aRot', new THREE.BufferAttribute(rots, 1));
  geometry.setAttribute('aStretch', new THREE.BufferAttribute(stretches, 1));
  const material = new THREE.ShaderMaterial({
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
      uErodeStart: { value: 0.4 },
      uPulse: { value: 1.0 },
    },
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: cfg.additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    toneMapped: false,
  });
  const points = new THREE.Points(geometry, material);
  points.frustumCulled = false;
  return { cfg, particles, geometry, material, points, positions, ages, sizes, seeds, rots, stretches };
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

function buildRibbon(strand: number): Ribbon {
  const size = (RIBBON_NODES + 1) * 2 * 3;
  const positions = new Float32Array(size);
  const glowPositions = new Float32Array(size);
  const indices: number[] = [];
  for (let i = 0; i < RIBBON_NODES; i++) {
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

export function VfxBurst({ effect, offsetY = 0, sizeScale = 1 }: { effect: VfxEffect; offsetY?: number; sizeScale?: number }) {
  const startedRef = useRef<number | null>(effect.startedAt ?? null);
  const soundPlayedRef = useRef(false);
  const camera = useThree((s) => s.camera);
  const size = useThree((s) => s.size);
  const look = LOOKS[effect.type];
  const durationSec = effect.duration / 1000;

  const engine = useMemo(() => {
    const seed = effect.id >>> 0;
    const bullet = look.layers.find((cfg) => cfg.kind === 'bullet');
    const bulletSpeed = bullet ? (bullet.speed[0] + bullet.speed[1]) / 2 : 0;
    const streamDist = Math.hypot(effect.to[0] - effect.from[0], effect.to[2] - effect.from[2]);
    const arrivalT = bulletSpeed ? Math.min(0.92, streamDist / (bulletSpeed * durationSec)) : 1;
    const layers = look.layers.map((cfg, i) =>
      buildLayer(cfg, (seed ^ Math.imul(i + 1, 40503)) >>> 0, durationSec, effect.type, effect.from, effect.to, offsetY, arrivalT),
    );
    const ribbons = look.ribbon
      ? [buildRibbon(0), buildRibbon(1), buildRibbon(2), buildRibbon(3), buildRibbon(4)]
      : [];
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
      ring.position.set(effect.to[0], offsetY + 0.04, effect.to[2]);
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
      impactFrom.position.set(effect.from[0], offsetY + 0.05, effect.from[2]);
      impactFrom.frustumCulled = false;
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
    return { layers, ribbons, ring, impactFrom, rock, light, arrivalT };
  }, [effect.id, effect.type, effect.from, effect.to, durationSec, look, offsetY]);

  useEffect(
    () => () => {
      for (const layer of engine.layers) {
        layer.geometry.dispose();
        layer.material.dispose();
      }
      for (const ribbon of engine.ribbons) {
        ribbon.geometry.dispose();
        ribbon.glowGeometry.dispose();
        ribbon.core.dispose();
        ribbon.glow.dispose();
      }
      engine.ring?.geometry.dispose();
      (engine.ring?.material as THREE.Material | undefined)?.dispose();
      engine.impactFrom?.geometry.dispose();
      (engine.impactFrom?.material as THREE.Material | undefined)?.dispose();
      engine.rock?.geometry.dispose();
      (engine.rock?.material as THREE.Material | undefined)?.dispose();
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
      const { cfg, particles, positions, ages, sizes, rots } = layer;
      for (let i = 0; i < particles.length; i++) {
        const p = particles[i];
        const ageSec = tSec - p.birth;
        if (ageSec < 0 || ageSec > p.life) {
          ages[i] = -1;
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
        } else if (cfg.mode === 'burst' || cfg.mode === 'recoil') {
          x = p.ox + p.dx * travel + p.rx * wob + p.ux * wob2;
          y = p.oy + p.dy * travel + p.ry * wob + p.uy * wob2;
          z = p.oz + p.dz * travel + p.rz * wob + p.uz * wob2;
        } else if (cfg.mode === 'siphon') {
          const u = Math.max(0, Math.min(1, a));
          const fan = 1 - u;
          x = effect.to[0] + (effect.from[0] - effect.to[0]) * u + (p.ox - effect.to[0]) * fan + p.rx * wob + p.ux * wob2;
          z = effect.to[2] + (effect.from[2] - effect.to[2]) * u + (p.oz - effect.to[2]) * fan + p.rz * wob + p.uz * wob2;
          y = effect.to[1] + offsetY + 0.35 + Math.sin(u * Math.PI) * 0.35 +
            (p.oy - effect.to[1] - offsetY - 0.35) * fan + p.ry * wob + p.uy * wob2;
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
          y = effect.to[1] + offsetY + (p.oy - effect.to[1] - offsetY) * k;
        } else {
          const ang = p.seed * Math.PI * 2 + ageSec * cfg.spin;
          x = effect.to[0] + Math.cos(ang) * cfg.radius;
          z = effect.to[2] + Math.sin(ang) * cfg.radius;
          y = effect.to[1] + offsetY + cfg.rise * ageSec + Math.sin(ageSec * 4 + p.seed * 9) * 0.1;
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
        positions[i * 3] = x;
        positions[i * 3 + 1] = y;
        positions[i * 3 + 2] = z;
        ages[i] = a;
        sizes[i] = p.size;
      }
      layer.geometry.attributes.position.needsUpdate = true;
      layer.geometry.attributes.aAge.needsUpdate = true;
      layer.geometry.attributes.aSize.needsUpdate = true;
      layer.geometry.attributes.aRot.needsUpdate = true;
      layer.material.uniforms.uPixelScale.value = pixelScale * sizeScale;
      if (effect.type === 'flamethrower') {
        const pulse = 1 + Math.sin(tSec * (FLAMETHROWER_VFX_CONFIG.pulso.hz * Math.PI * 2)) * FLAMETHROWER_VFX_CONFIG.pulso.amp;
        if (layer.material.uniforms.uPulse) layer.material.uniforms.uPulse.value = pulse;
        if (layer.material.uniforms.uErodeStart) layer.material.uniforms.uErodeStart.value = FLAMETHROWER_VFX_CONFIG.erosionInicio;
      }
    }

    if (engine.ribbons.length) {
      const strike = look.ribbon === 'strike';
      const start: [number, number, number] = strike
        ? [effect.to[0], effect.to[1] + offsetY + 4.5, effect.to[2]]
        : [effect.from[0], effect.from[1] + offsetY + 0.35, effect.from[2]];
      const end: [number, number, number] = [effect.to[0], effect.to[1] + offsetY + 0.1, effect.to[2]];
      const dx = end[0] - start[0], dz = end[2] - start[2];
      const len = Math.hypot(dx, dz) || 1;
      const sx = -dz / len, sz = dx / len;
      const tick = Math.floor(t * 26);
      const env = t < 0.05 ? t / 0.05 : t < 0.28 ? 1 : Math.max(0, 1 - (t - 0.28) / 0.16);
      for (const ribbon of engine.ribbons) {
        const main = ribbon.strand < 3;
        const rnd = seededRandom((effect.id ^ Math.imul(tick + 1, 2246822519) ^ Math.imul(ribbon.strand + 1, 3266489917)) >>> 0);
        const fromT = main ? 0 : 0.25 + rnd() * 0.4;
        const toT = main ? 1 : Math.min(1, fromT + 0.18 + rnd() * 0.2);
        const branch = (rnd() - 0.5) * 1.6;
        const phase = rnd() * 12;
        const width = (main ? 0.16 : 0.07) * (strike ? 1.25 : 1);
        for (let i = 0; i <= RIBBON_NODES; i++) {
          const s = fromT + (toT - fromT) * (i / RIBBON_NODES);
          const envNode = Math.sin(Math.PI * (i / RIBBON_NODES));
          const kink = Math.sin(s * 41 + phase + tick * 2.1) * 0.16 + Math.sin(s * 97 + phase) * 0.07;
          const bx = start[0] + dx * s + sx * (kink + branch * s);
          const bz = start[2] + dz * s + sz * (kink + branch * s);
          const by = start[1] + (end[1] - start[1]) * s + Math.sin(s * Math.PI) * (strike ? 0 : 0.25);
          const tx = dx, ty = end[1] - start[1], tz = dz;
          const vx = camera.position.x - bx, vy = camera.position.y - by, vz = camera.position.z - bz;
          let px = ty * vz - tz * vy, py = tz * vx - tx * vz, pz = tx * vy - ty * vx;
          const pl = Math.hypot(px, py, pz) || 1;
          px /= pl; py /= pl; pz /= pl;
          const taper = 0.2 + 0.8 * envNode;
          const w = width * taper;
          const gw = w * 3.4;
          const o = i * 6;
          ribbon.positions[o] = bx - px * w;
          ribbon.positions[o + 1] = by - py * w;
          ribbon.positions[o + 2] = bz - pz * w;
          ribbon.positions[o + 3] = bx + px * w;
          ribbon.positions[o + 4] = by + py * w;
          ribbon.positions[o + 5] = bz + pz * w;
          ribbon.glowPositions[o] = bx - px * gw;
          ribbon.glowPositions[o + 1] = by - py * gw;
          ribbon.glowPositions[o + 2] = bz - pz * gw;
          ribbon.glowPositions[o + 3] = bx + px * gw;
          ribbon.glowPositions[o + 4] = by + py * gw;
          ribbon.glowPositions[o + 5] = bz + pz * gw;
        }
        ribbon.geometry.attributes.position.needsUpdate = true;
        ribbon.glowGeometry.attributes.position.needsUpdate = true;
        const flicker = 0.72 + 0.28 * Math.abs(Math.sin(tick * 2.7 + ribbon.strand));
        ribbon.core.opacity = env * flicker * (main ? 1 : 0.7);
        ribbon.glow.opacity = env * flicker * (main ? 0.34 : 0.2);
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
      } else {
        engine.light.position.set(pose.position[0] + j, pose.position[1] + 0.45, pose.position[2] + j * 0.6);
      }
    }

  });

  return (
    <>
      {engine.layers.map((layer, i) => <primitive key={i} object={layer.points} />)}
      {engine.ribbons.map((ribbon, i) => (
        <group key={i}>
          <primitive object={ribbon.glowMesh} />
          <primitive object={ribbon.coreMesh} />
        </group>
      ))}
      {engine.ring && <primitive object={engine.ring} />}
      {engine.impactFrom && <primitive object={engine.impactFrom} />}
      {engine.rock && <primitive object={engine.rock} />}
      {engine.light && <primitive object={engine.light} />}
    </>
  );
}
