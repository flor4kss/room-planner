export type WallId = 'north' | 'south' | 'west' | 'east';

export type ZoneKind = 'none' | 'swing' | 'pullout' | 'approach';

export interface ZoneSpec {
  kind: ZoneKind;
  /** Сторона петли распашной дверцы (взгляд спереди) */
  hinge: 'left' | 'right';
  /** Ширина створки; null — равна ширине объекта */
  leafWidth: number | null;
  /** Угол открывания распашной дверцы, градусы */
  angle: number;
  /** Глубина зоны для выдвижения / подхода, см */
  depth: number;
}

export interface PowerSpec {
  needsOutlet: boolean;
  cordLength: number;
}

export interface Room {
  width: number; // X, см
  depth: number; // Z, см
  height: number; // Y, см
}

export interface RoomObject {
  id: string;
  name: string;
  width: number; // вдоль локальной X
  depth: number; // вдоль локальной Z (перед = +Z)
  height: number; // вдоль Y
  x: number; // центр, см от левого края комнаты
  z: number; // центр, см от верхнего (северного) края комнаты
  rotation: number; // градусы, 0 — передом на юг (вниз по плану)
  color: string;
  zone: ZoneSpec;
  power: PowerSpec;
  /** Технологический зазор до стен и другой мебели, см (0 — не учитывать) */
  clearance: number;
}

export type DoorSwing = 'in-start' | 'in-end' | 'out-start' | 'out-end' | 'none';

export interface Opening {
  id: string;
  kind: 'door' | 'window';
  wall: WallId;
  /** Смещение от начала стены (север/юг — от левого края, запад/восток — от верхнего) */
  offset: number;
  width: number;
  height: number;
  /** Нижний край проёма от пола (для окна — высота подоконника) */
  sill: number;
  doorSwing: DoorSwing;
  doorAngle: number;
}

export interface Outlet {
  id: string;
  wall: WallId;
  offset: number;
  height: number;
}

export type Selection =
  | { kind: 'object'; id: string }
  | { kind: 'opening'; id: string }
  | { kind: 'outlet'; id: string }
  | null;

export interface PlannerData {
  room: Room;
  objects: RoomObject[];
  openings: Opening[];
  outlets: Outlet[];
}
