import * as THREE from 'three';

export const TOKEN_SPRITE_CENTER_Y = 0.5;

/**
 * Altura medida del modelo 3D de cada token (bbox del GLTF, en unidades de
 * modelo antes de tokenScale), por sceneCharId. La escribe TokenModel cuando
 * termina de medir y la leen los VFX para anclar el origen del efecto a la
 * mitad real del modelo en vez de una altura fija pensada para orbes 2D.
 */
export const tokenModelHeights = new Map<string, number>();

export interface VisualTokenBounds {
  /** Centro geométrico real del cuerpo en espacio mundo. */
  worldCenter: THREE.Vector3;
  /** Dimensiones reales del cuerpo en espacio mundo. */
  worldSize: THREE.Vector3;
  /** Radio horizontal = max(size.x, size.z) / 2. */
  radiusXZ: number;
  /** Alto real del cuerpo. */
  height: number;
  /** true si el token es orbe/ficha circular flotante (proporciones ~1:1). */
  isSpherical: boolean;
}

const _box = new THREE.Box3();

/**
 * Bounds visuales reales del token, calculados desde los meshes del cuerpo
 * (modelo GLTF o disco del retrato). Ignora VFX (`userData.isVfx`), textos,
 * discos de sombra y proxies de hit. Devuelve null si no hay cuerpo medible.
 */
export function getVisualTokenBounds(root: THREE.Object3D): VisualTokenBounds | null {
  root.updateWorldMatrix(true, true);
  const boxes: THREE.Box3[] = [];
  // radio horizontal real por mesh (bounding sphere × escala) — rescata el
  // disco billboard, cuyo Box3 mundo depende del ángulo de cámara.
  const sphereRadii: number[] = [];

  const walk = (obj: THREE.Object3D) => {
    if (obj.userData?.isVfx) return; // poda: VFX, textos, proxies, sombras
    const mesh = obj as THREE.Mesh;
    if (mesh.isMesh && mesh.visible !== false && mesh.geometry) {
      const geoType = (mesh.geometry as { type?: string }).type;
      if (geoType !== 'RingGeometry') {
        _box.setFromObject(mesh);
        if (!_box.isEmpty()) {
          const size = _box.getSize(new THREE.Vector3());
          // plano horizontal pegado al suelo (sombra/disco base): sin volumen
          const flatGround = size.y < 0.05 && Math.max(size.x, size.z) > 0.2;
          if (!flatGround) {
            boxes.push(_box.clone());
            mesh.geometry.computeBoundingSphere();
            const bs = mesh.geometry.boundingSphere;
            if (bs) {
              // escala mundial aprox: la mayor de las 3 columnas de la matriz
              const e = mesh.matrixWorld.elements;
              const sc = Math.max(
                Math.hypot(e[0], e[1], e[2]),
                Math.hypot(e[4], e[5], e[6]),
                Math.hypot(e[8], e[9], e[10]),
              );
              sphereRadii.push(bs.radius * sc);
            }
          }
        }
      }
    }
    for (const child of obj.children) walk(child);
  };
  walk(root);
  if (boxes.length === 0) return null;

  const union = new THREE.Box3();
  for (const b of boxes) union.union(b);
  const worldCenter = union.getCenter(new THREE.Vector3());
  const worldSize = union.getSize(new THREE.Vector3());
  const maxXZ = Math.max(worldSize.x, worldSize.z);
  const isSpherical = worldSize.y <= maxXZ * 1.8;
  let radiusXZ = maxXZ * 0.5;
  if (isSpherical && sphereRadii.length > 0) {
    // billboard/disco: el Box3 mundo subestima el radio según la vista → el
    // bounding sphere de la geometría reporta el radio real (0.4·scale) siempre
    radiusXZ = Math.max(radiusXZ, Math.max(...sphereRadii));
  }
  return { worldCenter, worldSize, radiusXZ, height: worldSize.y, isSpherical };
}
