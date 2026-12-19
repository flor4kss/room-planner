import { useEffect, useMemo, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import { usePlanner } from '../store';
import type { Analysis } from '../analysis';
import type { Opening, Outlet, RoomObject, WallId } from '../types';
import { WALL_NAMES, WALL_SHORT, clamp, fmtNum, round1, wallLength } from '../defaults';
import { doorZoneInfo, wallFrame, wallPoint, zonePolygon, type Pt } from '../geometry';
import { objectParts } from '../model';

interface View {
  x: number;
  y: number;
  w: number;
  h: number;
  scale: number;
}

type Drag =
  | { type: 'object'; id: string; dx: number; dz: number }
  | { type: 'rotate'; id: string }
  | { type: 'opening'; id: string; grab: number }
  | { type: 'outlet'; id: string; grab: number };

function textColor(hex: string): string {
  const c = hex.replace('#', '');
  if (c.length !== 6) return '#0f172a';
  const r = parseInt(c.slice(0, 2), 16);
  const g = parseInt(c.slice(2, 4), 16);
  const b = parseInt(c.slice(4, 6), 16);
  const lum = 0.299 * r + 0.587 * g + 0.114 * b;
  return lum > 150 ? 'rgba(15,23,42,0.88)' : 'rgba(255,255,255,0.96)';
}

function polyPoints(pts: Pt[]): string {
  return pts.map((p) => `${round1(p.x)},${round1(p.z)}`).join(' ');
}

function solidSpans(len: number, openings: Opening[]): [number, number][] {
  const gaps = openings
    .map((o) => [clamp(o.offset, 0, len), clamp(o.offset + o.width, 0, len)] as [number, number])
    .filter(([a, b]) => b - a > 0.01)
    .sort((a, b) => a[0] - b[0]);
  const spans: [number, number][] = [];
  let cur = 0;
  for (const [a, b] of gaps) {
    if (a > cur + 0.01) spans.push([cur, a]);
    cur = Math.max(cur, b);
  }
  if (cur < len - 0.01) spans.push([cur, len]);
  return spans;
}

const OUTLET_ROT: Record<WallId, number> = { north: 0, south: 180, west: -90, east: 90 };

export function Plan2D({ analysis }: { analysis: Analysis }) {
  const room = usePlanner((s) => s.room);
  const objects = usePlanner((s) => s.objects);
  const openings = usePlanner((s) => s.openings);
  const outlets = usePlanner((s) => s.outlets);
  const selection = usePlanner((s) => s.selection);
  const select = usePlanner((s) => s.select);

  const wrapRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const dragRef = useRef<Drag | null>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const update = () => setSize({ w: el.clientWidth, h: el.clientHeight });
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const view: View | null = useMemo(() => {
    if (size.w < 20 || size.h < 20) return null;
    const availW = Math.max(60, size.w - 128);
    const availH = Math.max(60, size.h - 128);
    const scale = Math.max(0.01, Math.min(availW / room.width, availH / room.depth));
    const w = size.w / scale;
    const h = size.h / scale;
    return { x: room.width / 2 - w / 2, y: room.depth / 2 - h / 2, w, h, scale };
  }, [size, room.width, room.depth]);

  const viewRef = useRef<View | null>(null);
  viewRef.current = view;

  const toCm = (e: { clientX: number; clientY: number }): Pt | null => {
    const svg = svgRef.current;
    const v = viewRef.current;
    if (!svg || !v) return null;
    const r = svg.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) return null;
    return {
      x: v.x + ((e.clientX - r.left) * v.w) / r.width,
      z: v.y + ((e.clientY - r.top) * v.h) / r.height,
    };
  };

  const capture = (e: ReactPointerEvent) => {
    try {
      svgRef.current?.setPointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
  };

  const onSvgPointerMove = (e: ReactPointerEvent<SVGSVGElement>) => {
    const d = dragRef.current;
    if (!d) return;
    const p = toCm(e);
    if (!p) return;
    const st = usePlanner.getState();
    if (d.type === 'object') {
      const step = e.shiftKey ? 10 : 1;
      const snap = (v: number) => Math.round(v / step) * step;
      st.updateObject(d.id, { x: round1(snap(p.x - d.dx)), z: round1(snap(p.z - d.dz)) });
    } else if (d.type === 'rotate') {
      const o = st.objects.find((x) => x.id === d.id);
      if (!o) return;
      let ang = (Math.atan2(p.x - o.x, p.z - o.z) * 180) / Math.PI;
      const step = e.shiftKey ? 1 : 15;
      ang = Math.round(ang / step) * step;
      st.updateObject(d.id, { rotation: ang });
    } else if (d.type === 'opening') {
      const o = st.openings.find((x) => x.id === d.id);
      if (!o) return;
      const f = wallFrame(st.room, o.wall);
      const along = (p.x - f.a.x) * f.dir.x + (p.z - f.a.z) * f.dir.z;
      const max = Math.max(0, f.length - o.width);
      let off = along - d.grab;
      off = e.shiftKey ? Math.round(off / 10) * 10 : Math.round(off);
      st.updateOpening(d.id, { offset: round1(clamp(off, 0, max)) });
    } else if (d.type === 'outlet') {
      const u = st.outlets.find((x) => x.id === d.id);
      if (!u) return;
      const f = wallFrame(st.room, u.wall);
      const along = (p.x - f.a.x) * f.dir.x + (p.z - f.a.z) * f.dir.z;
      let off = along - d.grab;
      off = e.shiftKey ? Math.round(off / 10) * 10 : Math.round(off);
      st.updateOutlet(d.id, { offset: round1(clamp(off, 0, f.length)) });
    }
  };

  const onSvgPointerUp = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (!dragRef.current) return;
    dragRef.current = null;
    try {
      svgRef.current?.releasePointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
  };

  const startObjectDrag = (e: ReactPointerEvent, o: RoomObject) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    const p = toCm(e);
    if (!p) return;
    select({ kind: 'object', id: o.id });
    dragRef.current = { type: 'object', id: o.id, dx: p.x - o.x, dz: p.z - o.z };
    capture(e);
  };

  const startRotate = (e: ReactPointerEvent, o: RoomObject) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    select({ kind: 'object', id: o.id });
    dragRef.current = { type: 'rotate', id: o.id };
    capture(e);
  };

  const startOpeningDrag = (e: ReactPointerEvent, op: Opening) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    const p = toCm(e);
    if (!p) return;
    const st = usePlanner.getState();
    const f = wallFrame(st.room, op.wall);
    const along = (p.x - f.a.x) * f.dir.x + (p.z - f.a.z) * f.dir.z;
    select({ kind: 'opening', id: op.id });
    dragRef.current = { type: 'opening', id: op.id, grab: along - op.offset };
    capture(e);
  };

  const startOutletDrag = (e: ReactPointerEvent, u: Outlet) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    const p = toCm(e);
    if (!p) return;
    const st = usePlanner.getState();
    const f = wallFrame(st.room, u.wall);
    const along = (p.x - f.a.x) * f.dir.x + (p.z - f.a.z) * f.dir.z;
    select({ kind: 'outlet', id: u.id });
    dragRef.current = { type: 'outlet', id: u.id, grab: along - u.offset };
    capture(e);
  };

  const zones = useMemo(() => {
    const list: {
      key: string;
      pts: Pt[];
      conflict: boolean;
      kind: 'object' | 'door';
      selected: boolean;
    }[] = [];
    for (const o of objects) {
      const pts = zonePolygon(o);
      if (!pts) continue;
      const key = `obj:${o.id}`;
      list.push({
        key,
        pts,
        conflict: Boolean(analysis.zoneConflict[key]),
        kind: 'object',
        selected: selection?.kind === 'object' && selection.id === o.id,
      });
    }
    for (const op of openings) {
      if (op.kind !== 'door' || op.doorSwing.startsWith('out')) continue;
      const info = doorZoneInfo(op, room);
      if (!info) continue;
      const key = `door:${op.id}`;
      list.push({
        key,
        pts: info.polygon,
        conflict: Boolean(analysis.zoneConflict[key]),
        kind: 'door',
        selected: selection?.kind === 'opening' && selection.id === op.id,
      });
    }
    return list;
  }, [objects, openings, room, analysis, selection]);

  if (!view) {
    return <div className="plan-wrap" ref={wrapRef} />;
  }

  const u = 1 / view.scale; // см на пиксель — для экранных размеров
  const t = 8 * u; // толщина стен на плане (8 px)
  const W = room.width;
  const D = room.depth;
  const fontSize = 11.5 * u;

  const gridLines: { x1: number; y1: number; x2: number; y2: number; major: boolean }[] = [];
  const gridStep = W > 1500 || D > 1500 ? 50 : 10;
  const majorStep = gridStep === 10 ? 100 : 500;
  for (let x = gridStep; x < W - 0.01; x += gridStep) {
    gridLines.push({ x1: x, y1: 0, x2: x, y2: D, major: Math.abs(x % majorStep) < 0.01 });
  }
  for (let z = gridStep; z < D - 0.01; z += gridStep) {
    gridLines.push({ x1: 0, y1: z, x2: W, y2: z, major: Math.abs(z % majorStep) < 0.01 });
  }

  const ordered = [...objects].sort((a, b) => {
    const sa = selection?.kind === 'object' && selection.id === a.id ? 1 : 0;
    const sb = selection?.kind === 'object' && selection.id === b.id ? 1 : 0;
    return sa - sb;
  });

  const wallIsHorizontal = (w: WallId) => w === 'north' || w === 'south';

  return (
    <div className="plan-wrap" ref={wrapRef}>
      <svg
        ref={svgRef}
        className="plan-svg"
        viewBox={`${view.x} ${view.y} ${view.w} ${view.h}`}
        preserveAspectRatio="xMidYMid meet"
        onPointerMove={onSvgPointerMove}
        onPointerUp={onSvgPointerUp}
        onPointerCancel={onSvgPointerUp}
        onPointerDown={(e) => {
          if ((e.target as Element).getAttribute('data-bg') === '1') select(null);
        }}
      >
        <rect data-bg="1" x={view.x} y={view.y} width={view.w} height={view.h} fill="#eef1f4" />
        <rect data-bg="1" x={0} y={0} width={W} height={D} fill="#fbf9f4" />

        {/* сетка */}
        <g pointerEvents="none">
          {gridLines.map((l, i) => (
            <line
              key={i}
              x1={l.x1}
              y1={l.y1}
              x2={l.x2}
              y2={l.y2}
              stroke={l.major ? '#d5cfc1' : '#eae6dc'}
              strokeWidth={l.major ? 1.1 : 1}
              vectorEffect="non-scaling-stroke"
            />
          ))}
        </g>

        {/* зоны открывания */}
        <g pointerEvents="none">
          {zones.map((z) => {
            const stroke = z.conflict ? '#dc2626' : z.kind === 'door' ? '#4f46e5' : '#d97706';
            const fill = z.conflict ? '#ef4444' : z.kind === 'door' ? '#6366f1' : '#f59e0b';
            const fillOpacity = z.conflict ? 0.22 : z.kind === 'door' ? 0.11 : 0.17;
            return (
              <polygon
                key={z.key}
                points={polyPoints(z.pts)}
                fill={fill}
                fillOpacity={z.selected ? fillOpacity + 0.1 : fillOpacity}
                stroke={stroke}
                strokeWidth={z.selected ? 2 : 1.3}
                strokeDasharray={z.kind === 'door' ? '5 3' : undefined}
                strokeLinejoin="round"
                vectorEffect="non-scaling-stroke"
              />
            );
          })}
        </g>

        {/* полотна дверей */}
        <g pointerEvents="none">
          {openings.map((op) => {
            if (op.kind !== 'door' || op.doorSwing === 'none' || op.doorSwing.startsWith('out')) return null;
            const info = doorZoneInfo(op, room);
            if (!info || !info.hinge || !info.leafEnd) return null;
            const col = analysis.zoneConflict[`door:${op.id}`] ? '#dc2626' : '#9a6b3f';
            return (
              <g key={`leaf-${op.id}`}>
                <line
                  x1={info.hinge.x}
                  y1={info.hinge.z}
                  x2={info.leafEnd.x}
                  y2={info.leafEnd.z}
                  stroke={col}
                  strokeWidth={4}
                  strokeLinecap="round"
                  vectorEffect="non-scaling-stroke"
                />
                <circle cx={info.hinge.x} cy={info.hinge.z} r={2.4 * u} fill={col} />
              </g>
            );
          })}
        </g>

        {/* стены */}
        <g pointerEvents="none">
          {(['north', 'south', 'west', 'east'] as WallId[]).map((wall) => {
            const len = wallLength(room, wall);
            const spans = solidSpans(len, openings.filter((o) => o.wall === wall));
            return spans.map(([a, b], i) => {
              let x = 0;
              let y = 0;
              let w = 0;
              let h = 0;
              if (wall === 'north') {
                x = a;
                y = -t;
                w = b - a;
                h = t;
              } else if (wall === 'south') {
                x = a;
                y = D;
                w = b - a;
                h = t;
              } else if (wall === 'west') {
                x = -t;
                y = a;
                w = t;
                h = b - a;
              } else {
                x = W;
                y = a;
                w = t;
                h = b - a;
              }
              return <rect key={`${wall}-${i}`} x={x} y={y} width={w} height={h} fill="#7b8492" />;
            });
          })}
        </g>

        {/* окна (стекло) */}
        <g pointerEvents="none">
          {openings.map((op) => {
            if (op.kind !== 'window') return null;
            const f = wallFrame(room, op.wall);
            const a = clamp(op.offset, 0, f.length);
            const b = clamp(op.offset + op.width, 0, f.length);
            const sel = selection?.kind === 'opening' && selection.id === op.id;
            const rect =
              op.wall === 'north'
                ? { x: a, y: -t, w: b - a, h: t }
                : op.wall === 'south'
                  ? { x: a, y: D, w: b - a, h: t }
                  : op.wall === 'west'
                    ? { x: -t, y: a, w: t, h: b - a }
                    : { x: W, y: a, w: t, h: b - a };
            return (
              <g key={`glass-${op.id}`}>
                <rect x={rect.x} y={rect.y} width={rect.w} height={rect.h} fill="#cfe9fb" stroke="#2f7fd1" strokeWidth={1.3} vectorEffect="non-scaling-stroke" />
                {wallIsHorizontal(op.wall) ? (
                  <line x1={a} y1={op.wall === 'north' ? -t / 2 : D + t / 2} x2={b} y2={op.wall === 'north' ? -t / 2 : D + t / 2} stroke="#7fb8e6" strokeWidth={1} vectorEffect="non-scaling-stroke" />
                ) : (
                  <line x1={op.wall === 'west' ? -t / 2 : W + t / 2} y1={a} x2={op.wall === 'west' ? -t / 2 : W + t / 2} y2={b} stroke="#7fb8e6" strokeWidth={1} vectorEffect="non-scaling-stroke" />
                )}
                {sel && (
                  <rect x={rect.x - 2 * u} y={rect.y - 2 * u} width={rect.w + 4 * u} height={rect.h + 4 * u} fill="none" stroke="#2563eb" strokeWidth={2.2} vectorEffect="non-scaling-stroke" />
                )}
              </g>
            );
          })}
        </g>

        {/* кликабельные/перетаскиваемые проёмы и розетки */}
        <g>
          {openings.map((op) => {
            const f = wallFrame(room, op.wall);
            const a = clamp(op.offset, 0, f.length);
            const b = clamp(op.offset + op.width, 0, f.length);
            const sel = selection?.kind === 'opening' && selection.id === op.id;
            const hit =
              op.wall === 'north'
                ? { x: a, y: -t - 3 * u, w: Math.max(b - a, 6 * u), h: t + 6 * u }
                : op.wall === 'south'
                  ? { x: a, y: D - 3 * u, w: Math.max(b - a, 6 * u), h: t + 6 * u }
                  : op.wall === 'west'
                    ? { x: -t - 3 * u, y: a, w: t + 6 * u, h: Math.max(b - a, 6 * u) }
                    : { x: W - 3 * u, y: a, w: t + 6 * u, h: Math.max(b - a, 6 * u) };
            return (
              <g key={`hit-${op.id}`}>
                {op.kind === 'door' && (
                  <rect
                    x={wallIsHorizontal(op.wall) ? a : op.wall === 'west' ? -t : W}
                    y={wallIsHorizontal(op.wall) ? (op.wall === 'north' ? -t : D) : a}
                    width={wallIsHorizontal(op.wall) ? b - a : t}
                    height={wallIsHorizontal(op.wall) ? t : b - a}
                    fill="#ddd8cd"
                  />
                )}
                <rect
                  x={hit.x}
                  y={hit.y}
                  width={hit.w}
                  height={hit.h}
                  fill="transparent"
                  style={{ cursor: wallIsHorizontal(op.wall) ? 'ew-resize' : 'ns-resize' }}
                  onPointerDown={(e) => startOpeningDrag(e, op)}
                />
                {sel && op.kind === 'door' && (
                  <rect
                    x={wallIsHorizontal(op.wall) ? a : op.wall === 'west' ? -t - 2 * u : W - 2 * u}
                    y={wallIsHorizontal(op.wall) ? (op.wall === 'north' ? -t - 2 * u : D - 2 * u) : a}
                    width={wallIsHorizontal(op.wall) ? b - a : t + 4 * u}
                    height={wallIsHorizontal(op.wall) ? t + 4 * u : b - a}
                    fill="none"
                    stroke="#2563eb"
                    strokeWidth={2.2}
                    pointerEvents="none"
                    vectorEffect="non-scaling-stroke"
                  />
                )}
              </g>
            );
          })}
        </g>

        {/* объекты */}
        <g>
          {ordered.map((o) => {
            const sel = selection?.kind === 'object' && selection.id === o.id;
            const status = analysis.objectStatus[o.id] ?? 'ok';
            const stroke = sel ? '#2563eb' : status === 'error' ? '#dc2626' : status === 'warning' ? '#d97706' : 'rgba(15,23,42,0.5)';
            const c = Math.max(0, o.clearance);
            const tw = 4.5 * u;
            const label = o.name.length > 24 ? `${o.name.slice(0, 22)}…` : o.name;
            return (
              <g
                key={o.id}
                transform={`translate(${o.x} ${o.z}) rotate(${-o.rotation})`}
                style={{ cursor: 'move' }}
                onPointerDown={(e) => startObjectDrag(e, o)}
              >
                {c > 0 && (
                  <rect
                    x={-o.width / 2 - c}
                    y={-o.depth / 2 - c}
                    width={o.width + 2 * c}
                    height={o.depth + 2 * c}
                    fill="none"
                    stroke={status === 'error' ? '#dc2626' : '#f97316'}
                    strokeWidth={1.2}
                    strokeDasharray="4 3"
                    opacity={0.85}
                    pointerEvents="none"
                    vectorEffect="non-scaling-stroke"
                  />
                )}
                {o.parts?.length ? (
                  <>
                    {/* невидимый габаритный прямоугольник — чтобы объект можно было тащить и за пустые места внутри габаритов */}
                    <rect x={-o.width / 2} y={-o.depth / 2} width={o.width} height={o.depth} fill="transparent" />
                    {objectParts(o).map((p) => (
                      <polygon
                        key={p.id}
                        points={p.points.map((pt) => `${pt.x},${pt.z}`).join(' ')}
                        fill={p.color ?? o.color}
                        stroke={stroke}
                        strokeWidth={sel ? 2 : 1.1}
                        strokeLinejoin="round"
                        vectorEffect="non-scaling-stroke"
                      />
                    ))}
                  </>
                ) : (
                  <rect
                    x={-o.width / 2}
                    y={-o.depth / 2}
                    width={o.width}
                    height={o.depth}
                    fill={o.color}
                    stroke={stroke}
                    strokeWidth={sel ? 2.4 : 1.3}
                    vectorEffect="non-scaling-stroke"
                  />
                )}
                {/* метка переда */}
                <polygon
                  points={`${-tw},${o.depth / 2} ${tw},${o.depth / 2} 0,${o.depth / 2 - tw * 1.5}`}
                  fill="rgba(15,23,42,0.28)"
                  pointerEvents="none"
                />
                <text
                  x={0}
                  y={0}
                  textAnchor="middle"
                  dominantBaseline="central"
                  fontSize={fontSize}
                  fontWeight={600}
                  fill={textColor(o.color)}
                  pointerEvents="none"
                >
                  {label}
                </text>
                {sel && (
                  <g>
                    <line
                      x1={0}
                      y1={o.depth / 2 + 2 * u}
                      x2={0}
                      y2={o.depth / 2 + 22 * u}
                      stroke="#2563eb"
                      strokeWidth={1.6}
                      pointerEvents="none"
                      vectorEffect="non-scaling-stroke"
                    />
                    <circle
                      cx={0}
                      cy={o.depth / 2 + 28 * u}
                      r={6.5 * u}
                      fill="#ffffff"
                      stroke="#2563eb"
                      strokeWidth={2.2}
                      style={{ cursor: 'grab' }}
                      vectorEffect="non-scaling-stroke"
                      onPointerDown={(e) => startRotate(e, o)}
                    >
                      <title>Повернуть (Shift — шаг 1°)</title>
                    </circle>
                  </g>
                )}
              </g>
            );
          })}
        </g>

        {/* розетки */}
        <g>
          {outlets.map((out) => {
            const p = wallPoint(room, out.wall, out.offset);
            const f = wallFrame(room, out.wall);
            const sel = selection?.kind === 'outlet' && selection.id === out.id;
            const blocked = Boolean(analysis.outletBlocked[out.id]);
            const strokeCol = sel ? '#2563eb' : blocked ? '#d97706' : '#334155';
            const s = u;
            return (
              <g key={out.id} transform={`translate(${p.x} ${p.z})`}>
                <g transform={`rotate(${OUTLET_ROT[out.wall]} ${0} ${0})`} style={{ cursor: 'grab' }} onPointerDown={(e) => startOutletDrag(e, out)}>
                  <rect x={-13 * s} y={-12 * s} width={26 * s} height={24 * s} fill="transparent" />
                  <rect
                    x={-9.5 * s}
                    y={-5.5 * s}
                    width={19 * s}
                    height={11 * s}
                    rx={2.6 * s}
                    fill={blocked ? '#fef3c7' : '#ffffff'}
                    stroke={strokeCol}
                    strokeWidth={sel ? 2.2 : 1.4}
                    vectorEffect="non-scaling-stroke"
                  />
                  <circle cx={-3 * s} cy={0.4 * s} r={1.5 * s} fill={strokeCol} />
                  <circle cx={3 * s} cy={0.4 * s} r={1.5 * s} fill={strokeCol} />
                </g>
                <text
                  x={f.inward.x * 13 * s}
                  y={f.inward.z * 13 * s}
                  textAnchor="middle"
                  dominantBaseline="central"
                  fontSize={9.5 * s}
                  fill={blocked ? '#b45309' : '#475569'}
                  fontWeight={600}
                >
                  {fmtNum(out.height)}
                  <title>
                    Розетка: {WALL_NAMES[out.wall]} стена, смещение {fmtNum(out.offset)} см, высота {fmtNum(out.height)} см
                  </title>
                </text>
              </g>
            );
          })}
        </g>

        {/* подписи: стороны света и размеры */}
        <g pointerEvents="none" fill="#64748b" fontSize={11 * u} fontWeight={700}>
          <text x={W / 2} y={-t - 9 * u} textAnchor="middle">
            {WALL_SHORT.north}
          </text>
          <text x={W / 2} y={D + t + 17 * u} textAnchor="middle">
            {WALL_SHORT.south}
          </text>
          <text x={-t - 10 * u} y={D / 2} textAnchor="middle" dominantBaseline="central">
            {WALL_SHORT.west}
          </text>
          <text x={W + t + 11 * u} y={D / 2} textAnchor="middle" dominantBaseline="central">
            {WALL_SHORT.east}
          </text>
        </g>
        <g pointerEvents="none" stroke="#94a3b8" strokeWidth={1} vectorEffect="non-scaling-stroke">
          {/* ширина */}
          <line x1={0} y1={-t - 24 * u} x2={W} y2={-t - 24 * u} vectorEffect="non-scaling-stroke" />
          <line x1={0} y1={-t - 29 * u} x2={0} y2={-t - 19 * u} vectorEffect="non-scaling-stroke" />
          <line x1={W} y1={-t - 29 * u} x2={W} y2={-t - 19 * u} vectorEffect="non-scaling-stroke" />
          {/* глубина */}
          <line x1={-t - 24 * u} y1={0} x2={-t - 24 * u} y2={D} vectorEffect="non-scaling-stroke" />
          <line x1={-t - 29 * u} y1={0} x2={-t - 19 * u} y2={0} vectorEffect="non-scaling-stroke" />
          <line x1={-t - 29 * u} y1={D} x2={-t - 19 * u} y2={D} vectorEffect="non-scaling-stroke" />
        </g>
        <g pointerEvents="none" fill="#334155" fontSize={12.5 * u} fontWeight={700}>
          <text x={W / 2} y={-t - 32 * u} textAnchor="middle">
            {fmtNum(W)} см
          </text>
          <text x={-t - 32 * u} y={D / 2} textAnchor="middle" transform={`rotate(-90 ${-t - 32 * u} ${D / 2})`}>
            {fmtNum(D)} см
          </text>
        </g>
      </svg>

      {objects.length === 0 && (
        <div className="plan-empty">
          Создайте первый объект в панели слева: название, габариты, зона открывания — и нажмите «Добавить в комнату».
        </div>
      )}
    </div>
  );
}
