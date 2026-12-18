import { useEffect, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import type { ZoneSpec } from '../types';
import { ZONE_KIND_LABEL, fmtNum, round1, zoneKindHint } from '../defaults';

export interface SliderSpec {
  min: number;
  max: number;
  step?: number;
  /** что показывать ползунком, если поле пустое (nullable) */
  fallback?: number;
  /** below — под числом (по умолчанию), inline — в одной строке справа от числа */
  layout?: 'below' | 'inline';
}

/** Полоса-ползунок с закрашенной левой частью дорожки. */
export function RangeSlider({
  value,
  min,
  max,
  step = 1,
  fallback,
  onChange,
  title,
  disabled,
}: {
  value: number | null;
  min: number;
  max: number;
  step?: number;
  fallback?: number;
  onChange: (v: number) => void;
  title?: string;
  disabled?: boolean;
}) {
  const hi = Math.max(max, min);
  const base = value ?? fallback ?? min;
  const cur = Math.min(hi, Math.max(min, base));
  const pct = hi > min ? ((cur - min) / (hi - min)) * 100 : 0;
  return (
    <input
      type="range"
      className="range"
      min={min}
      max={hi}
      step={step}
      value={cur}
      disabled={disabled}
      title={title}
      style={{ '--fill': `${pct}%` } as CSSProperties}
      onChange={(e) => onChange(Number(e.target.value))}
    />
  );
}

interface NumInputProps {
  value: number | null;
  onChange: (v: number | null) => void;
  min?: number;
  max?: number;
  suffix?: string;
  placeholder?: string;
  nullable?: boolean;
  disabled?: boolean;
  title?: string;
  className?: string;
  /** если задан — под числом появляется ползунок */
  slider?: SliderSpec;
}

export function NumInput({
  value,
  onChange,
  min = -1e9,
  max = 1e9,
  suffix,
  placeholder,
  nullable,
  disabled,
  title,
  className,
  slider,
}: NumInputProps) {
  const fmt = (v: number | null) => (v === null || v === undefined ? '' : fmtNum(v));
  const [text, setText] = useState(fmt(value));
  const focused = useRef(false);

  useEffect(() => {
    if (!focused.current) setText(fmt(value));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);

  const parse = (s: string): number | null => {
    const t = s.replace(',', '.').trim();
    if (t === '') return null;
    const n = Number(t);
    return Number.isFinite(n) ? n : null;
  };

  const handleChange = (raw: string) => {
    setText(raw);
    if (raw.trim() === '') {
      if (nullable) onChange(null);
      return;
    }
    const n = parse(raw);
    if (n !== null && n >= min && n <= max) onChange(n);
  };

  const handleBlur = () => {
    focused.current = false;
    if (text.trim() === '') {
      if (!nullable) setText(fmt(value));
      return;
    }
    const n = parse(text);
    if (n === null) {
      setText(fmt(value));
      return;
    }
    const c = Math.min(max, Math.max(min, n));
    if (c !== n) onChange(c);
    setText(String(round1(c)));
  };

  const body = (
    <>
      <input
        className="num-input"
        inputMode="decimal"
        value={text}
        disabled={disabled}
        placeholder={placeholder}
        title={title}
        onChange={(e) => handleChange(e.target.value)}
        onFocus={() => {
          focused.current = true;
        }}
        onBlur={handleBlur}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            (e.target as HTMLInputElement).blur();
          } else if (e.key === 'Escape') {
            setText(fmt(value));
            (e.target as HTMLInputElement).blur();
          }
        }}
      />
      {suffix && <span className="num-suffix">{suffix}</span>}
    </>
  );

  if (!slider) {
    return <span className={`num-wrap ${className ?? ''}`}>{body}</span>;
  }

  return (
    <span className={`num-slider ${slider.layout === 'inline' ? 'inline' : ''} ${className ?? ''}`}>
      <span className="num-wrap">{body}</span>
      <RangeSlider
        value={value}
        min={slider.min}
        max={slider.max}
        step={slider.step}
        fallback={slider.fallback}
        disabled={disabled}
        title={title}
        onChange={(v) => onChange(v)}
      />
    </span>
  );
}

export function Field({ label, children, title }: { label: string; children: React.ReactNode; title?: string }) {
  return (
    <div className="field" title={title}>
      <span className="field-label">{label}</span>
      <span className="field-control">{children}</span>
    </div>
  );
}

export function ZoneFields({
  zone,
  width,
  onChange,
}: {
  zone: ZoneSpec;
  width: number;
  onChange: (z: ZoneSpec) => void;
}) {
  const set = (patch: Partial<ZoneSpec>) => onChange({ ...zone, ...patch });
  const leafMax = Math.max(300, Math.ceil(Math.max(1, width) / 10) * 10);
  return (
    <div className="subblock">
      <div className="subblock-title">Зона открывания</div>
      <Field label="Тип зоны">
        <select className="select" value={zone.kind} onChange={(e) => set({ kind: e.target.value as ZoneSpec['kind'] })}>
          {Object.entries(ZONE_KIND_LABEL).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
      </Field>
      <div className="hint">{zoneKindHint(zone.kind)}</div>

      {zone.kind === 'swing' && (
        <>
          <Field label="Петля">
            <span className="seg">
              <button
                type="button"
                className={`seg-btn ${zone.hinge === 'left' ? 'active' : ''}`}
                onClick={() => set({ hinge: 'left' })}
                title="Петля у левого переднего угла (если смотреть спереди)"
              >
                Слева
              </button>
              <button
                type="button"
                className={`seg-btn ${zone.hinge === 'right' ? 'active' : ''}`}
                onClick={() => set({ hinge: 'right' })}
                title="Петля у правого переднего угла (если смотреть спереди)"
              >
                Справа
              </button>
            </span>
          </Field>
          <Field label="Угол открывания">
            <NumInput
              value={zone.angle}
              onChange={(v) => set({ angle: v ?? 90 })}
              min={10}
              max={180}
              suffix="°"
              slider={{ min: 10, max: 180, step: 5, layout: 'inline' }}
            />
          </Field>
          <Field label="Ширина створки" title="Оставьте пустым, чтобы взять ширину объекта">
            <NumInput
              value={zone.leafWidth}
              onChange={(v) => set({ leafWidth: v })}
              min={1}
              max={5000}
              suffix="см"
              nullable
              placeholder={`= ${fmtNum(width)}`}
              title="Оставьте пустым, чтобы взять ширину объекта"
              slider={{
                min: 10,
                max: leafMax,
                step: 5,
                layout: 'inline',
                fallback: Math.min(leafMax, Math.max(10, width)),
              }}
            />
          </Field>
        </>
      )}

      {(zone.kind === 'pullout' || zone.kind === 'approach') && (
        <Field label="Глубина зоны">
          <NumInput
            value={zone.depth}
            onChange={(v) => set({ depth: v ?? 50 })}
            min={1}
            max={1000}
            suffix="см"
            slider={{ min: 10, max: 150, step: 5, layout: 'inline' }}
          />
        </Field>
      )}
    </div>
  );
}
