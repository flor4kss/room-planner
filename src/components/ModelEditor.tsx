import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import { createPortal } from 'react-dom';
import * as THREE from 'three';
import { Canvas, useThree, type ThreeEvent } from '@react-three/fiber';
import { OrbitControls } from '@react-three/drei';
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib';
import { usePlanner } from '../store';
import type { ModelPart, ModelPt, RoomObject } from '../types';
import { OBJECT_COLORS, clamp, round1, uid } from '../defaults';
import {
  normalizeModel,
  objectParts,
  offsetPolygon,
  partsBBox,
  rectInfo,
  rectPoints,
} from '../model';
import { Field, NumInput } from './inputs';
import { ObjectModel } from './ModelParts';

const S = 0.01; // см -> м
const MAX_Y = 600;

/* ---------- 3D-превью модели: выбор и свободное перемещение частей мышью ---------- */

interface DragState {
  id: string;
  /** xz — движение по полу (сетке), y — вверх/вниз (Shift) */
  mode: 'xz' | 'y';
  plane: THREE.Plane;
  start: THREE.Vector3;
  orig: ModelPt[];
  y0: number;
  y1: number;
  cx: number;
  cz: number;
}

function PreviewScene({
  object,
  parts,
  highlightId,
  cameraTarget,
  grid,
  onSelect,
  onMovePart,
}: {
  object: RoomObject;
  parts: ModelPart[];
  highlightId?: string | null;
  cameraTarget: [number, number, number];
  grid: number;
  onSelect: (id: string) => void;
  onMovePart: (id: string, points: ModelPt[], y0: number, y1: number) => void;
}) {
  const camera = useThree((s) => s.camera);
  const gl = useThree((s) => s.gl);
  const controlsRef = useRef<OrbitControlsImpl | null>(null);
  const dragRef = useRef<DragState | null>(null);
  const rayRef = useRef(new THREE.Raycaster());
  const [hover, setHover] = useState<string | null>(null);
  const preview: RoomObject = useMemo(() => ({ ...object, parts }), [object, parts]);

  // обработчики движения держим в ref, чтобы слушатели окна всегда видели свежие части
  const handlersRef = useRef<{ move: (e: PointerEvent) => void; up: (e: PointerEvent) => void }>({
    move: () => undefined,
    up: () => undefined,
  });

  const onWinMove = useCallback((e: PointerEvent) => handlersRef.current.move(e), []);
  const onWinUp = useCallback((e: PointerEvent) => handlersRef.current.up(e), []);

  const finishDrag = useCallback(() => {
    if (!dragRef.current) return;
    dragRef.current = null;
    window.removeEventListener('pointermove', onWinMove);
    window.removeEventListener('pointerup', onWinUp);
    window.removeEventListener('pointercancel', onWinUp);
    if (controlsRef.current) controlsRef.current.enabled = true;
    gl.domElement.style.cursor = '';
  }, [gl, onWinMove, onWinUp]);

  useEffect(() => () => finishDrag(), [finishDrag]);

  handlersRef.current.up = () => finishDrag();

  handlersRef.current.move = (e: PointerEvent) => {
    const d = dragRef.current;
    if (!d) return;
    const rect = gl.domElement.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const nx = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    const ny = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    rayRef.current.setFromCamera(new THREE.Vector2(nx, ny), camera);
    const hit = new THREE.Vector3();
    if (!rayRef.current.ray.intersectPlane(d.plane, hit)) return;

    if (d.mode === 'xz') {
      // двигаем по полу: сдвиг в сантиметрах, с округлением до 1 см и притяжением центра к 0
      let dx = Math.round((hit.x - d.start.x) / S);
      let dz = Math.round((hit.z - d.start.z) / S);
      const ncx = round1(d.cx + dx);
      const ncz = round1(d.cz + dz);
      if (Math.abs(ncx) < 1.5) dx = round1(dx - ncx);
      if (Math.abs(ncz) < 1.5) dz = round1(dz - ncz);
      const points = d.orig.map((p) => ({ x: round1(p.x + dx), z: round1(p.z + dz) }));
      onMovePart(d.id, points, d.y0, d.y1);
    } else {
      // двигаем вверх/вниз: с притяжением низа к полу и верхам других частей
      const raw = Math.round((hit.y - d.start.y) / S);
      const height = d.y1 - d.y0;
      let y0 = clamp(d.y0 + raw, 0, MAX_Y - 1);
      const targets = [0, ...parts.filter((p) => p.id !== d.id).map((p) => round1(p.y1))];
      let best: number | null = null;
      let bestD = 2.6;
      for (const t of targets) {
        const diff = Math.abs(y0 - t);
        if (diff < bestD) {
          bestD = diff;
          best = t;
        }
      }
      if (best !== null) y0 = best;
      const y1 = clamp(round1(y0 + height), y0 + 1, MAX_Y);
      onMovePart(d.id, d.orig, round1(y0), y1);
    }
  };

  const startDrag = (id: string, e: ThreeEvent<PointerEvent>) => {
    if (e.button !== 0) return;
    const part = parts.find((p) => p.id === id);
    if (!part) return;
    e.stopPropagation();
    onSelect(id);
    const mode: DragState['mode'] = e.shiftKey ? 'y' : 'xz';
    const start = new THREE.Vector3();
    let plane: THREE.Plane;
    if (mode === 'xz') {
      plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -part.y0 * S);
      if (!e.ray.intersectPlane(plane, start)) return;
    } else {
      // вертикальная плоскость, повёрнутая к камере: тянем вверх/вниз вдоль экрана
      const dir = new THREE.Vector3();
      camera.getWorldDirection(dir);
      dir.y = 0;
      if (dir.lengthSq() < 1e-8) dir.set(0, 0, -1);
      dir.normalize();
      plane = new THREE.Plane().setFromNormalAndCoplanarPoint(dir, e.point);
      if (!e.ray.intersectPlane(plane, start)) return;
    }
    const bb = partsBBox([part]);
    dragRef.current = {
      id,
      mode,
      plane,
      start,
      orig: part.points.map((p) => ({ ...p })),
      y0: part.y0,
      y1: part.y1,
      cx: (bb.minX + bb.maxX) / 2,
      cz: (bb.minZ + bb.maxZ) / 2,
    };
    if (controlsRef.current) controlsRef.current.enabled = false;
    gl.domElement.style.cursor = 'grabbing';
    window.addEventListener('pointermove', onWinMove);
    window.addEventListener('pointerup', onWinUp);
    window.addEventListener('pointercancel', onWinUp);
  };

  const setHoverCursor = (id: string | null) => {
    setHover(id);
    if (!dragRef.current) gl.domElement.style.cursor = id ? 'grab' : '';
  };

  return (
    <>
      <color attach="background" args={['#eef1f4']} />
      <hemisphereLight args={['#ffffff', '#c7bcaa', 1.05]} />
      <directionalLight position={[cameraTarget[0] + 2, cameraTarget[1] + 3, cameraTarget[2] + 3]} intensity={1.6} />
      <gridHelper args={[grid, grid * 10, '#94a3b8', '#cbd5e1']} />
      <ObjectModel
        object={preview}
        outline="#334155"
        outlineOpacity={0.45}
        highlightId={hover && hover !== highlightId ? hover : (highlightId ?? undefined)}
        onPartDown={startDrag}
        onPartHover={setHoverCursor}
      />
      <OrbitControls
        ref={controlsRef}
        makeDefault
        enableDamping
        dampingFactor={0.1}
        target={cameraTarget}
        minDistance={0.25}
        maxDistance={40}
        maxPolarAngle={Math.PI / 2 + 0.3}
      />
    </>
  );
}

