import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { MutableRefObject } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { Html, Line, OrbitControls } from '@react-three/drei';
import * as THREE from 'three';
import { usePlanner } from '../store';
import type { Analysis } from '../analysis';
import type { Opening, Room, RoomObject, Viewpoint, WallId } from '../types';
import { clamp, uid } from '../defaults';
import { doorZoneInfo, outletPoint, powerPoint, wallFrame, wallPoint, zonePolygon, type Pt } from '../geometry';
import { NumInput, RangeSlider } from './inputs';
import { ObjectModel } from './ModelParts';

const S = 0.01; // см -> м
const T = 0.1; // толщина стен в 3D, м

export let plannerRenderer: THREE.WebGLRenderer | null = null;

type V3 = [number, number, number];

// ---------- вспомогательная геометрия стен ----------

interface Piece {
  a: number;
  b: number;
  y0: number;
  y1: number;
}

/** Куски стены, оставшиеся после вырезания проёмов (координаты в см) */
function solidPieces(len: number, H: number, ops: Opening[]): Piece[] {
  const cuts = ops
    .map((o) => ({
      a: clamp(o.offset, 0, len),
      b: clamp(o.offset + o.width, 0, len),
      y0: clamp(o.sill, 0, H),
      y1: clamp(o.sill + o.height, 0, H),
    }))
    .filter((c) => c.b - c.a > 0.05 && c.y1 - c.y0 > 0.05);
  const xs = Array.from(new Set([0, len, ...cuts.flatMap((c) => [c.a, c.b])])).sort((p, q) => p - q);
  const pieces: Piece[] = [];
  for (let i = 0; i < xs.length - 1; i++) {
    const a = xs[i];
    const b = xs[i + 1];
    if (b - a < 0.05) continue;
    const mid = (a + b) / 2;
    const gaps = cuts
      .filter((c) => c.a <= mid && mid <= c.b)
      .map((c) => [c.y0, c.y1] as [number, number])
      .sort((p, q) => p[0] - q[0]);
    if (gaps.length === 0) {
      pieces.push({ a, b, y0: 0, y1: H });
      continue;
    }
    let cur = 0;
    for (const [g0, g1] of gaps) {
      if (g0 > cur + 0.05) pieces.push({ a, b, y0: cur, y1: g0 });
      cur = Math.max(cur, g1);
    }
    if (H > cur + 0.05) pieces.push({ a, b, y0: cur, y1: H });
  }
  return pieces;
}

/** Блок в системе стены: a..b вдоль стены и y0..y1 по высоте (см); offsetOut и thick — в метрах */
function wallBox(
  wall: WallId,
  aCm: number,
  bCm: number,
  y0Cm: number,
  y1Cm: number,
  offsetOut: number,
  thick: number,
  room: Room,
): { pos: V3; size: V3 } {
  const W = room.width * S;
  const D = room.depth * S;
  const a = aCm * S;
  const b = bCm * S;
  const y0 = y0Cm * S;
  const y1 = y1Cm * S;
  const len = Math.max(0.001, b - a);
  const h = Math.max(0.001, y1 - y0);
  const cy = (y0 + y1) / 2;
  const c = (a + b) / 2;
  switch (wall) {
    case 'north':
      return { pos: [c, cy, -offsetOut], size: [len, h, thick] };
    case 'south':
      return { pos: [c, cy, D + offsetOut], size: [len, h, thick] };
    case 'west':
      return { pos: [-offsetOut, cy, c], size: [thick, h, len] };
    case 'east':
      return { pos: [W + offsetOut, cy, c], size: [thick, h, len] };
  }
}

function Block({
  pos,
  size,
  color,
  roughness = 0.82,
  opacity,
  castShadow = true,
}: {
  pos: V3;
  size: V3;
  color: string;
  roughness?: number;
  opacity?: number;
  castShadow?: boolean;
}) {
  return (
    <mesh position={pos} castShadow={castShadow} receiveShadow>
      <boxGeometry args={size} />
      <meshStandardMaterial
        color={color}
        roughness={roughness}
        metalness={0.02}
        transparent={opacity !== undefined}
        opacity={opacity ?? 1}
      />
    </mesh>
  );
}

function ZoneMesh({ pts, color, opacity, y }: { pts: Pt[]; color: string; opacity: number; y: number }) {
  const geometry = useMemo(() => {
    const shape = new THREE.Shape();
    pts.forEach((p, i) => {
      const x = p.x * S;
      const py = -p.z * S;
      if (i === 0) shape.moveTo(x, py);
      else shape.lineTo(x, py);
    });
    shape.closePath();
    return new THREE.ShapeGeometry(shape);
  }, [pts]);
  useEffect(() => () => geometry.dispose(), [geometry]);
  const linePts = useMemo<V3[]>(() => [...pts, pts[0]].map((p) => [p.x * S, y + 0.008, p.z * S]), [pts, y]);
  return (
    <>
      <mesh geometry={geometry} rotation={[-Math.PI / 2, 0, 0]} position={[0, y, 0]} renderOrder={1}>
        <meshBasicMaterial color={color} transparent opacity={opacity} depthWrite={false} side={THREE.DoubleSide} />
      </mesh>
      <Line points={linePts} color={color} lineWidth={1.5} transparent opacity={0.9} />
    </>
  );
}

// ---------- камера ----------

function CameraRig({ W, D, H }: { W: number; D: number; H: number }) {
  const controls = useThree((s) => s.controls) as unknown as { target: THREE.Vector3; update: () => void } | null;
  const camera = useThree((s) => s.camera) as THREE.PerspectiveCamera;
  const size = useThree((s) => s.size);
  useEffect(() => {
    if (!controls) return;
    const aspect = Math.max(0.3, size.width / Math.max(1, size.height));
    const maxDim = Math.max(W, D, 2.5);
    const tanHalf = Math.tan(THREE.MathUtils.degToRad((camera.fov || 42) / 2));
    const dHorizontal = (0.98 * maxDim) / (tanHalf * aspect) + 1.0;
    const dVertical = maxDim * 1.3 + 2.2;
    const dist = Math.max(dHorizontal, dVertical);
    const dir = new THREE.Vector3(-0.428, 0.685, 0.59);
    const target = new THREE.Vector3(W / 2, Math.min(1.0, H * 0.38), D / 2);
    camera.position.copy(target).addScaledVector(dir, dist);
    controls.target.copy(target);
    controls.update();
  }, [controls, camera, W, D, H, size.width, size.height]);
  return null;
}

