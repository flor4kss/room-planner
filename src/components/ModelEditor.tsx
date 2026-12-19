import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { Canvas } from '@react-three/fiber';
import { OrbitControls } from '@react-three/drei';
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

/* ---------- 3D-превью модели ---------- */

function ModelPreview({
  object,
  parts,
  highlightId,
}: {
  object: RoomObject;
  parts: ModelPart[];
  highlightId?: string | null;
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
  const preview: RoomObject = { ...object, parts };
  const grid = Math.max(2, Math.ceil(maxDim * 2.2));
  const center: [number, number, number] = [cx, h * 0.45, cz];
  return (
    <div className="me-preview">
      <Canvas camera={{ fov: 32, near: 0.02, far: 80, position: fit.current.pos }} gl={{ antialias: true }} dpr={[1, 2]}>
        <color attach="background" args={['#eef1f4']} />
        <hemisphereLight args={['#ffffff', '#c7bcaa', 1.05]} />
        <directionalLight position={[cx + 2, h + 3, cz + 3]} intensity={1.6} />
        <gridHelper args={[grid, grid * 10, '#94a3b8', '#cbd5e1']} />
        <ObjectModel object={preview} outline="#334155" outlineOpacity={0.45} highlightId={highlightId ?? undefined} />
        <OrbitControls
          makeDefault
          enableDamping
          dampingFactor={0.1}
          target={center}
          minDistance={0.25}
          maxDistance={40}
          maxPolarAngle={Math.PI / 2 + 0.3}
        />
      </Canvas>
      <span className="me-preview-hint">Потяните мышью — повернуть · колесо — масштаб</span>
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

  const addBox = () => {
    const bb = partsBBox(parts);
    const cx = parts.length ? round1((bb.minX + bb.maxX) / 2) : 0;
    const cz = parts.length ? round1(bb.maxZ + 15 + 5) : 0;
    const part: ModelPart = { id: uid('mp'), y0: 0, y1: 30, points: rectPoints(30, 30, cx, cz) };
    applyParts([...parts, part]);
    setSelectedId(part.id);
  };

  const addContour = () => {
    const bb = partsBBox(parts);
    const cx = parts.length ? round1((bb.minX + bb.maxX) / 2) : 0;
    const cz = parts.length ? round1(bb.maxZ + 25) : 0;
    // Г-образный контур 40×40 см с вырезом 20×20 — сразу видно, что это не коробка
    const raw: ModelPt[] = [
      { x: 0, z: 0 },
      { x: 40, z: 0 },
      { x: 40, z: 20 },
      { x: 20, z: 20 },
      { x: 20, z: 40 },
      { x: 0, z: 40 },
    ];
    const points = raw.map((p) => ({ x: round1(p.x - 20 + cx), z: round1(p.z - 20 + cz) }));
    const part: ModelPart = { id: uid('mp'), y0: 0, y1: 60, points };
    applyParts([...parts, part]);
    setSelectedId(part.id);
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
            <ModelPreview object={obj} parts={parts} highlightId={selected?.id} />

            <div className="me-add-row">
              <button type="button" className="btn btn-sm" onClick={addBox} title="Добавить прямоугольный брусок (кубик) 30×30×30 см">
                ＋ Кубик
              </button>
              <button type="button" className="btn btn-sm" onClick={addContour} title="Добавить Г-образный контур — его можно двигать по вершинам, выдавливать и вдавливать">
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
              Часть — это призма: контур на плане (X — вправо, Z — вниз) и высота от пола. «Выдавить» расширяет контур наружу,
              «Вдавить» сужает его; кнопки высоты поднимают и опускают верх или низ. Для столкновений, зазоров и проверок
              используется габаритный прямоугольник, а на плане и в 3D видна настоящая форма.
            </div>
          </div>

          <div className="me-right">
            {selected ? (
              <PartPanel
                key={selected.id}
                part={selected}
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
  objectColor,
  swatchColor,
  step,
  onStep,
  onChange,
}: {
  part: ModelPart;
  objectColor: string;
  swatchColor: string;
  step: number;
  onStep: (v: number) => void;
  onChange: (fn: (p: ModelPart) => ModelPart) => void;
}) {
  const rect = useMemo(() => rectInfo(part.points), [part.points]);
  const setPoints = (points: ModelPt[]) => onChange((p) => ({ ...p, points: points.map((q) => ({ x: q.x, z: q.z })) }));

  const setHeight = (y0: number, y1: number) =>
    onChange((p) => ({ ...p, y0: clamp(round1(y0), 0, MAX_Y - 1), y1: clamp(round1(y1), clamp(round1(y0), 0, MAX_Y - 1) + 1, MAX_Y) }));

  const moveTop = (d: number) => onChange((p) => ({ ...p, y1: clamp(round1(p.y1 + d), p.y0 + 1, MAX_Y) }));
  const moveBottom = (d: number) => onChange((p) => ({ ...p, y0: clamp(round1(p.y0 + d), 0, p.y1 - 1) }));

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
  const setRect = (w: number, d: number, cx: number, cz: number) => {
    setPoints(rectPoints(clamp(round1(w), 1, 5000), clamp(round1(d), 1, 5000), round1(cx), round1(cz)));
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

      <div className="me-section-title">Форма</div>
      {rect && (
        <>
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
          <div className="row-2">
            <Field label="Центр X, см" title="Смещение центра части относительно центра габаритов объекта (вправо — плюс)">
              <NumInput
                value={round1(rect.cx)}
                onChange={(v) => setRect(rectW, rectD, v ?? rect.cx, rect.cz)}
                suffix="см"
              />
            </Field>
            <Field label="Центр Z, см" title="Смещение центра части относительно центра габаритов объекта (вперёд/вниз — плюс)">
              <NumInput
                value={round1(rect.cz)}
                onChange={(v) => setRect(rectW, rectD, rect.cx, v ?? rect.cz)}
                suffix="см"
              />
            </Field>
          </div>
        </>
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

      <div className="me-section-title">Высота от пола</div>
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
        Высота части: {part.y0}–{part.y1} см (сама часть {(round1(part.y1 - part.y0))} см). Шаг изменения — {step} см.
      </div>
    </div>
  );
}