function ModelPreview({
  object,
  parts,
  highlightId,
  onSelect,
  onMovePart,
}: {
  object: RoomObject;
  parts: ModelPart[];
  highlightId?: string | null;
  onSelect: (id: string) => void;
  onMovePart: (id: string, points: ModelPt[], y0: number, y1: number) => void;
}) {
  const bb = useMemo(() => partsBBox(parts), [parts]);
  const w = (bb.maxX - bb.minX) * S;
  const d = (bb.maxZ - bb.minZ) * S;
  const h = Math.max(0.05, bb.maxY * S);
  const cx = ((bb.minX + bb.maxX) / 2) * S;
  const cz = ((bb.minZ + bb.maxZ) / 2) * S;
  const maxDim = Math.max(w, d, h, 0.3);
  // начальное положение камеры считаем один раз для конкретного объекта
  const fit = useRef<{ id: string; pos: [number, number, number] } | null>(null);
  if (!fit.current || fit.current.id !== object.id) {
    const dist = maxDim * 2.3 + 0.5;
    fit.current = {
      id: object.id,
      pos: [cx + dist * 0.62, Math.max(0.35, h * 0.55) + dist * 0.5, cz + dist * 0.72],
    };
  }
  const grid = Math.max(2, Math.ceil(maxDim * 2.2));
  const center: [number, number, number] = [cx, h * 0.45, cz];
  return (
    <div className="me-preview">
      <Canvas camera={{ fov: 32, near: 0.02, far: 80, position: fit.current.pos }} gl={{ antialias: true }} dpr={[1, 2]}>
        <PreviewScene
          object={object}
          parts={parts}
          highlightId={highlightId}
          cameraTarget={center}
          grid={grid}
          onSelect={onSelect}
          onMovePart={onMovePart}
        />
      </Canvas>
      <span className="me-preview-hint">
        Тяните часть — двигать по полу · Shift + тяните — вверх/вниз · пустое место — поворот · колесо — масштаб
      </span>
    </div>
  );
}

/* ---------- редактор контура (вид сверху) ---------- */

