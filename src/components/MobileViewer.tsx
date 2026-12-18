import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Canvas } from '@react-three/fiber';
import { usePlanner } from '../store';
import type { Analysis } from '../analysis';
import type { Viewpoint } from '../types';
import { findWalkStart, SceneContent, type PanoramaPose } from './Scene3D';

const PHONE_FOV = 65; // горизонтальный угол обзора панорамы на телефоне
const EYE_DEFAULT = 155; // высота глаз, если точки обзора ещё не сохранены

interface WakeLockSentinelLike {
  release: () => Promise<void>;
}

function cameraProps() {
  return { fov: 55, near: 0.05, far: 250, position: [1, 1.5, 1] as [number, number, number] };
}

/**
 * Телефонный просмотр: только 3D-панорама с точек обзора (без редактора).
 * Поворот телефона — гироскоп, плюс свайп; переключение точек обзора; полный экран.
 */
export function MobileViewer({ analysis }: { analysis: Analysis }) {
  const room = usePlanner((s) => s.room);
  const objects = usePlanner((s) => s.objects);
  const openings = usePlanner((s) => s.openings);
  const viewpoints = usePlanner((s) => s.viewpoints);
  const hasPlan = objects.length > 0 || openings.length > 0 || viewpoints.length > 0;

  const auto = useMemo<PanoramaPose>(() => {
    const start = findWalkStart(room, openings, objects);
    return { x: start.x, z: start.z, yaw: start.yaw, pitch: 0, eyeCm: EYE_DEFAULT };
  }, [room, openings, objects]);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const activeVp: Viewpoint | null = viewpoints.find((v) => v.id === selectedId) ?? viewpoints[0] ?? null;
  const activeKey = activeVp ? activeVp.id : 'auto';
  const pose: PanoramaPose = activeVp
    ? { x: activeVp.x, z: activeVp.z, yaw: activeVp.yaw, pitch: activeVp.pitch, eyeCm: activeVp.eyeCm }
    : auto;

  // плавное переключение: затемнение -> смена точки -> проявление
  const [fading, setFading] = useState(false);
  const switchTimer = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (switchTimer.current) window.clearTimeout(switchTimer.current);
    },
    [],
  );
  const pick = (id: string) => {
    if (id === activeKey) return;
    setFading(true);
    if (switchTimer.current) window.clearTimeout(switchTimer.current);
    switchTimer.current = window.setTimeout(() => {
      setSelectedId(id);
      setFading(false);
    }, 140);
  };

  const idx = activeVp ? viewpoints.findIndex((v) => v.id === activeVp.id) : -1;
  const canNav = viewpoints.length > 1;
  const step = (d: number) => {
    if (!canNav || idx < 0) return;
    pick(viewpoints[(idx + d + viewpoints.length) % viewpoints.length].id);
  };

  // гироскоп: 'pending' — ждём первые события, 'active' — работает, 'unavailable' — нет датчика/запрещён
  const [gyroState, setGyroState] = useState<'pending' | 'active' | 'unavailable'>('pending');
  const recenterRef = useRef<(() => void) | null>(null);

  // полный экран
  const rootRef = useRef<HTMLDivElement>(null);
  const [fs, setFs] = useState(false);
  useEffect(() => {
    const on = () => setFs(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', on);
    return () => document.removeEventListener('fullscreenchange', on);
  }, []);

  // не даём экрану гаснуть, пока смотрим панораму
  const wakeRef = useRef<WakeLockSentinelLike | null>(null);
  const enableWakeLock = useCallback(async () => {
    try {
      const wl = (navigator as unknown as { wakeLock?: { request: (type: string) => Promise<WakeLockSentinelLike> } }).wakeLock;
      if (!wl || wakeRef.current) return;
      wakeRef.current = await wl.request('screen');
    } catch {
      /* не критично: просто может погаснуть экран */
    }
  }, []);
  useEffect(() => {
    void enableWakeLock();
    const onVis = () => {
      if (document.visibilityState === 'visible') {
        wakeRef.current = null;
        void enableWakeLock();
      }
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      document.removeEventListener('visibilitychange', onVis);
      const w = wakeRef.current;
      wakeRef.current = null;
      if (w) void w.release().catch(() => undefined);
    };
  }, [enableWakeLock]);

  const toggleFullscreen = () => {
    const el = rootRef.current;
    if (!el) return;
    if (document.fullscreenElement) {
      void document.exitFullscreen?.().catch(() => undefined);
    } else {
      void el.requestFullscreen?.().catch(() => undefined);
    }
    void enableWakeLock();
  };

  return (
    <div className="mv" ref={rootRef} onPointerDownCapture={() => void enableWakeLock()}>
      <div className="mv-stage">
        <Canvas shadows={false} dpr={[1, 1.75]} camera={cameraProps()} gl={{ antialias: true, powerPreference: 'high-performance' }}>
          <SceneContent
            analysis={analysis}
            walk={false}
            heightCm={170}
            fovH={PHONE_FOV}
            panorama={pose}
            onGyro={setGyroState}
            recenterRef={recenterRef}
          />
        </Canvas>
        <div className={`mv-fade ${fading ? 'on' : ''}`} aria-hidden />
      </div>

      <header className="mv-top">
        <div className="mv-brand">
          <div className="mv-brand-text">
            <span className="mv-title">3D-панорама комнаты</span>
            <span className="mv-sub">
              {room.width}×{room.depth} см{viewpoints.length ? ` · точек обзора: ${viewpoints.length}` : ''}
            </span>
          </div>
          <button type="button" className="mv-fs" onClick={toggleFullscreen} title={fs ? 'Выйти из полного экрана' : 'На весь экран'} aria-label="Полный экран">
            {fs ? '⤡' : '⛶'}
          </button>
        </div>
        {viewpoints.length > 0 && (
          <div className="mv-chips" role="tablist" aria-label="Точки обзора">
            {viewpoints.map((v) => (
              <button
                key={v.id}
                type="button"
                role="tab"
                aria-selected={v.id === activeVp?.id}
                className={`mv-chip ${v.id === activeVp?.id ? 'active' : ''}`}
                onClick={() => pick(v.id)}
              >
                {v.name}
              </button>
            ))}
          </div>
        )}
      </header>

      {!hasPlan && (
        <div className="mv-empty">
          На этом устройстве плана пока нет. Откройте ссылку, которой поделились с компьютера (или отсканируйте QR-код), — комната и точки обзора
          придут прямо в ссылке.
        </div>
      )}
      {hasPlan && viewpoints.length === 0 && (
        <div className="mv-note">Точек обзора в плане нет — показываю вид от двери. Сохраните точки на компьютере: «Войти в комнату» → «＋ Точка».</div>
      )}

      <div className="mv-bottom">
        {canNav && (
          <button type="button" className="mv-round" onClick={() => step(-1)} aria-label="Предыдущая точка обзора">
            ‹
          </button>
        )}
        <button
          type="button"
          className="mv-center"
          onClick={() => recenterRef.current?.()}
          title={gyroState === 'active' ? 'Привязать текущее положение телефона к тому, что вы видите' : 'Вернуться к сохранённому направлению взгляда'}
        >
          Центрировать
        </button>
        {canNav && (
          <button type="button" className="mv-round" onClick={() => step(1)} aria-label="Следующая точка обзора">
            ›
          </button>
        )}
      </div>

      <div className="mv-hint">
        {gyroState === 'active'
          ? 'Поворачивайте телефон — обзор следует за ним · свайп тоже работает'
          : gyroState === 'pending'
            ? 'Поворачивайте телефон — обзор следует за ним'
            : 'Гироскоп недоступен — крутите панораму пальцем'}
      </div>
    </div>
  );
}
