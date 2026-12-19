import { useEffect, useState } from 'react';
import { usePlanner } from '../store';
import type { Analysis } from '../analysis';
import type { DoorSwing, Opening, Outlet, RoomObject, WallId } from '../types';
import {
  OBJECT_COLORS,
  WALL_NAMES,
  WALL_ORDER,
  clamp,
  defaultDoor,
  defaultWindow,
  doorSwingLabel,
  fmtNum,
  wallLength,
} from '../defaults';
import { Field, NumInput, ZoneFields } from './inputs';
import { ModelEditor } from './ModelEditor';

function ObjectProperties({ obj }: { obj: RoomObject }) {
  const room = usePlanner((s) => s.room);
  const update = usePlanner((s) => s.updateObject);
  const remove = usePlanner((s) => s.removeObject);
  const duplicate = usePlanner((s) => s.duplicateObject);
  const [modelOpen, setModelOpen] = useState(false);

  // при выборе другого объекта окно модели закрываем
  useEffect(() => {
    setModelOpen(false);
  }, [obj.id]);

  return (
    <>
      <Field label="Название">
        <input className="text-input" value={obj.name} onChange={(e) => update(obj.id, { name: e.target.value })} />
      </Field>
      <Field label="Цвет">
        <span className="swatches">
          {OBJECT_COLORS.map((c) => (
            <button
              type="button"
              key={c}
              className={`swatch ${obj.color.toLowerCase() === c.toLowerCase() ? 'active' : ''}`}
              style={{ background: c }}
              onClick={() => update(obj.id, { color: c })}
            />
          ))}
          <input
            type="color"
            className="color-input"
            value={obj.color}
            onChange={(e) => update(obj.id, { color: e.target.value })}
          />
        </span>
      </Field>

      <div className="subblock me-entry">
        <div className="subblock-title">Объёмная модель</div>
        <button
          type="button"
          className="btn btn-block btn-model-edit"
          onClick={() => setModelOpen(true)}
          title="Редактор формы: кубики и контуры, покраска частей, выдавливание и вдавливание"
        >
          ✎ Редактировать модель…
        </button>
        <div className="hint">
          {obj.parts?.length
            ? `Сейчас частей: ${obj.parts.length}. Соберите форму из кубиков и контуров, покрасьте части, выдавите или вдавите грани.`
            : 'Кубики и контуры, как в Blockbench: соберите форму из частей, покрасьте и выдавите/вдавите грани.'}
        </div>
      </div>

      <div className="row-3">
        <Field label="Ширина, см">
          <NumInput
            value={obj.width}
            onChange={(v) => update(obj.id, { width: clamp(v ?? 60, 1, 5000) })}
            min={1}
            max={5000}
            slider={{ min: 10, max: 400, step: 5 }}
          />
        </Field>
        <Field label="Глубина, см">
          <NumInput
            value={obj.depth}
            onChange={(v) => update(obj.id, { depth: clamp(v ?? 60, 1, 5000) })}
            min={1}
            max={5000}
            slider={{ min: 10, max: 300, step: 5 }}
          />
        </Field>
        <Field label="Высота, см">
          <NumInput
            value={obj.height}
            onChange={(v) => update(obj.id, { height: clamp(v ?? 85, 1, 5000) })}
            min={1}
            max={5000}
            slider={{ min: 10, max: 350, step: 5 }}
          />
        </Field>
      </div>

      <div className="row-2">
        <Field label="Центр X, см" title="От левого края комнаты">
          <NumInput
            value={obj.x}
            onChange={(v) => update(obj.id, { x: v ?? obj.x })}
            suffix="см"
            slider={{ min: 0, max: room.width, step: 1 }}
          />
        </Field>
        <Field label="Центр Z, см" title="От верхнего (северного) края комнаты">
          <NumInput
            value={obj.z}
            onChange={(v) => update(obj.id, { z: v ?? obj.z })}
            suffix="см"
            slider={{ min: 0, max: room.depth, step: 1 }}
          />
        </Field>
      </div>

      <Field label="Поворот">
        <NumInput
          value={obj.rotation}
          onChange={(v) => update(obj.id, { rotation: v ?? 0 })}
          min={0}
          max={360}
          suffix="°"
          slider={{ min: 0, max: 360, step: 1, layout: 'inline' }}
        />
      </Field>
      <div className="btn-row">
        <button type="button" className="btn btn-sm" onClick={() => update(obj.id, { rotation: obj.rotation - 90 })}>
          ↺ −90°
        </button>
        <button type="button" className="btn btn-sm" onClick={() => update(obj.id, { rotation: obj.rotation + 90 })}>
          ↻ +90°
        </button>
        <span className="hint inline">0° — передом вниз (на юг)</span>
      </div>

      <ZoneFields zone={obj.zone} width={obj.width} onChange={(zone) => update(obj.id, { zone })} />

      <div className="subblock">
        <div className="subblock-title">Питание</div>
        <label className="check-row">
          <input
            type="checkbox"
            checked={obj.power.needsOutlet}
            onChange={(e) => update(obj.id, { power: { ...obj.power, needsOutlet: e.target.checked } })}
          />
          <span>Нужна розетка</span>
        </label>
        {obj.power.needsOutlet && (
          <Field label="Длина шнура">
            <NumInput
              value={obj.power.cordLength}
              onChange={(v) => update(obj.id, { power: { ...obj.power, cordLength: clamp(v ?? 150, 5, 5000) } })}
              min={5}
              max={5000}
              suffix="см"
              slider={{ min: 20, max: 500, step: 10, layout: 'inline' }}
            />
          </Field>
        )}
      </div>

      <Field label="Зазор вокруг" title="Минимальное свободное расстояние до стен и другой мебели">
        <NumInput
          value={obj.clearance}
          onChange={(v) => update(obj.id, { clearance: clamp(v ?? 0, 0, 500) })}
          min={0}
          max={500}
          suffix="см"
          slider={{ min: 0, max: 50, step: 1, layout: 'inline' }}
        />
      </Field>

      <div className="props-actions">
        <button type="button" className="btn" onClick={() => duplicate(obj.id)}>
          Дублировать
        </button>
        <button type="button" className="btn btn-danger" onClick={() => remove(obj.id)}>
          Удалить
        </button>
      </div>
      <div className="hint">
        Комната: {fmtNum(room.width)} × {fmtNum(room.depth)} см. Объект можно свободно выносить за стены — программа
        подсветит это как проблему.
        {obj.parts?.length ? ' Ширина, глубина и высота выше масштабируют всю модель целиком.' : ''}
      </div>
      {modelOpen && <ModelEditor key={obj.id} objectId={obj.id} onClose={() => setModelOpen(false)} />}
    </>
  );
}