// ---------- прогулка от первого лица ----------

const WALK_RADIUS = 16; // см: половина ширины плеч для столкновений с мебелью и стенами
const EYE_OFFSET = 10; // см: глаза ниже макушки
// Угол обзора задаём по горизонтали: у человека бинокулярно ~120°, но плоский экран
// на обычном расстоянии занимает ~45–55°; 50–60° ощущается «как в жизни», 80–90° — широкий игровой.
const WALK_FOV_MIN = 40;
const WALK_FOV_MAX = 110;
const WALK_FOV_DEFAULT = 60;

function isTypingTarget(t: EventTarget | null): boolean {
  const el = t as HTMLElement | null;
  if (!el) return false;
  const tag = el.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable;
}

/** Можно ли встать в точку (x, z) в см: внутри комнаты и не внутри мебели */
function canStand(x: number, z: number, W: number, D: number, objects: RoomObject[], r = WALK_RADIUS): boolean {
  if (x < r || x > W - r || z < r || z > D - r) return false;
  for (const o of objects) {
    const dx = x - o.x;
    const dz = z - o.z;
    const rot = (o.rotation * Math.PI) / 180;
    const c = Math.cos(rot);
    const s = Math.sin(rot);
    // мировые координаты -> локальные координаты объекта
    const lx = dx * c - dz * s;
    const lz = dx * s + dz * c;
    if (Math.abs(lx) < o.width / 2 + r && Math.abs(lz) < o.depth / 2 + r) return false;
  }
  return true;
}

/** Сколько сантиметров можно пройти по прямой из точки, пока не упрёшься в стену или мебель */
function forwardClearance(
  x: number,
  z: number,
  dirX: number,
  dirZ: number,
  W: number,
  D: number,
  objects: RoomObject[],
  maxDist = 400,
  step = 5,
): number {
  let d = 0;
  while (d + step <= maxDist) {
    if (!canStand(x + dirX * (d + step), z + dirZ * (d + step), W, D, objects)) break;
    d += step;
  }
  return d;
}

export interface WalkPose {
  x: number;
  z: number;
  yaw: number;
  pitch: number;
}

/** Поза камеры в режиме панорамы (телефон): точка в комнате и высота глаз */
export interface PanoramaPose {
  x: number;
  z: number;
  yaw: number;
  pitch: number;
  eyeCm: number;
}

/** Старт прогулки: у двери (чуть внутри комнаты), лицом в комнату; иначе — ближайшее к центру свободное место */
export function findWalkStart(room: Room, openings: Opening[], objects: RoomObject[]): { x: number; z: number; yaw: number } {
  const yawFor: Record<WallId, number> = { south: 0, north: Math.PI, west: -Math.PI / 2, east: Math.PI / 2 };
  const W = room.width;
  const D = room.depth;
  const doors = openings
    .filter((o) => o.kind === 'door')
    .sort((a, b) => Number(b.doorSwing.startsWith('out')) - Number(a.doorSwing.startsWith('out')));
  for (const d of doors) {
    const f = wallFrame(room, d.wall);
    const off0 = clamp(d.offset, 0, f.length);
    const w = Math.min(Math.max(1, d.width), f.length - off0);
    const mid = off0 + w / 2;
    for (const inside of [24, 34, 46, 60]) {
      let best: { x: number; z: number; score: number } | null = null;
      // пробуем встать в разных местах дверного проёма и выбираем, откуда впереди больше свободного хода
      for (const lat of [0, 8, -8, 16, -16, 24, -24, 32, -32, 40, -40]) {
        const along = clamp(mid + lat, off0 + 10, off0 + w - 10);
        const p = wallPoint(room, d.wall, along, inside);
        if (!canStand(p.x, p.z, W, D, objects)) continue;
        const clr = forwardClearance(p.x, p.z, f.inward.x, f.inward.z, W, D, objects, 350);
        const score = clr * 1000 - Math.abs(lat);
        if (!best || score > best.score) best = { x: p.x, z: p.z, score };
      }
      if (best) return { x: Math.round(best.x), z: Math.round(best.z), yaw: yawFor[d.wall] };
    }
  }
  let best: { x: number; z: number; d: number } | null = null;
  for (let x = 20; x <= W - 20; x += 10) {
    for (let z = 20; z <= D - 20; z += 10) {
      if (!canStand(x, z, W, D, objects, 20)) continue;
      const d = Math.hypot(x - W / 2, z - D / 2);
      if (!best || d < best.d) best = { x, z, d };
    }
  }
  if (best) return { x: best.x, z: best.z, yaw: 0 };
  return { x: W / 2, z: D / 2, yaw: 0 };
}

/**
 * Камера от первого лица: WASD/стрелки — идти, мышь (зажать и вести) — поворот головы,
 * ← → — повернуться, Shift — быстрее. Сквозь стены и мебель пройти нельзя.
 */
