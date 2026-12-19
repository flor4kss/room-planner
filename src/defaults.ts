import type { DoorSwing, Opening, Outlet, Room, RoomObject, Viewpoint, WallId, ZoneSpec } from './types';
import { normalizeModel, parseParts } from './model';

export const WALL_THICKNESS = 10; // см, для отрисовки
export const DEFAULT_ROOM: Room = { width: 400, depth: 350, height: 270 };

export const WALL_NAMES: Record<WallId, string> = {
  north: 'северная',
  south: 'южная',
  west: 'западная',
  east: 'восточная',
};

export const WALL_NAMES_PREP: Record<WallId, string> = {
  north: 'северной',
  south: 'южной',
  west: 'западной',
  east: 'восточной',
};

export const WALL_SHORT: Record<WallId, string> = {
  north: 'С',
  south: 'Ю',
  west: 'З',
  east: 'В',
};

export const WALL_ORDER: WallId[] = ['north', 'south', 'west', 'east'];

export const OBJECT_COLORS = [
  '#c7b8a1',
  '#9fb4c7',
  '#b7c9a8',
  '#d8b4a0',
  '#c9a9c0',
  '#e0c68f',
  '#8fa3b8',
  '#a9b8b0',
];

export function uid(prefix: string): string {
  return `${prefix}_${Math.random().toString(36).slice(2, 9)}${Date.now().toString(36).slice(-3)}`;
}

export function wallLength(room: Room, wall: WallId): number {
  return wall === 'north' || wall === 'south' ? room.width : room.depth;
}

export function emptyZone(): ZoneSpec {
  return { kind: 'none', hinge: 'left', leafWidth: null, angle: 90, depth: 50 };
}

export function defaultObjectName(existing: RoomObject[]): string {
  let n = existing.length + 1;
  const names = new Set(existing.map((o) => o.name));
  while (names.has(`Объект ${n}`)) n++;
  return `Объект ${n}`;
}

export interface ObjectDraft {
  name: string;
  width: number;
  depth: number;
  height: number;
  color: string;
  zone: ZoneSpec;
  needsOutlet: boolean;
  cordLength: number;
  clearance: number;
}

export function emptyDraft(colorIndex = 0): ObjectDraft {
  return {
    name: '',
    width: 60,
    depth: 60,
    height: 85,
    color: OBJECT_COLORS[colorIndex % OBJECT_COLORS.length],
    zone: emptyZone(),
    needsOutlet: false,
    cordLength: 150,
    clearance: 0,
  };
}

export function doorSwingLabel(s: DoorSwing): string {
  switch (s) {
    case 'in-start':
      return 'Внутрь, петля слева';
    case 'in-end':
      return 'Внутрь, петля справа';
    case 'out-start':
      return 'Наружу, петля слева';
    case 'out-end':
      return 'Наружу, петля справа';
    case 'none':
      return 'Без полотна (арка / раздвижная)';
  }
}

export const ZONE_KIND_LABEL: Record<string, string> = {
  none: 'Не нужна',
  swing: 'Распашная дверца',
  pullout: 'Выдвижение вперёд (ящик, откидная дверца)',
  approach: 'Место для подхода спереди',
};

export function zoneKindHint(kind: string): string {
  switch (kind) {
    case 'swing':
      return 'Сектор, который заметает дверца при открывании. Петля — у переднего края объекта.';
    case 'pullout':
      return 'Прямоугольник перед объектом: ящик, откидная дверца посудомойки/духовки.';
    case 'approach':
      return 'Полоса перед объектом, где нужно стоять (шкаф-купе, раздвижные двери).';
    default:
      return 'Объекту не нужно свободное место спереди.';
  }
}

export function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

export function round1(v: number): number {
  return Math.round(v * 10) / 10;
}

