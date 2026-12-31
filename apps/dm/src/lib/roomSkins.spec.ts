import { describe, expect, it } from 'vitest';
import { SceneLayer, type SceneItem } from '@core/domain/types';
import {
  BACKGROUND_SCALE_BOOST,
  fitRoomBackgroundScale,
  getRoomSkin,
  roomBoundsForScene,
} from './roomSkins';

function mapItem(
  x: number,
  y: number,
  scale: number,
  aspect: number,
  rotation: number,
): SceneItem {
  return {
    id: 'sub-map',
    name: 'Submap',
    x,
    y,
    rotation,
    scale,
    width: 1,
    height: 1,
    layer: SceneLayer.MAP,
    zIndex: 0,
    visible: true,
    locked: false,
    disableHit: false,
    disableAutoZIndex: false,
    attachmentIds: [],
    disableAttachmentBehavior: [],
    metadata: { type: 'image', assetId: 'sub-map', mode: 'map', aspect, scaleX: 1, scaleY: 1 },
  };
}

describe('roomBoundsForScene', () => {
  it('includes rotated map surfaces and the room offset in its bounds', () => {
    const bounds = roomBoundsForScene(
      [mapItem(15, 0, 10, 2, 45)],
      { centerX: 0, centerZ: 0, width: 10, depth: 10 },
      { x: 2, z: 0 },
    );

    expect(bounds.width).toBeCloseTo(2 * (Math.abs(15 - 2) + (10 * Math.SQRT1_2 / 2 + 5 * Math.SQRT1_2 / 2)));
    expect(bounds.depth).toBeCloseTo(2 * (Math.abs(0) + (10 * Math.SQRT1_2 / 2 + 5 * Math.SQRT1_2 / 2)));
  });

  describe('room skin presentation', () => {
    it('applies the global background boost to Oggy like the other skins', () => {
      expect(getRoomSkin('oggys').scaleBoost).toBe(BACKGROUND_SCALE_BOOST);
    });

    it('places the map on Oggys floor and centers it on the floor footprint', () => {
      const oggy = getRoomSkin('oggys');
      // La escala efectiva es modelScale * scaleBoost (RoomBackground la aplica).
      // Ojo: el render NO centra el modelo (el position del primitive pisa el
      // offset de prepareRoomBackground): world = floorOffset + local*scale.
      const modelScale = (oggy.modelScale ?? 40) * (oggy.scaleBoost ?? 1);
      const floorBottomY = 0;
      const floorLeftX = -13;
      const floorRightX = 13;
      const mapPlaneY = (oggy.mapAnchor?.y ?? 0) - 0.01;
      const floorWorldY = (oggy.floorOffset ?? 0) + floorBottomY * modelScale;
      const floorLeft = (oggy.offsetX ?? 0) + floorLeftX * modelScale;
      const floorRight = (oggy.offsetX ?? 0) + floorRightX * modelScale;

      // El piso del cuarto queda ~10 unidades por debajo del mapa (el plano
      // del mapa no z-fightea con el piso y los tokens pisan el suelo).
      expect(floorWorldY).toBeCloseTo((oggy.mapAnchor?.y ?? 0) - 10, 0);
      expect(mapPlaneY).toBeGreaterThanOrEqual(floorWorldY - 1);
      expect(floorLeft).toBeLessThan(oggy.mapAnchor.x);
      expect(floorRight).toBeGreaterThan(oggy.mapAnchor.x);
    });

    it('marks spherical background assets as centered skyboxes', () => {
      const ids = [
        'cave-on-an-alien-planet-skybox',
        'free-skybox-rooftops-futuristic-city',
        'free-skybox-uncanny-forest',
        'free-skybox-in-the-cloud',
        'free-skybox-space-nebula',
        'free-skybox-magical-forest-night',
        'free-skybox-snowy-cabin',
        'free-skybox-thunderstorm',
      ];

      for (const id of ids) {
        const skybox = getRoomSkin(id);
        expect(skybox).toMatchObject({
          skybox: true,
          mapAnchor: { x: 0, y: 0, z: 0 },
        });
        expect(skybox.roomRadius).toBeCloseTo(
          (skybox.modelScale ?? 1) * BACKGROUND_SCALE_BOOST,
        );
      }
    });
  });

  it('fits the larger required axis without shrinking an already larger room', () => {
    expect(fitRoomBackgroundScale(300, 2, 4, 1000, 300)).toBe(600);
    expect(fitRoomBackgroundScale(900, 2, 4, 1000, 300)).toBe(900);
  });
});
