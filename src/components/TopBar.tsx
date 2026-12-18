import { useRef, useState } from 'react';
import type { ChangeEvent } from 'react';
import type { PlannerData } from '../types';
import { getPlannerData, usePlanner } from '../store';
import { normalizeData } from '../defaults';
import { buildPlanFile } from '../share';
import { NumInput, RangeSlider } from './inputs';
import { plannerRenderer } from './Scene3D';
import { ShareModal } from './ShareModal';

function download(filename: string, data: Blob | string, type = 'application/octet-stream') {
  const url = URL.createObjectURL(typeof data === 'string' ? new Blob([data], { type }) : data);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export function TopBar() {
  const room = usePlanner((s) => s.room);
  const setRoom = usePlanner((s) => s.setRoom);
  const replaceAll = usePlanner((s) => s.replaceAll);
  const resetAll = usePlanner((s) => s.resetAll);
  const [msg, setMsg] = useState<{ text: string; error?: boolean } | null>(null);
  const [shareOpen, setShareOpen] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const msgTimer = useRef<number | null>(null);

  const flash = (text: string, error = false) => {
    setMsg({ text, error });
    if (msgTimer.current) window.clearTimeout(msgTimer.current);
    msgTimer.current = window.setTimeout(() => setMsg(null), 3500);
  };

  const onExport = () => {
    const data = buildPlanFile(getPlannerData());
    download('room-plan.json', JSON.stringify(data, null, 2), 'application/json');
    flash('Файл room-plan.json сохранён');
  };

  const onImportFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as Partial<PlannerData>;
      if (!parsed || typeof parsed !== 'object' || !parsed.room || !Array.isArray(parsed.objects)) {
        throw new Error('Это не файл плана комнаты');
      }
      const norm = normalizeData(parsed);
      replaceAll(norm);
      flash(
        `Загружено: объектов — ${norm.objects.length}, проёмов — ${norm.openings.length}, розеток — ${norm.outlets.length}` +
          (norm.viewpoints.length ? `, точек обзора — ${norm.viewpoints.length}` : ''),
      );
    } catch (err) {
      flash(`Не удалось загрузить файл: ${err instanceof Error ? err.message : 'ошибка чтения'}`, true);
    }
  };

  const onScreenshot = async () => {
    if (!plannerRenderer) {
      flash('3D-вид ещё не готов, попробуйте через секунду', true);
      return;
    }
    try {
      const dataUrl = plannerRenderer.domElement.toDataURL('image/png');
      const blob = await (await fetch(dataUrl)).blob();
      download('room-3d.png', blob);
      flash('Снимок 3D-вида сохранён');
    } catch {
      flash('Не удалось сделать снимок', true);
    }
  };

  const onReset = () => {
    if (window.confirm('Удалить все объекты, проёмы и розетки и вернуть комнату 400 × 350 × 270 см?')) {
      resetAll();
      flash('Всё очищено');
    }
  };

  return (
    <>
    <header className="topbar">
      <div className="brand">
        <span className="brand-mark" aria-hidden>
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none">
            <path d="M3 11.5 12 4l9 7.5" stroke="#fff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
            <path d="M5.5 10.5V20h13v-9.5" stroke="#fff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
            <path d="M10 20v-5.5h4V20" stroke="#fff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </span>
        <span className="brand-name">Планировщик комнаты</span>
      </div>

      <div className="topbar-room">
        <span className="topbar-room-title">Комната</span>
        <label className="inline-num">
          <span className="inline-num-top">
            <span className="inline-num-label">ширина</span>
            <NumInput value={room.width} onChange={(v) => setRoom({ width: v ?? room.width })} min={50} max={3000} suffix="см" />
          </span>
          <RangeSlider
            value={room.width}
            min={100}
            max={1000}
            step={10}
            title="Ширина комнаты"
            onChange={(v) => setRoom({ width: v })}
          />
        </label>
        <label className="inline-num">
          <span className="inline-num-top">
            <span className="inline-num-label">глубина</span>
            <NumInput value={room.depth} onChange={(v) => setRoom({ depth: v ?? room.depth })} min={50} max={3000} suffix="см" />
          </span>
          <RangeSlider
            value={room.depth}
            min={100}
            max={1000}
            step={10}
            title="Глубина комнаты"
            onChange={(v) => setRoom({ depth: v })}
          />
        </label>
        <label className="inline-num">
          <span className="inline-num-top">
            <span className="inline-num-label">высота</span>
            <NumInput value={room.height} onChange={(v) => setRoom({ height: v ?? room.height })} min={100} max={600} suffix="см" />
          </span>
          <RangeSlider
            value={room.height}
            min={200}
            max={400}
            step={5}
            title="Высота потолка"
            onChange={(v) => setRoom({ height: v })}
          />
        </label>
      </div>

      <div className="top-actions">
        {msg && <span className={`top-msg ${msg.error ? 'error' : ''}`}>{msg.text}</span>}
        <button type="button" className="btn btn-sm btn-share" onClick={() => setShareOpen(true)} title="Ссылка с планом и QR-код для телефона">
          Поделиться
        </button>
        <button type="button" className="btn btn-sm" onClick={onScreenshot} title="Сохранить снимок 3D-вида в PNG">
          Снимок 3D
        </button>
        <button type="button" className="btn btn-sm" onClick={onExport} title="Сохранить план в файл JSON">
          Экспорт
        </button>
        <button type="button" className="btn btn-sm" onClick={() => fileRef.current?.click()} title="Загрузить план из файла JSON">
          Импорт
        </button>
        <button type="button" className="btn btn-sm btn-danger" onClick={onReset} title="Очистить всё">
          Сбросить
        </button>
        <input ref={fileRef} type="file" accept=".json,application/json" style={{ display: 'none' }} onChange={onImportFile} />
      </div>
    </header>
    {shareOpen && <ShareModal onClose={() => setShareOpen(false)} />}
    </>
  );
}
