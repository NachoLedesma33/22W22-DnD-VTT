import { useEffect, useRef } from 'react';
import { useThree } from '@react-three/fiber';
import * as THREE from 'three';
import type { SceneItem } from '@core/domain/types';
import { surfaceHeightAt } from '@/lib/surfaceHeight';

interface SelectableToken {
  sceneCharId: string;
  x: number;
  y: number;
  z: number;
  tokenScale?: number;
}

export interface InitiativeMarqueeRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

interface InitiativeSelectionControllerProps {
  active: boolean;
  tokens: SelectableToken[];
  tokenOffsetY: number;
  items: SceneItem[];
  onTokenClick?: (
    sceneCharId: string,
    modifiers?: { ctrlKey: boolean; metaKey: boolean }
  ) => void;
  onTokenAreaSelect?: (sceneCharIds: string[]) => void;
  onMarqueeChange: (rect: InitiativeMarqueeRect | null) => void;
}

export default function InitiativeSelectionController({
  active,
  tokens,
  tokenOffsetY,
  items,
  onTokenClick,
  onTokenAreaSelect,
  onMarqueeChange,
}: InitiativeSelectionControllerProps) {
  const { camera, gl } = useThree();
  const latest = useRef({
    active,
    tokens,
    tokenOffsetY,
    items,
    camera,
    onTokenClick,
    onTokenAreaSelect,
    onMarqueeChange,
  });
  latest.current = {
    active,
    tokens,
    tokenOffsetY,
    items,
    camera,
    onTokenClick,
    onTokenAreaSelect,
    onMarqueeChange,
  };

  useEffect(() => {
    const canvas = gl.domElement;
    let drag: {
      pointerId: number;
      startX: number;
      startY: number;
      currentX: number;
      currentY: number;
      ctrlKey: boolean;
      metaKey: boolean;
      moved: boolean;
    } | null = null;

    const projectToken = (token: SelectableToken, bounds: DOMRect) => {
      const scale = token.tokenScale ?? 1;
      const surfaceY = surfaceHeightAt(token.x, token.z, latest.current.items);
      const worldCenter = new THREE.Vector3(
        token.x,
        token.y + latest.current.tokenOffsetY + surfaceY + 1.2 * scale,
        token.z
      );
      const center = worldCenter.clone().project(latest.current.camera);
      if (center.z < -1 || center.z > 1) return null;

      const x = (center.x * 0.5 + 0.5) * bounds.width;
      const y = (-center.y * 0.5 + 0.5) * bounds.height;
      const worldRadius = 0.4 * scale;
      const radius = Math.max(
        6,
        ...[
          new THREE.Vector3(worldRadius, 0, 0),
          new THREE.Vector3(0, worldRadius, 0),
          new THREE.Vector3(0, 0, worldRadius),
        ].map((offset) => {
          const edge = worldCenter.clone().add(offset).project(latest.current.camera);
          return Math.hypot(
            ((edge.x - center.x) * bounds.width) / 2,
            ((edge.y - center.y) * bounds.height) / 2
          );
        })
      );

      return { x, y, radius, sceneCharId: token.sceneCharId };
    };

    const updateDrag = (event: PointerEvent) => {
      if (!drag || drag.pointerId !== event.pointerId) return;
      drag.currentX = event.clientX;
      drag.currentY = event.clientY;
      if (
        !drag.moved &&
        Math.hypot(drag.currentX - drag.startX, drag.currentY - drag.startY) < 4
      ) {
        return;
      }
      drag.moved = true;
      const bounds = canvas.getBoundingClientRect();
      const left = Math.max(0, Math.min(drag.startX, drag.currentX) - bounds.left);
      const top = Math.max(0, Math.min(drag.startY, drag.currentY) - bounds.top);
      const right = Math.min(bounds.width, Math.max(drag.startX, drag.currentX) - bounds.left);
      const bottom = Math.min(bounds.height, Math.max(drag.startY, drag.currentY) - bounds.top);
      latest.current.onMarqueeChange({
        left,
        top,
        width: Math.max(0, right - left),
        height: Math.max(0, bottom - top),
      });
    };

    const handlePointerDown = (event: PointerEvent) => {
      const current = latest.current;
      if (
        !current.active ||
        event.button !== 0 ||
        (!event.ctrlKey && !event.metaKey)
      ) {
        return;
      }
      drag = {
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        currentX: event.clientX,
        currentY: event.clientY,
        ctrlKey: event.ctrlKey,
        metaKey: event.metaKey,
        moved: false,
      };
      canvas.setPointerCapture(event.pointerId);
      event.preventDefault();
    };

    const handlePointerUp = (event: PointerEvent) => {
      if (!drag || drag.pointerId !== event.pointerId) return;
      updateDrag(event);
      const completed = drag;
      drag = null;
      latest.current.onMarqueeChange(null);

      const bounds = canvas.getBoundingClientRect();
      if (completed.moved) {
        const left = Math.max(0, Math.min(completed.startX, completed.currentX) - bounds.left);
        const top = Math.max(0, Math.min(completed.startY, completed.currentY) - bounds.top);
        const right = Math.min(bounds.width, Math.max(completed.startX, completed.currentX) - bounds.left);
        const bottom = Math.min(bounds.height, Math.max(completed.startY, completed.currentY) - bounds.top);
        const selectedIds = latest.current.tokens.flatMap((token) => {
          const point = projectToken(token, bounds);
          return point &&
            point.x >= left &&
            point.x <= right &&
            point.y >= top &&
            point.y <= bottom
            ? [point.sceneCharId]
            : [];
        });
        if (selectedIds.length > 0) {
          latest.current.onTokenAreaSelect?.(selectedIds);
        }
        return;
      }

      const pointerX = completed.currentX - bounds.left;
      const pointerY = completed.currentY - bounds.top;
      const clickedToken = latest.current.tokens
        .map((token) => projectToken(token, bounds))
        .filter((point): point is NonNullable<typeof point> => point !== null)
        .map((point) => ({
          ...point,
          distance: Math.hypot(point.x - pointerX, point.y - pointerY),
        }))
        .filter((point) => point.distance <= point.radius + 6)
        .sort((a, b) => a.distance - b.distance)[0];
      if (clickedToken) {
        latest.current.onTokenClick?.(clickedToken.sceneCharId, {
          ctrlKey: completed.ctrlKey,
          metaKey: completed.metaKey,
        });
      }
    };

    const handlePointerCancel = (event: PointerEvent) => {
      if (!drag || drag.pointerId !== event.pointerId) return;
      drag = null;
      latest.current.onMarqueeChange(null);
    };

    canvas.addEventListener('pointerdown', handlePointerDown, true);
    canvas.addEventListener('pointermove', updateDrag, true);
    canvas.addEventListener('pointerup', handlePointerUp, true);
    canvas.addEventListener('pointercancel', handlePointerCancel, true);
    return () => {
      canvas.removeEventListener('pointerdown', handlePointerDown, true);
      canvas.removeEventListener('pointermove', updateDrag, true);
      canvas.removeEventListener('pointerup', handlePointerUp, true);
      canvas.removeEventListener('pointercancel', handlePointerCancel, true);
      latest.current.onMarqueeChange(null);
    };
  }, [gl]);

  return null;
}
