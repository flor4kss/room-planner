import { useState } from 'react';
import type { FormEvent } from 'react';
import { usePlanner } from '../store';
import type { RoomObject, Selection, ZoneSpec } from '../types';
import {
  OBJECT_COLORS,
  WALL_NAMES,
  clamp,
  defaultDoor,
  defaultObjectName,
  defaultOutlet,
  defaultWindow,
  emptyDraft,
  fmtNum,
  round1,
  uid,
  type ObjectDraft,
} from '../defaults';
import { Field, NumInput, ZoneFields } from './inputs';

function ColorDot({ color }: { color: string }) {
  return <span className="color-dot" style={{ background: color }} />;
}

function ObjectCreateForm() {
  const room = usePlanner((s) => s.room);
  const objects = usePlanner((s) => s.objects);
  const addObject = usePlanner((s) => s.addObject);
  const [draft, setDraft] = useState<ObjectDraft>(() => emptyDraft(0));
  const set = (patch: Partial<ObjectDraft>) => setDraft((d) => ({ ...d, ...patch }));

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const name = draft.name.trim() || defaultObjectName(objects);
    const n = objects.length;
    const shift = ((n % 5) - 2) * 25;
    const place = (v: number, size: number, roomSize: number) => {
      const half = size / 2;
      if (size >= roomSize) return roomSize / 2;
      return round1(clamp(v, half, roomSize - half));
    };
    const obj: RoomObject = {
      id: uid('obj'),
      name,
      width: round1(clamp(draft.width, 1, 5000)),
      depth: round1(clamp(draft.depth, 1, 5000)),
      height: round1(clamp(draft.height, 1, 5000)),
      x: place(room.width / 2 + shift, draft.width, room.width),
      z: place(room.depth / 2 + shift, draft.depth, room.depth),
      rotation: 0,
      color: draft.color,
      zone: { ...draft.zone },
      power: { needsOutlet: draft.needsOutlet, cordLength: draft.cordLength },
      clearance: draft.clearance,
    };
    addObject(obj);
    setDraft((d) => ({ ...d, name: '' }));
  };

  return (
    <form className="create-form" onSubmit={submit}>
      <div className="section-title">Новый объект</div>
      <Field label="Название">
        <input
          className="text-input"
          value={draft.name}
          placeholder={defaultObjectName(objects)}
          onChange={(e) => set({ name: e.target.value })}
        />
      </Field>
      <div className="row-3">
        <Field label="Ширина, см" title="Вдоль передней стороны объекта (ось X)">
          <NumInput
            value={draft.width}
            onChange={(v) => set({ width: v ?? 60 })}
            min={1}
            max={5000}
            slider={{ min: 10, max: 400, step: 5 }}
          />
        </Field>
        <Field label="Глубина, см" title="От передней стороны к задней (ось Z)">
          <NumInput
            value={draft.depth}
            onChange={(v) => set({ depth: v ?? 60 })}
            min={1}
            max={5000}
            slider={{ min: 10, max: 300, step: 5 }}
          />
        </Field>
        <Field label="Высота, см" title="Высота объекта (ось Y)">
          <NumInput
            value={draft.height}
            onChange={(v) => set({ height: v ?? 85 })}
            min={1}
            max={5000}
            slider={{ min: 10, max: 350, step: 5 }}
          />
        </Field>
      </div>
      <Field label="Цвет">
        <span className="swatches">
          {OBJECT_COLORS.map((c) => (
            <button
              type="button"
              key={c}
              className={`swatch ${draft.color.toLowerCase() === c.toLowerCase() ? 'active' : ''}`}
              style={{ background: c }}
              onClick={() => set({ color: c })}
              title={c}
            />
          ))}
          <input
            type="color"
            className="color-input"
            value={draft.color}
            onChange={(e) => set({ color: e.target.value })}
            title="Свой цвет"
          />
        </span>
      </Field>

      <ZoneFields zone={draft.zone} width={draft.width} onChange={(zone: ZoneSpec) => set({ zone })} />

      <div className="subblock">
        <div className="subblock-title">Питание</div>
        <label className="check-row">
          <input
            type="checkbox"
            checked={draft.needsOutlet}
            onChange={(e) => set({ needsOutlet: e.target.checked })}
          />
          <span>Нужна розетка</span>
        </label>
        {draft.needsOutlet && (
          <Field label="Длина шнура">
            <NumInput
              value={draft.cordLength}
              onChange={(v) => set({ cordLength: v ?? 150 })}
              min={5}
              max={5000}
              suffix="см"
              slider={{ min: 20, max: 500, step: 10, layout: 'inline' }}
            />
          </Field>
        )}
        <div className="hint">Шнур считается по прямой от середины задней стенки объекта до розетки.</div>
      </div>

      <Field label="Зазор вокруг" title="Минимальное свободное расстояние до стен и другой мебели">
        <NumInput
          value={draft.clearance}
          onChange={(v) => set({ clearance: v ?? 0 })}
          min={0}
          max={500}
          suffix="см"
          slider={{ min: 0, max: 50, step: 1, layout: 'inline' }}
        />
      </Field>

      <button type="submit" className="btn btn-primary btn-block">
        Добавить в комнату
      </button>
    </form>
  );
}

