"use client";

import Link from "next/link";
import { useId, useMemo, useState } from "react";

import { formatDecimal } from "./decimal-display";
import styles from "./grid-workspace.module.css";
import type { GridTradeSummary } from "./types";

type PreviewStep = {
  seq: number;
  gear: number;
  gridType: 1 | 2 | 3;
  buyPrice: number | null;
  sellPrice: number | null;
  triggerPrice: number | null;
  count: number | null;
  profit: number | null;
  profitRate: number | null;
  keep: number;
};

type GridCaliperPreviewProps = {
  items: GridTradeSummary[];
  selectedId: string;
  onSelectProduct: (id: string) => void;
};

const STEP_GEAR = 5;

const tierMeta: Record<1 | 2 | 3, { label: string; colorVar: string; tagClass: string }> = {
  1: { label: "小网", colorVar: "var(--positive)", tagClass: styles.tierSmall },
  2: { label: "中网", colorVar: "var(--grid-medium)", tagClass: styles.tierMedium },
  3: { label: "大网", colorVar: "var(--grid-large)", tagClass: styles.tierLarge },
};

function displayName(item: GridTradeSummary): string {
  return item.productName || item.productCode;
}

function formatPrice(value: number | null): string {
  if (value === null || !Number.isFinite(value) || value <= 0) return "—";
  if (value >= 1_000_000) return value.toExponential(2);
  if (value >= 100) return value.toFixed(2);
  return value.toFixed(3);
}

function formatAmount(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return "—";
  if (Math.abs(value) >= 1_000_000_000) return value.toExponential(2);
  return value.toLocaleString("zh-CN", {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  });
}

function formatCount(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return "—";
  if (value >= 1_000_000_000) return value.toExponential(2);
  return value.toLocaleString("zh-CN", { maximumFractionDigits: 0 });
}

function buildPreviewSteps(item: GridTradeSummary): PreviewStep[] {
  const parsedMax = Number(item.maxPrice);
  const parsedShare = Number(item.perShare);
  const valid =
    Number.isFinite(parsedMax) &&
    parsedMax > 0 &&
    Number.isFinite(parsedShare) &&
    parsedShare > 0;

  const steps: PreviewStep[] = [];
  for (let seq = 1; seq <= 9; seq += 1) {
    const gear = seq * STEP_GEAR;
    const gridType: 1 | 2 | 3 =
      !item.isShort && gear % 30 === 0 ? 3 : !item.isShort && gear % 15 === 0 ? 2 : 1;

    if (!valid) {
      steps.push({
        seq,
        gear,
        gridType,
        buyPrice: null,
        sellPrice: null,
        triggerPrice: null,
        count: null,
        profit: null,
        profitRate: null,
        keep: 0,
      });
      continue;
    }

    const buyPrice = item.isShort
      ? parsedMax * (1 + (gear - STEP_GEAR) / 100)
      : parsedMax * (1 - gear / 100);
    const sellPrice = item.isShort
      ? parsedMax * (1 + gear / 100)
      : parsedMax * (1 - (gear - STEP_GEAR) / 100);
    const triggerPrice = item.isShort ? sellPrice : buyPrice;

    const rawCount = Math.round(parsedShare / triggerPrice / 100) * 100;
    const count = Number.isFinite(rawCount) ? Math.max(100, rawCount) : null;
    const profit = count === null ? null : Math.abs(sellPrice - buyPrice) * count;
    const baseAmount = count === null ? 0 : Math.min(buyPrice, sellPrice) * count;
    const profitRate = profit !== null && baseAmount > 0 ? (profit / baseAmount) * 100 : null;
    const keep = item.isShort || count === null ? 0 : Math.max(0, Math.floor(count * 0.02));

    steps.push({
      seq,
      gear,
      gridType,
      buyPrice,
      sellPrice,
      triggerPrice,
      count,
      profit,
      profitRate,
      keep,
    });
  }
  return steps;
}

