import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { MutableRefObject, PointerEvent as ReactPointerEvent } from 'react';
import { Canvas } from '@react-three/fiber';
import { usePlanner } from '../store';
import type { Analysis } from '../analysis';
import type { Viewpoint } from '../types';
import { clamp } from '../defaults';
import { RangeSlider } from './inputs';
import { findWalkStart, SceneContent, type PanoramaPose, type WalkPose } from './Scene3D';

const PHONE_FOV = 65; // горизонтальный угол обзора на телефоне (и в прогулке, и в панораме)
const EYE_OFFSET = 10; // см: глаза ниже макушки
const HEIGHT_MIN = 140;
const HEIGHT_MAX = 210;
const HEIGHT_DEFAULT = 170;
const HEIGHT_KEY = 'room-planner:phone-height';

type Mode = 'walk' | 'panorama';

function loadHeight(): number {
  try {
    const raw = localStorage.getItem(HEIGHT_KEY);
    const n = raw ? Number(raw) : NaN;
    if (Number.isFinite(n)) return clamp(Math.round(n), HEIGHT_MIN, HEIGHT_MAX);
  } catch {
    /* localStorage может быть недоступен */
  }
  return HEIGHT_DEFAULT;
}

interface WakeLockSentinelLike {
  release: () => Promise<void>;
}

function cameraProps() {
  return { fov: 55, near: 0.05, far: 250, position: [1, 1.5, 1] as [number, number, number] };
}

/* ---------- джойстик движения ---------- */

function Joystick({ inputRef }: { inputRef: MutableRefObject<{ fwd: number; side: number }> }) {
  const baseRef = useRef<HTMLDivElement | null>(null);
  const knobRef = useRef<HTMLDivElement | null>(null);
  const activeId = useRef<number | null>(null);

  const setFromEvent = (e: ReactPointerEvent) => {
    const el = baseRef.current;
    const knob = knobRef.current;
    if (!el || !knob) return;
    const r = el.getBoundingClientRect();
    const R = r.width / 2;
    let dx = (e.clientX - (r.left + R)) / R;
    let dy = (e.clientY - (r.top + R)) / R;
    const len = Math.hypot(dx, dy);
    if (len > 1) {
      dx /= len;
      dy /= len;
    }
    const travel = R * 0.5;
    knob.style.transform = `translate(${dx * travel}px, ${dy * travel}px)`;
    inputRef.current = { side: dx, fwd: -dy };
  };

  const reset = () => {
    activeId.current = null;
    inputRef.current = { fwd: 0, side: 0 };
    if (knobRef.current) knobRef.current.style.transform = 'translate(0px, 0px)';
  };

  useEffect(
    () => () => {
      inputRef.current = { fwd: 0, side: 0 };
    },
    [inputRef],
  );

  return (
    <div
      ref={baseRef}
      className="mv-joy"
      data-testid="joystick"
      aria-label="Джойстик движения"
      onPointerDown={(e) => {
        e.preventDefault();
        e.stopPropagation();
        if (activeId.current !== null) return;
        activeId.current = e.pointerId;
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          /* не критично */
        }
        setFromEvent(e);
      }}
      onPointerMove={(e) => {
        if (e.pointerId !== activeId.current) return;
        e.preventDefault();
        setFromEvent(e);
      }}
      onPointerUp={(e) => {
        if (e.pointerId === activeId.current) reset();
      }}
      onPointerCancel={(e) => {
        if (e.pointerId === activeId.current) reset();
      }}
      onLostPointerCapture={(e) => {
        if (e.pointerId === activeId.current) reset();
      }}
    >
      <span className="mv-joy-arrow mv-joy-arrow-up" aria-hidden>
        ▲
      </span>
      <span className="mv-joy-arrow mv-joy-arrow-down" aria-hidden>
        ▼
      </span>
      <div ref={knobRef} className="mv-joy-knob" aria-hidden />
    </div>
  );
}

/* ---------- ползунок роста ---------- */