function OpeningProperties({ opening }: { opening: Opening }) {
  const room = usePlanner((s) => s.room);
  const update = usePlanner((s) => s.updateOpening);
  const remove = usePlanner((s) => s.removeOpening);
  const len = wallLength(room, opening.wall);
  const isDoor = opening.kind === 'door';
  const maxWidth = Math.max(10, len);

  const switchKind = (kind: 'door' | 'window') => {
    if (kind === opening.kind) return;
    if (kind === 'window') {
      const w = defaultWindow(opening.wall, room);
      update(opening.id, { kind: 'window', width: w.width, height: w.height, sill: w.sill, offset: w.offset, doorSwing: 'none' });
    } else {
      const d = defaultDoor(opening.wall, room);
      update(opening.id, { kind: 'door', width: d.width, height: d.height, sill: 0, offset: d.offset, doorSwing: 'in-start', doorAngle: 90 });
    }
  };

  const switchWall = (wall: WallId) => {
    const newLen = wallLength(room, wall);
    update(opening.id, { wall, offset: clamp(opening.offset, 0, Math.max(0, newLen - opening.width)) });
  };

  return (
    <>
      <div className="entity-head">
        <span className={`op-icon ${opening.kind}`}>{isDoor ? 'Д' : 'О'}</span>
        <span className="entity-title">
          {isDoor ? 'Дверь' : 'Окно'} · {WALL_NAMES[opening.wall]} стена
        </span>
      </div>

      <Field label="Тип проёма">
        <span className="seg">
          <button type="button" className={`seg-btn ${isDoor ? 'active' : ''}`} onClick={() => switchKind('door')}>
            Дверь
          </button>
          <button type="button" className={`seg-btn ${!isDoor ? 'active' : ''}`} onClick={() => switchKind('window')}>
            Окно
          </button>
        </span>
      </Field>

      <Field label="Стена">
        <select className="select" value={opening.wall} onChange={(e) => switchWall(e.target.value as WallId)}>
          {WALL_ORDER.map((w) => (
            <option key={w} value={w}>
              {WALL_NAMES[w][0].toUpperCase() + WALL_NAMES[w].slice(1)} ({fmtNum(wallLength(room, w))} см)
            </option>
          ))}
        </select>
      </Field>

      <div className="row-2">
        <Field label="Смещение от угла" title="Для северной и южной стены — от левого угла, для западной и восточной — от верхнего">
          <NumInput
            value={opening.offset}
            onChange={(v) => update(opening.id, { offset: clamp(v ?? 0, 0, Math.max(0, len - opening.width)) })}
            min={0}
            max={Math.max(0, len - opening.width)}
            suffix="см"
            slider={{ min: 0, max: Math.max(0, len - opening.width), step: 1 }}
          />
        </Field>
        <Field label="Ширина">
          <NumInput
            value={opening.width}
            onChange={(v) => update(opening.id, { width: clamp(v ?? 90, 10, maxWidth) })}
            min={10}
            max={maxWidth}
            suffix="см"
            slider={{ min: 10, max: Math.max(10, maxWidth), step: 5 }}
          />
        </Field>
      </div>

      {!isDoor && (
        <Field label="Подоконник от пола">
          <NumInput
            value={opening.sill}
            onChange={(v) => update(opening.id, { sill: clamp(v ?? 90, 0, Math.max(0, room.height - opening.height)) })}
            min={0}
            max={Math.max(0, room.height - opening.height)}
            suffix="см"
            slider={{ min: 0, max: Math.max(0, room.height - opening.height), step: 5, layout: 'inline' }}
          />
        </Field>
      )}
      <Field label={isDoor ? 'Высота двери' : 'Высота окна'}>
        <NumInput
          value={opening.height}
          onChange={(v) => update(opening.id, { height: clamp(v ?? 140, 10, Math.max(10, room.height - opening.sill)) })}
          min={10}
          max={Math.max(10, room.height - opening.sill)}
          suffix="см"
          slider={{ min: 10, max: Math.max(10, room.height - opening.sill), step: 5, layout: 'inline' }}
        />
      </Field>

      {isDoor && (
        <>
          <Field label="Полотно двери">
            <select
              className="select"
              value={opening.doorSwing}
              onChange={(e) => update(opening.id, { doorSwing: e.target.value as DoorSwing })}
            >
              {(['in-start', 'in-end', 'out-start', 'out-end', 'none'] as DoorSwing[]).map((s) => (
                <option key={s} value={s}>
                  {doorSwingLabel(s)}
                </option>
              ))}
            </select>
          </Field>
          {opening.doorSwing !== 'none' && (
            <Field label="Угол открывания">
              <NumInput
                value={opening.doorAngle}
                onChange={(v) => update(opening.id, { doorAngle: clamp(v ?? 90, 10, 180) })}
                min={10}
                max={180}
                suffix="°"
                slider={{ min: 10, max: 180, step: 5, layout: 'inline' }}
              />
            </Field>
          )}
          <div className="hint">
            {opening.doorSwing === 'none'
              ? 'Без полотна: перед проёмом учитывается полоса подхода глубиной 60 см.'
              : 'Сектор открывания двери на плане показывает, куда не должна попадать мебель.'}
          </div>
        </>
      )}

      <div className="props-actions">
        <button type="button" className="btn btn-danger" onClick={() => remove(opening.id)}>
          Удалить проём
        </button>
      </div>
    </>
  );
}