/** Приводит проём к корректным границам стены/комнаты */
export function fitOpening(opening: Opening, room: Room): Opening {
  const len = wallLength(room, opening.wall);
  const width = clamp(opening.width, 10, Math.max(10, len));
  const offset = clamp(opening.offset, 0, Math.max(0, len - width));
  const maxSill = opening.kind === 'window' ? Math.max(0, room.height - 20) : 0;
  const sill = opening.kind === 'window' ? clamp(opening.sill, 0, maxSill) : 0;
  const height = clamp(opening.height, 10, Math.max(10, room.height - sill));
  return { ...opening, width, offset, sill, height, doorAngle: clamp(opening.doorAngle, 10, 180) };
}

export function defaultDoor(wall: WallId, room: Room): Opening {
  const len = wallLength(room, wall);
  const width = Math.min(90, Math.max(10, len - 20));
  return fitOpening(
    {
      id: uid('door'),
      kind: 'door',
      wall,
      offset: Math.max(0, (len - width) / 2),
      width,
      height: Math.min(200, room.height),
      sill: 0,
      doorSwing: 'in-start',
      doorAngle: 90,
    },
    room,
  );
}

export function defaultWindow(wall: WallId, room: Room): Opening {
  const len = wallLength(room, wall);
  const width = Math.min(140, Math.max(10, len - 40));
  const sill = Math.min(90, Math.max(20, room.height - 120));
  return fitOpening(
    {
      id: uid('win'),
      kind: 'window',
      wall,
      offset: Math.max(0, (len - width) / 2),
      width,
      height: Math.min(140, room.height - sill),
      sill,
      doorSwing: 'none',
      doorAngle: 90,
    },
    room,
  );
}

export function defaultOutlet(wall: WallId, room: Room, existing: Outlet[]): Outlet {
  const len = wallLength(room, wall);
  let offset = len / 2;
  // ищем место, не слишком близкое к уже стоящим розеткам на этой стене
  for (let i = 0; i < 20; i++) {
    const cand = clamp(len / 2 + (i % 2 === 0 ? 1 : -1) * Math.ceil(i / 2) * 40, 10, len - 10);
    if (existing.every((o) => o.wall !== wall || Math.abs(o.offset - cand) > 20)) {
      offset = cand;
      break;
    }
  }
  return { id: uid('out'), wall, offset: round1(offset), height: 30 };
}

export function fitOutlet(outlet: Outlet, room: Room): Outlet {
  const len = wallLength(room, outlet.wall);
  return {
    ...outlet,
    offset: clamp(outlet.offset, 0, len),
    height: clamp(outlet.height, 5, Math.max(5, room.height)),
  };
}

