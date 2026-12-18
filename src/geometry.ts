import type { Opening, Outlet, Room, RoomObject, WallId } from './types';
import { clamp } from './defaults';

export interface Pt {
  x: number;
  z: number;
}

export interface WallFrame {
  a: Pt; // начало стены (offset = 0)
  dir: Pt; // единичное направление вдоль стены
  inward: Pt; // единичная нормаль внутрь комнаты
  out: Pt; // единичная нормаль наружу
  length: number;
}

export function wallFrame(room: Pick<Room, 'width' | 'depth'>, wall: WallId): WallFrame {
  const { width: W, depth: D } = room;
  switch (wall) {
    case 'north':
      return { a: { x: 0, z: 0 }, dir: { x: 1, z: 0 }, inward: { x: 0, z: 1 }, out: { x: 0, z: -1 }, length: W };
    case 'south':
      return { a: { x: 0, z: D }, dir: { x: 1, z: 0 }, inward: { x: 0, z: -1 }, out: { x: 0, z: 1 }, length: W };
    case 'west':
      return { a: { x: 0, z: 0 }, dir: { x: 0, z: 1 }, inward: { x: 1, z: 0 }, out: { x: -1, z: 0 }, length: D };
    case 'east':
      return { a: { x: W, z: 0 }, dir: { x: 0, z: 1 }, inward: { x: -1, z: 0 }, out: { x: 1, z: 0 }, length: D };
  }
}

/** Точка на стене: offset вдоль стены, inwardOffset — внутрь комнаты от границы */
export function wallPoint(room: Pick<Room, 'width' | 'depth'>, wall: WallId, offset: number, inwardOffset = 0): Pt {
  const f = wallFrame(room, wall);
  return {
    x: f.a.x + f.dir.x * offset + f.inward.x * inwardOffset,
    z: f.a.z + f.dir.z * offset + f.inward.z * inwardOffset,
  };
}

// ---------- объекты ----------

export function objLocalToWorld(o: RoomObject, lx: number, lz: number): Pt {
  const r = (o.rotation * Math.PI) / 180;
  const c = Math.cos(r);
  const s = Math.sin(r);
  return { x: o.x + lx * c + lz * s, z: o.z - lx * s + lz * c };
}

/** Углы объекта (по часовой стрелке на плане), pad — расширение наружу (зазор) */
export function objCorners(o: RoomObject, pad = 0): Pt[] {
  const hw = o.width / 2 + pad;
  const hd = o.depth / 2 + pad;
  return [
    objLocalToWorld(o, -hw, -hd),
    objLocalToWorld(o, hw, -hd),
    objLocalToWorld(o, hw, hd),
    objLocalToWorld(o, -hw, hd),
  ];
}

/** Зона открывания объекта в мировых координатах (выпуклый многоугольник) */
export function zonePolygon(o: RoomObject): Pt[] | null {
  const z = o.zone;
  if (z.kind === 'none') return null;
  const hw = o.width / 2;
  const hd = o.depth / 2;
  if (z.kind === 'swing') {
    const L = Math.max(1, z.leafWidth ?? o.width);
    const a = clamp(z.angle, 1, 180);
    const sign = z.hinge === 'left' ? 1 : -1;
    const hx = sign === 1 ? -hw : hw;
    const n = Math.max(2, Math.ceil(a / 6));
    const pts: Pt[] = [objLocalToWorld(o, hx, hd)];
    for (let i = 0; i <= n; i++) {
      const t = ((a * Math.PI) / 180) * (i / n);
      pts.push(objLocalToWorld(o, hx + sign * L * Math.cos(t), hd + L * Math.sin(t)));
    }
    return pts;
  }
  const d = Math.max(1, z.depth);
  return [
    objLocalToWorld(o, -hw, hd),
    objLocalToWorld(o, hw, hd),
    objLocalToWorld(o, hw, hd + d),
    objLocalToWorld(o, -hw, hd + d),
  ];
}

/** Точка выхода шнура: середина задней стороны на полу */
export function powerPoint(o: RoomObject): Pt {
  return objLocalToWorld(o, 0, -o.depth / 2);
}

// ---------- проёмы ----------

export interface DoorZoneInfo {
  polygon: Pt[];
  hinge?: Pt;
  leafEnd?: Pt;
}

