import type { SceneItem } from '@core/domain/types';

/**
 * Geometría de los assets de imagen (`metadata.type === 'image'`).
 *
 * El plano se dibuja con ancho `item.scale * scaleX` y alto
 * `item.scale * scaleY / aspect` (aspect = ancho/alto de la imagen; si falta
 * se asume 1 = cuadrado). `item.y` del SceneItem es la coordenada Z mundo.
 */

export function imageMeta(item: SceneItem) {
  return item.metadata.type === 'image' ? item.metadata : null;
}

/** true si el item es una superficie caminable (mode 'map'). */
export function isMapSurface(item: SceneItem): boolean {
  const m = imageMeta(item);
  return !!m && (m.mode ?? 'asset') === 'map';
}

/** Dimensiones mundo del plano de la imagen (sin rotación). */
export function imageWorldSize(item: SceneItem): { w: number; h: number } {
  const m = imageMeta(item);
  const aspect = m?.aspect && m.aspect > 0 ? m.aspect : 1;
  const sx = m?.scaleX ?? 1;
  const sy = m?.scaleY ?? 1;
  return {
    w: Math.max(0.01, item.scale * sx),
    h: Math.max(0.01, (item.scale * sy) / aspect),
  };
}

/**
 * Altura de la superficie caminable bajo el punto (x, z) mundo.
 * Devuelve la máxima `surfaceHeight` de los items en mode 'map' que contienen
 * el punto (rotación Y incluida). Sin superficies → 0.
 */
export function surfaceHeightAt(
  x: number,
  z: number,
  items: SceneItem[],
  excludeId?: string,
): number {
  let best = 0;
  for (const item of items) {
    if (item.id === excludeId || !isMapSurface(item)) continue;
    const { w, h } = imageWorldSize(item);
    const dx = x - item.x;
    const dz = z - item.y; // item.y = Z mundo
    const rad = (item.rotation * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    // mundo → local (inversa del yaw del grupo)
    const lx = dx * cos - dz * sin;
    const lz = dx * sin + dz * cos;
    if (Math.abs(lx) <= w / 2 && Math.abs(lz) <= h / 2) {
      const hgt = imageMeta(item)?.surfaceHeight ?? 0;
      if (hgt > best) best = hgt;
    }
  }
  return best;
}