function HeightDock({
  heightCm,
  eyeCm,
  onChange,
}: {
  heightCm: number;
  eyeCm: number;
  onChange: (v: number) => void;
}) {
  return (
    <div className="mv-height" title={`Ваш рост ${heightCm} см, глаза на высоте ${eyeCm} см`}>
      <span className="mv-height-label">Рост</span>
      <RangeSlider
        value={heightCm}
        min={HEIGHT_MIN}
        max={HEIGHT_MAX}
        step={1}
        onChange={(v) => onChange(clamp(Math.round(v), HEIGHT_MIN, HEIGHT_MAX))}
        title="Ваш рост, см (от 140 до 210)"
      />
      <span className="mv-height-val">
        {heightCm}
        <small> см</small>
      </span>
    </div>
  );
}

/**
 * Телефонный просмотр (без редактора):
 *  · «Прогулка» — ходите по комнате джойстиком, осматриваетесь свайпом, свой рост — ползунком;
 *  · «Панорама 360°» — кнопка переключает в панораму с ближайшей сохранённой точки обзора
 *    (гироскоп + свайп, тот же рост глаз). Обратно — кнопка «Ходить по комнате».
 */
export function MobileViewer({ analysis }: { analysis: Analysis }) {
  const room = usePlanner((s) => s.room);
  const objects = usePlanner((s) => s.objects);
  const openings = usePlanner((s) => s.openings);
  const viewpoints = usePlanner((s) => s.viewpoints);
  const hasPlan = objects.length > 0 || openings.length > 0 || viewpoints.length > 0;

  const start = useMemo(() => findWalkStart(room, openings, objects), [room, openings, objects]);

  const [mode, setMode] = useState<Mode>('walk');
  const [heightCm, setHeightCm] = useState<number>(() => (typeof window === 'undefined' ? HEIGHT_DEFAULT : loadHeight()));
  const eyeCm = Math.max(80, heightCm - EYE_OFFSET);
  useEffect(() => {
    try {
      localStorage.setItem(HEIGHT_KEY, String(heightCm));
    } catch {
      /* не критично */
    }
  }, [heightCm]);

  const phonePoseRef = useRef<WalkPose | null>(null);
  const joystickRef = useRef({ fwd: 0, side: 0 });
  const [panoramaAuto, setPanoramaAuto] = useState<PanoramaPose | null>(null);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const activeVp: Viewpoint | null = viewpoints.find((v) => v.id === selectedId) ?? viewpoints[0] ?? null;
  const activeKey = activeVp ? activeVp.id : 'auto';
  const autoPose: PanoramaPose = panoramaAuto ?? { x: start.x, z: start.z, yaw: start.yaw, pitch: 0, eyeCm };
  // в режиме панорамы высота глаз всегда берётся из ползунка роста
  const pose: PanoramaPose = activeVp
    ? { x: activeVp.x, z: activeVp.z, yaw: activeVp.yaw, pitch: activeVp.pitch, eyeCm }
    : { ...autoPose, eyeCm };

  // плавное переключение: затемнение -> смена вида/точки -> проявление
  const [fading, setFading] = useState(false);
  const switchTimer = useRef<number | null>(null);
  const fadeAction = useRef<(() => void) | null>(null);
  useEffect(
    () => () => {
      if (switchTimer.current) window.clearTimeout(switchTimer.current);
    },
    [],
  );
  const fadeTo = (fn: () => void) => {
    if (switchTimer.current !== null) return;
    fadeAction.current = fn;
    setFading(true);
    switchTimer.current = window.setTimeout(() => {
      switchTimer.current = null;
      const act = fadeAction.current;
      fadeAction.current = null;
      act?.();
      setFading(false);
    }, 140);
  };

  const pick = (id: string) => {
    if (id === activeKey) return;
    fadeTo(() => setSelectedId(id));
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

  // прогулка -> панорама: встаём на ближайшую к текущему месту точку обзора (или на текущее место, если точек нет)
  const goPanorama = () => {
    if (mode !== 'walk' || switchTimer.current !== null) return;
    const wp = phonePoseRef.current;
    const from = wp ?? start;
    const views = usePlanner.getState().viewpoints;
    const snapshot: PanoramaPose = {
      x: Math.round(from.x),
      z: Math.round(from.z),
      yaw: from.yaw,
      pitch: wp ? wp.pitch : 0,
      eyeCm,
    };
    fadeTo(() => {
      setPanoramaAuto(snapshot);
      if (views.length) {
        let best = views[0];
        let bestD = Infinity;
        for (const v of views) {
          const d = Math.hypot(v.x - from.x, v.z - from.z);
          if (d < bestD) {
            bestD = d;
            best = v;
          }
        }
        setSelectedId(best.id);
      }
      setGyroState('pending');
      setMode('panorama');
    });
  };

  // панорама -> прогулка: продолжаем с того места, где ходили (поза прогулки сохраняется)
  const goWalk = () => {
    if (mode !== 'panorama' || switchTimer.current !== null) return;
    fadeTo(() => setMode('walk'));
  };

  // полный экран
  const rootRef = useRef<HTMLDivElement>(null);
  const [fs, setFs] = useState(false);
  useEffect(() => {
    const on = () => setFs(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', on);
    return () => document.removeEventListener('fullscreenchange', on);
  }, []);

  // не даём экрану гаснуть, пока смотрим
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
    <div className="mv" ref={rootRef} data-mode={mode} onPointerDownCapture={() => void enableWakeLock()}>
      <div className="mv-stage">
        <Canvas shadows={false} dpr={[1, 1.75]} camera={cameraProps()} gl={{ antialias: true, powerPreference: 'high-performance' }}>
          <SceneContent
            analysis={analysis}
            walk={mode === 'walk'}
            heightCm={heightCm}
            fovH={PHONE_FOV}
            panorama={mode === 'panorama' ? pose : null}
            walkPoseRef={phonePoseRef}
            walkInputRef={joystickRef}
            touchLook
            onGyro={setGyroState}
            recenterRef={recenterRef}
          />
        </Canvas>
        <div className={`mv-fade ${fading ? 'on' : ''}`} aria-hidden />
      </div>

      <header className="mv-top">
        <div className="mv-brand">
          <div className="mv-brand-text">
            <span className="mv-title">{mode === 'walk' ? 'Прогулка по комнате' : '3D-панорама комнаты'}</span>
            <span className="mv-sub">
              {room.width}×{room.depth} см · рост {heightCm} см, глаза на {eyeCm} см
              {mode === 'panorama' && viewpoints.length ? ` · точек обзора: ${viewpoints.length}` : ''}
            </span>
          </div>
          <button type="button" className="mv-fs" onClick={toggleFullscreen} title={fs ? 'Выйти из полного экрана' : 'На весь экран'} aria-label="Полный экран">
            {fs ? '⤡' : '⛶'}
          </button>
        </div>
        {mode === 'panorama' && viewpoints.length > 0 && (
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
      {hasPlan && mode === 'panorama' && viewpoints.length === 0 && (
        <div className="mv-note">Точек обзора в плане нет — показываю вид с этого места. Сохраните точки на компьютере: «Войти в комнату» → «＋ Точка».</div>
      )}

      {mode === 'walk' ? (
        <>
          {hasPlan && <div className="mv-walk-hint">Джойстик слева — идти · ведите пальцем по экрану — осмотреться</div>}
          <div className="mv-walk-ui">
            <div className="mv-walk-row">
              <Joystick inputRef={joystickRef} />
              <button
                type="button"
                className="mv-mode-btn"
                onClick={goPanorama}
                title="Включить режим 3D-панорамы — вид с ближайшей сохранённой точки обзора"
              >
                <span className="mv-mode-ico" aria-hidden>
                  ◉
                </span>
                <span className="mv-mode-text">Панорама 360°</span>
              </button>
            </div>
            <HeightDock heightCm={heightCm} eyeCm={eyeCm} onChange={setHeightCm} />
          </div>
        </>
      ) : (
        <>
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
              title="Вернуть вид к направлению, сохранённому в точке"
            >
              Центрировать
            </button>
            {canNav && (
              <button type="button" className="mv-round" onClick={() => step(1)} aria-label="Следующая точка обзора">
                ›
              </button>
            )}
          </div>

          <div className="mv-dock">
            <div className="mv-pano-row">
              <button type="button" className="mv-walk-btn" onClick={goWalk} title="Вернуться в режим прогулки по комнате">
                ← Ходить по комнате
              </button>
            </div>
            <HeightDock heightCm={heightCm} eyeCm={eyeCm} onChange={setHeightCm} />
          </div>

          <div className="mv-hint">
            {gyroState === 'active'
              ? 'Поворачивайте телефон — обзор следует за ним · свайп тоже работает'
              : gyroState === 'pending'
                ? 'Поворачивайте телефон — обзор следует за ним'
                : 'Гироскоп недоступен — крутите панораму пальцем'}
          </div>
        </>
      )}
    </div>
  );
}