function ContourEditor({
  part,
  color,
  onChange,
}: {
  part: ModelPart;
  color: string;
  onChange: (points: ModelPt[]) => void;
}) {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const dragRef = useRef<number | null>(null);
  // на время перетаскивания вершины масштаб не меняем, иначе контур «убегает» от пальца
  const [lockedVb, setLockedVb] = useState<{ x: number; y: number; w: number; h: number } | null>(null);

  const computedVb = useMemo(() => {
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (const p of part.points) {
      minX = Math.min(minX, p.x);
      maxX = Math.max(maxX, p.x);
      minZ = Math.min(minZ, p.z);
      maxZ = Math.max(maxZ, p.z);
    }
    const span = Math.max(40, maxX - minX, maxZ - minZ);
    const m = Math.max(14, span * 0.22);
    const side = span + m * 2;
    const cx = (minX + maxX) / 2;
    const cz = (minZ + maxZ) / 2;
    return { x: cx - side / 2, y: cz - side / 2, w: side, h: side };
  }, [part.points]);
  const vb = lockedVb ?? computedVb;

  const step = vb.w > 700 ? 50 : vb.w > 320 ? 20 : 10;
  const gridX: number[] = [];
  const gridZ: number[] = [];
  for (let v = Math.ceil(vb.x / step) * step; v <= vb.x + vb.w; v += step) gridX.push(v);
  for (let v = Math.ceil(vb.y / step) * step; v <= vb.y + vb.h; v += step) gridZ.push(v);
  const gs = 0.7; // толщина линий сетки в единицах viewBox — не масштабируется? масштабируется, но приемлемо
  const hasZeroX = vb.x < 0 && vb.x + vb.w > 0;
  const hasZeroZ = vb.y < 0 && vb.y + vb.h > 0;

  const toLocal = (clientX: number, clientY: number): ModelPt | null => {
    const el = svgRef.current;
    if (!el) return null;
    const r = el.getBoundingClientRect();
    const scale = Math.min(r.width / vb.w, r.height / vb.h);
    if (scale <= 0) return null;
    const offX = (r.width - vb.w * scale) / 2;
    const offY = (r.height - vb.h * scale) / 2;
    const x = vb.x + (clientX - r.left - offX) / scale;
    const z = vb.y + (clientY - r.top - offY) / scale;
    return { x: Math.round(x * 2) / 2, z: Math.round(z * 2) / 2 };
  };

  const startDrag = (i: number) => (e: ReactPointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    dragRef.current = i;
    setLockedVb(computedVb);
    try {
      svgRef.current?.setPointerCapture(e.pointerId);
    } catch {
      /* не критично */
    }
  };

  const onMove = (e: ReactPointerEvent) => {
    const i = dragRef.current;
    if (i === null) return;
    const p = toLocal(e.clientX, e.clientY);
    if (!p) return;
    const pts = part.points.map((q, k) => (k === i ? p : q));
    onChange(pts);
  };

  const onUp = (e: ReactPointerEvent) => {
    if (dragRef.current === null) return;
    dragRef.current = null;
    setLockedVb(null);
    try {
      svgRef.current?.releasePointerCapture(e.pointerId);
    } catch {
      /* не критично */
    }
  };

  const insertAfter = (i: number) => {
    const n = part.points.length;
    const a = part.points[i];
    const b = part.points[(i + 1) % n];
    const mid = { x: round1((a.x + b.x) / 2), z: round1((a.z + b.z) / 2) };
    const pts = [...part.points];
    pts.splice(i + 1, 0, mid);
    onChange(pts);
  };

  const vr = vb.w * 0.03;
  const mr = vb.w * 0.024;
  const fs = vb.w * 0.034;
  const poly = part.points.map((p) => `${p.x},${p.z}`).join(' ');

  return (
    <svg
      ref={svgRef}
      className="me-contour"
      viewBox={`${vb.x} ${vb.y} ${vb.w} ${vb.h}`}
      preserveAspectRatio="xMidYMid meet"
      onPointerMove={onMove}
      onPointerUp={onUp}
      onPointerCancel={onUp}
    >
      {gridX.map((v) => (
        <line key={`x${v}`} x1={v} y1={vb.y} x2={v} y2={vb.y + vb.h} stroke="#e2e8f0" strokeWidth={gs} />
      ))}
      {gridZ.map((v) => (
        <line key={`z${v}`} x1={vb.x} y1={v} x2={vb.x + vb.w} y2={v} stroke="#e2e8f0" strokeWidth={gs} />
      ))}
      {hasZeroX && <line x1={0} y1={vb.y} x2={0} y2={vb.y + vb.h} stroke="#cbd5e1" strokeWidth={gs * 1.8} />}
      {hasZeroZ && <line x1={vb.x} y1={0} x2={vb.x + vb.w} y2={0} stroke="#cbd5e1" strokeWidth={gs * 1.8} />}
      <polygon points={poly} fill={color} fillOpacity={0.35} stroke="#2563eb" strokeWidth={2} strokeLinejoin="round" vectorEffect="non-scaling-stroke" />

      {/* ручки на серединах рёбер: нажать — добавить вершину */}
      {part.points.map((a, i) => {
        const b = part.points[(i + 1) % part.points.length];
        const mx = (a.x + b.x) / 2;
        const mz = (a.z + b.z) / 2;
        return (
          <g key={`mid${i}`} className="me-mid" onPointerDown={(e) => { e.preventDefault(); e.stopPropagation(); insertAfter(i); }}>
            <circle cx={mx} cy={mz} r={mr} fill="#ffffff" stroke="#60a5fa" strokeWidth={1.4} vectorEffect="non-scaling-stroke" />
            <text x={mx} y={mz} textAnchor="middle" dominantBaseline="central" fontSize={fs * 1.15} fill="#2563eb" fontWeight={700} pointerEvents="none">
              +
            </text>
          </g>
        );
      })}

      {part.points.map((p, i) => (
        <g key={`v${i}`}>
          <circle
            cx={p.x}
            cy={p.z}
            r={vr}
            fill="#2563eb"
            stroke="#ffffff"
            strokeWidth={2}
            vectorEffect="non-scaling-stroke"
            className="me-vertex"
            onPointerDown={startDrag(i)}
          >
            <title>Перетащите вершину {i + 1} ({p.x}; {p.z} см)</title>
          </circle>
          <text
            x={p.x + vr * 0.9}
            y={p.z - vr * 0.9}
            fontSize={fs}
            fill="#1e3a8a"
            fontWeight={700}
            pointerEvents="none"
          >
            {i + 1}
          </text>
        </g>
      ))}
    </svg>
  );
}

