'use client';
import type { ReferenceOptions } from './reference-plan';
import styles from './valuation.module.css';

export function ReferenceControls({
  value,
  onChange,
  currency,
  existingIncrease,
}: {
  value: ReferenceOptions;
  onChange: (next: ReferenceOptions) => void;
  currency: string;
  existingIncrease?: number;
}) {
  const choices = [
    ...new Set([0, 5, 10, ...(existingIncrease !== undefined && existingIncrease <= 100 ? [existingIncrease] : [])]),
  ].sort((a, b) => a - b);

  return (
    <section className={styles.referenceControls} aria-label="参考方案预算">
      <div className={styles.inputGrid}>
        <label className={styles.field}>
          <span>最大投资本金（{currency}）</span>
          <input
            aria-label={`最大投资本金（${currency}）`}
            inputMode="decimal"
            placeholder="请输入预算"
            value={value.budget}
            onChange={(e) => onChange({ ...value, budget: e.target.value })}
          />
        </label>
        <label className={styles.field}>
          <span>加码情景</span>
          <select
            value={value.increase}
            onChange={(e) => onChange({ ...value, increase: Number(e.target.value) })}
          >
            {choices.map((n) => (
              <option value={n} key={n}>
                {n}%{n === existingIncrease ? '（当前网格值）' : ''}
              </option>
            ))}
          </select>
        </label>
        <label className={styles.field}>
          <span>买入费用率（%）</span>
          <input
            inputMode="decimal"
            value={value.feeRate}
            onChange={(e) => onChange({ ...value, feeRate: e.target.value })}
          />
        </label>
        <label className={styles.field}>
          <span>每笔最低费用（{currency}）</span>
          <input
            inputMode="decimal"
            value={value.minimumFee}
            onChange={(e) => onChange({ ...value, minimumFee: e.target.value })}
          />
        </label>
      </div>
    </section>
  );
}
