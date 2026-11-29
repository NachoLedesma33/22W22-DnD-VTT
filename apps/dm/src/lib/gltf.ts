import type { GLTFLoader } from 'three-stdlib';

/** Suppress warnings for legacy GLTF extensions we don't need to render. */
export function extendGltfLoader(loader: GLTFLoader): void {
  loader.register((parser: unknown) => ({
    name: 'KHR_materials_pbrSpecularGlossiness',
    parser,
  }));
}