/* ---------- окно редактора модели ---------- */

export function ModelEditor({ objectId, onClose }: { objectId: string; onClose: () => void }) {
  const obj = usePlanner((s) => s.objects.find((o) => o.id === objectId));
  const update = usePlanner((s) => s.updateObject);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [step, setStep] = useState(5);

  // части: явные или неявная коробка по габаритам объекта
  const parts = useMemo<ModelPart[]>(() => {
    if (!obj) return [];
    return obj.parts?.length ? obj.parts : objectParts(obj);
  }, [obj]);

  const normalizeNow = useCallback(() => {
    const cur = usePlanner.getState().objects.find((o) => o.id === objectId);
    if (!cur?.parts?.length) return;
    const n = normalizeModel(cur);
    usePlanner.getState().updateObject(objectId, {
      parts: n.parts,
      x: n.x,
      z: n.z,
      width: n.width,
      depth: n.depth,
      height: n.height,
    });
  }, [objectId]);

  const finish = useCallback(() => {
    normalizeNow();
    onClose();
  }, [normalizeNow, onClose]);

  // при открытии: если у объекта ещё нет частей — заводим одну коробку по его габаритам
  useEffect(() => {
    const cur = usePlanner.getState().objects.find((o) => o.id === objectId);
    if (!cur) return;
    if (!cur.parts?.length) {
      const box = objectParts(cur).map((p) => ({
        id: uid('mp'),
        y0: p.y0,
        y1: p.y1,
        points: p.points.map((q) => ({ ...q })),
      }));
      usePlanner.getState().updateObject(objectId, { parts: box });
      setSelectedId(box[0].id);
    } else {
      setSelectedId((id) => (id && cur.parts!.some((p) => p.id === id) ? id : cur.parts![0].id));
    }
  }, [objectId]);

  // при закрытии (в т.ч. при смене выбранного объекта) приводим модель к центру габаритов
  useEffect(() => () => normalizeNow(), [normalizeNow]);

  // выбранная часть не потерялась после удаления/переименования
  useEffect(() => {
    if (!parts.length) return;
    if (!selectedId || !parts.some((p) => p.id === selectedId)) setSelectedId(parts[0].id);
  }, [parts, selectedId]);

  // Esc закрывает окно (если не редактируется поле ввода)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      const el = e.target as HTMLElement | null;
      const tag = el?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el?.isContentEditable) return;
      e.stopPropagation();
      finish();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [finish]);

  if (!obj) return null;

  const applyParts = (nextParts: ModelPart[], extra: Partial<RoomObject> = {}) => {
    const bb = partsBBox(nextParts);
    update(obj.id, {
      ...extra,
      parts: nextParts,
      width: Math.max(1, round1(bb.maxX - bb.minX)),
      depth: Math.max(1, round1(bb.maxZ - bb.minZ)),
      height: Math.max(1, round1(bb.maxY)),
    });
  };

  const updatePart = (id: string, fn: (p: ModelPart) => ModelPart) => {
    applyParts(parts.map((p) => (p.id === id ? fn(p) : p)));
  };

  const selected = parts.find((p) => p.id === selectedId) ?? parts[0] ?? null;

  /** куда поставить новую часть: на верх выбранной части того же размера по центру, иначе на пол */
  const stackBase = () => {
    const bb = partsBBox(parts);
    if (selected) {
      const sb = partsBBox([selected]);
      return {
        cx: round1((sb.minX + sb.maxX) / 2),
        cz: round1((sb.minZ + sb.maxZ) / 2),
        y0: Math.min(MAX_Y - 1, round1(selected.y1)),
      };
    }
    return { cx: round1((bb.minX + bb.maxX) / 2), cz: round1((bb.minZ + bb.maxZ) / 2), y0: 0 };
  };

  const addBox = () => {
    const base = stackBase();
    const y1 = Math.min(MAX_Y, round1(base.y0 + 30));
    const part: ModelPart = { id: uid('mp'), y0: base.y0, y1, points: rectPoints(30, 30, base.cx, base.cz) };
    applyParts([...parts, part]);
    setSelectedId(part.id);
  };

  const addContour = () => {
    const base = stackBase();
    const y1 = Math.min(MAX_Y, round1(base.y0 + 60));
    // Г-образный контур 40×40 см с вырезом 20×20 — сразу видно, что это не коробка
    const raw: ModelPt[] = [
      { x: 0, z: 0 },
      { x: 40, z: 0 },
      { x: 40, z: 20 },
      { x: 20, z: 20 },
      { x: 20, z: 40 },
      { x: 0, z: 40 },
    ];
    const points = raw.map((p) => ({ x: round1(p.x - 20 + base.cx), z: round1(p.z - 20 + base.cz) }));
    const part: ModelPart = { id: uid('mp'), y0: base.y0, y1, points };
    applyParts([...parts, part]);
    setSelectedId(part.id);
  };

  /** перемещение части из 3D-превью: контур и высота */
  const movePart = (id: string, points: ModelPt[], y0: number, y1: number) => {
    updatePart(id, (p) => ({
      ...p,
      y0: clamp(round1(y0), 0, MAX_Y - 1),
      y1: clamp(round1(y1), clamp(round1(y0), 0, MAX_Y - 1) + 1, MAX_Y),
      points: points.map((q) => ({ x: round1(q.x), z: round1(q.z) })),
    }));
  };

  const duplicatePart = (p: ModelPart) => {
    const copy: ModelPart = {
      ...p,
      id: uid('mp'),
      points: p.points.map((q) => ({ x: round1(q.x + 10), z: q.z })),
    };
    const i = parts.findIndex((x) => x.id === p.id);
    const next = [...parts];
    next.splice(i + 1, 0, copy);
    applyParts(next);
    setSelectedId(copy.id);
  };

  const removePart = (p: ModelPart) => {
    if (parts.length <= 1) return;
    const i = parts.findIndex((x) => x.id === p.id);
    const next = parts.filter((x) => x.id !== p.id);
    applyParts(next);
    const nb = next[Math.min(i, next.length - 1)];
    if (nb) setSelectedId(nb.id);
  };

  const resetToBox = () => {
    const bb = partsBBox(parts);
    const w = Math.max(1, round1(bb.maxX - bb.minX));
    const d = Math.max(1, round1(bb.maxZ - bb.minZ));
    const cx = round1((bb.minX + bb.maxX) / 2);
    const cz = round1((bb.minZ + bb.maxZ) / 2);
    const part: ModelPart = { id: uid('mp'), y0: 0, y1: Math.max(1, round1(bb.maxY)), points: rectPoints(w, d, cx, cz) };
    applyParts([part]);
    setSelectedId(part.id);
  };

  const swatchColor = (selected?.color ?? obj.color).toLowerCase();

  // на что можно поставить выбранную часть: пол и верх остальных частей
  const supports = useMemo(() => {
    const tops = new Map<number, string[]>();
    tops.set(0, ['Пол']);
    parts.forEach((p, i) => {
      if (p.id === selected?.id) return;
      const top = round1(p.y1);
      const name = `${i + 1}. ${rectInfo(p.points) ? 'брусок' : 'контур'}`;
      const arr = tops.get(top);
      if (arr) arr.push(name);
      else tops.set(top, [name]);
    });
    return [...tops.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([v, names]) => ({
        value: v,
        label: names[0] === 'Пол' ? 'Пол · 0 см' : `${names.join(', ')} · ${v} см`,
      }));
  }, [parts, selected?.id]);

  const modal = (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && finish()}>
      <div className="modal me-modal" role="dialog" aria-modal="true" aria-label={`Модель объекта ${obj.name}`}>
        <div className="modal-head">
          <span className="me-head-title">Модель: {obj.name}</span>
          <span className="me-head-actions">
            <button type="button" className="btn btn-sm btn-primary" onClick={finish}>
              Готово
            </button>
            <button type="button" className="modal-x" onClick={finish} aria-label="Закрыть">
              ×
            </button>
          </span>
        </div>
        <div className="modal-body me-body">
          <div className="me-left">
            <ModelPreview
              object={obj}
              parts={parts}
              highlightId={selected?.id}
              onSelect={setSelectedId}
              onMovePart={movePart}
            />

            <div className="me-add-row">
              <button type="button" className="btn btn-sm" onClick={addBox} title="Добавить брусок 30×30×30 см на верх выбранной части (или на пол)">
                ＋ Кубик
              </button>
              <button type="button" className="btn btn-sm" onClick={addContour} title="Добавить Г-образный контур высотой 60 см на верх выбранной части (или на пол)">
                ＋ Контур
              </button>
              <button type="button" className="btn btn-sm me-reset" onClick={resetToBox} title="Заменить все части одной коробкой по текущим габаритам">
                Сбросить в коробку
              </button>
            </div>

            <div className="me-parts" role="listbox" aria-label="Части модели">
              {parts.map((p, i) => {
                const bb = partsBBox([p]);
                const w = round1(bb.maxX - bb.minX);
                const d = round1(bb.maxZ - bb.minZ);
                const h = round1(p.y1 - p.y0);
                const isRect = Boolean(rectInfo(p.points));
                const active = p.id === selected?.id;
                return (
                  <div
                    key={p.id}
                    role="option"
                    aria-selected={active}
                    className={`me-part ${active ? 'active' : ''}`}
                    onClick={() => setSelectedId(p.id)}
                  >
                    <span className="me-part-dot" style={{ background: p.color ?? obj.color }} />
                    <span className="me-part-info">
                      <span className="me-part-name">
                        {i + 1}. {isRect ? 'Брусок' : 'Контур'}
                        {!isRect ? ` · ${p.points.length} верш.` : ''}
                      </span>
                      <span className="me-part-dims">
                        {w}×{d}×{h} см · от пола {p.y0}–{p.y1} см
                      </span>
                    </span>
                    <button
                      type="button"
                      className="vp-icon"
                      title="Дублировать часть"
                      aria-label="Дублировать часть"
                      onClick={(e) => {
                        e.stopPropagation();
                        duplicatePart(p);
                      }}
                    >
                      ⧉
                    </button>
                    <button
                      type="button"
                      className="vp-icon vp-del"
                      title={parts.length <= 1 ? 'Должна остаться хотя бы одна часть' : 'Удалить часть'}
                      aria-label="Удалить часть"
                      disabled={parts.length <= 1}
                      onClick={(e) => {
                        e.stopPropagation();
                        removePart(p);
                      }}
                    >
                      ×
                    </button>
                  </div>
                );
              })}
            </div>

            <div className="hint me-hint">
              В 3D-превью тяните часть мышью — двигается по полу (с притяжением к сетке и к другим частям), Shift + тяните —
              вверх/вниз (низ притягивается к полу и верхам других частей). «＋ Кубик» и «＋ Контур» сразу ставятся на выбранную
              часть. Часть — это призма: контур на плане и высота от пола; «Выдавить» расширяет контур наружу, «Вдавить» сужает.
            </div>
          </div>

          <div className="me-right">
            {selected ? (
              <PartPanel
                key={selected.id}
                part={selected}
                supports={supports}
                objectColor={obj.color}
                swatchColor={swatchColor}
                step={step}
                onStep={setStep}
                onChange={(fn) => updatePart(selected.id, fn)}
              />
            ) : (
              <div className="empty-note">Добавьте часть или выберите её в списке.</div>
            )}
          </div>
        </div>
      </div>
    </div>
  );

  return createPortal(modal, document.body);
}

