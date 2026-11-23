'use client';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import styles from './valuation.module.css';

export interface HistoryPoint {
  date: string;
  value: string | null;
  ma250?: string | null;
  ma500?: string | null;
}
type Key = 'value' | 'ma250' | 'ma500';
export interface ChartLine {
  key: Key;
  label: string;
  color: string;
  dashed?: boolean;
}
interface Reference {
  label: string;
  value: string | null;
  color: string;
}

function number(v: string | null | undefined) {
  return v !== null && v !== undefined && Number.isFinite(Number(v)) ? Number(v) : null;
}

export function sampleForPlot(points: HistoryPoint[], lines: ChartLine[]): HistoryPoint[] {
  if (points.length <= 1500) return points;
  const size = Math.ceil(points.length / (1400 / (2 + lines.length * 2)));
  const indices = new Set<number>([0, points.length - 1]);
  for (let start = 0; start < points.length; start += size) {
    const end = Math.min(start + size, points.length);
    indices.add(start);
    indices.add(end - 1);
    for (const line of lines) {
      let min = -1;
      let max = -1;
      for (let i = start; i < end; i++) {
        const v = number(points[i][line.key]);
        if (v === null) {
          if (
            i === 0 ||
            number(points[i - 1][line.key]) !== null ||
            i === points.length - 1 ||
            number(points[i + 1][line.key]) !== null
          ) {
            indices.add(i);
          }
          continue;
        }
        if (min < 0 || v < Number(points[min][line.key])) min = i;
        if (max < 0 || v > Number(points[max][line.key])) max = i;
      }
      if (min >= 0) indices.add(min);
      if (max >= 0) indices.add(max);
    }
  }
  return [...indices].sort((a, b) => a - b).map((i) => points[i]);
}

function format(v: string | null | undefined, unit?: '%') {
  return number(v) === null
    ? '—'
    : Number(v).toLocaleString('zh-CN', {
        minimumFractionDigits: unit ? 2 : 0,
        maximumFractionDigits: unit ? 2 : 4,
      }) + (unit ?? '');
}

