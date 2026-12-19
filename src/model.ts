import type { ModelPart, ModelPt, RoomObject } from './types';

const round1 = (v: number) => Math.round(v * 10) / 10;
const clampNum = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));
const numOr = (v: unknown, fallback: number) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);

/** Явные части модели или один неявный параллелепипед по габаритам объекта */
export function objectParts(o: RoomObject): ModelPart[] {
  if (o.parts && o.parts.length) return o.parts;
  const hw = o.width / 2;
  const hd = o.depth / 2;
  return [
    {
      id: `${o.id}_box`,
      color: o.color,
      y0: 0,
      y1: o.height,
      points: [
        { x: -hw, z: -hd },
        { x: hw, z: -hd },
        { x: hw, z: hd },
        { x: -hw, z: hd },
      ],
    },
  ];
}

/**
 * Приводит модель к инварианту: локальный (0,0) — центр габаритного прямоугольника частей,
 * width/depth/height — его размеры. Объект сдвигается так, чтобы модель осталась на том же
 * месте комнаты. Объект без частей возвращается как есть.
 */
export function normalizeModel(o: RoomObject): RoomObject {
  if (!o.parts || !o.parts.length) return o;
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  let maxY = 1;
  for (const p of o.parts) {
    for (const pt of p.points) {
      if (pt.x < minX) minX = pt.x;
      if (pt.x > maxX) maxX = pt.x;
      if (pt.z < minZ) minZ = pt.z;
      if (pt.z > maxZ) maxZ = pt.z;
    }
    if (p.y1 > maxY) maxY = p.y1;
  }
  if (!Number.isFinite(minX) || !Number.isFinite(minZ)) return o;
  const cx = (minX + maxX) / 2;
  const cz = (minZ + maxZ) / 2;
  const r = (o.rotation * Math.PI) / 180;
  const c = Math.cos(r);
  const s = Math.sin(r);
  const parts: ModelPart[] = o.parts.map((p) => ({
    ...p,
    y0: round1(p.y0),
    y1: round1(p.y1),
    points: p.points.map((pt) => ({ x: Math.round((pt.x - cx) * 100) / 100, z: Math.round((pt.z - cz) * 100) / 100 })),
  }));
  return {
    ...o,
    parts,
    x: round1(o.x + cx * c + cz * s),
    z: round1(o.z - cx * s + cz * c),
    width: Math.max(1, round1(maxX - minX)),
    depth: Math.max(1, round1(maxZ - minZ)),
    height: Math.max(1, round1(maxY)),
  };
}

/** Центр тяжести многоугольника (среднее вершин) */
export function polygonCentroid(points: ModelPt[]): ModelPt {
  let x = 0;
  let z = 0;
  for (const p of points) {
    x += p.x;
    z += p.z;
  }
  const n = Math.max(1, points.length);
  return { x: x / n, z: z / n };
}

/**
 * Выдавливает (delta > 0) или вдавливает (delta < 0) контур наружу/внутрь от его рёбер.
 * Работает и для выпуклых, и для вогнутых контуров; слишком сильное вдавливание не схлопывает фигуру.
 */
export function offsetPolygon(points: ModelPt[], delta: number): ModelPt[] {
  const n = points.length;
  if (n < 3 || delta === 0) return points.map((p) => ({ ...p }));
  let area = 0;
  for (let i = 0; i < n; i++) {
    const a = points[i];
    const b = points[(i + 1) % n];
    area += a.x * b.z - b.x * a.z;
  }
  const orient = area >= 0 ? 1 : -1;
  const normal = (a: ModelPt, b: ModelPt) => {
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const len = Math.hypot(dx, dz) || 1;
    return { x: (orient * dz) / len, z: (-orient * dx) / len };
  };
  const out: ModelPt[] = [];
  for (let i = 0; i < n; i++) {
    const prev = points[(i - 1 + n) % n];
    const cur = points[i];
    const next = points[(i + 1) % n];
    const n1 = normal(prev, cur);
    const n2 = normal(cur, next);
    let mx = n1.x + n2.x;
    let mz = n1.z + n2.z;
    const ml = Math.hypot(mx, mz);
    if (ml < 1e-6) {
      out.push({ x: round1(cur.x + n1.x * delta), z: round1(cur.z + n1.z * delta) });
      continue;
    }
    mx /= ml;
    mz /= ml;
    const cosHalf = Math.max(0.3, mx * n1.x + mz * n1.z);
    const dist = delta / cosHalf;
    out.push({ x: Math.round((cur.x + mx * dist) * 10) / 10, z: Math.round((cur.z + mz * dist) * 10) / 10 });
  }
  // вдавливание не должно схлопнуть контур в точку
  if (delta < 0) {
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (const p of out) {
      minX = Math.min(minX, p.x);
      maxX = Math.max(maxX, p.x);
      minZ = Math.min(minZ, p.z);
      maxZ = Math.max(maxZ, p.z);
    }
    if (maxX - minX < 4 || maxZ - minZ < 4) return points.map((p) => ({ ...p }));
  }
  return out;
}