export function GridCaliperPreview({
  items,
  selectedId,
  onSelectProduct,
}: GridCaliperPreviewProps) {
  const [vizMode, setVizMode] = useState<"caliper" | "orbit">("caliper");
  const [seqState, setSeqState] = useState<{ itemId: string; seq: number }>({
    itemId: selectedId,
    seq: 1,
  });
  const gradientId = useId().replace(/:/g, "");

  const item = items.find((candidate) => candidate.id === selectedId) ?? items[0];
  const steps = useMemo(() => (item ? buildPreviewSteps(item) : []), [item]);

  if (!item || !steps.length) return null;

  const activeSeq = seqState.itemId === item.id ? seqState.seq : 1;
  const active = steps.find((step) => step.seq === activeSeq) ?? steps[0];
  const name = displayName(item);
  const parsedMax = Number(item.maxPrice);
  const hasMax = Number.isFinite(parsedMax) && parsedMax > 0;
  const sign = item.isShort ? "+" : "-";
  const activeTier = tierMeta[active.gridType];

  function selectStep(seq: number) {
    setSeqState({ itemId: item.id, seq });
  }

  // Caliper SVG geometry (0% - 50% scale)
  const calW = 780;
  const calH = 128;
  const calPadL = 48;
  const calPadR = 34;
  const maxG = 50;
  const xOfGear = (gear: number) => calPadL + (gear / maxG) * (calW - calPadL - calPadR);
  const activeX = xOfGear(active.gear);
  const tickGears: number[] = [];
  for (let g = 0; g <= maxG; g += 2.5) tickGears.push(g);

  // Price Orbit SVG geometry
  const orbW = 780;
  const orbH = 166;
  const plotL = 62;
  const plotR = orbW - 104;
  const plotT = 18;
  const plotB = orbH - 26;
  const lowRatio = item.isShort ? 0.94 : 0.52;
  const highRatio = item.isShort ? 1.50 : 1.04;
  const yOfRatio = (ratio: number) =>
    plotB - ((ratio - lowRatio) / (highRatio - lowRatio)) * (plotB - plotT);

  const wavePoints: string[] = [];
  const maPoints: string[] = [];
  for (let i = 0; i < 40; i += 1) {
    const x = plotL + (i / 39) * (plotR - plotL);
    const waveRatio = item.isShort
      ? 1.18 + Math.sin(i / 4.2) * 0.14 + (i / 39) * 0.06
      : 0.80 + Math.sin(i / 4.2) * 0.13 + (i / 39) * 0.05;
    const maRatio = item.isShort
      ? 1.17 + (i / 39) * 0.05
      : 0.79 + (i / 39) * 0.04;
    wavePoints.push(`${x.toFixed(1)},${yOfRatio(waveRatio).toFixed(1)}`);
    maPoints.push(`${x.toFixed(1)},${yOfRatio(maRatio).toFixed(1)}`);
  }
  const areaPoints = `${plotL},${plotB} ${wavePoints.join(" ")} ${plotR},${plotB}`;
  const orbitBands = [5, 15, 30].map((g) => {
    const ratio = item.isShort ? 1 + g / 100 : 1 - g / 100;
    const color =
      g === 30 ? "var(--grid-large)" : g === 15 ? "var(--grid-medium)" : "var(--positive)";
    return {
      gear: g,
      y: yOfRatio(ratio),
      color,
      price: hasMax ? parsedMax * ratio : null,
    };
  });
  const activeRatio = item.isShort ? 1 + active.gear / 100 : 1 - active.gear / 100;
  const activeOrbitY = yOfRatio(activeRatio);

  return (
    <section className={styles.previewShell} aria-label="策略标尺预览台">
      <div className={styles.benchGrid}>
        <aside className={styles.rosterCol} aria-label="标尺切换列表">
          <div className={styles.rosterHeader}>
            <span>标尺焦点</span>
            <small>{items.length} 项可选</small>
          </div>
          <div className={styles.rosterList} role="listbox" aria-label="切换预览标的">
            {items.map((candidate) => {
              const cName = displayName(candidate);
              const isSelected = candidate.id === item.id;
              return (
                <button
                  key={candidate.id}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  className={styles.rosterItem}
                  onClick={() => {
                    onSelectProduct(candidate.id);
                    setSeqState({ itemId: candidate.id, seq: 1 });
                  }}
                >
                  <div className={styles.rosterTop}>
                    <span className={styles.rosterName}>
                      {cName} ({candidate.productCode})
                    </span>
                    <span
                      className={`${styles.rosterDir} ${
                        candidate.isShort ? styles.tagShort : styles.tagLong
                      }`}
                    >
                      {candidate.isShort ? "空头阶梯" : "多头阶梯"}
                    </span>
                  </div>
                  <div className={styles.rosterSub}>
                    基准 {formatDecimal(candidate.maxPrice)} · 每份 ¥
                    {formatDecimal(candidate.perShare)}
                  </div>
                </button>
              );
            })}
          </div>
        </aside>

        <div className={styles.instrumentCol}>
          <header className={styles.instHead}>
            <div className={styles.instTitleWrap}>
              <h2>
                当前标尺：{name}（{item.productCode}）
              </h2>
              <div className={styles.instTags}>
                <span className={item.isShort ? styles.tagShort : styles.tagLong}>
                  {item.isShort ? "空头阶梯" : "多头阶梯"}
                </span>
                <span className={styles.tagNeutral}>5% 步长估算 · 权威档位见产品明细</span>
              </div>
            </div>

            <div className={styles.instActions}>
              <Link href={`/grids/${item.id}`}>完整 13 列明细</Link>
              <Link href={`/grids/${item.id}/valuation`}>查看估值分位</Link>
              <Link href={`/price-alerts/new?code=${encodeURIComponent(item.productCode)}`}>
                设股价提醒
              </Link>
            </div>
          </header>

          <div className={styles.heroBay}>
            <div className={styles.heroBayTop}>
              <div className={styles.segmented} role="group" aria-label="标尺可视化模式">
                <button
                  type="button"
                  aria-pressed={vizMode === "caliper"}
                  onClick={() => setVizMode("caliper")}
                >
                  游标卡尺（刻度交互）
                </button>
                <button
                  type="button"
                  aria-pressed={vizMode === "orbit"}
                  onClick={() => setVizMode("orbit")}
                >
                  价格轨道（触发带）
                </button>
              </div>

              <div className={styles.heroLegend} aria-hidden="true">
                <span className={styles.legendItem}>
                  <i className={styles.legendSq} style={{ background: "var(--action)" }} />
                  当前游标
                </span>
                <span className={styles.legendItem}>
                  <i className={styles.legendSq} style={{ background: "var(--positive)" }} />
                  小网
                </span>
                <span className={styles.legendItem}>
                  <i className={styles.legendSq} style={{ background: "var(--grid-medium)" }} />
                  中网
                </span>
                <span className={styles.legendItem}>
                  <i className={styles.legendSq} style={{ background: "var(--grid-large)" }} />
                  大网
                </span>
              </div>
            </div>

            <div className={styles.svgFrame}>
              {vizMode === "caliper" ? (
                <svg
                  viewBox={`0 0 ${calW} ${calH}`}
                  role="group"
                  aria-label={`${name} 价格网格游标卡尺`}
                >
                  <rect
                    x={calPadL}
                    y={62}
                    width={calW - calPadL - calPadR}
                    height={10}
                    fill="var(--caliper-track, var(--surface-raised))"
                    stroke="var(--line-strong, var(--border-strong))"
                    strokeWidth={1}
                  />
                  <rect
                    x={calPadL}
                    y={62}
                    width={Math.max(2, activeX - calPadL)}
                    height={10}
                    fill="var(--caliper-fill, var(--action-tint))"
                  />
                  <line
                    x1={calPadL}
                    y1={20}
                    x2={calPadL}
                    y2={74}
                    stroke="var(--text)"
                    strokeWidth={2}
                  />
                  <text
                    x={calPadL}
                    y={14}
                    textAnchor="middle"
                    fontSize={12}
                    fontWeight={700}
                    fill="var(--text)"
                  >
                    0% 原点
                  </text>
                  <text
                    x={calPadL}
                    y={92}
                    textAnchor="middle"
                    fontSize={11}
                    fontWeight={700}
                    fill="var(--text)"
                  >
                    {formatPrice(hasMax ? parsedMax : null)}
                  </text>
                  <text
                    x={calW - calPadR}
                    y={14}
                    textAnchor="end"
                    fontSize={11}
                    fill="var(--text-muted)"
                  >
                    {`估算基准 ${formatDecimal(item.maxPrice)} / 点击刻度移动游标`}
                  </text>

                  {tickGears.map((g) => {
                    const x = xOfGear(g);
                    const major = g % 5 === 0;
                    return (
                      <line
                        key={g}
                        x1={x}
                        y1={major ? 40 : 48}
                        x2={x}
                        y2={62}
                        stroke={
                          major
                            ? "var(--text-secondary)"
                            : "var(--line-strong, var(--border-strong))"
                        }
                        strokeWidth={major ? 1.5 : 1}
                      />
                    );
                  })}

                  {steps.map((step) => {
                    const x = xOfGear(step.gear);
                    const isSel = step.seq === active.seq;
                    const color = isSel ? "var(--action)" : tierMeta[step.gridType].colorVar;
                    return (
                      <g
                        key={step.seq}
                        role="button"
                        tabIndex={0}
                        aria-label={`选择第 ${step.seq} 档 ${sign}${step.gear}%`}
                        aria-pressed={isSel}
                        className={styles.caliperNode}
                        onClick={() => selectStep(step.seq)}
                        onKeyDown={(event) => {
                          if (event.key === "Enter" || event.key === " ") {
                            event.preventDefault();
                            selectStep(step.seq);
                          }
                        }}
                      >
                        <rect x={x - 18} y={10} width={36} height={108} fill="transparent" />
                        <line
                          x1={x}
                          y1={26}
                          x2={x}
                          y2={72}
                          stroke={color}
                          strokeWidth={isSel ? 3 : 2}
                        />
                        {isSel ? (
                          <polygon
                            points={`${x - 6},14 ${x + 6},14 ${x},24`}
                            fill="var(--action)"
                          />
                        ) : (
                          <circle
                            cx={x}
                            cy={26}
                            r={4.5}
                            fill={color}
                            stroke="var(--surface)"
                            strokeWidth={1.5}
                          />
                        )}
                        <text
                          x={x}
                          y={92}
                          textAnchor="middle"
                          fontSize={12}
                          fontWeight={isSel ? 700 : 600}
                          fill={isSel ? "var(--action-text)" : "var(--text-secondary)"}
                        >
                          {`${sign}${step.gear}%`}
                        </text>
                        <text
                          x={x}
                          y={112}
                          textAnchor="middle"
                          fontSize={11}
                          fontWeight={600}
                          fill={color}
                        >
                          {formatPrice(step.triggerPrice)}
                        </text>
                      </g>
                    );
                  })}
                </svg>
              ) : (
                <svg
                  viewBox={`0 0 ${orbW} ${orbH}`}
                  role="img"
                  aria-label={`${name} 价格轨道触发带`}
                >
                  <defs>
                    <linearGradient id={`orbit-${gradientId}`} x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="var(--action)" stopOpacity={0.26} />
                      <stop offset="100%" stopColor="var(--action)" stopOpacity={0.01} />
                    </linearGradient>
                  </defs>
                  <rect
                    x={plotL}
                    y={plotT}
                    width={plotR - plotL}
                    height={plotB - plotT}
                    fill="var(--canvas)"
                    stroke="var(--line, var(--border))"
                  />
                  <text
                    x={plotL - 6}
                    y={plotT + 10}
                    textAnchor="end"
                    fontSize={11}
                    fill="var(--text-muted)"
                  >
                    {`上 ${formatPrice(hasMax ? parsedMax * highRatio : null)}`}
                  </text>
                  <text
                    x={plotL - 6}
                    y={plotB}
                    textAnchor="end"
                    fontSize={11}
                    fill="var(--text-muted)"
                  >
                    {`下 ${formatPrice(hasMax ? parsedMax * lowRatio : null)}`}
                  </text>

                  {orbitBands.map((band) => (
                    <g key={band.gear}>
                      <line
                        x1={plotL}
                        y1={band.y}
                        x2={plotR}
                        y2={band.y}
                        stroke={band.color}
                        strokeWidth={1.2}
                        strokeDasharray="4 3"
                      />
                      <text x={plotR + 6} y={band.y + 4} fontSize={11} fill={band.color}>
                        {`${sign}${band.gear}% ${formatPrice(band.price)}`}
                      </text>
                    </g>
                  ))}

                  <line
                    x1={plotL}
                    y1={activeOrbitY}
                    x2={plotR}
                    y2={activeOrbitY}
                    stroke="var(--action)"
                    strokeWidth={1.8}
                  />
                  <polygon points={areaPoints} fill={`url(#orbit-${gradientId})`} />
                  <polyline
                    points={maPoints.join(" ")}
                    fill="none"
                    stroke="var(--action)"
                    strokeWidth={1.5}
                  />
                  <polyline
                    points={wavePoints.join(" ")}
                    fill="none"
                    stroke="var(--text)"
                    strokeWidth={2.1}
                  />
                  <text x={plotL} y={orbH - 6} fontSize={11} fill="var(--text-muted)">
                    模拟参考轨迹
                  </text>
                  <text
                    x={plotR}
                    y={orbH - 6}
                    textAnchor="end"
                    fontSize={11}
                    fill="var(--action-text)"
                  >
                    {`当前游标：第 ${active.seq} 档 (${sign}${active.gear}%)`}
                  </text>
                </svg>
              )}
            </div>

            <div className={styles.readoutBar}>
              <div className={styles.readoutCell}>
                <span>当前游标档位</span>
                <strong>
                  第 {active.seq} 档 ({activeTier.label})
                </strong>
              </div>
              <div className={styles.readoutCell}>
                <span>估算买入价</span>
                <strong>{formatPrice(active.buyPrice)}</strong>
              </div>
              <div className={styles.readoutCell}>
                <span>估算卖出价</span>
                <strong>{formatPrice(active.sellPrice)}</strong>
              </div>
              <div className={styles.readoutCell}>
                <span>单网预期盈利</span>
                <strong className={styles.positiveValue}>
                  +¥{formatAmount(active.profit)} (
                  {active.profitRate === null ? "—" : `${active.profitRate.toFixed(2)}%`})
                </strong>
              </div>
              <div className={styles.readoutCell}>
                <span>估算股数 / 留存</span>
                <strong>
                  {formatCount(active.count)} 股 / 约 {formatCount(active.keep)} 份
                </strong>
              </div>
            </div>
          </div>

          <div className={styles.etchedStrip} aria-label="标尺估算基准参数">
            <div className={styles.etchedSlot}>
              <span>最高基准价</span>
              <strong>基准 {formatDecimal(item.maxPrice)}</strong>
            </div>
            <div className={styles.etchedSlot}>
              <span>每份资金</span>
              <strong>¥{formatDecimal(item.perShare)}</strong>
            </div>
            <div className={styles.etchedSlot}>
              <span>估算步长</span>
              <strong>5%（默认间隔）</strong>
            </div>
            <div className={styles.etchedSlot}>
              <span>分层参照</span>
              <strong>{item.isShort ? "空头无中/大网" : "15% 中网 / 30% 大网"}</strong>
            </div>
            <div className={styles.etchedSlot}>
              <span>核算口径</span>
              <strong>估算预览 · 详情为准</strong>
            </div>
          </div>

          <div className={styles.ladderSection}>
            <div className={styles.ladderHead}>
              <h3>1–9 档估算执行阶梯（点击行同步移动卡尺游标）</h3>
              <span className={styles.tagNeutral}>仅按最高价与每份金额 5% 等距估算</span>
            </div>

            <div className={styles.ladderBox} role="listbox" aria-label="估算执行阶梯">
              <div className={styles.ladderColsHead} aria-hidden="true">
                <span>序号</span>
                <span>种类</span>
                <span className={styles.alignRight}>档位</span>
                <span className={styles.alignRight}>买入价</span>
                <span className={styles.alignRight}>买入量</span>
                <span className={styles.alignRight}>卖出价</span>
                <span className={styles.alignRight}>预期盈利</span>
                <span className={styles.alignRight}>留存股数</span>
              </div>

              {steps.map((step) => {
                const isActive = step.seq === active.seq;
                const t = tierMeta[step.gridType];
                return (
                  <button
                    key={step.seq}
                    type="button"
                    role="option"
                    aria-selected={isActive}
                    className={`${styles.ladderRow} ${isActive ? styles.ladderRowActive : ""}`}
                    onClick={() => selectStep(step.seq)}
                  >
                    <span className={styles.ladderSeq}>{step.seq}</span>
                    <span>
                      <span className={`${styles.tierBadge} ${t.tagClass}`}>{t.label}</span>
                    </span>
                    <span className={`${styles.alignRight} ${styles.monoVal}`}>
                      {sign}
                      {step.gear}%
                    </span>
                    <span className={`${styles.alignRight} ${styles.monoVal}`}>
                      {formatPrice(step.buyPrice)}
                    </span>
                    <span className={`${styles.alignRight} ${styles.monoVal}`}>
                      {formatCount(step.count)}
                    </span>
                    <span className={`${styles.alignRight} ${styles.monoVal}`}>
                      {formatPrice(step.sellPrice)}
                    </span>
                    <span
                      className={`${styles.alignRight} ${styles.monoVal} ${styles.positiveValue}`}
                    >
                      +¥{formatAmount(step.profit)}
                    </span>
                    <span className={`${styles.alignRight} ${styles.monoVal}`}>
                      {formatCount(step.keep)}
                    </span>
                    <span className={styles.ladderMobileCard}>
                      <span className={styles.ladderMobileLeft}>
                        <span className={`${styles.tierBadge} ${t.tagClass}`}>
                          {t.label} {sign}
                          {step.gear}%
                        </span>
                        <strong className={styles.monoVal}>
                          买 {formatPrice(step.buyPrice)} / 卖 {formatPrice(step.sellPrice)}
                        </strong>
                      </span>
                      <span className={styles.ladderMobileRight}>
                        <strong className={`${styles.monoVal} ${styles.positiveValue}`}>
                          +¥{formatAmount(step.profit)}
                        </strong>
                        <small className={styles.monoVal}>
                          留存 {formatCount(step.keep)} 份
                        </small>
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
