import { describe, expect, it } from 'vitest';
import { SceneLayer, type SceneItem } from '@core/domain/types';
import { fitRoomBackgroundScale, roomBoundsForScene } from './roomSkins';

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

  it('fits the larger required axis without shrinking an already larger room', () => {
    expect(fitRoomBackgroundScale(300, 2, 4, 1000, 300)).toBe(600);
    expect(fitRoomBackgroundScale(900, 2, 4, 1000, 300)).toBe(900);
  });
});
