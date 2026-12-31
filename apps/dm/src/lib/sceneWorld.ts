/**
 * Tamaño del mundo de una escena, en unidades de grilla.
 *
 * `mapH` y `mapW` son **semi**-dimensiones: el mundo va de `-mapW/2` a
 * `+mapW/2`, y por eso la normalización `x / mapW + 0.5` da 0 y 1 en los
 * bordes. La escena es un cuadrado de `2 * WORLD_HALF_SPAN` celdas de lado con
 * `map_scale = 1`. Con una imagen rectangular el alto se mantiene y el ancho
 * se deriva del aspecto de la imagen.
 */

/** Media-ancho del mundo en unidades de grilla, con `map_scale = 1`. */
export const WORLD_HALF_SPAN = 10;
export const MAX_2D_MAP_SCALE = 300;
export const MAX_3D_MAP_SCALE = 1000;

/**
 * Factor de render del tamaño de token. `token_scale` se guarda en unidades
 * " viejas" (1 = orbe de radio 0.4); al dibujar se multiplica por esta base
 * para que el tamaño original se vea como el antiguo x10 y haya margen de
 * agrandado por encima. Se aplica una sola vez en SceneRenderer.
 */
export const TOKEN_SCALE_BASE = 10;

export function sceneMapScaleMax(backgroundPath: string | null | undefined): number {
  return /\.(glb|gltf)$/i.test(backgroundPath ?? '') ? MAX_3D_MAP_SCALE : MAX_2D_MAP_SCALE;
}

/**
 * Tope del slider "Tamaño del recurso" (assets sueltos, no el mapa base).
 * Los assets pueden agrandarse el doble que el mapa: se usan como escenografía
 * gigante (columnas, árboles, edificios) alrededor de la zona de juego.
 */
export function sceneAssetScaleMax(backgroundPath: string | null | undefined): number {
  return sceneMapScaleMax(backgroundPath) * 2;
}

/** `map_scale` ausente se trata como escala 1. Alto del mundo en unidades de grilla. */
export function sceneWorldHeight(mapScale: number | null | undefined): number {
  return WORLD_HALF_SPAN * (mapScale ?? 1);
}

/** El alto del mundo y el ancho derivado del aspecto de la imagen. */
export function sceneWorldSize(
  mapScale: number | null | undefined,
  aspect: number,
): { mapH: number; mapW: number } {
  const mapH = sceneWorldHeight(mapScale);
  return { mapH, mapW: mapH * aspect };
}

/**
 * El tamano de celda de una grilla detectada, en unidades del mundo.
 *
 * La grilla se detecta en pixeles de la imagen; el mundo mide
 * `sceneWorldHeight(mapScale)` unidades de alto, asi que la conversion es
 * lineal con la altura de la imagen. Como el mundo conserva el aspecto de la
 * imagen, el ancho da la misma escala.
 */
export function gridCellUnits(
  cellPx: number,
  imageHeightPx: number,
  mapScale: number | null | undefined,
): number {
  if (cellPx <= 0 || imageHeightPx <= 0) return 0;
  return (cellPx * sceneWorldHeight(mapScale)) / imageHeightPx;
}
