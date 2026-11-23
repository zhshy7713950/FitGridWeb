"use client";

import { useState } from "react";
import { BrandMark } from "@/components/icons";
import styles from "./login.module.css";

type PreviewTier = "small" | "mid" | "big";

const TIER_CONFIG: Record<
  PreviewTier,
  {
    buttonLabel: string;
    note: string;
    idx: 1 | 2 | 3;
  }
> = {
  small: {
    buttonLabel: "小网 5%",
    note: "小网 5% 高频波段：买1 6.574 / 预期单笔 +5.26%",
    idx: 1,
  },
  mid: {
    buttonLabel: "中网 15%",
    note: "中网 15% 趋势承接：买3 5.882 / 预期单笔 +5.88%",
    idx: 2,
  },
  big: {
    buttonLabel: "大网 30%",
    note: "大网 30% 深跌加码：买6 4.844 / 预期单笔 +7.14%",
    idx: 3,
  },
};

export function LoginBrand() {
  const [tier, setTier] = useState<PreviewTier>("small");
  const activeConfig = TIER_CONFIG[tier];

  return (
    <aside className={styles.brand}>
      <div className={styles.brandHeader}>
        <BrandMark size={44} />
        <div>
          <div className={styles.brandTitle}>FitGrid</div>
          <div className={styles.brandSubtitle}>精密网格交易与 ETF 估值工作台</div>
        </div>
      </div>

      <div className={styles.brandText}>
        <h1>让每一道网格<br />都有清晰依据</h1>
        <p className={styles.brandCopy}>
          围绕 Android FitProj v2.1.0 内核重建，整合小/中/大三层网格推演、指数历史估值分位与 Bark 行情雷达。
        </p>
      </div>

      <div className={styles.simCard}>
        <div className={styles.simHead}>
          <strong className={styles.simTitle}>黄金 ETF（518880）阶梯模型交互预览</strong>
          <div className={styles.segBar} role="group" aria-label="登录页预览网格层">
            {(Object.keys(TIER_CONFIG) as PreviewTier[]).map((key) => (
              <button
                key={key}
                type="button"
                className={styles.segBtn}
                aria-pressed={tier === key}
                onClick={() => setTier(key)}
              >
                {TIER_CONFIG[key].buttonLabel}
              </button>
            ))}
          </div>
        </div>

        <div className={styles.simSvgWrap}>
          <svg
            className={styles.simSvg}
            viewBox="0 0 520 175"
            role="img"
            aria-label={`黄金 ETF 518880 阶梯模型预览：${activeConfig.note}`}
          >
            <g stroke="var(--chart-grid)" strokeWidth="1">
              <line x1="0" y1="35" x2="520" y2="35" />
              <line x1="0" y1="70" x2="520" y2="70" />
              <line x1="0" y1="105" x2="520" y2="105" />
              <line x1="0" y1="140" x2="520" y2="140" />
              <line x1="104" y1="0" x2="104" y2="175" />
              <line x1="208" y1="0" x2="208" y2="175" />
              <line x1="312" y1="0" x2="312" y2="175" />
              <line x1="416" y1="0" x2="416" y2="175" />
            </g>
            <polyline
              points="24,35 148,35 148,70 272,70 272,105 396,105 396,140 492,140"
              fill="none"
              stroke="var(--action)"
              strokeWidth="2.6"
            />
            <circle
              cx="148"
              cy="35"
              r={activeConfig.idx === 1 ? 8 : 5}
              fill="var(--positive)"
              stroke="var(--surface)"
              strokeWidth="2"
            />
            <circle
              cx="272"
              cy="70"
              r={activeConfig.idx === 2 ? 8 : 5}
              fill="var(--grid-medium)"
              stroke="var(--surface)"
              strokeWidth="2"
            />
            <circle
              cx="396"
              cy="105"
              r={activeConfig.idx === 3 ? 8 : 5}
              fill="var(--grid-large)"
              stroke="var(--surface)"
              strokeWidth="2"
            />
            <circle
              cx="492"
              cy="140"
              r="5"
              fill="var(--action)"
              stroke="var(--surface)"
              strokeWidth="2"
            />
            <text x="148" y="22" textAnchor="middle" fontSize="12" fontWeight="700" fill="var(--text)">
              小网 6.574
            </text>
            <text x="272" y="57" textAnchor="middle" fontSize="12" fontWeight="700" fill="var(--grid-medium)">
              中网 5.882
            </text>
            <text x="396" y="92" textAnchor="middle" fontSize="12" fontWeight="700" fill="var(--grid-large)">
              大网 4.844
            </text>
          </svg>
        </div>

        <p className={styles.simNote}>{activeConfig.note}</p>
      </div>

      <div className={styles.specs}>
        <div className={styles.specItem}>
          <span>算法口径</span>
          <strong>Android v2.1.0</strong>
        </div>
        <div className={styles.specItem}>
          <span>隔离机制</span>
          <strong>PostgreSQL FORCE RLS</strong>
        </div>
        <div className={styles.specItem}>
          <span>通知通道</span>
          <strong>Bark 加密推送</strong>
        </div>
      </div>
    </aside>
  );
}
