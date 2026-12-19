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

/** Точка контура в локальных координатах объекта, см */
export interface ModelPt {
  x: number;
  z: number;
}

/**
 * Часть объёмной модели объекта: призма с многоугольным основанием.
 * Контур задан в локальных координатах объекта (x — вправо, z — вперёд), низ/верх — см от пола.
 */
export interface ModelPart {
  id: string;
  color?: string;
  /** нижняя граница, см от пола */
  y0: number;
  /** верхняя граница, см от пола */
  y1: number;
  points: ModelPt[];
}

export interface RoomObject {
  id: string;
  name: string;
  /** Габариты (у объекта с частями — габаритный прямоугольник всех частей), см */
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
  /** Объёмная модель (кубики/контуры). Если не задана — объект рисуется одним параллелепипедом. */
  parts?: ModelPart[];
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

/** Сохранённая точка обзора: где стоять и куда смотреть (для прогулки и панорамы на телефоне) */
export interface Viewpoint {
  id: string;
  name: string;
  /** см от левого края комнаты */
  x: number;
  /** см от северного края комнаты */
  z: number;
  /** поворот головы, радианы: 0 — на юг, +π/2 — на запад, −π/2 — на восток */
  yaw: number;
  /** наклон головы, радианы: + — вверх */
  pitch: number;
  /** высота глаз от пола, см */
  eyeCm: number;
}

export interface PlannerData {
  room: Room;
  objects: RoomObject[];
  openings: Opening[];
  outlets: Outlet[];
  viewpoints: Viewpoint[];
}