export function HistoryChart({
  label,
  title,
  points,
  lines,
  references = [],
  unit,
  height = 200,
  footerNote,
}: {
  label: string;
  title?: string;
  points: HistoryPoint[];
  lines: ChartLine[];
  references?: Reference[];
  unit?: '%';
  height?: number;
  footerNote?: string;
}) {
  const host = useRef<HTMLDivElement>(null);
  const rawGradientId = useId();
  const gradientId = `chart-grad-${rawGradientId.replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const [width, setWidth] = useState(640);
  const [selected, setSelected] = useState<number | null>(null);

  useEffect(() => {
    if (!host.current || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver((entries) => {
      setWidth(Math.max(280, Math.round(entries[0].contentRect.width)));
    });
    observer.observe(host.current);
    return () => observer.disconnect();
  }, []);

  const sampled = useMemo(() => sampleForPlot(points, lines), [points, lines]);
  const values = useMemo(
    () =>
      [
        ...points.flatMap((p) => lines.map((l) => number(p[l.key]))),
        ...references.map((r) => number(r.value)),
      ].filter((v): v is number => v !== null),
    [points, lines, references],
  );

  const defaultIndex = useMemo(() => {
    for (let i = points.length - 1; i >= 0; i--) {
      if (lines.some((l) => number(points[i][l.key]) !== null)) return i;
    }
    return points.length - 1;
  }, [points, lines]);

  if (!points.length || !values.length) {
    return (
      <div className={styles.chartWrap}>
      {title ? (
          <div className={styles.chartPanelHead}>
            <h2 className={styles.chartPanelTitle}>{title}</h2>
          </div>
        ) : null}
        <div className={styles.empty}>暂无可绘制的历史数据</div>
        {footerNote ? (
          <div className={styles.chartPanelFoot}>
            <span />
            <span>{footerNote}</span>
          </div>
        ) : null}
      </div>
    );
  }

  const left = 52;
  const right = width - 14;
  const top = 14;
  const bottom = height - 24;
  let low = Infinity;
  let high = -Infinity;
  for (const v of values) {
    low = Math.min(low, v);
    high = Math.max(high, v);
  }
  const pad = (high - low) * 0.1 || Math.max(Math.abs(high) * 0.05, 0.1);
  low -= pad;
  high += pad;

  const first = Date.parse(points[0].date);
  const last = Date.parse(points.at(-1)!.date);
  const x = (d: string) =>
    first === last ? (left + right) / 2 : left + ((Date.parse(d) - first) / (last - first)) * (right - left);
  const y = (v: number) => bottom - ((v - low) / (high - low)) * (bottom - top);

  const index = selected === null ? null : Math.max(0, Math.min(selected, points.length - 1));
  const active = index === null ? null : points[index];
  const displayPoint = active ?? (defaultIndex >= 0 ? points[defaultIndex] : null);

  const showAt = (clientX: number, rect: DOMRect) => {
    if (!rect.width) return;
    const target =
      first + ((((clientX - rect.left) / rect.width) * width - left) / (right - left)) * (last - first);
    let a = 0;
    let b = points.length - 1;
    while (a < b) {
      const m = Math.floor((a + b) / 2);
      if (Date.parse(points[m].date) < target) a = m + 1;
      else b = m;
    }
    if (a > 0 && Math.abs(Date.parse(points[a - 1].date) - target) < Math.abs(Date.parse(points[a].date) - target)) {
      a--;
    }
    setSelected(a);
  };

  // Build continuous area polygons under primary series without emitting NaN across null gaps.
  const primaryAreas: string[] = [];
  if (lines[0]) {
    let segment: Array<{ px: string; py: string }> = [];
    const flush = () => {
      if (segment.length >= 2) {
        const firstPt = segment[0];
        const lastPt = segment[segment.length - 1];
        const linePath = segment.map((pt, i) => `${i === 0 ? 'M' : 'L'}${pt.px},${pt.py}`).join(' ');
        primaryAreas.push(`${linePath} L${lastPt.px},${bottom} L${firstPt.px},${bottom} Z`);
      }
      segment = [];
    };
    for (const p of sampled) {
      const v = number(p[lines[0].key]);
      if (v === null) {
        flush();
      } else {
        segment.push({ px: x(p.date).toFixed(2), py: y(v).toFixed(2) });
      }
    }
    flush();
  }

  return (
    <div
      ref={host}
      className={styles.chart}
      role="group"
      aria-label={`${label}，使用左右方向键查看日期`}
      tabIndex={0}
      onKeyDown={(e) => {
        if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
        e.preventDefault();
        const at = index ?? points.length - 1;
        setSelected(
          e.key === 'Home'
            ? 0
            : e.key === 'End'
              ? points.length - 1
              : Math.max(0, Math.min(points.length - 1, at + (e.key === 'ArrowLeft' ? -1 : 1))),
        );
      }}
    >
      <div className={styles.chartPanelHead}>
        {title ? <h2 className={styles.chartPanelTitle}>{title}</h2> : <span />}
        <div className={styles.chartReadout} aria-live="polite">
          {displayPoint
            ? `${displayPoint.date} · ${lines.map((l) => `${l.label} ${format(displayPoint[l.key], unit)}`).join(' · ')}`
            : ''}
        </div>
      </div>

      <div className={styles.chartSvgBox}>
        <svg
          role="img"
          aria-label={label}
          viewBox={`0 0 ${width} ${height}`}
          style={{ height }}
          onPointerDown={(e) => showAt(e.clientX, e.currentTarget.getBoundingClientRect())}
          onPointerMove={(e) => showAt(e.clientX, e.currentTarget.getBoundingClientRect())}
          onPointerLeave={() => setSelected(null)}
        >
          <title>
            {label}，{points[0].date}至{points.at(-1)!.date}
          </title>
          <defs>
            <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="var(--chart-area-top)" />
              <stop offset="100%" stopColor="var(--chart-area-bottom)" />
            </linearGradient>
          </defs>
          <rect
            x={left}
            y={top}
            width={Math.max(0, right - left)}
            height={Math.max(0, bottom - top)}
            fill="var(--chart-plot-bg, var(--canvas))"
            stroke="var(--line, var(--border))"
            strokeWidth="1"
          />
          {[0, 0.25, 0.5, 0.75, 1].map((t) => (
            <g key={t}>
              <line
                x1={left}
                x2={right}
                y1={top + t * (bottom - top)}
                y2={top + t * (bottom - top)}
                stroke="var(--chart-grid, var(--grid-line))"
              />
              <text x={left - 7} y={top + t * (bottom - top) + 3.5} textAnchor="end">
                {format(String(high - t * (high - low)), unit)}
              </text>
            </g>
          ))}
          <text x={left} y={height - 6}>
            {points[0].date}
          </text>
          {width > 420 ? (
            <text x={(left + right) / 2} y={height - 6} textAnchor="middle">
              {points[Math.floor(points.length / 2)].date}
            </text>
          ) : null}
          <text x={right} y={height - 6} textAnchor="end">
            {points.at(-1)!.date}
          </text>
          {references
            .filter((r) => number(r.value) !== null)
            .map((r) => (
              <line
                key={r.label}
                aria-label={r.label}
                x1={left}
                x2={right}
                y1={y(Number(r.value))}
                y2={y(Number(r.value))}
                stroke={r.color}
                strokeDasharray="4 4"
                strokeWidth="1.2"
                opacity=".8"
              />
            ))}
          {primaryAreas.map((areaD, idx) => (
            <path key={idx} d={areaD} fill={`url(#${gradientId})`} />
          ))}
          {lines.map((line, idx) => {
            let connected = false;
            const d = sampled
              .map((p) => {
                const value = number(p[line.key]);
                if (value === null) {
                  connected = false;
                  return '';
                }
                const command = connected ? 'L' : 'M';
                connected = true;
                return `${command}${x(p.date).toFixed(2)},${y(value).toFixed(2)}`;
              })
              .join(' ');
            const single = points.filter((p) => number(p[line.key]) !== null);
            return (
              <g key={line.key}>
                <path
                  data-series={line.key}
                  d={d}
                  fill="none"
                  stroke={line.color}
                  strokeWidth={idx === 0 ? '2.1' : '1.5'}
                  strokeDasharray={line.dashed ? '4 3' : undefined}
                  strokeLinejoin="round"
                  vectorEffect="non-scaling-stroke"
                />
                {single.length === 1 ? (
                  <circle cx={x(single[0].date)} cy={y(Number(single[0][line.key]))} r="3.5" fill={line.color} />
                ) : null}
              </g>
            );
          })}
          {active ? (
            <g>
              <line
                x1={x(active.date)}
                x2={x(active.date)}
                y1={top}
                y2={bottom}
                stroke="var(--action, var(--text-muted))"
                strokeDasharray="3 3"
              />
              {lines[0] && number(active[lines[0].key]) !== null && points.length > 1 ? (
                <circle
                  cx={x(active.date)}
                  cy={y(Number(active[lines[0].key]))}
                  r="3.5"
                  fill={lines[0].color}
                  stroke="var(--chart-plot-bg, var(--surface))"
                  strokeWidth="1.5"
                />
              ) : null}
            </g>
          ) : null}
        </svg>
      </div>

      <div className={styles.chartPanelFoot}>
        <div className={styles.legend}>
          {lines.map((l) => (
            <span key={l.key} className={styles.legendItem}>
              {l.dashed ? (
                <i className={`${styles.legendLine} ${styles.legendDashed}`} style={{ borderColor: l.color }} />
              ) : (
                <i className={styles.legendLine} style={{ background: l.color }} />
              )}
              {l.label}
            </span>
          ))}
          {references.map((r) => (
            <span key={r.label} className={styles.legendItem}>
              <i className={`${styles.legendLine} ${styles.legendDashed}`} style={{ borderColor: r.color }} />
              {r.label}
            </span>
          ))}
        </div>
        {footerNote ? <span className={styles.chartMetaNote}>{footerNote}</span> : null}
      </div>
    </div>
  );
}