/* ---------- панель выбранной части ---------- */

function PartPanel({
  part,
  supports,
  objectColor,
  swatchColor,
  step,
  onStep,
  onChange,
}: {
  part: ModelPart;
  /** варианты опоры: пол и верх других частей */
  supports: { value: number; label: string }[];
  objectColor: string;
  swatchColor: string;
  step: number;
  onStep: (v: number) => void;
  onChange: (fn: (p: ModelPart) => ModelPart) => void;
}) {
  const rect = useMemo(() => rectInfo(part.points), [part.points]);
  const setPoints = (points: ModelPt[]) => onChange((p) => ({ ...p, points: points.map((q) => ({ x: q.x, z: q.z })) }));

  const bbox = useMemo(() => partsBBox([part]), [part]);
  const cx = round1((bbox.minX + bbox.maxX) / 2);
  const cz = round1((bbox.minZ + bbox.maxZ) / 2);
  const height = Math.max(1, round1(part.y1 - part.y0));

  const translate = (dx: number, dz: number) => {
    if (dx === 0 && dz === 0) return;
    setPoints(part.points.map((p) => ({ x: round1(p.x + dx), z: round1(p.z + dz) })));
  };
  const setCenter = (nx: number, nz: number) => {
    translate(round1(nx - cx), round1(nz - cz));
  };

  const setHeight = (y0: number, y1: number) =>
    onChange((p) => ({ ...p, y0: clamp(round1(y0), 0, MAX_Y - 1), y1: clamp(round1(y1), clamp(round1(y0), 0, MAX_Y - 1) + 1, MAX_Y) }));

  const moveTop = (d: number) => onChange((p) => ({ ...p, y1: clamp(round1(p.y1 + d), p.y0 + 1, MAX_Y) }));
  const moveBottom = (d: number) => onChange((p) => ({ ...p, y0: clamp(round1(p.y0 + d), 0, p.y1 - 1) }));
  const movePartY = (d: number) =>
    onChange((p) => {
      const h = Math.max(1, round1(p.y1 - p.y0));
      const ny0 = clamp(round1(p.y0 + d), 0, MAX_Y - h);
      return { ...p, y0: ny0, y1: round1(ny0 + h) };
    });

  /** поставить часть на опору (пол или верх другой части), сохранив высоту */
  const setSupport = (y0: number) => setHeight(y0, y0 + height);

  const curSupport = supports.find((o) => Math.abs(o.value - part.y0) < 0.6) ?? null;

  const extrude = (d: number) => {
    const pts = offsetPolygon(part.points, d);
    setPoints(pts);
  };

  const setVertex = (i: number, patch: Partial<ModelPt>) => {
    setPoints(part.points.map((p, k) => (k === i ? { ...p, ...patch } : p)));
  };

  const addVertexAfter = (i: number) => {
    const n = part.points.length;
    const a = part.points[i];
    const b = part.points[(i + 1) % n];
    const mid = { x: round1((a.x + b.x) / 2), z: round1((a.z + b.z) / 2) };
    const pts = [...part.points];
    pts.splice(i + 1, 0, mid);
    setPoints(pts);
  };

  const removeVertex = (i: number) => {
    if (part.points.length <= 3) return;
    setPoints(part.points.filter((_, k) => k !== i));
  };

  // размеры бруска (для прямоугольного контура)
  const rectW = rect ? Math.max(1, round1(rect.w)) : 1;
  const rectD = rect ? Math.max(1, round1(rect.d)) : 1;
  const setRect = (w: number, d: number, rcx: number, rcz: number) => {
    setPoints(rectPoints(clamp(round1(w), 1, 5000), clamp(round1(d), 1, 5000), round1(rcx), round1(rcz)));
  };

  return (
    <div className="me-part-panel">
      <div className="me-section-title">Выбранная часть</div>

      <Field label="Цвет части">
        <span className="swatches">
          {OBJECT_COLORS.map((c) => (
            <button
              type="button"
              key={c}
              className={`swatch ${swatchColor === c.toLowerCase() ? 'active' : ''}`}
              style={{ background: c }}
              onClick={() => onChange((p) => ({ ...p, color: c }))}
              title={c}
            />
          ))}
          <input
            type="color"
            className="color-input"
            value={part.color ?? objectColor}
            onChange={(e) => onChange((p) => ({ ...p, color: e.target.value }))}
            title="Свой цвет части"
          />
          {part.color && (
            <button type="button" className="btn btn-sm me-color-reset" onClick={() => onChange((p) => ({ ...p, color: undefined }))}>
              Как у объекта
            </button>
          )}
        </span>
      </Field>

      <div className="me-section-title">Положение части</div>
      <div className="me-sub">Центр части относительно центра габаритов модели (X — вправо, Z — вперёд/вниз по плану), см</div>
      <div className="row-2">
        <Field label="Центр X, см" title="X: плюс — вправо, минус — влево от центра модели">
          <NumInput value={cx} onChange={(v) => setCenter(v ?? cx, cz)} suffix="см" />
        </Field>
        <Field label="Центр Z, см" title="Z: плюс — вперёд (к югу), минус — назад (к северу) от центра модели">
          <NumInput value={cz} onChange={(v) => setCenter(cx, v ?? cz)} suffix="см" />
        </Field>
      </div>
      <div className="btn-row me-nudge-btns">
        <button type="button" className="btn btn-sm" onClick={() => translate(-step, 0)} title={`Сдвинуть влево на ${step} см`} aria-label="Сдвинуть влево">
          ←
        </button>
        <button type="button" className="btn btn-sm" onClick={() => translate(step, 0)} title={`Сдвинуть вправо на ${step} см`} aria-label="Сдвинуть вправо">
          →
        </button>
        <button type="button" className="btn btn-sm" onClick={() => translate(0, -step)} title={`Сдвинуть назад (вверх плана) на ${step} см`} aria-label="Сдвинуть назад">
          ↑
        </button>
        <button type="button" className="btn btn-sm" onClick={() => translate(0, step)} title={`Сдвинуть вперёд (вниз плана) на ${step} см`} aria-label="Сдвинуть вперёд">
          ↓
        </button>
        <span className="me-inline-label">шаг {step} см</span>
      </div>

      <div className="me-section-title">Высота от пола</div>
      <Field label="Опора (на что поставить часть)" title="Часть встанет низом на пол или на верх другой части, сохранив свою высоту">
        <select
          className="select me-support"
          value={curSupport === null ? 'custom' : String(curSupport.value)}
          onChange={(e) => {
            if (e.target.value === 'custom') return;
            setSupport(Number(e.target.value));
          }}
        >
          {curSupport === null && <option value="custom">Своя высота · низ {part.y0} см</option>}
          {supports.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      </Field>
      <div className="row-2">
        <Field label="Низ, см">
          <NumInput value={part.y0} onChange={(v) => setHeight(v ?? part.y0, part.y1)} min={0} max={MAX_Y} suffix="см" />
        </Field>
        <Field label="Верх, см">
          <NumInput
            value={part.y1}
            onChange={(v) => setHeight(part.y0, v ?? part.y1)}
            min={1}
            max={MAX_Y}
            suffix="см"
          />
        </Field>
      </div>
      <div className="btn-row me-height-btns">
        <button type="button" className="btn btn-sm" onClick={() => movePartY(step)} title={`Поднять всю часть на ${step} см`}>
          Часть ↑
        </button>
        <button type="button" className="btn btn-sm" onClick={() => movePartY(-step)} title={`Опустить всю часть на ${step} см`}>
          Часть ↓
        </button>
        <button type="button" className="btn btn-sm" onClick={() => moveTop(step)} title={`Поднять верх на ${step} см`}>
          Верх ↑
        </button>
        <button type="button" className="btn btn-sm" onClick={() => moveTop(-step)} title={`Опустить верх на ${step} см`}>
          Верх ↓
        </button>
        <button type="button" className="btn btn-sm" onClick={() => moveBottom(step)} title={`Поднять низ на ${step} см`}>
          Низ ↑
        </button>
        <button type="button" className="btn btn-sm" onClick={() => moveBottom(-step)} title={`Опустить низ на ${step} см`}>
          Низ ↓
        </button>
      </div>
      <div className="hint">
        Часть стоит на высоте {part.y0}–{part.y1} см (высота {height} см). Шаг кнопок и стрелок — {step} см.
      </div>

      <div className="me-section-title">Форма</div>
      {rect && (
        <div className="row-2">
          <Field label="Ширина (X), см">
            <NumInput
              value={rectW}
              onChange={(v) => setRect(v ?? rectW, rectD, rect.cx, rect.cz)}
              min={1}
              max={5000}
              suffix="см"
            />
          </Field>
          <Field label="Глубина (Z), см">
            <NumInput
              value={rectD}
              onChange={(v) => setRect(rectW, v ?? rectD, rect.cx, rect.cz)}
              min={1}
              max={5000}
              suffix="см"
            />
          </Field>
        </div>
      )}

      <div className="me-sub">Контур сверху: тяните синие вершины, «+» на ребре добавляет вершину</div>
      <ContourEditor part={part} color={part.color ?? objectColor} onChange={setPoints} />

      <div className="me-extrude-row">
        <span className="me-inline-label" title="На сколько сантиметров расширить или сузить контур за одно нажатие">
          Шаг, см
        </span>
        <NumInput value={step} onChange={(v) => onStep(clamp(round1(v ?? 5), 1, 100))} min={1} max={100} />
        <button
          type="button"
          className="btn btn-sm me-ex"
          onClick={() => extrude(step)}
          title="Выдавить контур наружу от всех рёбер (как Extrude/Outset в Blender)"
        >
          ⤢ Выдавить
        </button>
        <button
          type="button"
          className="btn btn-sm"
          onClick={() => extrude(-step)}
          title="Вдавить контур внутрь (как Inset в Blender)"
        >
          ⤡ Вдавить
        </button>
      </div>

      {!rect && (
        <>
          <div className="me-sub">Вершины контура (X — вправо, Z — вниз/вперёд), см</div>
          <div className="me-verts">
            {part.points.map((p, i) => (
              <div className="me-vert-row" key={i}>
                <span className="me-vert-num">{i + 1}</span>
                <NumInput value={round1(p.x)} onChange={(v) => setVertex(i, { x: round1(v ?? p.x) })} suffix="X" />
                <NumInput value={round1(p.z)} onChange={(v) => setVertex(i, { z: round1(v ?? p.z) })} suffix="Z" />
                <button
                  type="button"
                  className="vp-icon"
                  title="Добавить вершину после этой"
                  aria-label="Добавить вершину"
                  onClick={() => addVertexAfter(i)}
                >
                  ＋
                </button>
                <button
                  type="button"
                  className="vp-icon vp-del"
                  title={part.points.length <= 3 ? 'Минимум 3 вершины' : 'Удалить вершину'}
                  aria-label="Удалить вершину"
                  disabled={part.points.length <= 3}
                  onClick={() => removeVertex(i)}
                >
                  ×
                </button>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
