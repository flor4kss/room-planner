import { useEffect, useMemo } from 'react';
import * as THREE from 'three';
import type { ThreeEvent } from '@react-three/fiber';
import type { ModelPart, RoomObject } from '../types';
import { objectParts } from '../model';

const S = 0.01; // см -> м

/** Геометрия призмы по контуру части: контур в см (x — вправо, z — вперёд), высота y1 − y0 */
export function makePrismGeometry(part: ModelPart): THREE.BufferGeometry {
  const pts = part.points.map((p) => new THREE.Vector2(p.x * S, -p.z * S));
  // внешний контур Shape должен идти против часовой стрелки
  let area = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    area += a.x * b.y - b.x * a.y;
  }
  if (area < 0) pts.reverse();
  const shape = new THREE.Shape(pts);
  const h = Math.max(0.001, (part.y1 - part.y0) * S);
  const geo = new THREE.ExtrudeGeometry(shape, { depth: h, bevelEnabled: false, steps: 1, curveSegments: 1 });
  geo.rotateX(-Math.PI / 2);
  return geo;
}

export function ModelPartMesh({
  part,
  color,
  outline,
  outlineOpacity = 0.4,
  castShadow = true,
  selected = false,
  onPointerDown,
  onPointerOver,
  onPointerOut,
}: {
  part: ModelPart;
  /** цвет объекта — используется, если у части свой цвет не задан */
  color: string;
  outline?: string;
  outlineOpacity?: number;
  castShadow?: boolean;
  selected?: boolean;
  onPointerDown?: (e: ThreeEvent<PointerEvent>) => void;
  onPointerOver?: (e: ThreeEvent<PointerEvent>) => void;
  onPointerOut?: (e: ThreeEvent<PointerEvent>) => void;
}) {
  const geo = useMemo(() => makePrismGeometry(part), [part]);
  const edges = useMemo(() => new THREE.EdgesGeometry(geo), [geo]);
  useEffect(() => () => geo.dispose(), [geo]);
  useEffect(() => () => edges.dispose(), [edges]);
  return (
    <group position={[0, part.y0 * S, 0]}>
      <mesh
        geometry={geo}
        castShadow={castShadow}
        receiveShadow
        onPointerDown={onPointerDown}
        onPointerOver={onPointerOver}
        onPointerOut={onPointerOut}
      >
        <meshStandardMaterial
          color={part.color ?? color}
          roughness={0.8}
          metalness={0.02}
          emissive={selected ? '#2563eb' : '#000000'}
          emissiveIntensity={selected ? 0.22 : 0}
        />
      </mesh>
      {outline && (
        <lineSegments geometry={edges}>
          <lineBasicMaterial color={outline} transparent opacity={outlineOpacity} />
        </lineSegments>
      )}
    </group>
  );
}

/** Модель объекта в его локальных координатах (начало — центр габаритов на полу) */
export function ObjectModel({
  object,
  outline,
  outlineOpacity,
  highlightId,
  onPartDown,
  onPartHover,
}: {
  object: RoomObject;
  outline?: string;
  outlineOpacity?: number;
  highlightId?: string;
  onPartDown?: (id: string, e: ThreeEvent<PointerEvent>) => void;
  onPartHover?: (id: string | null) => void;
}) {
  const parts = objectParts(object);
  return (
    <>
      {parts.map((p) => {
        const hi = highlightId === p.id;
        return (
          <ModelPartMesh
            key={p.id}
            part={p}
            color={object.color}
            outline={hi ? '#2563eb' : outline}
            outlineOpacity={hi ? 0.95 : outlineOpacity}
            selected={hi}
            onPointerDown={onPartDown ? (e) => onPartDown(p.id, e) : undefined}
            onPointerOver={
              onPartHover
                ? (e) => {
                    e.stopPropagation();
                    onPartHover(p.id);
                  }
                : undefined
            }
            onPointerOut={onPartHover ? () => onPartHover(null) : undefined}
          />
        );
      })}
    </>
  );
}