function WalkControls({
  heightCm,
  fovH,
  onExit,
  poseRef,
  inputRef,
  touchLook = false,
}: {
  heightCm: number;
  fovH: number;
  onExit: () => void;
  poseRef: MutableRefObject<WalkPose | null>;
  /** направление с виртуального джойстика: fwd — вперёд/назад, side — вправо/влево (от −1 до 1) */
  inputRef?: MutableRefObject<{ fwd: number; side: number }>;
  /** телефонный режим: свайп тянет картинку за пальцем (как в панораме), а не наоборот */
  touchLook?: boolean;
}) {
  const camera = useThree((s) => s.camera) as THREE.PerspectiveCamera;
  const gl = useThree((s) => s.gl);
  const room = usePlanner((s) => s.room);
  const objects = usePlanner((s) => s.objects);
  const openings = usePlanner((s) => s.openings);

  // запоминаем FOV обзора и возвращаем его при выходе из прогулки
  const orbitFov = useRef(camera.fov);
  useEffect(
    () => () => {
      camera.fov = orbitFov.current;
      camera.updateProjectionMatrix();
    },
    [camera],
  );

  const latest = useRef({ room, objects });
  latest.current = { room, objects };

  if (!poseRef.current) {
    poseRef.current = { ...findWalkStart(room, openings, objects), pitch: 0 };
  }
  const keysRef = useRef<Set<string>>(new Set());
  const dragRef = useRef<{ x: number; y: number; id: number } | null>(null);

  // обзор мышью/свайпом (FOV считается каждый кадр из горизонтального угла и пропорций окна)
  useEffect(() => {
    const el = gl.domElement;
    const prevTouchAction = el.style.touchAction;
    if (touchLook) el.style.touchAction = 'none';
    const onDown = (e: PointerEvent) => {
      if (e.button !== 0) return;
      if (touchLook && e.pointerType === 'touch') {
        // не начинаем обзор, если палец попал по кнопке/джойстику поверх канваса
        if (!(e.target instanceof HTMLCanvasElement)) return;
      }
      dragRef.current = { x: e.clientX, y: e.clientY, id: e.pointerId };
      el.style.cursor = 'grabbing';
    };
    const onMove = (e: PointerEvent) => {
      const d = dragRef.current;
      if (!d || d.id !== e.pointerId) return;
      const dx = e.clientX - d.x;
      const dy = e.clientY - d.y;
      d.x = e.clientX;
      d.y = e.clientY;
      const pose = poseRef.current!;
      if (touchLook) {
        const k = THREE.MathUtils.degToRad(fovH) / Math.max(200, el.clientWidth);
        pose.yaw += dx * k;
        pose.pitch = clamp(pose.pitch + dy * k, -1.15, 1.15);
      } else {
        pose.yaw -= dx * 0.0042;
        pose.pitch = clamp(pose.pitch - dy * 0.0032, -1.15, 1.15);
      }
    };
    const onUp = (e: PointerEvent) => {
      if (!dragRef.current || dragRef.current.id !== e.pointerId) return;
      dragRef.current = null;
      el.style.cursor = 'grab';
    };
    el.style.cursor = 'grab';
    el.addEventListener('pointerdown', onDown);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    return () => {
      el.style.touchAction = prevTouchAction;
      el.style.cursor = '';
      el.removeEventListener('pointerdown', onDown);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
  }, [gl, touchLook, fovH]);

  // клавиши
  useEffect(() => {
    const keys = keysRef.current;
    const handled = new Set([
      'KeyW',
      'KeyA',
      'KeyS',
      'KeyD',
      'ArrowUp',
      'ArrowDown',
      'ArrowLeft',
      'ArrowRight',
      'ShiftLeft',
      'ShiftRight',
    ]);
    const onKeyDown = (e: KeyboardEvent) => {
      if (isTypingTarget(e.target)) return;
      if (e.code === 'Escape') {
        onExit();
        return;
      }
      if (!handled.has(e.code)) return;
      e.preventDefault();
      keys.add(e.code);
    };
    const onKeyUp = (e: KeyboardEvent) => keys.delete(e.code);
    const onBlur = () => keys.clear();
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      keys.clear();
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    };
  }, [onExit]);

  useFrame((state, delta) => {
    const pose = poseRef.current!;
    const dt = Math.min(0.05, delta);
    const k = keysRef.current;
    const { room: r, objects: obs } = latest.current;

    const turn = (k.has('ArrowLeft') ? 1 : 0) - (k.has('ArrowRight') ? 1 : 0);
    if (turn !== 0) pose.yaw += turn * 1.9 * dt;

    let fwd = (k.has('KeyW') || k.has('ArrowUp') ? 1 : 0) - (k.has('KeyS') || k.has('ArrowDown') ? 1 : 0);
    let side = (k.has('KeyD') ? 1 : 0) - (k.has('KeyA') ? 1 : 0);
    // виртуальный джойстик (телефон)
    const joy = inputRef?.current;
    if (joy && (joy.fwd !== 0 || joy.side !== 0)) {
      fwd += joy.fwd;
      side += joy.side;
    }
    if (fwd !== 0 || side !== 0) {
      const len = Math.hypot(fwd, side);
      if (len > 1) {
        fwd /= len;
        side /= len;
      }
      const speed = (k.has('ShiftLeft') || k.has('ShiftRight') ? 2.3 : 1.35) * 100; // см/с
      const sin = Math.sin(pose.yaw);
      const cos = Math.cos(pose.yaw);
      const mx = (-sin * fwd + cos * side) * speed * dt;
      const mz = (-cos * fwd - sin * side) * speed * dt;
      const freeNow = canStand(pose.x, pose.z, r.width, r.depth, obs);
      const free = (nx: number, nz: number) => canStand(nx, nz, r.width, r.depth, obs);
      if (!freeNow) {
        // мебель подвинули прямо на нас — даём выйти из неё
        pose.x = clamp(pose.x + mx, WALK_RADIUS, r.width - WALK_RADIUS);
        pose.z = clamp(pose.z + mz, WALK_RADIUS, r.depth - WALK_RADIUS);
      } else if (free(pose.x + mx, pose.z + mz)) {
        pose.x += mx;
        pose.z += mz;
      } else if (mx !== 0 && free(pose.x + mx, pose.z)) {
        // скользим вдоль препятствия
        pose.x += mx;
      } else if (mz !== 0 && free(pose.x, pose.z + mz)) {
        pose.z += mz;
      }
    }

    const eyeY = Math.max(80, heightCm - EYE_OFFSET) * S;
    const cam = state.camera as THREE.PerspectiveCamera;
    state.camera.position.set(pose.x * S, eyeY, pose.z * S);
    state.camera.rotation.set(pose.pitch, pose.yaw, 0, 'YXZ');
    // горизонтальный угол обзора -> вертикальный FOV камеры под текущие пропорции окна
    const aspect = Math.max(0.3, state.size.width / Math.max(1, state.size.height));
    const vFov = THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(fovH) / 2) / aspect));
    if (Math.abs(cam.fov - vFov) > 0.01) {
      cam.fov = vFov;
      cam.updateProjectionMatrix();
    }
  });

  return null;
}