function ObjectList() {
  const objects = usePlanner((s) => s.objects);
  const selection = usePlanner((s) => s.selection);
  const select = usePlanner((s) => s.select);
  const removeObject = usePlanner((s) => s.removeObject);

  if (objects.length === 0) {
    return <div className="empty-note">Пока ничего не создано. Заполните форму выше и нажмите «Добавить в комнату».</div>;
  }
  return (
    <div className="list">
      {objects.map((o) => {
        const active = selection?.kind === 'object' && selection.id === o.id;
        return (
          <div
            key={o.id}
            className={`list-row ${active ? 'active' : ''}`}
            onClick={() => select({ kind: 'object', id: o.id })}
          >
            <ColorDot color={o.color} />
            <span className="list-main">
              <span className="list-title">{o.name}</span>
              <span className="list-sub">
                {fmtNum(o.width)} × {fmtNum(o.depth)} × {fmtNum(o.height)} см
              </span>
            </span>
            <button
              type="button"
              className="icon-btn"
              title="Удалить объект"
              onClick={(e) => {
                e.stopPropagation();
                removeObject(o.id);
              }}
            >
              ×
            </button>
          </div>
        );
      })}
    </div>
  );
}

function RoomLists() {
  const room = usePlanner((s) => s.room);
  const openings = usePlanner((s) => s.openings);
  const outlets = usePlanner((s) => s.outlets);
  const selection = usePlanner((s) => s.selection);
  const select = usePlanner((s) => s.select);
  const addOpening = usePlanner((s) => s.addOpening);
  const removeOpening = usePlanner((s) => s.removeOpening);
  const addOutlet = usePlanner((s) => s.addOutlet);
  const removeOutlet = usePlanner((s) => s.removeOutlet);

  const rowClass = (sel: Selection, kind: 'opening' | 'outlet' | 'object', id: string) =>
    `list-row ${sel?.kind === kind && sel.id === id ? 'active' : ''}`;

  return (
    <>
      <div className="section-title">Проёмы</div>
      <div className="btn-row">
        <button type="button" className="btn" onClick={() => addOpening(defaultDoor('south', room))}>
          + Дверь
        </button>
        <button type="button" className="btn" onClick={() => addOpening(defaultWindow('north', room))}>
          + Окно
        </button>
      </div>
      {openings.length === 0 ? (
        <div className="empty-note">Дверей и окон пока нет.</div>
      ) : (
        <div className="list">
          {openings.map((op) => (
            <div key={op.id} className={rowClass(selection, 'opening', op.id)} onClick={() => select({ kind: 'opening', id: op.id })}>
              <span className={`op-icon ${op.kind}`}>{op.kind === 'door' ? 'Д' : 'О'}</span>
              <span className="list-main">
                <span className="list-title">
                  {op.kind === 'door' ? 'Дверь' : 'Окно'} · {WALL_NAMES[op.wall]} стена
                </span>
                <span className="list-sub">
                  смещение {fmtNum(op.offset)} см, ширина {fmtNum(op.width)} см
                </span>
              </span>
              <button
                type="button"
                className="icon-btn"
                title="Удалить проём"
                onClick={(e) => {
                  e.stopPropagation();
                  removeOpening(op.id);
                }}
              >
                ×
              </button>
            </div>
          ))}
        </div>
      )}

      <div className="section-title" style={{ marginTop: 14 }}>
        Розетки и выключатели
      </div>
      <div className="btn-row">
        <button type="button" className="btn" onClick={() => addOutlet(defaultOutlet('north', room, outlets))}>
          + Розетка
        </button>
      </div>
      {outlets.length === 0 ? (
        <div className="empty-note">Розеток пока нет. Добавьте и перетащите по стене на плане.</div>
      ) : (
        <div className="list">
          {outlets.map((u) => (
            <div key={u.id} className={rowClass(selection, 'outlet', u.id)} onClick={() => select({ kind: 'outlet', id: u.id })}>
              <span className="op-icon outlet">Р</span>
              <span className="list-main">
                <span className="list-title">Розетка · {WALL_NAMES[u.wall]} стена</span>
                <span className="list-sub">
                  смещение {fmtNum(u.offset)} см, высота {fmtNum(u.height)} см
                </span>
              </span>
              <button
                type="button"
                className="icon-btn"
                title="Удалить розетку"
                onClick={(e) => {
                  e.stopPropagation();
                  removeOutlet(u.id);
                }}
              >
                ×
              </button>
            </div>
          ))}
        </div>
      )}
    </>
  );
}

export function LeftPanel() {
  const [tab, setTab] = useState<'objects' | 'room'>('objects');
  return (
    <aside className="sidebar sidebar-left">
      <div className="tabs">
        <button type="button" className={`tab ${tab === 'objects' ? 'active' : ''}`} onClick={() => setTab('objects')}>
          Объекты
        </button>
        <button type="button" className={`tab ${tab === 'room' ? 'active' : ''}`} onClick={() => setTab('room')}>
          Стены и розетки
        </button>
      </div>
      <div className="sidebar-body">
        {tab === 'objects' ? (
          <>
            <ObjectCreateForm />
            <div className="divider" />
            <div className="section-title">Объекты в комнате</div>
            <ObjectList />
          </>
        ) : (
          <RoomLists />
        )}
        <div className="divider" />
        <div className="tips">
          <b>Подсказки</b>
          <ul>
            <li>Тяните объект мышью на плане; <kbd>Shift</kbd> — шаг 10 см.</li>
            <li>Круглая ручка перед объектом поворачивает его; <kbd>Shift</kbd> — шаг 1°.</li>
            <li>Розетки и проёмы тоже можно перетаскивать вдоль стены.</li>
            <li>
              <kbd>Delete</kbd> — удалить выбранное, <kbd>Esc</kbd> — снять выделение.
            </li>
            <li>Всё сохраняется в браузере автоматически.</li>
          </ul>
        </div>
      </div>
    </aside>
  );
}
