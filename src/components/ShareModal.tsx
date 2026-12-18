import { useEffect, useRef, useState } from 'react';
import qrcode from 'qrcode-generator';
import { getPlannerData, usePlanner } from '../store';
import { buildShareUrl } from '../share';

export function ShareModal({ onClose }: { onClose: () => void }) {
  const viewpointsCount = usePlanner((s) => s.viewpoints.length);
  const [url, setUrl] = useState('');
  const [qrSvg, setQrSvg] = useState<string | null>(null);
  const [qrNote, setQrNote] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const textRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const link = await buildShareUrl(getPlannerData());
        if (!alive) return;
        setUrl(link);
        try {
          const qr = qrcode(0, 'M');
          qr.addData(link);
          qr.make();
          if (alive) setQrSvg(qr.createSvgTag({ cellSize: 4, margin: 2, scalable: true }));
        } catch {
          if (alive) setQrNote('Ссылка длинная — QR-код не помещается, скопируйте её текстом.');
        }
      } catch (e) {
        if (alive) setError(e instanceof Error ? e.message : 'Не удалось собрать ссылку');
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const copy = async () => {
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
    } catch {
      const ta = textRef.current;
      if (ta) {
        ta.focus();
        ta.select();
        try {
          setCopied(document.execCommand('copy'));
        } catch {
          setCopied(false);
        }
      }
    }
    window.setTimeout(() => setCopied(false), 2200);
  };

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal share-modal" role="dialog" aria-modal="true" aria-label="Поделиться планом">
        <div className="modal-head">
          <span>Поделиться планом</span>
          <button type="button" className="modal-x" onClick={onClose} aria-label="Закрыть">
            ×
          </button>
        </div>
        <div className="modal-body">
          <p className="share-lead">
            Ссылка содержит весь план — комнату, мебель, проёмы, розетки и точки обзора. Она не загружается на сервер: всё зашито в саму
            ссылку. Откройте её на телефоне — там запустится 3D-панорама с точек обзора.
          </p>

          {error ? (
            <div className="share-error">{error}</div>
          ) : (
            <>
              <div className="share-qr-wrap">
                {qrSvg ? <div className="share-qr" dangerouslySetInnerHTML={{ __html: qrSvg }} /> : null}
                {qrNote ? <div className="share-qr-note">{qrNote}</div> : null}
                {!qrSvg && !qrNote ? <div className="share-qr-note">Готовлю QR-код…</div> : null}
              </div>
              <div className="share-qr-caption">Наведите камеру телефона на QR-код или отправьте ссылку себе в мессенджер</div>

              <div className="share-link-row">
                <textarea ref={textRef} className="share-link" readOnly value={url} rows={2} onFocus={(e) => e.currentTarget.select()} />
                <button type="button" className="btn btn-primary btn-sm" onClick={copy} disabled={!url}>
                  {copied ? 'Скопировано' : 'Копировать'}
                </button>
              </div>
              <div className="share-meta">
                Символов в ссылке: {url.length}
                {url ? ` · ${(new TextEncoder().encode(url).length / 1024).toFixed(1)} КБ` : ''}
              </div>
            </>
          )}

          {viewpointsCount === 0 ? (
            <div className="share-warn">
              Точек обзора пока нет — на телефоне будет только вид от двери. Зайдите в прогулку по комнате и нажмите «＋ Точка», чтобы сохранить
              места, где вы будете стоять (например, «У двери», «У окна»).
            </div>
          ) : (
            <div className="share-ok">Точек обзора в плане: {viewpointsCount} — на телефоне их можно будет переключать.</div>
          )}
        </div>
      </div>
    </div>
  );
}
