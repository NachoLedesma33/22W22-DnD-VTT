import * as THREE from 'three';

export function prepareRoomBackground(source: THREE.Object3D, skybox = false) {
  const cloned = source.clone(true);
  const box = new THREE.Box3().setFromObject(cloned);
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  cloned.position.sub(center);
  cloned.traverse((child) => {
    const mesh = child as THREE.Mesh;
    if (mesh.isMesh) {
      if (skybox) {
        const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        const insideMaterials = materials.map((material) => {
          const insideMaterial = material.clone();
          insideMaterial.side = THREE.DoubleSide;
          return insideMaterial;
        });
        mesh.material = Array.isArray(mesh.material) ? insideMaterials : insideMaterials[0];
      }
      mesh.castShadow = false;
      mesh.receiveShadow = true;
      mesh.raycast = () => {};
    }
  });
  return { cloned, size };
}