/** Приводит все данные к валидному виду (после импорта / ресайза комнаты) */
export function normalizeData(data: {
  room?: Partial<Room>;
  objects?: Partial<RoomObject>[];
  openings?: Partial<Opening>[];
  outlets?: Partial<Outlet>[];
  viewpoints?: Partial<Viewpoint>[];
}): { room: Room; objects: RoomObject[]; openings: Opening[]; outlets: Outlet[]; viewpoints: Viewpoint[] } {
  const r = data.room ?? {};
  const room: Room = {
    width: clamp(Number.isFinite(r.width) ? Number(r.width) : DEFAULT_ROOM.width, 50, 3000),
    depth: clamp(Number.isFinite(r.depth) ? Number(r.depth) : DEFAULT_ROOM.depth, 50, 3000),
    height: clamp(Number.isFinite(r.height) ? Number(r.height) : DEFAULT_ROOM.height, 100, 600),
  };
  const objects: RoomObject[] = (Array.isArray(data.objects) ? data.objects : [])
    .filter((o) => o && typeof o.id === 'string')
    .map((o) => {
      const parts = parseParts(o.parts);
      const base: RoomObject = {
        id: o.id as string,
        name: typeof o.name === 'string' && o.name.trim() ? o.name : 'Объект',
        width: clamp(numOr(o.width, 60), 1, 5000),
        depth: clamp(numOr(o.depth, 60), 1, 5000),
        height: clamp(numOr(o.height, 85), 1, 5000),
        x: numOr(o.x, 0),
        z: numOr(o.z, 0),
        rotation: normAngle(numOr(o.rotation, 0)),
        color: typeof o.color === 'string' ? o.color : OBJECT_COLORS[0],
        zone: {
          kind: o.zone?.kind === 'swing' || o.zone?.kind === 'pullout' || o.zone?.kind === 'approach' ? o.zone.kind : 'none',
          hinge: o.zone?.hinge === 'right' ? 'right' : 'left',
          leafWidth:
            o.zone?.leafWidth === null || o.zone?.leafWidth === undefined ? null : clamp(numOr(o.zone.leafWidth, 60), 1, 5000),
          angle: clamp(numOr(o.zone?.angle, 90), 1, 180),
          depth: clamp(numOr(o.zone?.depth, 50), 1, 1000),
        },
        power: {
          needsOutlet: Boolean(o.power?.needsOutlet),
          cordLength: clamp(numOr(o.power?.cordLength, 150), 5, 5000),
        },
        clearance: clamp(numOr(o.clearance, 0), 0, 500),
      };
      return parts ? normalizeModel({ ...base, parts }) : base;
    });
  const openings: Opening[] = (Array.isArray(data.openings) ? data.openings : [])
    .filter((o) => o && typeof o.id === 'string' && (o.kind === 'door' || o.kind === 'window'))
    .map((o) => {
      const wall: WallId = o.wall === 'south' || o.wall === 'west' || o.wall === 'east' ? o.wall : 'north';
      const kind = o.kind as 'door' | 'window';
      const swing: DoorSwing =
        o.doorSwing === 'in-end' || o.doorSwing === 'out-start' || o.doorSwing === 'out-end' || o.doorSwing === 'none'
          ? o.doorSwing
          : 'in-start';
      return fitOpening(
        {
          id: o.id as string,
          kind,
          wall,
          offset: numOr(o.offset, 0),
          width: numOr(o.width, kind === 'door' ? 90 : 140),
          height: numOr(o.height, kind === 'door' ? 200 : 140),
          sill: kind === 'window' ? numOr(o.sill, 90) : 0,
          doorSwing: kind === 'door' ? swing : 'none',
          doorAngle: numOr(o.doorAngle, 90),
        },
        room,
      );
    });
  const outlets: Outlet[] = (Array.isArray(data.outlets) ? data.outlets : [])
    .filter((o) => o && typeof o.id === 'string')
    .map((o) => {
      const wall: WallId = o.wall === 'south' || o.wall === 'west' || o.wall === 'east' ? o.wall : 'north';
      return fitOutlet({ id: o.id as string, wall, offset: numOr(o.offset, 0), height: numOr(o.height, 30) }, room);
    });
  const viewpoints: Viewpoint[] = (Array.isArray(data.viewpoints) ? data.viewpoints : [])
    .filter((v) => v && typeof v.id === 'string')
    .map((v) => ({
      id: v.id as string,
      name: typeof v.name === 'string' && v.name.trim() ? v.name.trim().slice(0, 40) : 'Точка обзора',
      x: clamp(numOr(v.x, room.width / 2), 0, room.width),
      z: clamp(numOr(v.z, room.depth / 2), 0, room.depth),
      yaw: clamp(numOr(v.yaw, 0), -Math.PI * 4, Math.PI * 4),
      pitch: clamp(numOr(v.pitch, 0), -1.2, 1.2),
      eyeCm: clamp(numOr(v.eyeCm, 160), 100, 240),
    }));
  return { room, objects, openings, outlets, viewpoints };
}

function numOr(v: unknown, fallback: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}

export function normAngle(a: number): number {
  const r = ((a % 360) + 360) % 360;
  return round1(r === 360 ? 0 : r);
}

export function fmtNum(v: number): string {
  return String(round1(v));
}