function OutletProperties({ outlet }: { outlet: Outlet }) {
  const room = usePlanner((s) => s.room);
  const update = usePlanner((s) => s.updateOutlet);
  const remove = usePlanner((s) => s.removeOutlet);
  const len = wallLength(room, outlet.wall);

  return (
    <>
      <div className="entity-head">
        <span className="op-icon outlet">Р</span>
        <span className="entity-title">Розетка · {WALL_NAMES[outlet.wall]} стена</span>
      </div>
      <Field label="Стена">
        <select className="select" value={outlet.wall} onChange={(e) => update(outlet.id, { wall: e.target.value as WallId })}>
          {WALL_ORDER.map((w) => (
            <option key={w} value={w}>
              {WALL_NAMES[w][0].toUpperCase() + WALL_NAMES[w].slice(1)} ({fmtNum(wallLength(room, w))} см)
            </option>
          ))}
        </select>
      </Field>
      <Field label="Смещение от угла" title="Для северной и южной стены — от левого угла, для западной и восточной — от верхнего">
        <NumInput
          value={outlet.offset}
          onChange={(v) => update(outlet.id, { offset: clamp(v ?? 0, 0, len) })}
          min={0}
          max={len}
          suffix="см"
          slider={{ min: 0, max: len, step: 1, layout: 'inline' }}
        />
      </Field>
      <Field label="Высота от пола">
        <NumInput
          value={outlet.height}
          onChange={(v) => update(outlet.id, { height: clamp(v ?? 30, 5, room.height) })}
          min={5}
          max={room.height}
          suffix="см"
          slider={{ min: 5, max: room.height, step: 5, layout: 'inline' }}
        />
      </Field>
      <div className="hint">
        Объекту с включённым питанием программа сама подбирает ближайшую розетку и проверяет, хватает ли длины шнура.
        Розетку можно перетаскивать вдоль стены прямо на плане.
      </div>
      <div className="props-actions">
        <button type="button" className="btn btn-danger" onClick={() => remove(outlet.id)}>
          Удалить розетку
        </button>
      </div>
    </>
  );
}

