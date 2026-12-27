import { describe, expect, it } from 'vitest';
import { SceneLayer, type SceneItem } from '@core/domain/types';
import { mapSurfaceAt, surfaceHeightAt } from './surfaceHeight';

function mapItem(id: string, x: number, y: number, height: number): SceneItem {
  return {
    id, name: id, x, y, rotation: 0, scale: 10, width: 1, height: 1,
    layer: SceneLayer.EFFECTS_BELOW, zIndex: 0, visible: true, locked: false,
    disableHit: false, disableAutoZIndex: false, attachmentIds: [], disableAttachmentBehavior: [],
    metadata: { type: 'image', assetId: id, mode: 'map', surfaceHeight: height, aspect: 1, scaleX: 1, scaleY: 1 },
  };
}

describe('mapSurfaceAt', () => {
  it('elige la superficie de mayor altura bajo el punto', () => {
    const base = mapItem('base', 0, 0, 0);
    const upper = mapItem('upper', 1, 1, 4);
    expect(surfaceHeightAt(1, 1, [base, upper])).toBe(4);
    expect(mapSurfaceAt(1, 1, [base, upper])?.id).toBe('upper');
  });

  it('devuelve null fuera del mapa', () => {
    const map = mapItem('ship', 0, 0, 2);
    expect(mapSurfaceAt(20, 0, [map])).toBeNull();
  });

  it('incluye puntos dentro de una superficie rotada', () => {
    const map = { ...mapItem('ship', 15, 0, 2), rotation: 45, scale: 10 };
    expect(mapSurfaceAt(16, 2, [map])?.id).toBe('ship');
    expect(mapSurfaceAt(23, 0, [map])).toBeNull();
  });
});
