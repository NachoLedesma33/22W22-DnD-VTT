import type { GLTFLoader, GLTFLoaderPlugin } from 'three-stdlib';

/** Suppress warnings for legacy GLTF extensions we don't need to render. */
export function extendGltfLoader(loader: GLTFLoader): void {
  loader.register(
    (parser) =>
      ({
        name: 'KHR_materials_pbrSpecularGlossiness',
        parser,
      }) as unknown as GLTFLoaderPlugin,
  );
}
