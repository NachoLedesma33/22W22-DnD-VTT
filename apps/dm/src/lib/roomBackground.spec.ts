import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { prepareRoomBackground } from './roomBackground';

describe('prepareRoomBackground', () => {
  it('renders skybox spheres from the inside without mutating the cached source material', () => {
    const sourceMaterial = new THREE.MeshBasicMaterial({ side: THREE.FrontSide });
    const source = new THREE.Mesh(new THREE.SphereGeometry(1), sourceMaterial);

    const { cloned } = prepareRoomBackground(source, true);
    const clonedMesh = cloned as THREE.Mesh;

    expect(clonedMesh.material).not.toBe(sourceMaterial);
    expect(clonedMesh.material).toMatchObject({ side: THREE.DoubleSide });
    expect(sourceMaterial.side).toBe(THREE.FrontSide);
  });

  it('centers a skybox around the map origin', () => {
    const source = new THREE.Mesh(new THREE.BoxGeometry(2, 4, 6), new THREE.MeshBasicMaterial());
    source.position.set(3, 5, -2);

    const { cloned } = prepareRoomBackground(source, true);
    const bounds = new THREE.Box3().setFromObject(cloned);

    expect(bounds.getCenter(new THREE.Vector3()).toArray()).toEqual([0, 0, 0]);
  });
});