// ---------- панорама на телефоне (гироскоп + свайп) ----------

const MAX_PITCH = Math.PI / 2 - 0.04;
const _viewEuler = new THREE.Euler(0, 0, 0, 'YXZ');

/** Поворот экрана от «родной» ориентации: 0 — портрет, 90/270 — ландшафт, 180 — вверх ногами */
function screenAngleDeg(): number {
  const so = typeof screen !== 'undefined' ? screen.orientation : null;
  const a = so ? so.angle : 0;
  return Number.isFinite(a) ? a : 0;
}

/**
 * Камера панорамы: стоит в точке обзора и смотрит в сохранённую сторону. Гироскоп читаем как
 * угловые скорости (devicemotion.rotationRate), а не углы alpha/beta/gamma: у «стоячего» телефона
 * beta ≈ 90° и углы попадают в гимбал-лок, из-за чего картинка ведёт себя непредсказуемо.
 * Держим только два угла — поворот вокруг вертикали (yaw) и наклон (pitch): так горизонт не
 * заваливается, а поворот телефона всегда идёт в ту же сторону, что и вид.
 *
 * Оси rotationRate в Chrome на Android не совпадают со спецификацией (w3c/deviceorientation#44):
 * alpha — вокруг X (правая ось экрана), beta — вокруг Y (верхняя ось), gamma — вокруг Z (нормаль).
 * Плюс оси повёрнуты вместе с экраном, поэтому скорость раскладываем по осям экрана:
 *   yaw   = sin(θ)·alpha + cos(θ)·beta
 *   pitch = cos(θ)·alpha − sin(θ)·beta
 * где θ — screen.orientation.angle. Крен (gamma) не используем, чтобы горизонт оставался ровным.
 */
function PanoramaControls({
  pose,
  fovH,
  onGyro,
  recenterRef,
}: {
  pose: PanoramaPose;
  fovH: number;
  onGyro?: (state: 'active' | 'unavailable') => void;
  recenterRef?: MutableRefObject<(() => void) | null>;
}) {
  const gl = useThree((s) => s.gl);

  const view = useRef({ yaw: pose.yaw, pitch: pose.pitch });
  const lastMotion = useRef<number | null>(null);

  // новая точка обзора — встаём в неё и смотрим в сохранённую сторону
  // (высота глаз может меняться отдельно — вид при этом не сбрасываем)
  useEffect(() => {
    view.current.yaw = pose.yaw;
    view.current.pitch = pose.pitch;
    lastMotion.current = null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pose.x, pose.z, pose.yaw, pose.pitch]);

  // гироскоп: угловые скорости телефона в его собственных осях
  useEffect(() => {
    let got = false;
    let angle = screenAngleDeg();
    const onMotion = (e: DeviceMotionEvent) => {
      const rate = e.rotationRate;
      if (!rate) return;
      if (!got) {
        got = true;
        onGyro?.('active');
      }
      const now = performance.now();
      const prev = lastMotion.current;
      lastMotion.current = now;
      // экран повернули — оси сместились, отсчёт начинаем заново
      const nextAngle = screenAngleDeg();
      if (nextAngle !== angle) {
        angle = nextAngle;
        return;
      }
      if (prev === null) return;
      const dt = clamp((now - prev) / 1000, 0, 0.1); // защита от скачков после сворачивания страницы
      if (dt <= 0) return;
      const a = Number.isFinite(rate.alpha) ? (rate.alpha as number) : 0;
      const b = Number.isFinite(rate.beta) ? (rate.beta as number) : 0;
      const th = THREE.MathUtils.degToRad(angle);
      const sin = Math.sin(th);
      const cos = Math.cos(th);
      const yawRate = sin * a + cos * b;
      const pitchRate = cos * a - sin * b;
      view.current.yaw += THREE.MathUtils.degToRad(yawRate * dt);
      view.current.pitch = clamp(view.current.pitch + THREE.MathUtils.degToRad(pitchRate * dt), -MAX_PITCH, MAX_PITCH);
    };
    window.addEventListener('devicemotion', onMotion);
    const timer = window.setTimeout(() => {
      if (!got) onGyro?.('unavailable');
    }, 1800);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('devicemotion', onMotion);
    };
  }, [onGyro]);

  // «Центрировать»: вернуть вид к направлению, сохранённому в точке обзора
  useEffect(() => {
    if (!recenterRef) return;
    recenterRef.current = () => {
      view.current.yaw = pose.yaw;
      view.current.pitch = pose.pitch;
      lastMotion.current = null;
    };
    return () => {
      recenterRef.current = null;
    };
  }, [recenterRef, pose.yaw, pose.pitch]);

  // свайп/мышь: тянем картинку за собой (свайп влево — смотрим вправо)
  useEffect(() => {
    const el = gl.domElement;
    const prevTouch = el.style.touchAction;
    el.style.touchAction = 'none';
    let id = -1;
    let x0 = 0;
    let y0 = 0;
    const onDown = (e: PointerEvent) => {
      if (id !== -1) return;
      id = e.pointerId;
      x0 = e.clientX;
      y0 = e.clientY;
      try {
        el.setPointerCapture(e.pointerId);
      } catch {
        /* не критично */
      }
    };
    const onMove = (e: PointerEvent) => {
      if (e.pointerId !== id) return;
      const dx = e.clientX - x0;
      const dy = e.clientY - y0;
      x0 = e.clientX;
      y0 = e.clientY;
      if (dx === 0 && dy === 0) return;
      const k = THREE.MathUtils.degToRad(fovH) / Math.max(200, el.clientWidth);
      view.current.yaw += dx * k;
      view.current.pitch = clamp(view.current.pitch + dy * k, -MAX_PITCH, MAX_PITCH);
    };
    const onUp = (e: PointerEvent) => {
      if (e.pointerId === id) id = -1;
    };
    el.addEventListener('pointerdown', onDown);
    el.addEventListener('pointermove', onMove);
    el.addEventListener('pointerup', onUp);
    el.addEventListener('pointercancel', onUp);
    return () => {
      el.style.touchAction = prevTouch;
      el.removeEventListener('pointerdown', onDown);
      el.removeEventListener('pointermove', onMove);
      el.removeEventListener('pointerup', onUp);
      el.removeEventListener('pointercancel', onUp);
    };
  }, [gl, fovH]);

  useFrame((state) => {
    const cam = state.camera as THREE.PerspectiveCamera;
    cam.position.set(pose.x * S, pose.eyeCm * S, pose.z * S);
    cam.quaternion.setFromEuler(_viewEuler.set(view.current.pitch, view.current.yaw, 0, 'YXZ'));
    const aspect = Math.max(0.3, state.size.width / Math.max(1, state.size.height));
    const vFov = THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(fovH) / 2) / aspect));
    if (Math.abs(cam.fov - vFov) > 0.01) {
      cam.fov = vFov;
      cam.updateProjectionMatrix();
    }
  });

  return null;
}

