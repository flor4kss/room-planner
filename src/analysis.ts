import type { Opening, Outlet, Room, RoomObject, Selection } from './types';
import { WALL_NAMES, WALL_NAMES_PREP } from './defaults';
import {
  dist,
  doorZoneInfo,
  objCorners,
  openingStrip,
  outletPoint,
  pointInPolygon,
  polyInsideRect,
  powerPoint,
  satOverlap,
  wallPoint,
  zonePolygon,
} from './geometry';

export interface Problem {
  id: string;
  severity: 'error' | 'warning';
  message: string;
  target: Selection;
}

export interface CordInfo {
  outletId: string;
  dist: number;
  ok: boolean;
}

export interface Analysis {
  problems: Problem[];
  zoneConflict: Record<string, boolean>;
  objectStatus: Record<string, 'ok' | 'warning' | 'error'>;
  outletBlocked: Record<string, boolean>;
  cords: Record<string, CordInfo>;
}

const round = (v: number) => Math.round(v);

export function analyze(room: Room, objects: RoomObject[], openings: Opening[], outlets: Outlet[]): Analysis {
  const problems: Problem[] = [];
  const zoneConflict: Record<string, boolean> = {};
  const objectStatus: Record<string, 'ok' | 'warning' | 'error'> = {};
  const outletBlocked: Record<string, boolean> = {};
  const cords: Record<string, CordInfo> = {};

  for (const o of objects) objectStatus[o.id] = 'ok';
  const mark = (id: string, level: 'warning' | 'error') => {
    const cur = objectStatus[id] ?? 'ok';
    if (level === 'error') objectStatus[id] = 'error';
    else if (cur === 'ok') objectStatus[id] = 'warning';
  };
  const add = (severity: 'error' | 'warning', message: string, target: Selection) => {
    problems.push({ id: `p${problems.length}`, severity, message, target });
  };

  const base: Record<string, ReturnType<typeof objCorners>> = {};
  const expanded: Record<string, ReturnType<typeof objCorners>> = {};
  for (const o of objects) {
    base[o.id] = objCorners(o, 0);
    expanded[o.id] = objCorners(o, Math.max(0, o.clearance));
  }

  // 1. Объекты в пределах комнаты
  for (const o of objects) {
    if (!polyInsideRect(base[o.id], room.width, room.depth, 0.5)) {
      add('error', `«${o.name}» выходит за пределы комнаты`, { kind: 'object', id: o.id });
      mark(o.id, 'error');
    } else if (!polyInsideRect(expanded[o.id], room.width, room.depth, 0.5)) {
      add('error', `«${o.name}»: не хватает зазора до стены`, { kind: 'object', id: o.id });
      mark(o.id, 'error');
    }
  }

  // 2. Объект — объект (с учётом зазоров)
  for (let i = 0; i < objects.length; i++) {
    for (let j = i + 1; j < objects.length; j++) {
      const a = objects[i];
      const b = objects[j];
      if (!satOverlap(expanded[a.id], expanded[b.id], 0.5)) continue;
      if (satOverlap(base[a.id], base[b.id], 0.5)) {
        add('error', `«${a.name}» пересекается с «${b.name}»`, { kind: 'object', id: a.id });
      } else {
        add('error', `«${a.name}» и «${b.name}» стоят слишком близко: не хватает зазора`, { kind: 'object', id: a.id });
      }
      mark(a.id, 'error');
      mark(b.id, 'error');
    }
  }

  // 3. Зоны открывания объектов
  for (const o of objects) {
    const z = zonePolygon(o);
    const key = `obj:${o.id}`;
    if (!z) {
      zoneConflict[key] = false;
      continue;
    }
    let conflict = false;
    if (!polyInsideRect(z, room.width, room.depth, 0.5)) {
      conflict = true;
      add('error', `«${o.name}»: зона открывания упирается в стену`, { kind: 'object', id: o.id });
      mark(o.id, 'error');
    }
    for (const b of objects) {
      if (b.id === o.id) continue;
      if (satOverlap(z, expanded[b.id], 0.5)) {
        conflict = true;
        add('error', `«${o.name}»: зона открывания задевает «${b.name}»`, { kind: 'object', id: o.id });
        mark(o.id, 'error');
      }
    }
    zoneConflict[key] = conflict;
  }

  // 4. Проёмы: корректность, зоны дверей, окна
  for (const op of openings) {
    const label = `${op.kind === 'door' ? 'Дверь' : 'Окно'} на ${WALL_NAMES_PREP[op.wall]} стене`;
    if (op.sill + op.height > room.height + 0.3) {
      add('warning', `${label}: проём выше стены`, { kind: 'opening', id: op.id });
    }
    if (op.width > room.width || op.width > room.depth) {
      add('warning', `${label}: не помещается на стене`, { kind: 'opening', id: op.id });
    }

    if (op.kind === 'door') {
      const info = doorZoneInfo(op, room);
      const key = `door:${op.id}`;
      if (!info) {
        zoneConflict[key] = false;
        continue;
      }
      const out = op.doorSwing.startsWith('out');
      let conflict = false;
      if (!out) {
        if (!polyInsideRect(info.polygon, room.width, room.depth, 0.5)) {
          conflict = true;
          add('error', `${label}: зона открывания упирается в стену`, { kind: 'opening', id: op.id });
        }
        for (const b of objects) {
          if (satOverlap(info.polygon, expanded[b.id], 0.5)) {
            conflict = true;
            add('error', `«${b.name}» перекрывает зону открывания двери (${WALL_NAMES[op.wall]} стена)`, {
              kind: 'object',
              id: b.id,
            });
            mark(b.id, 'error');
          }
        }
      } else {
        // дверь открывается наружу: следим, чтобы мебель не стояла в самом проёме
        const strip = openingStrip(op, room, 25);
        for (const b of objects) {
          if (satOverlap(strip, expanded[b.id], 0.5)) {
            conflict = true;
            add('error', `«${b.name}» стоит в дверном проёме (${WALL_NAMES[op.wall]} стена)`, {
              kind: 'object',
              id: b.id,
            });
            mark(b.id, 'error');
          }
        }
      }
      zoneConflict[key] = conflict;
    } else {
      // Окно: высокая мебель перед окном
      const strip = openingStrip(op, room, 20);
      for (const b of objects) {
        if (b.height > op.sill + 10 && satOverlap(strip, expanded[b.id], 0.5)) {
          add('warning', `«${b.name}» загораживает окно на ${WALL_NAMES_PREP[op.wall]} стене`, {
            kind: 'object',
            id: b.id,
          });
          mark(b.id, 'warning');
        }
      }
    }
  }

  // 5. Розетки перекрыты мебелью
  for (const u of outlets) {
    // проверяем точку чуть внутри комнаты: мебель, отодвинутая от стены на несколько см, тоже перекрывает розетку
    const p = wallPoint(room, u.wall, u.offset, 2);
    let blockedBy: RoomObject | null = null;
    for (const o of objects) {
      // розетка выше мебели — она на виду и доступна, даже если попадает в проекцию объекта
      if (u.height > o.height + 2) continue;
      const poly = objCorners(o, Math.max(0, o.clearance) + 8);
      if (pointInPolygon(p, poly)) {
        blockedBy = o;
        break;
      }
    }
    if (blockedBy) {
      outletBlocked[u.id] = true;
      add(
        'warning',
        `Розетка (${WALL_NAMES[u.wall]} стена, ${round(u.offset)} см, высота ${round(u.height)} см) перекрыта объектом «${blockedBy.name}»`,
        { kind: 'outlet', id: u.id },
      );
    } else {
      outletBlocked[u.id] = false;
    }
  }

  // 6. Питание: дотягивается ли шнур до розетки
  for (const o of objects) {
    if (!o.power.needsOutlet) continue;
    const pp = powerPoint(o);
    let best: { u: Outlet; d: number } | null = null;
    for (const u of outlets) {
      const d = dist(pp, outletPoint(u, room));
      if (!best || d < best.d) best = { u, d };
    }
    if (!best) {
      add('error', `«${o.name}»: нужна розетка, но в комнате нет ни одной розетки`, { kind: 'object', id: o.id });
      mark(o.id, 'error');
      continue;
    }
    const ok = best.d <= o.power.cordLength + 0.01;
    cords[o.id] = { outletId: best.u.id, dist: best.d, ok };
    if (!ok) {
      add(
        'error',
        `«${o.name}»: до розетки ${round(best.d)} см, а шнур ${round(o.power.cordLength)} см`,
        { kind: 'object', id: o.id },
      );
      mark(o.id, 'error');
    }
  }

  // ошибки — выше предупреждений, внутри группы порядок проверок сохраняем
  problems.sort((a, b) => (a.severity === b.severity ? 0 : a.severity === 'error' ? -1 : 1));

  return { problems, zoneConflict, objectStatus, outletBlocked, cords };
}
