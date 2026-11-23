'use client';
import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { InfoTip } from '@/components/info-tip/info-tip';
import { ClientApiError } from '@/lib/api-client';
import type { DividendYieldCard, MetricCard, ReferenceMetric, ValuationPageData } from '@/server/valuation/types';
import { getValuation, refreshValuation } from './valuation-api';
import { HistoryChart, type ChartLine, type HistoryPoint } from './history-chart';
import { ReferenceControls } from './reference-controls';
import { ReferencePanel } from './reference-panel';
import type { ReferenceOptions } from './reference-plan';
import styles from './valuation.module.css';

const priceLines: ChartLine[] = [
  { key: 'value', label: '收盘价', color: 'var(--text)' },
  { key: 'ma250', label: 'MA250', color: 'var(--action)' },
  { key: 'ma500', label: 'MA500', color: 'var(--positive)', dashed: true },
];
const metricLines: ChartLine[] = [{ key: 'value', label: '指数估值', color: 'var(--grid-medium)' }];
const yieldLines: ChartLine[] = [{ key: 'value', label: '现金分派率', color: 'var(--grid-medium)' }];
const indexYieldLines: ChartLine[] = [{ key: 'value', label: '指数股息率', color: 'var(--grid-medium)' }];

type ChartTab = 'all' | 'price' | 'pe' | 'pb' | 'yield';
type TimeRange = '3y' | '5y' | 'all';

function percent(value: string | null) {
  return value === null
    ? '—'
    : Number(value).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + '%';
}

function format(value: string | null | undefined, digits = 4) {
  return value === null || value === undefined
    ? '—'
    : Number(value).toLocaleString('zh-CN', { maximumFractionDigits: digits });
}

function currencySymbol(currency: string | null | undefined): string {
  if (currency === 'USD') return '$';
  if (currency === 'HKD') return 'HK$';
  return '¥';
}

function checked(value: string | null) {
  return value ? new Date(value).toLocaleString('zh-CN', { hour12: false }) : '尚未在线更新';
}

function frequencyLabel(freq: MetricCard['frequency']): string {
  if (freq === 'monthly') return '月频';
  if (freq === 'weekly') return '周频';
  if (freq === 'daily') return '日频';
  return '—';
}

function wait(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const abort = () => {
      clearTimeout(timer);
      reject(new DOMException('已取消', 'AbortError'));
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', abort);
      resolve();
    }, ms);
    signal.addEventListener('abort', abort, { once: true });
  });
}

function filterByRange<T extends { date: string }>(items: T[], range: TimeRange): T[] {
  if (range === 'all' || !items.length) return items;
  const years = range === '3y' ? 3 : 5;
  const latest = items[items.length - 1].date;
  const yearNum = Number(latest.slice(0, 4));
  if (!Number.isFinite(yearNum)) return items;
  const cutoff = `${yearNum - years}${latest.slice(4)}`;
  const filtered = items.filter((item) => item.date >= cutoff);
  return filtered.length ? filtered : items;
}

function deltaPct(close: string | null | undefined, ma: string | null | undefined): number | null {
  const c = close ? Number(close) : NaN;
  const m = ma ? Number(ma) : NaN;
  if (!Number.isFinite(c) || !Number.isFinite(m) || m === 0) return null;
  return ((c - m) / m) * 100;
}