// ---------- сцена ----------

const WALLS: WallId[] = ['north', 'south', 'west', 'east'];
const WALL_COLOR = '#e8e1d5';
const FRAME_COLOR = '#b98d62';
const WINDOW_FRAME = '#f7f4ee';

export function SceneContent({
  analysis,
  walk,
  heightCm,
  fovH,
  onExitWalk,
  panorama,
  walkPoseRef,
  walkInputRef,
  touchLook,
  onGyro,
  recenterRef,
}: {
  analysis: Analysis;
  walk: boolean;
  heightCm: number;
  fovH: number;
  onExitWalk?: () => void;
  panorama?: PanoramaPose | null;
  walkPoseRef?: MutableRefObject<WalkPose | null>;
  walkInputRef?: MutableRefObject<{ fwd: number; side: number }>;
  touchLook?: boolean;
  onGyro?: (state: 'active' | 'unavailable') => void;
  recenterRef?: MutableRefObject<(() => void) | null>;
}) {
  const room = usePlanner((s) => s.room);
  const objects = usePlanner((s) => s.objects);
  const openings = usePlanner((s) => s.openings);
  const outlets = usePlanner((s) => s.outlets);
  const selection = usePlanner((s) => s.selection);
  const ownWalkPose = useRef<WalkPose | null>(null);
  const poseRef = walkPoseRef ?? ownWalkPose;

  // изнутри (прогулка или панорама) все стены на месте; в обзоре стену прячем, если камера снаружи
  const inside = walk || Boolean(panorama);
  const W = room.width * S;
  const D = room.depth * S;
  const H = room.height * S;
  const wallRefs = useRef<Record<WallId, THREE.Group | null>>({ north: null, south: null, west: null, east: null });

  useFrame(({ camera }) => {
    const set = (id: WallId, visible: boolean) => {
      const g = wallRefs.current[id];
      if (g) g.visible = visible;
    };
    if (inside) {
      set('north', true);
      set('south', true);
      set('west', true);
      set('east', true);
      return;
    }
    // стену прячем, когда камера находится с её внешней стороны
    set('north', camera.position.z > 0.03);
    set('south', camera.position.z < D - 0.03);
    set('west', camera.position.x > 0.03);
    set('east', camera.position.x < W - 0.03);
  });

  const gridGeo = useMemo(() => {
    const pos: number[] = [];
    const step = 0.5;
    for (let x = step; x < W - 1e-4; x += step) pos.push(x, 0, 0, x, 0, D);
    for (let z = step; z < D - 1e-4; z += step) pos.push(0, 0, z, W, 0, z);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    return g;
  }, [W, D]);
  useEffect(() => () => gridGeo.dispose(), [gridGeo]);

  // зоны открывания
  const zones = useMemo(() => {
    const list: { key: string; pts: Pt[]; conflict: boolean; kind: 'object' | 'door'; selected: boolean }[] = [];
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

  const R = Math.max(W, D, 2.5);
  const outletById = useMemo(() => new Map(outlets.map((u) => [u.id, u])), [outlets]);

  return (
    <>
      <color attach="background" args={['#eef1f4']} />
      <hemisphereLight args={['#ffffff', '#c7bcaa', 0.95]} />
      {/* в прогулке и панораме изнутри подмешиваем мягкий свет, чтобы стены не уходили в тень */}
      {inside && <ambientLight intensity={0.62} color="#fff6ec" />}
      <directionalLight
        castShadow
        position={[W / 2 - 2.5, 7.5, D / 2 + 4]}
        intensity={1.9}
        color="#fff4e3"
        shadow-mapSize-width={2048}
        shadow-mapSize-height={2048}
        shadow-camera-left={-R - 6}
        shadow-camera-right={R + 6}
        shadow-camera-top={R + 6}
        shadow-camera-bottom={-R - 6}
        shadow-camera-near={0.5}
        shadow-camera-far={30}
        shadow-bias={-0.0004}
      />

      {/* потолок — только изнутри (прогулка, панорама), чтобы сверху не закрывал комнату */}
      {inside && (
        <mesh position={[W / 2, H, D / 2]} rotation={[Math.PI / 2, 0, 0]}>
          <planeGeometry args={[W + T * 2, D + T * 2]} />
          <meshStandardMaterial color="#f3efe8" roughness={0.95} side={THREE.DoubleSide} />
        </mesh>
      )}

      {/* «земля» вокруг комнаты */}
      <mesh position={[W / 2, -0.012, D / 2]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <planeGeometry args={[R * 3 + 12, R * 3 + 12]} />
        <meshStandardMaterial color="#dfe3e8" roughness={1} />
      </mesh>

      {/* пол */}
      <mesh position={[W / 2, 0, D / 2]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <planeGeometry args={[W, D]} />
        <meshStandardMaterial color="#f7f2e8" roughness={0.92} />
      </mesh>
      <lineSegments geometry={gridGeo} position={[0, 0.004, 0]}>
        <lineBasicMaterial color="#ddd6c8" />
      </lineSegments>

      {/* зоны */}
      {zones.map((z) => (
        <ZoneMesh
          key={z.key}
          pts={z.pts}
          y={0.012}
          color={z.conflict ? '#ef4444' : z.kind === 'door' ? '#6366f1' : '#f59e0b'}
          opacity={z.conflict ? 0.34 : z.kind === 'door' ? (z.selected ? 0.24 : 0.16) : z.selected ? 0.42 : 0.3}
        />
      ))}

      {/* стены с проёмами */}
      {WALLS.map((wall) => {
        const len = wall === 'north' || wall === 'south' ? room.width : room.depth;
        const wallOpenings = openings.filter((o) => o.wall === wall);
        const pieces = solidPieces(len, room.height, wallOpenings);
        return (
          <group
            key={wall}
            ref={(g) => {
              wallRefs.current[wall] = g;
            }}
          >
            {pieces.map((p, i) => {
              const b = wallBox(wall, p.a, p.b, p.y0, p.y1, T / 2, T, room);
              // стены не отбрасывают тень, иначе при взгляде с теневой стороны пол уходит в большую тень
              return <Block key={i} pos={b.pos} size={b.size} color={WALL_COLOR} roughness={0.9} castShadow={false} />;
            })}

            {wallOpenings.map((op) => {
              const f = wallFrame(room, wall);
              const a = clamp(op.offset, 0, f.length);
              const b = clamp(op.offset + op.width, 0, f.length);
              const top = clamp(op.sill + op.height, 0, room.height);
              const sill = clamp(op.sill, 0, room.height);
              if (b - a < 0.5 || top - sill < 0.5) return null;
              const frameOut = T / 2;
              const frameThick = T + 0.03;
              const jw = 3.2; // ширина наличника, см
              const boxes: { pos: V3; size: V3; color: string; opacity?: number; roughness?: number; castShadow?: boolean }[] = [];

              if (op.kind === 'window') {
                const g = wallBox(wall, a, b, sill, top, T / 2, 0.02, room);
                boxes.push({ ...g, color: '#9fd0ee', opacity: 0.42, roughness: 0.15, castShadow: false });
                // рама
                const c = WINDOW_FRAME;
                boxes.push({ ...wallBox(wall, a - jw, a, Math.max(0, sill - jw), Math.min(room.height, top + jw), frameOut, frameThick, room), color: c });
                boxes.push({ ...wallBox(wall, b, b + jw, Math.max(0, sill - jw), Math.min(room.height, top + jw), frameOut, frameThick, room), color: c });
                boxes.push({ ...wallBox(wall, a, b, Math.max(0, sill - jw), sill, frameOut, frameThick, room), color: c });
                boxes.push({ ...wallBox(wall, a, b, top, Math.min(room.height, top + jw), frameOut, frameThick, room), color: c });
                // перекладина
                const midY = (sill + top) / 2;
                boxes.push({ ...wallBox(wall, a, b, midY - 1.5, midY + 1.5, T / 2, 0.06, room), color: c });
              } else {
                // дверная коробка
                const c = FRAME_COLOR;
                boxes.push({ ...wallBox(wall, a - jw, a, 0, Math.min(room.height, top + jw), frameOut, frameThick, room), color: c });
                boxes.push({ ...wallBox(wall, b, b + jw, 0, Math.min(room.height, top + jw), frameOut, frameThick, room), color: c });
                boxes.push({ ...wallBox(wall, a, b, top, Math.min(room.height, top + jw), frameOut, frameThick, room), color: c });
              }

              const group = (
                <group key={op.id}>
                  {boxes.map((bx, i) => (
                    <Block
                      key={i}
                      pos={bx.pos}
                      size={bx.size}
                      color={bx.color}
                      opacity={bx.opacity}
                      roughness={bx.roughness}
                      castShadow={bx.castShadow ?? true}
                    />
                  ))}
                  {op.kind === 'door' && op.doorSwing !== 'none' && (() => {
                    // полотно двери: у внутренней — внутри комнаты, у наружной — снаружи
                    const info = doorZoneInfo(op, room);
                    if (!info || !info.hinge || !info.leafEnd) return null;
                    const hx = info.hinge.x * S;
                    const hz = info.hinge.z * S;
                    const dx = info.leafEnd.x * S - hx;
                    const dz = info.leafEnd.z * S - hz;
                    const lenLeaf = Math.hypot(dx, dz);
                    const theta = Math.atan2(-dz, dx);
                    return (
                      <mesh position={[hx + dx / 2, top * S * 0.5, hz + dz / 2]} rotation={[0, theta, 0]} castShadow receiveShadow>
                        <boxGeometry args={[lenLeaf, Math.max(0.05, top * S), 0.045]} />
                        <meshStandardMaterial color="#c99c6d" roughness={0.7} />
                      </mesh>
                    );
                  })()}
                </group>
              );
              return group;
            })}

            {/* розетки на этой стене */}
            {outlets
              .filter((u) => u.wall === wall)
              .map((u) => {
                const f = wallFrame(room, wall);
                const p = wallPoint(room, wall, u.offset);
                const horiz = wall === 'north' || wall === 'south';
                const off = 0.008;
                const x = p.x * S + f.inward.x * off;
                const z = p.z * S + f.inward.z * off;
                const y = clamp(u.height, 5, room.height) * S;
                const sel = selection?.kind === 'outlet' && selection.id === u.id;
                const blocked = Boolean(analysis.outletBlocked[u.id]);
                const color = sel ? '#93c5fd' : blocked ? '#fbbf24' : '#f8fafc';
                return (
                  <group key={u.id} position={[x, y, z]}>
                    <mesh castShadow>
                      <boxGeometry args={horiz ? [0.085, 0.085, 0.016] : [0.016, 0.085, 0.085]} />
                      <meshStandardMaterial color={color} roughness={0.5} />
                    </mesh>
                    <mesh position={horiz ? [0, 0, f.inward.z * 0.01] : [f.inward.x * 0.01, 0, 0]}>
                      <boxGeometry args={horiz ? [0.032, 0.038, 0.012] : [0.012, 0.038, 0.032]} />
                      <meshStandardMaterial color="#475569" roughness={0.6} />
                    </mesh>
                  </group>
                );
              })}
          </group>
        );
      })}

      {/* объекты */}
      {objects.map((o) => {
        const h = o.height * S;
        const sel = selection?.kind === 'object' && selection.id === o.id;
        const status = analysis.objectStatus[o.id] ?? 'ok';
        const outline = sel ? '#2563eb' : status === 'error' ? '#dc2626' : status === 'warning' ? '#d97706' : '#1e293b';
        return (
          <group key={o.id} position={[o.x * S, 0, o.z * S]} rotation={[0, THREE.MathUtils.degToRad(o.rotation), 0]}>
            <ObjectModel object={o} outline={outline} outlineOpacity={sel || status !== 'ok' ? 0.95 : 0.35} />
            {sel && (
              <mesh position={[0, h / 2, 0]}>
                <boxGeometry args={[o.width * S + 0.035, h + 0.035, o.depth * S + 0.035]} />
                <meshBasicMaterial color="#2563eb" transparent opacity={0.12} depthWrite={false} />
              </mesh>
            )}
            <Html position={[0, h + 0.05, 0]} center zIndexRange={[30, 0]} style={{ pointerEvents: 'none' }}>
              <div className={`lbl3d ${sel ? 'sel' : ''} ${status}`}>{o.name}</div>
            </Html>
          </group>
        );
      })}

      {/* шнуры питания */}
      {objects.map((o) => {
        const cord = analysis.cords[o.id];
        if (!o.power.needsOutlet || !cord) return null;
        const u = outletById.get(cord.outletId);
        if (!u) return null;
        const pp = powerPoint(o);
        const op = outletPoint(u, room);
        const pts: V3[] = [
          [pp.x * S, 0.028, pp.z * S],
          [op.x * S, 0.028, op.z * S],
          [op.x * S, clamp(u.height, 5, room.height) * S, op.z * S],
        ];
        return <Line key={`cord-${o.id}`} points={pts} color={cord.ok ? '#16a34a' : '#dc2626'} lineWidth={2.2} />;
      })}

      {panorama ? (
        <PanoramaControls pose={panorama} fovH={fovH} onGyro={onGyro} recenterRef={recenterRef} />
      ) : walk ? (
        <WalkControls
          poseRef={poseRef}
          heightCm={heightCm}
          fovH={fovH}
          onExit={onExitWalk ?? (() => undefined)}
          inputRef={walkInputRef}
          touchLook={touchLook}
        />
      ) : (
        <>
          <OrbitControls
            makeDefault
            enableDamping
            dampingFactor={0.09}
            minDistance={0.7}
            maxDistance={70}
            maxPolarAngle={Math.PI / 2 - 0.02}
          />
          <CameraRig W={W} D={D} H={H} />
        </>
      )}
    </>
  );
}

export function Scene3D({
  analysis,
  walking,
  onWalkChange,
}: {
  analysis: Analysis;
  walking: boolean;
  onWalkChange: (walking: boolean) => void;
}) {
  const room = usePlanner((s) => s.room);
  const W = room.width * S;
  const D = room.depth * S;
  const H = room.height * S;
  const [heightCm, setHeightCm] = useState(170);
  const [fovH, setFovH] = useState(WALK_FOV_DEFAULT);
  const viewpoints = usePlanner((s) => s.viewpoints);
  const addViewpoint = usePlanner((s) => s.addViewpoint);
  const updateViewpoint = usePlanner((s) => s.updateViewpoint);
  const removeViewpoint = usePlanner((s) => s.removeViewpoint);
  const walkPoseRef = useRef<WalkPose | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [jumpFlash, setJumpFlash] = useState(false);
  const flashTimer = useRef<number | null>(null);
  const exitWalk = useCallback(() => onWalkChange(false), [onWalkChange]);

  useEffect(
    () => () => {
      if (flashTimer.current) window.clearTimeout(flashTimer.current);
    },
    [],
  );

  useEffect(() => {
    if (!walking) setEditingId(null);
  }, [walking]);

  const enterWalk = () => {
    walkPoseRef.current = null;
    onWalkChange(true);
  };

  // сохранить текущее место и направление взгляда как точку обзора
  const savePoint = () => {
    const p = walkPoseRef.current;
    if (!p) return;
    const views = usePlanner.getState().viewpoints;
    const taken = new Set(views.map((v) => v.name));
    let n = views.length + 1;
    while (taken.has(`Точка ${n}`)) n++;
    const id = uid('vp');
    const name = `Точка ${n}`;
    addViewpoint({
      id,
      name,
      x: Math.round(p.x),
      z: Math.round(p.z),
      yaw: Number(p.yaw.toFixed(4)),
      pitch: Number(p.pitch.toFixed(4)),
      eyeCm: Math.max(80, heightCm - EYE_OFFSET),
    });
    // сразу даём переименовать, не сходя с места
    setEditingId(id);
    setEditName(name);
  };

  const goToViewpoint = (v: Viewpoint) => {
    walkPoseRef.current = { x: v.x, z: v.z, yaw: v.yaw, pitch: v.pitch };
    setHeightCm(clamp(Math.round(v.eyeCm + EYE_OFFSET), 140, 210));
    setJumpFlash(true);
    if (flashTimer.current) window.clearTimeout(flashTimer.current);
    flashTimer.current = window.setTimeout(() => setJumpFlash(false), 200);
  };

  const startEdit = (v: Viewpoint) => {
    setEditingId(v.id);
    setEditName(v.name);
  };

  const commitEdit = (id: string) => {
    if (editingId !== id) return;
    updateViewpoint(id, { name: editName });
    setEditingId(null);
  };

  // начальные параметры камеры фиксируем один раз, дальше камерой управляет CameraRig / OrbitControls
  const cameraProps = useMemo(() => {
    const size = Math.max(W, D, 2.5);
    const dist = size * 1.35 + 2.2;
    return {
      fov: 42,
      near: 0.05,
      far: 250,
      position: [W / 2 - dist * 0.45, H * 0.55 + dist * 0.72, D / 2 + dist * 0.62] as V3,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const glProps = useMemo(() => ({ antialias: true, preserveDrawingBuffer: true }), []);

  return (
    <div className={`scene-wrap ${walking ? 'walking' : ''}`}>
      <Canvas
        shadows
        dpr={[1, 2]}
        camera={cameraProps}
        gl={glProps}
        onCreated={({ gl }) => {
          plannerRenderer = gl;
        }}
        onPointerMissed={() => undefined}
      >
        <SceneContent
          analysis={analysis}
          walk={walking}
          heightCm={heightCm}
          fovH={fovH}
          onExitWalk={exitWalk}
          walkPoseRef={walkPoseRef}
        />
      </Canvas>

      <div className={`walk-flash ${jumpFlash ? 'on' : ''}`} aria-hidden />

      {walking ? (
        <div className="walk-top">
          <div className="walk-bar">
            <span className="walk-title">Прогулка по комнате</span>
            <span className="walk-height">
              <span className="walk-height-label">Рост</span>
              <span className="walk-height-num">
                <NumInput
                  value={heightCm}
                  onChange={(v) => {
                    if (v !== null) setHeightCm(clamp(Math.round(v), 140, 210));
                  }}
                  min={140}
                  max={210}
                  suffix="см"
                  title="Ваш рост, см (от 140 до 210)"
                />
              </span>
              <span className="walk-height-slider">
                <RangeSlider
                  value={heightCm}
                  min={140}
                  max={210}
                  step={1}
                  onChange={(v) => setHeightCm(clamp(Math.round(v), 140, 210))}
                  title="Ваш рост, см"
                />
              </span>
            </span>
            <span className="walk-eye">глаза на {Math.max(80, heightCm - 10)} см</span>
            <span
              className="walk-fov"
              title="Горизонтальный угол обзора. 50–60° — как в жизни на обычном мониторе (без растянутых краёв), 80–100° — шире, как в играх"
            >
              <span className="walk-height-label">Обзор</span>
              <span className="walk-fov-num">
                <NumInput
                  value={fovH}
                  onChange={(v) => {
                    if (v !== null) setFovH(clamp(Math.round(v), WALK_FOV_MIN, WALK_FOV_MAX));
                  }}
                  min={WALK_FOV_MIN}
                  max={WALK_FOV_MAX}
                  suffix="°"
                  title="Горизонтальный угол обзора, градусы"
                />
              </span>
              <span className="walk-fov-slider">
                <RangeSlider
                  value={fovH}
                  min={WALK_FOV_MIN}
                  max={WALK_FOV_MAX}
                  step={1}
                  onChange={(v) => setFovH(clamp(Math.round(v), WALK_FOV_MIN, WALK_FOV_MAX))}
                  title="Горизонтальный угол обзора, градусы"
                />
              </span>
            </span>
            <span className="walk-actions">
              <button
                type="button"
                className="btn btn-sm btn-primary"
                onClick={savePoint}
                title="Сохранить текущее место и направление взгляда как точку обзора (для телефона и быстрых переходов)"
              >
                ＋ Точка
              </button>
              <button type="button" className="btn btn-sm" onClick={exitWalk} title="Вернуться к обзору комнаты (Esc)">
                Выйти
              </button>
            </span>
          </div>

          {viewpoints.length > 0 && (
            <div className="walk-points" role="group" aria-label="Точки обзора">
              <span className="walk-points-label">Точки обзора:</span>
              {viewpoints.map((v) =>
                editingId === v.id ? (
                  <span className="vp-chip editing" key={v.id}>
                    <input
                      className="vp-input"
                      autoFocus
                      value={editName}
                      maxLength={40}
                      aria-label="Название точки обзора"
                      onChange={(e) => setEditName(e.target.value)}
                      onFocus={(e) => e.currentTarget.select()}
                      onBlur={() => commitEdit(v.id)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          commitEdit(v.id);
                        } else if (e.key === 'Escape') {
                          e.preventDefault();
                          e.stopPropagation();
                          setEditingId(null);
                        }
                      }}
                    />
                  </span>
                ) : (
                  <span className="vp-chip" key={v.id}>
                    <button
                      type="button"
                      className="vp-go"
                      onClick={() => goToViewpoint(v)}
                      title={`Перейти к точке «${v.name}» (${Math.round(v.x)}; ${Math.round(v.z)} см)`}
                    >
                      <span className="vp-pin" aria-hidden />
                      {v.name}
                    </button>
                    <button type="button" className="vp-icon" onClick={() => startEdit(v)} title="Переименовать" aria-label={`Переименовать «${v.name}»`}>
                      ✎
                    </button>
                    <button
                      type="button"
                      className="vp-icon vp-del"
                      onClick={() => removeViewpoint(v.id)}
                      title="Удалить точку"
                      aria-label={`Удалить «${v.name}»`}
                    >
                      ×
                    </button>
                  </span>
                ),
              )}
            </div>
          )}
        </div>
      ) : (
        <button
          type="button"
          className="btn btn-sm btn-primary walk-enter"
          onClick={enterWalk}
          title="Встать у двери и осмотреть комнату от первого лица"
        >
          Войти в комнату
        </button>
      )}

      <div className="scene-hint">
        {walking
          ? 'W A S D — идти · мышь — осмотреться · ← → — повернуться · Shift — быстрее · «＋ Точка» — сохранить место · Esc — выйти'
          : 'Вращение — левая кнопка мыши, приближение — колесо, сдвиг — правая кнопка'}
      </div>
    </div>
  );
}