function Properties() {
  const selection = usePlanner((s) => s.selection);
  const objects = usePlanner((s) => s.objects);
  const openings = usePlanner((s) => s.openings);
  const outlets = usePlanner((s) => s.outlets);

  if (!selection) {
    return (
      <div className="empty-note">
        Выберите объект, проём или розетку на плане (или в списке слева) — здесь появятся его свойства.
      </div>
    );
  }
  if (selection.kind === 'object') {
    const o = objects.find((x) => x.id === selection.id);
    return o ? <ObjectProperties obj={o} /> : null;
  }
  if (selection.kind === 'opening') {
    const op = openings.find((x) => x.id === selection.id);
    return op ? <OpeningProperties opening={op} /> : null;
  }
  const u = outlets.find((x) => x.id === selection.id);
  return u ? <OutletProperties outlet={u} /> : null;
}

function ProblemsPanel({ analysis }: { analysis: Analysis }) {
  const select = usePlanner((s) => s.select);
  const selection = usePlanner((s) => s.selection);
  const { problems } = analysis;
  const errors = problems.filter((p) => p.severity === 'error').length;
  const warnings = problems.length - errors;

  return (
    <section className="problems-section">
      <div className="pane-head">
        <span>Проблемы</span>
        <span className="badges">
          {errors > 0 && <span className="badge badge-error">{errors}</span>}
          {warnings > 0 && <span className="badge badge-warning">{warnings}</span>}
          {problems.length === 0 && <span className="badge badge-ok">0</span>}
        </span>
      </div>
      <div className="problems-body">
        {problems.length === 0 ? (
          <div className="all-ok">Всё помещается: пересечений, конфликтов зон и проблем с розетками нет.</div>
        ) : (
          problems.map((p) => {
            const active = selection && p.target && selection.kind === p.target.kind && selection.id === p.target.id;
            return (
              <button
                key={p.id}
                type="button"
                className={`problem ${p.severity} ${active ? 'active' : ''}`}
                onClick={() => p.target && select(p.target)}
                title={p.target ? 'Нажмите, чтобы выбрать объект' : undefined}
              >
                <span className={`problem-dot ${p.severity}`} />
                <span>{p.message}</span>
              </button>
            );
          })
        )}
      </div>
    </section>
  );
}

export function RightPanel({ analysis }: { analysis: Analysis }) {
  return (
    <aside className="sidebar sidebar-right">
      <div className="props-section">
        <div className="pane-head">
          <span>Свойства</span>
        </div>
        <div className="props-body">
          <Properties />
        </div>
      </div>
      <ProblemsPanel analysis={analysis} />
    </aside>
  );
}