function GaugeCard({
  title,
  card,
  isYield = false,
  cash = false,
  currency,
  tip,
}: {
  title: string;
  card: MetricCard;
  isYield?: boolean;
  cash?: boolean;
  currency?: string | null;
  tip?: string;
}) {
  const distribution = cash ? (card as DividendYieldCard) : null;
  const valFmt = (v: string | null) => (isYield ? percent(v) : format(v, 2));
  const rawPct = card.stats.currentPercentile;
  const pct = rawPct !== null && Number.isFinite(Number(rawPct)) ? Number(rawPct) : null;

  let zoneClass = styles.tagNeutral;
  let zoneText = card.availability === 'not_applicable' ? '不适用' : '暂无数据';
  if (pct !== null) {
    const isLow = isYield ? pct >= 70 : pct <= 30;
    const isHigh = isYield ? pct <= 30 : pct >= 70;
    if (isLow) {
      zoneClass = styles.tagEmerald;
      zoneText = '低估区间';
    } else if (isHigh) {
      zoneClass = styles.tagAmber;
      zoneText = '偏高区间';
    } else {
      zoneClass = styles.tagNeutral;
      zoneText = '适中区间';
    }
  }

  return (
    <article className={`${styles.card} ${styles.gaugeCard}`} aria-label={title}>
      <div className={styles.gaugeTop}>
        <div className={styles.gaugeLabel}>
          <span>{title}</span>
          {tip ? <InfoTip text={tip} label={`${title}口径说明`} /> : null}
        </div>
        <span className={`${styles.tag} ${zoneClass}`}>{zoneText}</span>
      </div>

      <div className={styles.gaugeValueRow}>
        <span className={styles.gaugeHero}>{valFmt(card.stats.currentValue)}</span>
        <span className={styles.gaugePct}>
          当前分位 {pct !== null ? `${format(card.stats.currentPercentile, 1)}%` : '—'}
        </span>
      </div>

      <div
        className={styles.gaugeTrackWrap}
        title={pct !== null ? `当前处于全历史 ${format(card.stats.currentPercentile, 1)}% 分位` : '暂无分位数据'}
      >
        <div className={`${styles.gaugeTrack} ${isYield ? styles.yieldTrack : ''}`}>
          <div className={styles.zoneLow} />
          <div className={styles.zoneMid} />
          <div className={styles.zoneHigh} />
        </div>
        {pct !== null ? (
          <div className={styles.gaugeThumb} style={{ left: `${Math.max(2, Math.min(98, pct))}%` }} />
        ) : null}
      </div>

      <div className={styles.gaugeMetaRow}>
        <div>
          <span>最低</span>
          <strong>{valFmt(card.stats.min)}</strong>
        </div>
        <div>
          <span>P30</span>
          <strong>{valFmt(card.stats.p30)}</strong>
        </div>
        <div>
          <span>中位</span>
          <strong>{valFmt(card.stats.p50)}</strong>
        </div>
        <div>
          <span>P70</span>
          <strong>{valFmt(card.stats.p70)}</strong>
        </div>
        <div>
          <span>最高</span>
          <strong>{valFmt(card.stats.max)}</strong>
        </div>
      </div>

      {card.message ? <p className={styles.gaugeNotice}>{card.message}</p> : null}
      {card.stats.validCount > 0 && card.stats.validCount < 60 ? (
        <p className={styles.gaugeMeta}>有效样本较少（{card.stats.validCount}），分位仅描述已保存历史。</p>
      ) : null}
      {distribution ? (
        <p className={styles.gaugeMeta}>
          近12月每份分派 {format(distribution.trailingDistribution, 4)} {currency ?? 'CNY'} · 截至{' '}
          {distribution.distributionAsOf ?? '尚未核验'}
        </p>
      ) : null}
    </article>
  );
}

export function ValuationLoading() {
  return (
    <div className={styles.page} role="status">
      <h1>估值观察</h1>
      <p className={styles.meta}>正在读取已保存数据…</p>
      <div className={styles.skeletonGrid}>
        {['价格走势', 'PE走势', 'PB走势', '股息率走势'].map((t) => (
          <div className={styles.skeleton} key={t}>
            {t}
          </div>
        ))}
      </div>
    </div>
  );
}

