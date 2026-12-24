/**
 * Altura medida del modelo 3D de cada token (bbox del GLTF, en unidades de
 * modelo antes de tokenScale), por sceneCharId. La escribe TokenModel cuando
 * termina de medir y la leen los VFX para anclar el origen del efecto a la
 * mitad real del modelo en vez de una altura fija pensada para orbes 2D.
 */
export const tokenModelHeights = new Map<string, number>();
