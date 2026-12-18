import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { usePlanner } from './store';
import { analyze } from './analysis';
import { decodePlan, readPlanCode } from './share';
import { TopBar } from './components/TopBar';
import { LeftPanel } from './components/LeftPanel';
import { RightPanel } from './components/RightPanel';
import { Plan2D } from './components/Plan2D';
import { Scene3D } from './components/Scene3D';
import { MobileViewer } from './components/MobileViewer';

function isTypingTarget(t: EventTarget | null): boolean {
  const el = t as HTMLElement | null;
  if (!el) return false;
  const tag = el.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable;
}

/** Телефон/планшет с сенсорным экраном получает облегчённый просмотр (3D-панорама); ?mobile=1 / ?mobile=0 — принудительно */
function isPhoneViewer(): boolean {
  const q = new URLSearchParams(window.location.search).get('mobile');
  if (q === '1') return true;
  if (q === '0') return false;
  try {
    return window.matchMedia('(pointer: coarse)').matches && Math.min(window.screen.width, window.screen.height) < 700;
  } catch {
    return false;
  }
}

export default function App() {
  const room = usePlanner((s) => s.room);
  const objects = usePlanner((s) => s.objects);
  const openings = usePlanner((s) => s.openings);
  const outlets = usePlanner((s) => s.outlets);

  const analysis = useMemo(() => analyze(room, objects, openings, outlets), [room, objects, openings, outlets]);
  const [viewMode, setViewMode] = useState<'split' | 'plan' | '3d'>('split');
  const [walking, setWalking] = useState(false);
  const prevMode = useRef<'split' | 'plan' | '3d'>('split');
  const [phone] = useState(isPhoneViewer);
  const [toast, setToast] = useState<string | null>(null);
  const [importing, setImporting] = useState(() => Boolean(readPlanCode(window.location.hash)));

  // план из ссылки «Поделиться» (#plan=…): загружаем один раз при открытии
  useEffect(() => {
    const code = readPlanCode(window.location.hash);
    if (!code) return;
    let alive = true;
    (async () => {
      const data = await decodePlan(code);
      if (!alive) return;
      setImporting(false);
      if (!data) {
        setToast('Не удалось прочитать план из ссылки — возможно, ссылка обрезана');
        return;
      }
      usePlanner.getState().replaceAll(data);
      // убираем код из адреса, чтобы будущие правки не перекрывались старой ссылкой при обновлении страницы
      window.history.replaceState(null, '', window.location.pathname + window.location.search);
      setToast(`План из ссылки загружен: объектов — ${data.objects.length}, точек обзора — ${data.viewpoints.length}`);
    })();
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), 4500);
    return () => window.clearTimeout(t);
  }, [toast]);

  // прогулка от первого лица всегда разворачивает 3D на весь экран; выход возвращает прежний режим
  const handleWalkChange = useCallback(
    (next: boolean) => {
      if (next) {
        if (viewMode !== '3d') {
          prevMode.current = viewMode;
          setViewMode('3d');
        } else {
          prevMode.current = '3d';
        }
        setWalking(true);
      } else {
        setWalking(false);
        setViewMode(prevMode.current);
      }
    },
    [viewMode],
  );

  const pickMode = (m: 'split' | 'plan' | '3d') => {
    setWalking(false);
    setViewMode(m);
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (isTypingTarget(e.target)) return;
      if (e.key === 'Escape') {
        usePlanner.getState().select(null);
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        if (usePlanner.getState().selection) {
          e.preventDefault();
          usePlanner.getState().removeSelected();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  if (phone) {
    return (
      <>
        <MobileViewer analysis={analysis} />
        {importing && <div className="mv-loading">Загружаю план…</div>}
        {toast && <div className="toast">{toast}</div>}
      </>
    );
  }

  return (
    <div className="app">
      <TopBar />
      <div className="main">
        <LeftPanel />
        <main className="center">
          <div className={`views mode-${viewMode}`}>
            <section className="pane pane-plan">
              <div className="pane-head">
                <span>План комнаты · вид сверху</span>
                <span className="pane-sub">1 клетка = 10 см (жирная — 100 см)</span>
              </div>
              <div className="pane-body">
                <Plan2D analysis={analysis} />
              </div>
            </section>
            <section className="pane pane-3d">
              <div className="pane-head">
                <span>3D-вид</span>
                <span className="pane-sub">{walking ? 'прогулка от первого лица' : 'ближние стены скрываются автоматически'}</span>
              </div>
              <div className="pane-body">
                <Scene3D analysis={analysis} walking={walking} onWalkChange={handleWalkChange} />
              </div>
            </section>
          </div>
          <div className="statusbar">
            <div className="statusbar-legend">
              <span className="legend-chip">
                <span className="lg" style={{ background: 'rgba(245,158,11,.35)', borderColor: '#d97706' }} />
                зона открывания объекта
              </span>
              <span className="legend-chip">
                <span className="lg" style={{ background: 'rgba(99,102,241,.22)', borderColor: '#4f46e5' }} />
                зона двери
              </span>
              <span className="legend-chip">
                <span className="lg" style={{ background: 'rgba(239,68,68,.3)', borderColor: '#dc2626' }} />
                конфликт
              </span>
              <span className="legend-chip">
                <span className="lg" style={{ background: 'transparent', borderColor: '#f97316', borderStyle: 'dashed' }} />
                зазор вокруг объекта
              </span>
              <span className="legend-chip">
                <span className="lg-line" style={{ background: '#16a34a' }} />
                шнур дотягивается
              </span>
              <span className="legend-chip">
                <span className="lg-line" style={{ background: '#dc2626' }} />
                шнур короткий
              </span>
            </div>
            <div className="mode-switch" role="group" aria-label="Что показывать">
              <button type="button" className={`mode-btn ${viewMode === 'split' && !walking ? 'active' : ''}`} onClick={() => pickMode('split')}>
                План + 3D
              </button>
              <button type="button" className={`mode-btn ${viewMode === 'plan' && !walking ? 'active' : ''}`} onClick={() => pickMode('plan')}>
                Только план
              </button>
              <button type="button" className={`mode-btn ${viewMode === '3d' ? 'active' : ''}`} onClick={() => pickMode('3d')}>
                Только 3D
              </button>
            </div>
          </div>
        </main>
        <RightPanel analysis={analysis} />
      </div>
      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}