/** Габариты набора частей в локальных координатах (см) */
export function partsBBox(parts: ModelPart[]): { minX: number; maxX: number; minZ: number; maxZ: number; maxY: number } {
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  let maxY = 1;
  for (const p of parts) {
    for (const pt of p.points) {
      if (pt.x < minX) minX = pt.x;
      if (pt.x > maxX) maxX = pt.x;
      if (pt.z < minZ) minZ = pt.z;
      if (pt.z > maxZ) maxZ = pt.z;
    }
    if (p.y1 > maxY) maxY = p.y1;
  }
  if (!Number.isFinite(minX)) return { minX: 0, maxX: 0, minZ: 0, maxZ: 0, maxY };
  return { minX, maxX, minZ, maxZ, maxY };
}

/** Если контур — осевой прямоугольник из 4 точек, возвращает его размеры и центр */
export function rectInfo(points: ModelPt[]): { cx: number; cz: number; w: number; d: number } | null {
  if (points.length !== 4) return null;
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const p of points) {
    minX = Math.min(minX, p.x);
    maxX = Math.max(maxX, p.x);
    minZ = Math.min(minZ, p.z);
    maxZ = Math.max(maxZ, p.z);
  }
  const w = maxX - minX;
  const d = maxZ - minZ;
  if (w < 0.5 || d < 0.5) return null;
  // все четыре угла прямоугольника должны присутствовать
  const corners = [
    [minX, minZ],
    [maxX, minZ],
    [maxX, maxZ],
    [minX, maxZ],
  ];
  for (const [cx, cz] of corners) {
    if (!points.some((p) => Math.abs(p.x - cx) < 0.06 && Math.abs(p.z - cz) < 0.06)) return null;
  }
  return { cx: (minX + maxX) / 2, cz: (minZ + maxZ) / 2, w, d };
}

/** Область контура (для проверок и подписей) */
export function polygonArea(points: ModelPt[]): number {
  let a = 0;
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    const q = points[(i + 1) % points.length];
    a += p.x * q.z - q.x * p.z;
  }
  return Math.abs(a) / 2;
}

/** Прямоугольный контур w×d с центром (cx, cz) */
export function rectPoints(w: number, d: number, cx = 0, cz = 0): ModelPt[] {
  const hw = w / 2;
  const hd = d / 2;
  return [
    { x: cx - hw, z: cz - hd },
    { x: cx + hw, z: cz - hd },
    { x: cx + hw, z: cz + hd },
    { x: cx - hw, z: cz + hd },
  ];
}

/** Разбор частей модели из JSON (импорт/ссылка): битые части отбрасываются */
export function parseParts(raw: unknown): ModelPart[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const parts: ModelPart[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const p = item as Record<string, unknown>;
    const ptsRaw = Array.isArray(p.points) ? p.points : [];
    const points: ModelPt[] = [];
    for (const q of ptsRaw) {
      if (!q || typeof q !== 'object') continue;
      const qq = q as Record<string, unknown>;
      const x = numOr(qq.x, NaN);
      const z = numOr(qq.z, NaN);
      if (!Number.isFinite(x) || !Number.isFinite(z)) continue;
      points.push({ x: clampNum(x, -5000, 5000), z: clampNum(z, -5000, 5000) });
    }
    if (points.length < 3) continue;
    const y0 = clampNum(numOr(p.y0, 0), 0, 600);
    const y1 = clampNum(numOr(p.y1, y0 + 40), y0 + 1, 600);
    const color = typeof p.color === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(p.color) ? p.color : undefined;
    parts.push({
      id: typeof p.id === 'string' && p.id ? p.id : `mp_${parts.length}_${Math.floor(Math.random() * 1e9).toString(36)}`,
      color,
      y0,
      y1,
      points,
    });
  }
  return parts.length ? parts : undefined;
}