export function ValuationPage({ id }: { id: string }) {
  const [data, setData] = useState<ValuationPageData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [request, setRequest] = useState({ sequence: 0, mode: 'due' as 'due' | 'manual' });
  const [chartTab, setChartTab] = useState<ChartTab>('all');
  const [timeRange, setTimeRange] = useState<TimeRange>('all');
  const [anchorChoice, setAnchorChoice] = useState<{ id: string; metric: ReferenceMetric } | null>(null);
  const [referenceDraft, setReferenceDraft] = useState<{ id: string; options: ReferenceOptions } | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    const signal = controller.signal;
    let active = true;
    async function load() {
      try {
        let current = await getValuation(id, signal);
        if (!active) return;
        setData(current);
        setError(null);
        const started = Date.now();
        let manual = request.mode === 'manual';
        let batches = 0;
        while (active && (manual || current.refresh.busy || current.refresh.hasMore)) {
          if (current.refresh.busy) {
            if (Date.now() - started >= 120000) {
              setError('更新仍在进行，请稍后重试。');
              break;
            }
            setPending(true);
            await wait(Math.min((current.refresh.retryAfter ?? 3) * 1000, 120000 - (Date.now() - started)), signal);
            current = await getValuation(id, signal);
          } else {
            if (batches++ >= 64) {
              setError('更早历史尚未取完，可稍后手动继续。');
              break;
            }
            setPending(true);
            current = await refreshValuation(id, manual ? 'manual' : 'due', signal);
            manual = false;
          }
          if (active) setData(current);
        }
      } catch (e) {
        if (active && !signal.aborted) {
          setError(
            e instanceof ClientApiError
              ? `${e.message}${e.requestId ? '（请求ID：' + e.requestId + '）' : ''}`
              : e instanceof Error
                ? e.message
                : '暂时无法加载估值数据',
          );
        }
      } finally {
        if (active) setPending(false);
      }
    }
    void load();
    return () => {
      active = false;
      controller.abort();
    };
  }, [id, request]);

  const visible = data?.product.id === id ? data : null;
  const isReit = visible?.product.kind === 'reit';
  const stock = visible?.product.kind === 'stock';

  const effectiveTab: ChartTab =
    isReit && (chartTab === 'pe' || chartTab === 'pb') ? 'all' : chartTab;

  const activeAnchor: ReferenceMetric = useMemo(() => {
    if (isReit) return 'dividendYield';
    if (anchorChoice?.id === id) return anchorChoice.metric;
    return 'pe';
  }, [anchorChoice, id, isReit]);

  const referenceOptions =
    referenceDraft?.id === id
      ? referenceDraft.options
      : {
          budget: '',
          feeRate: '0.03',
          minimumFee: visible?.product.currency === 'USD' ? '1' : '5',
          increase: 5,
        };

  const chartSpecs = useMemo(() => {
    if (!visible) return [];
    const priceRaw = (visible.price.prices ?? []).map((p) => ({
      date: p.date,
      value: p.close,
      ma250: p.ma250,
      ma500: p.ma500,
    }));
    const specs: Array<{
      id: Exclude<ChartTab, 'all'>;
      title: string;
      regionName: string;
      card: MetricCard;
      lines: ChartLine[];
      points: HistoryPoint[];
      references: Array<{ label: string; value: string | null; color: string }>;
      unit?: '%';
      foot: string;
    }> = [
      {
        id: 'price',
        title: '价格与长周期均线',
        regionName: '价格走势',
        card: visible.price,
        lines: priceLines,
        points: filterByRange(priceRaw, timeRange),
        references: [],
        foot: `${visible.product.currency ?? 'CNY'} 不复权收盘 · ${visible.price.stats.start ?? '—'} ~ ${visible.price.stats.end ?? '—'}`,
      },
    ];

    if (!isReit) {
      specs.push(
        {
          id: 'pe',
          title: 'PE (TTM)',
          regionName: 'PE走势',
          card: visible.pe,
          lines: metricLines,
          points: filterByRange(
            visible.pe.points.map((p) => ({ date: p.date, value: p.quality === 'valid' ? p.value : null })),
            timeRange,
          ),
          references: [
            { label: 'P30', value: visible.pe.stats.p30, color: 'var(--positive)' },
            { label: 'P50（中位数）', value: visible.pe.stats.p50, color: 'var(--text-muted)' },
            { label: 'P70', value: visible.pe.stats.p70, color: 'var(--negative)' },
          ],
          foot: `${visible.pe.source ?? '暂无来源'} · ${frequencyLabel(visible.pe.frequency)} · ${visible.pe.stats.validCount}样本 · 检查于 ${checked(visible.pe.checkedAt)}`,
        },
        {
          id: 'pb',
          title: 'PB (市净率)',
          regionName: 'PB走势',
          card: visible.pb,
          lines: metricLines,
          points: filterByRange(
            visible.pb.points.map((p) => ({ date: p.date, value: p.quality === 'valid' ? p.value : null })),
            timeRange,
          ),
          references: [
            { label: 'P30', value: visible.pb.stats.p30, color: 'var(--positive)' },
            { label: 'P50（中位数）', value: visible.pb.stats.p50, color: 'var(--text-muted)' },
            { label: 'P70', value: visible.pb.stats.p70, color: 'var(--negative)' },
          ],
          foot: `${visible.pb.source ?? '暂无来源'} · ${frequencyLabel(visible.pb.frequency)} · ${visible.pb.stats.validCount}样本 · 检查于 ${checked(visible.pb.checkedAt)}`,
        },
      );
    }

    if (visible.dividendYield) {
      const dy = visible.dividendYield;
      specs.push({
        id: 'yield',
        title: isReit ? '现金分派率 (TTM)' : stock ? '股息率 (公司)' : '股息率 (对应指数)',
        regionName: isReit ? '股息率（近12个月现金分派率）' : stock ? '股息率走势（公司）' : '股息率走势（对应指数）',
        card: dy,
        lines: isReit ? yieldLines : indexYieldLines,
        points: filterByRange(
          dy.points.map((p) => ({ date: p.date, value: p.quality === 'valid' ? p.value : null })),
          timeRange,
        ),
        references: [
          { label: 'P30', value: dy.stats.p30, color: 'var(--negative)' },
          { label: 'P50（中位数）', value: dy.stats.p50, color: 'var(--text-muted)' },
          { label: 'P70', value: dy.stats.p70, color: 'var(--positive)' },
        ],
        unit: '%',
        foot: `${dy.source ?? '暂无来源'} · ${frequencyLabel(dy.frequency)} · ${dy.stats.validCount}样本`,
      });
    }

    return specs;
  }, [visible, isReit, stock, timeRange]);

  if (!visible && !error) return <ValuationLoading />;

  const lastPrice = visible?.price.prices?.at(-1);
  const symbol = currencySymbol(visible?.product.currency);
  const ma250Diff = deltaPct(lastPrice?.close, lastPrice?.ma250);
  const ma500Diff = deltaPct(lastPrice?.close, lastPrice?.ma500);
  const kindLabel =
    visible?.product.kind === 'reit'
      ? 'REIT'
      : visible?.product.kind === 'stock'
        ? '股票'
        : visible?.product.kind === 'lof'
          ? 'LOF'
          : 'ETF';

  const visibleCharts =
    effectiveTab === 'all' ? chartSpecs : chartSpecs.filter((c) => c.id === effectiveTab);

  const anchorList: Array<{ key: ReferenceMetric; label: string; targetLabel: string; isYield: boolean }> = isReit
    ? [{ key: 'dividendYield', label: '现金分派率', targetLabel: 'P70', isYield: true }]
    : [
        { key: 'pe', label: 'PE', targetLabel: 'P30', isYield: false },
        { key: 'pb', label: 'PB', targetLabel: 'P30', isYield: false },
        ...(visible?.dividendYield
          ? [{ key: 'dividendYield' as const, label: '股息率', targetLabel: 'P70', isYield: true }]
          : []),
      ];

  const activeBasis = visible?.reference ? visible.reference[activeAnchor] : null;
  const priceInsufficientMa =
    visible && visible.price.points.length > 0 && (!lastPrice?.ma250 || !lastPrice?.ma500);

  return (
    <div className={styles.page}>
      <header className={styles.valHeader}>
        <div className={styles.valTitleGroup}>
          <Link className={styles.backBtn} href={`/grids/${id}`}>
            ‹ 返回
          </Link>
          <h1>{visible?.product.name ?? '产品估值'}</h1>
          {visible ? (
            <>
              <span className={styles.valCode}>{visible.product.code}</span>
              <span className={`${styles.tag} ${styles.tagBlue}`}>{kindLabel}</span>
              {visible.benchmark ? (
                <span className={`${styles.tag} ${styles.tagNeutral}`}>
                  基准: {visible.benchmark.name}（{visible.benchmark.id}）
                </span>
              ) : isReit ? (
                <span className={`${styles.tag} ${styles.tagNeutral}`}>REIT 现金分派观察</span>
              ) : stock ? (
                <span className={`${styles.tag} ${styles.tagNeutral}`}>公司自身估值</span>
              ) : (
                <span className={`${styles.tag} ${styles.tagNeutral}`}>暂无参考指数</span>
              )}
            </>
          ) : null}
        </div>

        <div className={styles.valQuoteStrip}>
          <div className={`${styles.quoteCell} ${styles.quoteHero}`}>
            <span>最新收盘 ({lastPrice?.date ?? visible?.price.asOf ?? '—'})</span>
            <strong>
              {symbol}
              {format(lastPrice?.close)}
            </strong>
          </div>
          <div className={styles.quoteCell}>
            <span>MA250</span>
            <strong>
              {format(lastPrice?.ma250)}{' '}
              {ma250Diff !== null ? (
                <small className={ma250Diff >= 0 ? styles.deltaUp : styles.deltaDown}>
                  {ma250Diff >= 0 ? '+' : ''}
                  {ma250Diff.toFixed(1)}%
                </small>
              ) : null}
            </strong>
          </div>
          <div className={styles.quoteCell}>
            <span>MA500</span>
            <strong>
              {format(lastPrice?.ma500)}{' '}
              {ma500Diff !== null ? (
                <small className={ma500Diff >= 0 ? styles.deltaUp : styles.deltaDown}>
                  {ma500Diff >= 0 ? '+' : ''}
                  {ma500Diff.toFixed(1)}%
                </small>
              ) : null}
            </strong>
          </div>
          <button
            type="button"
            className={styles.refresh}
            disabled={pending}
            onClick={() => {
              setError(null);
              setRequest((r) => ({ sequence: r.sequence + 1, mode: visible ? 'manual' : 'due' }));
            }}
          >
            {pending ? '正在更新…' : '刷新数据'}
          </button>
        </div>
      </header>

      {error ? (
        <p className={styles.error} role="alert">
          {error}
        </p>
      ) : null}

      {visible?.note ? <p className={styles.notice}>{visible.note}</p> : null}
      {priceInsufficientMa ? (
        <p className={styles.meta}>
          {!lastPrice?.ma250 ? '历史不足250个连续有效收盘记录，MA250留空。 ' : ''}
          {!lastPrice?.ma500 ? '历史不足500个连续有效收盘记录，MA500留空。' : ''}
        </p>
      ) : null}

      {visible ? (
        <>
          <section
            className={`${styles.gaugeGrid} ${
              isReit
                ? styles.gaugeGridSingle
                : !visible.dividendYield
                  ? styles.gaugeGridTwo
                  : ''
            }`}
            aria-label="核心估值分位"
          >
            {isReit ? (
              visible.dividendYield ? (
                <GaugeCard
                  title="现金分派率 (TTM)"
                  card={visible.dividendYield}
                  isYield
                  cash
                  currency={visible.product.currency}
                  tip="近12个月每份税前现金分派合计 ÷ 当日不复权收盘价 × 100%，按场内除息日计入。"
                />
              ) : null
            ) : (
              <>
                <GaugeCard
                  title="PE (TTM)"
                  card={visible.pe}
                  tip={
                    stock
                      ? '公司自身市盈率；当前尚未接入公司历史指标时留空。'
                      : '采用对应基准指数的历史滚动 PE 序列，按全历史有效样本计算分位。'
                  }
                />
                <GaugeCard
                  title="PB (市净率)"
                  card={visible.pb}
                  tip={
                    stock
                      ? '公司自身市净率；当前尚未接入公司历史指标时留空。'
                      : '采用对应基准指数的历史市净率序列，按全历史有效样本计算分位。'
                  }
                />
                {visible.dividendYield ? (
                  <GaugeCard
                    title={stock ? '股息率 (公司)' : '股息率 (指数)'}
                    card={visible.dividendYield}
                    isYield
                    currency={visible.product.currency}
                    tip={
                      stock
                        ? '公司历史股息率指标。'
                        : '展示对应基准指数的股息率，不代表基金实际现金分派率。'
                    }
                  />
                ) : null}
              </>
            )}
          </section>

          <section className={styles.valWorkspace}>
            <div className={`${styles.card} ${styles.chartWorkspace}`}>
              <div className={styles.chartToolbar}>
                <div className={styles.segmented} role="tablist" aria-label="图表视图">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={effectiveTab === 'all'}
                    onClick={() => setChartTab('all')}
                  >
                    {isReit ? '全景视图' : '2×2 全景'}
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={effectiveTab === 'price'}
                    onClick={() => setChartTab('price')}
                  >
                    价格与均线
                  </button>
                  {!isReit ? (
                    <>
                      <button
                        type="button"
                        role="tab"
                        aria-selected={effectiveTab === 'pe'}
                        onClick={() => setChartTab('pe')}
                      >
                        PE 走势
                      </button>
                      <button
                        type="button"
                        role="tab"
                        aria-selected={effectiveTab === 'pb'}
                        onClick={() => setChartTab('pb')}
                      >
                        PB 走势
                      </button>
                    </>
                  ) : null}
                  {visible.dividendYield ? (
                    <button
                      type="button"
                      role="tab"
                      aria-selected={effectiveTab === 'yield'}
                      onClick={() => setChartTab('yield')}
                    >
                      {isReit ? '分派率' : '股息率'}
                    </button>
                  ) : null}
                </div>

                <div className={styles.segmented} role="group" aria-label="时间范围">
                  {([
                    ['3y', '近3年'],
                    ['5y', '近5年'],
                    ['all', '全部历史'],
                  ] as const).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      aria-pressed={timeRange === key}
                      onClick={() => setTimeRange(key)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <div className={effectiveTab === 'all' ? styles.chartsGrid2x2 : styles.chartsSingle}>
                {visibleCharts.map((spec) => {
                  const expanded = effectiveTab !== 'all';
                  return (
                    <section
                      key={spec.id}
                      className={`${styles.chartPanel} ${expanded ? styles.chartPanelExpanded : ''}`}
                      aria-label={spec.regionName}
                    >
                      {spec.card.message ? <p className={styles.notice}>{spec.card.message}</p> : null}
                      <HistoryChart
                        label={`${spec.regionName}历史图`}
                        title={spec.title}
                        points={spec.points}
                        lines={spec.lines}
                        references={spec.references}
                        unit={spec.unit}
                        height={expanded ? 300 : 195}
                        footerNote={spec.foot}
                      />
                    </section>
                  );
                })}
              </div>
            </div>

            {visible.reference ? (
              <section className={`${styles.card} ${styles.plannerCard}`} aria-label="估值锚定建仓试算">
                <div className={styles.plannerHead}>
                  <h2>估值锚定建仓试算</h2>
                  <InfoTip
                    label="试算口径说明"
                    text="按所选估值目标价作为首档启动价，沿用网格档位与留存规则反推每份金额与下跌压力；仅在本页试算，不修改当前网格。"
                  />
                </div>

                <table className={styles.anchorTable}>
                  <thead>
                    <tr>
                      <th>锚定指标</th>
                      <th>目标分位值</th>
                      <th>启动价</th>
                      <th>距现价</th>
                    </tr>
                  </thead>
                  <tbody>
                    {anchorList.map((item) => {
                      const basis = visible.reference![item.key];
                      const selected = activeAnchor === item.key;
                      const pctNum = basis.changePercent ? Number(basis.changePercent) : null;
                      return (
                        <tr
                          key={item.key}
                          className={selected ? styles.anchorSelected : ''}
                          onClick={() => setAnchorChoice({ id, metric: item.key })}
                        >
                          <td>
                            <button
                              type="button"
                              className={styles.anchorSelectBtn}
                              aria-pressed={selected}
                              onClick={(e) => {
                                e.stopPropagation();
                                setAnchorChoice({ id, metric: item.key });
                              }}
                            >
                              <span className={styles.radioDot} aria-hidden="true" />
                              <span>
                                {item.label} · {item.targetLabel}
                              </span>
                            </button>
                          </td>
                          <td className={styles.mono}>
                            {basis.status === 'conditional'
                              ? `${format(basis.target, 2)}${item.isYield ? '%' : ''}`
                              : '—'}
                          </td>
                          <td className={styles.mono}>
                            {basis.status === 'conditional' && basis.startPrice
                              ? `${symbol}${format(basis.startPrice, 3)}`
                              : '不可用'}
                          </td>
                          <td
                            className={`${styles.mono} ${
                              pctNum !== null ? (pctNum >= 0 ? styles.deltaUp : styles.deltaDown) : ''
                            }`}
                          >
                            {pctNum !== null ? `${pctNum >= 0 ? '+' : ''}${pctNum.toFixed(1)}%` : '—'}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>

                <ReferenceControls
                  value={referenceOptions}
                  onChange={(options) => setReferenceDraft({ id, options })}
                  currency={visible.product.currency ?? 'CNY'}
                  existingIncrease={visible.reference.gridInput?.increaseAmplitude}
                />

                {activeBasis ? (
                  <ReferencePanel
                    basis={activeBasis}
                    grid={visible.reference.gridInput}
                    options={referenceOptions}
                    currency={visible.product.currency ?? 'CNY'}
                    snapshot={visible}
                    cash={isReit}
                    compactHeader
                  />
                ) : null}

                {visible.reference.gridInput ? (
                  <div className={styles.plannerFootnote}>
                    <span>
                      小网 {visible.reference.gridInput.gearAmplitude}% · 最大振幅{' '}
                      {visible.reference.gridInput.maxAmplitude}% · 留存 {visible.reference.gridInput.keepShare}
                    </span>
                    <span>仅试算参考 · 不修改原网格</span>
                  </div>
                ) : null}
              </section>
            ) : null}
          </section>
        </>
      ) : null}
    </div>
  );
}