/** Зона двери: сектор распашного полотна или полоса подхода для двери без полотна */
export function doorZoneInfo(opening: Opening, room: Pick<Room, 'width' | 'depth'>): DoorZoneInfo | null {
  if (opening.kind !== 'door') return null;
  const f = wallFrame(room, opening.wall);
  const L = Math.max(1, opening.width);
  const off = clamp(opening.offset, 0, f.length);
  if (opening.doorSwing === 'none' || opening.height <= 0) {
    const d = 60;
    return {
      polygon: [
        wallPoint(room, opening.wall, off),
        wallPoint(room, opening.wall, off + L),
        wallPoint(room, opening.wall, off + L, d),
        wallPoint(room, opening.wall, off, d),
      ],
    };
  }
  const atStart = opening.doorSwing.endsWith('start');
  const inward = opening.doorSwing.startsWith('in');
  const sgn = atStart ? 1 : -1;
  const hinge = wallPoint(room, opening.wall, off + (atStart ? 0 : L));
  const c = { x: f.dir.x * sgn, z: f.dir.z * sgn };
  const s = inward ? f.inward : f.out;
  const a = clamp(opening.doorAngle, 10, 180);
  const n = Math.max(2, Math.ceil(a / 6));
  const pts: Pt[] = [hinge];
  for (let i = 0; i <= n; i++) {
    const t = ((a * Math.PI) / 180) * (i / n);
    const ct = Math.cos(t);
    const st = Math.sin(t);
    pts.push({ x: hinge.x + L * (ct * c.x + st * s.x), z: hinge.z + L * (ct * c.z + st * s.z) });
  }
  const leafEnd = pts[pts.length - 1];
  return { polygon: pts, hinge, leafEnd };
}

/** Полоса перед проёмом (внутрь комнаты) */
export function openingStrip(opening: Opening, room: Pick<Room, 'width' | 'depth'>, depth: number): Pt[] {
  const f = wallFrame(room, opening.wall);
  const off = clamp(opening.offset, 0, f.length);
  const L = Math.max(1, opening.width);
  return [
    wallPoint(room, opening.wall, off),
    wallPoint(room, opening.wall, Math.min(f.length, off + L)),
    wallPoint(room, opening.wall, Math.min(f.length, off + L), depth),
    wallPoint(room, opening.wall, off, depth),
  ];
}

export function outletPoint(outlet: Outlet, room: Pick<Room, 'width' | 'depth'>): Pt {
  return wallPoint(room, outlet.wall, outlet.offset);
}

// ---------- геометрия на плоскости ----------

/** Пересечение двух выпуклых многоугольников (SAT). Касание ближе eps см не считается пересечением */
export function satOverlap(a: Pt[], b: Pt[], eps = 0.5): boolean {
  for (const poly of [a, b]) {
    for (let i = 0; i < poly.length; i++) {
      const p = poly[i];
      const q = poly[(i + 1) % poly.length];
      const nx = q.z - p.z;
      const nz = -(q.x - p.x);
      const len = Math.hypot(nx, nz);
      if (len < 1e-9) continue;
      let minA = Infinity;
      let maxA = -Infinity;
      let minB = Infinity;
      let maxB = -Infinity;
      for (const v of a) {
        const pr = (v.x * nx + v.z * nz) / len;
        if (pr < minA) minA = pr;
        if (pr > maxA) maxA = pr;
      }
      for (const v of b) {
        const pr = (v.x * nx + v.z * nz) / len;
        if (pr < minB) minB = pr;
        if (pr > maxB) maxB = pr;
      }
      if (maxA <= minB + eps || maxB <= minA + eps) return false;
    }
  }
  return true;
}

export function pointInPolygon(p: Pt, poly: Pt[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i];
    const b = poly[j];
    if (a.z > p.z !== b.z > p.z && p.x < ((b.x - a.x) * (p.z - a.z)) / (b.z - a.z) + a.x) {
      inside = !inside;
    }
  }
  return inside;
}

export function polyInsideRect(poly: Pt[], W: number, D: number, eps = 0.5): boolean {
  return poly.every((p) => p.x >= -eps && p.x <= W + eps && p.z >= -eps && p.z <= D + eps);
}

export function dist(a: Pt, b: Pt): number {
  return Math.hypot(a.x - b.x, a.z - b.z);
}

export function pointInRect(p: Pt, rect: { x: number; z: number; w: number; d: number }): boolean {
  return p.x >= rect.x && p.x <= rect.x + rect.w && p.z >= rect.z && p.z <= rect.z + rect.d;
}
