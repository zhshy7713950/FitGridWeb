"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Drawer } from "@/components/drawer/drawer";
import { InfoTip } from "@/components/info-tip/info-tip";
import { SettingsTabs } from "@/features/account/settings-tabs";
import { ClientApiError } from "@/lib/api-client";
import { alertApi } from "./price-alert-api";
import { formatPrice } from "./price-display";
import { PriceAlertForm } from "./price-alert-form";
import type {
  AlertCondition,
  AlertDTO,
  AlertInput,
  ChannelStatus,
  Instrument,
  InstrumentCandidate,
} from "./types";
import styles from "./price-alerts.module.css";

type AlertFilter = "all" | "active" | "paused";

function message(error: unknown): string {
  if (error instanceof ClientApiError) {
    if (error.code === "EDIT_CONFLICT") return "提醒已在其他页面更新，请重新载入后再操作";
    return `${error.message}${error.requestId ? `（请求 ID：${error.requestId}）` : ""}`;
  }
  return "连接失败，请重试";
}

function time(value: string | null | undefined): string {
  return value ? new Date(value).toLocaleString("zh-CN", { hour12: false }) : "暂无";
}

function provider(value: string): string {
  return (
    ({ tencent: "腾讯财经", yahoo: "Yahoo Finance", eastmoney: "东方财富" } as Record<
      string,
      string
    >)[value] ?? value
  );
}

function currencySymbol(currency: Instrument["currency"]): string {
  return currency === "CNY" ? "¥" : "$";
}

function conditionText(condition: AlertCondition): string {
  const direction = condition.direction === "up" ? "向上触及" : "向下触及";
  if (condition.kind === "price") return `${direction} ${condition.targetPrice}`;
  if (condition.kind === "ma_touch") return `${direction} MA${condition.days}`;
  return `${condition.direction === "up" ? "高于" : "低于"} MA${condition.days} ${condition.percent}%`;
}

function resolveThreshold(rule: AlertDTO): string | null {
  return (
    rule.lastEvaluation?.threshold ??
    (rule.condition.kind === "price" ? rule.condition.targetPrice : null)
  );
}

function computeDistance(rule: AlertDTO): {
  diffPct: number;
  near: boolean;
  progress: number;
} | null {
  const thresholdStr = resolveThreshold(rule);
  const priceStr = rule.instrument.quote?.price ?? rule.lastEvaluation?.price;
  if (!thresholdStr || !priceStr) return null;
  const threshold = Number(thresholdStr);
  const price = Number(priceStr);
  if (!Number.isFinite(threshold) || !Number.isFinite(price) || price <= 0) return null;
  const diffPct = ((threshold - price) / price) * 100;
  const absPct = Math.abs(diffPct);
  return {
    diffPct,
    near: absPct <= 1.0 && rule.enabled,
    progress: Math.max(8, Math.min(100, 100 - absPct * 12)),
  };
}

function useCached<T>(load: (signal: AbortSignal) => Promise<T>) {
  const [value, setValue] = useState<T | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) setValue(result);
      })
      .catch((caught: unknown) => {
        if (!controller.signal.aborted) setError(message(caught));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [load, revision]);
  function reload() {
    setError("");
    setLoading(true);
    setRevision((current) => current + 1);
  }
  return { value, setValue, error, loading, reload };
}

function Page({
  title,
  actions,
  meta,
  children,
}: {
  title: ReactNode;
  actions?: ReactNode;
  meta?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className={styles.page}>
      <header className={styles.heading}>
        <div className={styles.headingLeft}>
          <h1>{title}</h1>
          {meta}
        </div>
        {actions ? <div className={styles.actions}>{actions}</div> : null}
      </header>
      {children}
    </div>
  );
}

function ErrorNotice({ error, reload }: { error: string; reload?: () => void }) {
  return (
    <div className={styles.error} role="alert">
      <span>{error}</span>
      {reload ? (
        <div className={styles.actions}>
          <button type="button" onClick={reload}>
            重新载入
          </button>
        </div>
      ) : null}
    </div>
  );
}

function State({
  loading,
  error,
  reload,
}: {
  loading: boolean;
  error: string;
  reload: () => void;
}) {
  if (loading) {
    return (
      <p role="status" className={styles.status}>
        正在加载…
      </p>
    );
  }
  return error ? <ErrorNotice error={error} reload={reload} /> : null;
}

function AlertStatus({ rule }: { rule: AlertDTO }) {
  const label = rule.deletedAt
    ? "已删除"
    : !rule.enabled
      ? "已暂停"
      : rule.lastError
        ? "行情异常"
        : !rule.armed
          ? "已提醒，等待离开条件"
          : "观察中";
  const toneClass = rule.deletedAt || !rule.enabled
    ? styles.tagNeutral
    : rule.lastError
      ? styles.tagRose
      : !rule.armed
        ? styles.tagAmber
        : styles.tagEmerald;
  return <span className={`${styles.tag} ${toneClass}`}>{label}</span>;
}

function ProductAlertCard({
  instrument,
  rules,
  onSaved,
  onRemoved,
  reload,
  initiallyAdding = false,
  onSavingChange,
  onInspectRule,
  onOpenCreate,
}: {
  instrument: Instrument & { quote?: AlertDTO["instrument"]["quote"] };
  rules: AlertDTO[];
  onSaved: (rule: AlertDTO) => void;
  onRemoved: (id: string) => void;
  reload: () => void;
  initiallyAdding?: boolean;
  onSavingChange?: (saving: boolean) => void;
  onInspectRule?: (id: string) => void;
  onOpenCreate?: (instrument: Instrument & { quote?: AlertDTO["instrument"]["quote"] }) => void;
}) {
  const [adding, setAdding] = useState(initiallyAdding);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [pending, setPending] = useState(false);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const lock = useRef(false);

  async function create(input: AlertInput) {
    if (lock.current) return;
    lock.current = true;
    setPending(true);
    setError("");
    setSuccess("");
    onSavingChange?.(true);
    try {
      const created = await alertApi.create({ ...input, instrumentId: instrument.id });
      onSaved(created);
      setAdding(false);
      setSuccess("提醒已保存，可以继续增加更多提醒。");
    } catch (caught) {
      setError(message(caught));
      throw caught;
    } finally {
      lock.current = false;
      setPending(false);
      onSavingChange?.(false);
    }
  }

  async function act(rule: AlertDTO, remove = false) {
    if (lock.current) return;
    lock.current = true;
    setPending(true);
    setError("");
    setSuccess("");
    try {
      if (remove) {
        await alertApi.remove(rule.id, rule.version);
        onRemoved(rule.id);
        setConfirmId(null);
      } else {
        onSaved(
          await alertApi.update(rule.id, {
            expectedVersion: rule.version,
            enabled: !rule.enabled,
          }),
        );
      }
    } catch (caught) {
      setError(message(caught));
    } finally {
      lock.current = false;
      setPending(false);
    }
  }

  const symbol = currencySymbol(instrument.currency);

  return (
    <article
      className={styles.card}
      aria-label={`${instrument.name || instrument.code}的提醒`}
    >
      <header className={styles.productHeading}>
        <div className={styles.productIdentity}>
          <span className={`${styles.tag} ${styles.tagNeutral}`}>
            {instrument.market === "cn" ? "A 股" : "美股"}
          </span>
          {rules.length ? (
            <Link className={styles.identity} href={`/price-alerts/${rules[0].id}`}>
              {instrument.name || instrument.code}
            </Link>
          ) : (
            <h3 className={styles.identity}>{instrument.name || instrument.code}</h3>
          )}
          <span className={styles.codePill}>{instrument.code}</span>
          <span className={styles.ruleCount}>{rules.length} 条提醒</span>
        </div>

        <div className={styles.quoteInline}>
          <span className={styles.quoteLabel}>缓存分钟收盘价</span>
          <span className={styles.quoteValue}>
            {instrument.currency} {formatPrice(instrument.quote?.price, instrument)}
          </span>
          {instrument.quote ? (
            <span className={styles.quoteMeta}>
              <span>来源：</span>
              <span>{provider(instrument.quote.provider)}</span>
              <span> · 行情时间：</span>
              <time dateTime={instrument.quote.minuteEnd}>
                {time(instrument.quote.minuteEnd)}
              </time>
            </span>
          ) : (
            <span className={styles.quoteMeta}>暂无缓存行情</span>
          )}
          {onOpenCreate ? (
            <button
              type="button"
              className={styles.smBtn}
              disabled={pending}
              onClick={() => onOpenCreate(instrument)}
            >
              + 增加
            </button>
          ) : null}
        </div>
      </header>

      {rules.length ? (
        <div className={styles.ruleTable}>
          <div className={styles.ruleHeader} aria-hidden="true">
            <span>监控条件</span>
            <span>触发边界价</span>
            <span>距触发差距</span>
            <span>状态</span>
            <span className={styles.rightHead}>操作</span>
          </div>

          {rules.map((rule) => {
            const threshold = resolveThreshold(rule);
            const dist = computeDistance(rule);
            const isUp = rule.condition.direction === "up";
            return (
              <div
                className={styles.ruleRow}
                role="group"
                aria-label={`提醒：${conditionText(rule.condition)}`}
                key={rule.id}
              >
                <div className={styles.ruleCondCell}>
                  <span
                    className={`${styles.dirPill} ${isUp ? styles.dirUp : styles.dirDown}`}
                  >
                    <span aria-hidden="true">{isUp ? "↗" : "↘"}</span>
                    <span>{conditionText(rule.condition)}</span>
                  </span>
                  {rule.continuityDegraded ? (
                    <p className={styles.warning}>
                      历史行情有缺口，可能漏过触发；后续完整分钟继续监控。
                    </p>
                  ) : null}
                  {rule.lastError ? <p className={styles.error}>{rule.lastError}</p> : null}
                </div>

                <div className={styles.ruleBoundaryCell}>
                  <span className={styles.mobileCellLabel}>触发边界</span>
                  <strong className={styles.mono}>
                    {threshold ? `${symbol}${formatPrice(threshold, instrument)}` : "待计算"}
                  </strong>
                  {rule.lastEvaluation?.ma != null && rule.condition.kind !== "price" ? (
                    <span className={styles.subMeta}>
                      MA{rule.condition.days} {symbol}
                      {formatPrice(rule.lastEvaluation.ma, instrument)}
                    </span>
                  ) : null}
                </div>

                <div className={styles.ruleGapCell}>
                  {dist ? (
                    <div className={styles.gapWrap}>
                      <div className={styles.gapText}>
                        <span className={dist.near ? styles.gapNearText : styles.gapNormalText}>
                          {dist.diffPct >= 0 ? "+" : ""}
                          {dist.diffPct.toFixed(2)}%
                        </span>
                        <span className={styles.gapTagLabel}>
                          {dist.near ? "即将触发" : "空间"}
                        </span>
                      </div>
                      <div className={styles.gapBar}>
                        <div
                          className={`${styles.gapFill} ${
                            !rule.enabled
                              ? styles.gapFillPaused
                              : dist.near
                                ? styles.gapFillNear
                                : ""
                          }`}
                          style={{ width: `${dist.progress}%` }}
                        />
                      </div>
                    </div>
                  ) : (
                    <span className={styles.subMeta}>—</span>
                  )}
                </div>

                <div className={styles.ruleStatusCell}>
                  <AlertStatus rule={rule} />
                </div>

                <div className={styles.rowActions}>
                  <button
                    type="button"
                    className={styles.smBtn}
                    disabled={pending}
                    onClick={() => void act(rule)}
                  >
                    {rule.enabled ? "暂停" : "恢复"}
                  </button>
                  {onInspectRule ? (
                    <button
                      type="button"
                      className={styles.smBtn}
                      onClick={() => onInspectRule(rule.id)}
                    >
                      详情
                    </button>
                  ) : (
                    <Link className={styles.smLink} href={`/price-alerts/${rule.id}`}>
                      查看
                    </Link>
                  )}
                  <Link className={styles.smLink} href={`/price-alerts/${rule.id}/edit`}>
                    编辑
                  </Link>
                  <button
                    type="button"
                    disabled={pending}
                    className={`${styles.smBtn} ${styles.danger}`}
                    onClick={() => setConfirmId(rule.id)}
                  >
                    删除
                  </button>
                </div>

                {confirmId === rule.id ? (
                  <div role="group" aria-label="删除确认" className={styles.confirm}>
                    <span>删除后停止观察，历史记录仍可查看。</span>
                    <button
                      type="button"
                      className={styles.smBtn}
                      disabled={pending}
                      onClick={() => setConfirmId(null)}
                    >
                      取消
                    </button>
                    <button
                      type="button"
                      disabled={pending}
                      className={`${styles.smBtn} ${styles.danger}`}
                      onClick={() => void act(rule, true)}
                    >
                      确认删除
                    </button>
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      ) : null}

      {success ? (
        <p role="status" className={styles.success}>
          {success}
        </p>
      ) : null}
      {error ? <ErrorNotice error={error} reload={reload} /> : null}

      {!onOpenCreate ? (
        adding ? (
          <section className={styles.addRule} aria-label="新增提醒">
            <h3>设置条件</h3>
            <PriceAlertForm onSubmit={create} disabled={pending} />
            <div className={styles.actions}>
              <button
                type="button"
                disabled={pending}
                onClick={() => {
                  setAdding(false);
                  setError("");
                }}
              >
                取消新增
              </button>
            </div>
          </section>
        ) : (
          <div className={styles.cardFooterActions}>
            <button
              type="button"
              disabled={pending}
              onClick={() => {
                setAdding(true);
                setError("");
                setSuccess("");
              }}
            >
              增加更多提醒
            </button>
          </div>
        )
      ) : null}
    </article>
  );
}

const deliveryLabels = {
  pending: "等待发送",
  sending: "正在发送",
  accepted: "Bark 已接收",
  failed: "发送失败",
  cancelled: "已取消",
  expired: "已过期",
  history: "仅保留记录",
};

function AlertDetailContent({
  id,
  inDrawer = false,
  onRuleUpdated,
  onRuleLoaded,
}: {
  id: string;
  inDrawer?: boolean;
  onRuleUpdated?: (rule: AlertDTO) => void;
  onRuleLoaded?: (rule: AlertDTO) => void;
}) {
  const onRuleLoadedRef = useRef(onRuleLoaded);
  useEffect(() => {
    onRuleLoadedRef.current = onRuleLoaded;
  }, [onRuleLoaded]);

  const load = useCallback(
    async (signal: AbortSignal) => {
      const [rule, events] = await Promise.all([
        alertApi.get(id, signal),
        alertApi.events(id, undefined, signal),
      ]);
      onRuleLoadedRef.current?.(rule);
      return { rule, events };
    },
    [id],
  );
  const data = useCached(load);
  const [morePending, setMorePending] = useState(false);
  const [moreError, setMoreError] = useState("");
  const [actionPending, setActionPending] = useState(false);
  const [actionError, setActionError] = useState("");
  const actionLock = useRef(false);
  const moreLock = useRef(false);

  async function toggleEnabled() {
    const current = data.value?.rule;
    if (!current || current.deletedAt || data.loading || data.error || actionLock.current) return;
    actionLock.current = true;
    setActionPending(true);
    setActionError("");
    try {
      const updated = await alertApi.update(id, {
        expectedVersion: current.version,
        enabled: !current.enabled,
      });
      data.setValue((value) => (value ? { ...value, rule: updated } : value));
      onRuleUpdated?.(updated);
    } catch (error) {
      setActionError(message(error));
    } finally {
      actionLock.current = false;
      setActionPending(false);
    }
  }

  async function more() {
    if (!data.value?.events.nextCursor || moreLock.current) return;
    moreLock.current = true;
    setMorePending(true);
    setMoreError("");
    try {
      const events = await alertApi.events(id, data.value.events.nextCursor);
      data.setValue((current) =>
        current
          ? {
              ...current,
              events: { ...events, items: [...current.events.items, ...events.items] },
            }
          : current,
      );
    } catch (error) {
      setMoreError(message(error));
    } finally {
      moreLock.current = false;
      setMorePending(false);
    }
  }

  const rule = data.value?.rule;
  const quote = rule?.instrument.quote;
  const evaluation = rule?.lastEvaluation;
  const snapshot = evaluation ?? quote;
  const symbol = rule ? currencySymbol(rule.instrument.currency) : "¥";
  const threshold = rule ? resolveThreshold(rule) : null;
  const dist = rule ? computeDistance(rule) : null;

  return (
    <>
      <State {...data} />
      {actionError ? (
        <ErrorNotice
          error={actionError}
          reload={() => {
            setActionError("");
            data.reload();
          }}
        />
      ) : null}

      {rule && !data.loading && !data.error ? (
        <div className={styles.detailStack}>
          {!inDrawer ? (
            <div className={styles.detailActionBar}>
              <div className={styles.productIdentity}>
                <span className={`${styles.tag} ${styles.tagNeutral}`}>
                  {rule.instrument.market === "cn" ? "A 股" : "美股"}
                </span>
                <span className={styles.codePill}>{rule.instrument.code}</span>
                <span className={styles.codePill}>{rule.instrument.currency}</span>
                <AlertStatus rule={rule} />
              </div>
              {!rule.deletedAt ? (
                <div className={styles.actions}>
                  <button
                    type="button"
                    disabled={actionPending}
                    aria-busy={actionPending}
                    onClick={() => void toggleEnabled()}
                  >
                    {actionPending ? (rule.enabled ? "正在暂停…" : "正在恢复…") : rule.enabled ? "暂停" : "恢复"}
                  </button>
                  <Link href={`/price-alerts/${id}/edit`}>编辑提醒</Link>
                </div>
              ) : null}
            </div>
          ) : (
            <div className={styles.detailActionBar}>
              <div className={styles.productIdentity}>
                <span className={styles.codePill}>{rule.instrument.code}</span>
                <AlertStatus rule={rule} />
              </div>
              {!rule.deletedAt ? (
                <div className={styles.actions}>
                  <button
                    type="button"
                    className={styles.smBtn}
                    disabled={actionPending}
                    aria-busy={actionPending}
                    onClick={() => void toggleEnabled()}
                  >
                    {actionPending ? (rule.enabled ? "正在暂停…" : "正在恢复…") : rule.enabled ? "暂停" : "恢复"}
                  </button>
                  <Link className={styles.smLink} href={`/price-alerts/${id}/edit`}>
                    编辑提醒
                  </Link>
                </div>
              ) : null}
            </div>
          )}

          <section className={styles.panel} aria-label="行情快照">
            <dl className={styles.kpiGrid}>
              <div className={styles.kpiCell}>
                <dt>股票价格（分钟收盘价）</dt>
                <dd className={styles.kpiPrice}>{formatPrice(snapshot?.price, rule.instrument)}</dd>
                <span className={styles.subMeta}>
                  {evaluation ? "最近有效判断的分钟收盘价" : "缓存分钟收盘价"}
                </span>
              </div>

              {rule.condition.kind !== "price" ? (
                <div className={styles.kpiCell}>
                  <dt>MA{rule.condition.days} 均线价格（计算值）</dt>
                  <dd className={styles.kpiPrice}>
                    {evaluation?.ma != null ? formatPrice(evaluation.ma, rule.instrument) : "尚未计算"}
                  </dd>
                </div>
              ) : (
                <div className={styles.kpiCell}>
                  <dt>距离触发</dt>
                  <dd className={styles.kpiPrice}>
                    {dist ? `${dist.diffPct >= 0 ? "+" : ""}${dist.diffPct.toFixed(2)}%` : "—"}
                  </dd>
                </div>
              )}

              <div className={styles.kpiCell} role="group" aria-label="提醒条件">
                <dt>提醒条件</dt>
                <dd className={styles.kpiCond}>{conditionText(rule.condition)}</dd>
                <span className={styles.triggerPrice} aria-label="触发价格">
                  触发价{" "}
                  {threshold
                    ? `${symbol}${formatPrice(threshold, rule.instrument)}`
                    : "待计算"}
                </span>
              </div>
            </dl>

            <dl className={`${styles.metrics} ${inDrawer ? styles.metricsCompact : ""}`}>
              <div>
                <dt>行情来源</dt>
                <dd>{snapshot ? provider(snapshot.provider) : "暂无"}</dd>
              </div>
              <div>
                <dt>行情时间</dt>
                <dd>{time(snapshot?.minuteEnd)}</dd>
              </div>
              <div>
                <dt>获取时间</dt>
                <dd>{time(snapshot?.fetchedAt)}</dd>
              </div>
              <div>
                <dt>开始观察</dt>
                <dd>{time(rule.activeFrom)}</dd>
              </div>
            </dl>

            {!evaluation && rule.condition.kind !== "price" ? (
              <p className={styles.hint}>均线尚未就绪，等待有效判断</p>
            ) : null}
            {evaluation ? (
              <p className={styles.hint}>
                最近判断：{time(evaluation.minuteEnd)} · {provider(evaluation.provider)}
                {evaluation.adjustment ? ` · ${evaluation.adjustment}` : ""}
              </p>
            ) : null}
            {rule.continuityDegraded ? (
              <p className={styles.warning}>
                历史行情有缺口，可能漏过触发；保留原有观察状态，后续完整分钟继续监控。
              </p>
            ) : null}
            {rule.lastError ? (
              <p role="alert" className={styles.error}>
                {rule.lastError}
              </p>
            ) : null}
            {!rule.instrument.eastmoney ? (
              <p className={styles.warning}>此产品暂时没有备用行情来源。</p>
            ) : null}
          </section>

          <section className={styles.panel}>
            <h2>提醒记录</h2>
            {data.value?.events.items.length ? (
              <div className={styles.eventList}>
                {data.value.events.items.map((event) => (
                  <article className={styles.event} key={event.id}>
                    <div className={styles.eventTop}>
                      <time dateTime={event.minuteEnd}>{time(event.minuteEnd)}</time>
                      <div className={styles.actions}>
                        <span className={`${styles.tag} ${styles.tagEmerald}`}>
                          {deliveryLabels[event.delivery.status]}
                        </span>
                        {event.evidence.delayed ? (
                          <span className={`${styles.tag} ${styles.tagAmber}`}>延迟补发</span>
                        ) : null}
                      </div>
                    </div>
                    <p>
                      {event.evidence.condition ? conditionText(event.evidence.condition) : "价格到达条件"} · 触发时股价{" "}
                      {formatPrice(event.price, rule.instrument)} · 触发边界价格{" "}
                      {formatPrice(event.threshold, rule.instrument)}
                      {event.ma
                        ? ` · 触发时均线价格${event.evidence.condition && event.evidence.condition.kind !== "price" ? `（MA${event.evidence.condition.days}）` : ""}${formatPrice(event.ma, rule.instrument)}`
                        : ""}
                    </p>
                    <p className={styles.hint}>
                      {provider(event.provider)} · 尝试 {event.delivery.attempts} 次
                      {event.delivery.acceptedAt ? ` · 接收于 ${time(event.delivery.acceptedAt)}` : ""}
                    </p>
                    {event.delivery.lastError ? (
                      <p className={styles.error}>{event.delivery.lastError}</p>
                    ) : null}
                  </article>
                ))}
              </div>
            ) : (
              <p className={styles.hint}>还没有提醒记录。</p>
            )}
            {moreError ? <ErrorNotice error={moreError} /> : null}
            {data.value?.events.nextCursor ? (
              <button type="button" disabled={morePending} onClick={() => void more()}>
                {morePending ? "正在加载…" : "加载更早记录"}
              </button>
            ) : null}
          </section>

          <details className={styles.collapseNote}>
            <summary>触发与去重机制说明</summary>
            <ul className={styles.noteList}>
              <li>动态均线包含当前价格。达到边界也会触发；分钟收盘离开条件范围后，才会再次提醒。</li>
              <li>新建或恢复提醒，从下一个完整分钟开始观察。首次已符合条件时也会提醒一次。每条提醒每轮检查最多推送一次。</li>
              <li>页面只展示已保存的行情。Bark 接收成功并不代表设备已经展示通知。</li>
            </ul>
          </details>
        </div>
      ) : null}
    </>
  );
}

function CreateAlertDrawer({
  open,
  prefillInstrument,
  onClose,
  onCreated,
}: {
  open: boolean;
  prefillInstrument: (Instrument & { quote?: AlertDTO["instrument"]["quote"] }) | null;
  onClose: () => void;
  onCreated: (rule: AlertDTO) => void;
}) {
  const [market, setMarket] = useState<"cn" | "us">("cn");
  const [code, setCode] = useState("");
  const [selectedInstrument, setSelectedInstrument] = useState<Instrument | null>(null);
  const [candidates, setCandidates] = useState<InstrumentCandidate[]>([]);
  const [searched, setSearched] = useState(false);
  const [searchPending, setSearchPending] = useState(false);
  const [savePending, setSavePending] = useState(false);
  const [error, setError] = useState("");
  const generation = useRef(0);
  const lock = useRef(false);

  const activeInstrument = prefillInstrument ?? selectedInstrument;

  function resetSearchState() {
    generation.current += 1;
    setSelectedInstrument(null);
    setCandidates([]);
    setSearched(false);
    setError("");
  }

  async function search() {
    if (lock.current || !code.trim()) return;
    lock.current = true;
    setSearchPending(true);
    setError("");
    setSelectedInstrument(null);
    setCandidates([]);
    setSearched(false);
    const current = ++generation.current;
    try {
      const result = await alertApi.search(market, code.trim());
      if (current === generation.current) {
        setCandidates(result.items);
        setSearched(true);
      }
    } catch (caught) {
      if (current === generation.current) setError(message(caught));
    } finally {
      lock.current = false;
      setSearchPending(false);
    }
  }

  async function confirm(candidate: InstrumentCandidate) {
    if (lock.current) return;
    lock.current = true;
    setSearchPending(true);
    setError("");
    const current = ++generation.current;
    try {
      const resolved = await alertApi.resolve(market, candidate.code);
      if (current === generation.current) {
        setSelectedInstrument(resolved);
        setCandidates([]);
        setSearched(false);
      }
    } catch (caught) {
      if (current === generation.current) setError(message(caught));
    } finally {
      lock.current = false;
      setSearchPending(false);
    }
  }

  async function submit(input: AlertInput) {
    if (!activeInstrument) return;
    setSavePending(true);
    setError("");
    try {
      const created = await alertApi.create({ ...input, instrumentId: activeInstrument.id });
      onCreated(created);
      resetSearchState();
      setCode("");
      onClose();
    } catch (caught) {
      setError(message(caught));
      throw caught;
    } finally {
      setSavePending(false);
    }
  }

  return (
    <Drawer
      open={open}
      onClose={() => {
        if (!savePending) {
          resetSearchState();
          onClose();
        }
      }}
      title={prefillInstrument ? `新增提醒 · ${prefillInstrument.name}` : "创建股价提醒"}
      subtitle={activeInstrument ? `${activeInstrument.code} · ${activeInstrument.currency}` : undefined}
      closeLabel="取消"
      busy={savePending}
    >
      {!prefillInstrument ? (
        <fieldset className={styles.formFields} disabled={savePending}>
          <div className={styles.formGrid2}>
            <div className={styles.field}>
              <label htmlFor="drawer-alert-market">市场</label>
              <select
                id="drawer-alert-market"
                value={market}
                onChange={(event) => {
                  resetSearchState();
                  setMarket(event.target.value as "cn" | "us");
                }}
              >
                <option value="cn">A 股 · 股票 / ETF</option>
                <option value="us">美股 · 股票 / ETF</option>
              </select>
            </div>
            <div className={styles.field}>
              <label htmlFor="drawer-instrument-code">产品代码或名称</label>
              <input
                id="drawer-instrument-code"
                autoComplete="off"
                maxLength={64}
                value={code}
                placeholder={market === "cn" ? "例如 510880 或 红利" : "例如 AAPL 或 Apple"}
                onChange={(event) => {
                  resetSearchState();
                  setCode(event.target.value);
                }}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    void search();
                  }
                }}
              />
            </div>
          </div>

          <button
            type="button"
            disabled={searchPending || !code.trim()}
            onClick={() => void search()}
          >
            {searchPending ? "正在查询…" : "搜索产品"}
          </button>

          {searched && candidates.length === 0 ? (
            <p role="status" className={styles.hint}>
              没有找到支持的股票或 ETF，请调整代码或名称。
            </p>
          ) : null}

          {candidates.length ? (
            <div className={styles.candidateList} aria-label="检索结果">
              {candidates.map((candidate) => (
                <div className={styles.candidateRow} key={candidate.code}>
                  <div>
                    <strong>{candidate.name}</strong>
                    <span className={styles.subMeta}>
                      {candidate.code} · {candidate.exchange} ·{" "}
                      {{ stock: "股票", etf: "ETF", lof: "LOF", reit: "REIT" }[candidate.kind]}
                    </span>
                  </div>
                  <button
                    type="button"
                    className={styles.smBtn}
                    disabled={searchPending}
                    aria-label={`确认选择 ${candidate.name} ${candidate.code}`}
                    onClick={() => void confirm(candidate)}
                  >
                    确认选择
                  </button>
                </div>
              ))}
            </div>
          ) : null}
        </fieldset>
      ) : null}

      {activeInstrument ? (
        <div className={styles.drawerFormWrap}>
          {!activeInstrument.eastmoney ? (
            <p className={styles.warning}>此产品暂时没有备用行情来源。</p>
          ) : null}
          <PriceAlertForm
            key={activeInstrument.id}
            onSubmit={submit}
            disabled={savePending}
          />
        </div>
      ) : null}

      {error ? <ErrorNotice error={error} /> : null}
    </Drawer>
  );
}

export function AlertListPage() {
  const load = useCallback((signal: AbortSignal) => alertApi.list(signal), []);
  const data = useCached(load);
  const [filter, setFilter] = useState<AlertFilter>("all");
  const [inspectRuleId, setInspectRuleId] = useState<string | null>(null);
  const [createDrawerState, setCreateDrawerState] = useState<{
    open: boolean;
    instrument: (Instrument & { quote?: AlertDTO["instrument"]["quote"] }) | null;
  }>({ open: false, instrument: null });

  const allItems = data.value?.items ?? [];
  const watchingCount = allItems.filter((r) => r.enabled).length;
  const pausedCount = allItems.filter((r) => !r.enabled).length;
  const triggeredCount = allItems.filter((r) => r.enabled && !r.armed).length;

  const visibleItems = allItems.filter((r) => {
    if (filter === "active") return r.enabled;
    if (filter === "paused") return !r.enabled;
    return true;
  });

  const groups = new Map<string, AlertDTO[]>();
  for (const rule of visibleItems) {
    const group = groups.get(rule.instrument.id);
    if (group) group.push(rule);
    else groups.set(rule.instrument.id, [rule]);
  }

  function saved(rule: AlertDTO) {
    data.setValue((current) =>
      current
        ? {
            ...current,
            items: [rule, ...current.items.filter((item) => item.id !== rule.id)].sort(
              (left, right) =>
                right.createdAt.localeCompare(left.createdAt) || left.id.localeCompare(right.id),
            ),
          }
        : current,
    );
  }

  function removed(id: string) {
    data.setValue((current) =>
      current ? { ...current, items: current.items.filter((item) => item.id !== id) } : current,
    );
  }

  const inspectedRule = inspectRuleId
    ? allItems.find((r) => r.id === inspectRuleId) ?? null
    : null;

  return (
    <Page
      title="股价提醒"
      meta={
        data.value && !data.loading && !data.error ? (
          <div className={styles.filterToolbar}>
            <div className={styles.segmented} role="group" aria-label="提醒状态筛选">
              <button
                type="button"
                aria-pressed={filter === "all"}
                onClick={() => setFilter("all")}
              >
                全部 ({allItems.length})
              </button>
              <button
                type="button"
                aria-pressed={filter === "active"}
                onClick={() => setFilter("active")}
              >
                监控中 ({watchingCount})
              </button>
              <button
                type="button"
                aria-pressed={filter === "paused"}
                onClick={() => setFilter("paused")}
              >
                已暂停 ({pausedCount})
              </button>
            </div>
            {triggeredCount > 0 ? (
              <span className={`${styles.tag} ${styles.tagAmber}`}>
                {triggeredCount} 条已触达待复归
              </span>
            ) : null}
            <InfoTip
              label="检查频率说明"
              text={`仅在正常交易时段观察，刷新页面仅读取已保存行情。下次检查：${time(data.value.status.nextRunAt)}`}
            />
          </div>
        ) : null
      }
      actions={
        <>
          <Link href="/settings/notifications">通知设置</Link>
          <button
            type="button"
            className={styles.primary}
            onClick={() => setCreateDrawerState({ open: true, instrument: null })}
          >
            创建提醒
          </button>
        </>
      }
    >
      <State {...data} />
      {data.value && !data.loading && !data.error ? (
        <>
          {data.value.status.calendarWarnings.map((warning, index) => (
            <p key={index} className={styles.warning}>
              {warning}
            </p>
          ))}
          {groups.size ? (
            <div className={styles.list}>
              {Array.from(groups, ([instrumentId, rules]) => (
                <ProductAlertCard
                  key={instrumentId}
                  instrument={rules[0].instrument}
                  rules={rules}
                  reload={data.reload}
                  onSaved={saved}
                  onRemoved={removed}
                  onInspectRule={(id) => setInspectRuleId(id)}
                  onOpenCreate={(instrument) =>
                    setCreateDrawerState({ open: true, instrument })
                  }
                />
              ))}
            </div>
          ) : allItems.length ? (
            <div className={`${styles.panel} ${styles.empty}`}>
              <h2>当前筛选下没有提醒规则</h2>
              <button type="button" onClick={() => setFilter("all")}>
                查看全部提醒
              </button>
            </div>
          ) : (
            <div className={`${styles.panel} ${styles.empty}`}>
              <h2>还没有股价提醒</h2>
              <p>先在通知设置中保存并测试 Bark，再为关注的产品创建提醒。</p>
              <Link href="/price-alerts/new">创建第一条提醒 →</Link>
            </div>
          )}
        </>
      ) : null}

      <Drawer
        open={Boolean(inspectRuleId)}
        onClose={() => setInspectRuleId(null)}
        title={
          inspectedRule
            ? `${inspectedRule.instrument.name} · ${conditionText(inspectedRule.condition)}`
            : "提醒详情"
        }
        subtitle={
          inspectedRule
            ? `${inspectedRule.instrument.code}${inspectedRule.instrument.quote ? ` · ${provider(inspectedRule.instrument.quote.provider)}` : ""}`
            : undefined
        }
      >
        {inspectRuleId ? (
          <AlertDetailContent id={inspectRuleId} inDrawer onRuleUpdated={saved} />
        ) : null}
      </Drawer>

      <CreateAlertDrawer
        open={createDrawerState.open}
        prefillInstrument={createDrawerState.instrument}
        onClose={() => setCreateDrawerState({ open: false, instrument: null })}
        onCreated={saved}
      />
    </Page>
  );
}

export function AlertDetailPage({ id }: { id: string }) {
  const [title, setTitle] = useState("提醒详情");
  const handleLoaded = useCallback((loaded: AlertDTO) => {
    setTitle(loaded.instrument.name || loaded.instrument.code || "提醒详情");
  }, []);

  return (
    <Page
      title={title}
      actions={
        <Link className={styles.backLinkBtn} href="/price-alerts">
          ← 返回股价提醒
        </Link>
      }
    >
      <AlertDetailContent id={id} onRuleLoaded={handleLoaded} />
    </Page>
  );
}

export function AlertEditorPage({
  id,
  prefill,
}: {
  id?: string;
  prefill?: { code?: string; market?: "cn" | "us" };
}) {
  if (id) return <EditAlert id={id} />;
  return <NewAlert prefill={prefill} />;
}

function NewAlert({ prefill }: { prefill?: { code?: string; market?: "cn" | "us" } }) {
  const load = useCallback((signal: AbortSignal) => alertApi.list(signal), []);
  const data = useCached(load);
  const [saving, setSaving] = useState(false);
  const [market, setMarket] = useState<"cn" | "us">(prefill?.market ?? "cn");
  const [code, setCode] = useState(prefill?.code ?? "");
  const [instrument, setInstrument] = useState<Instrument | null>(null);
  const [candidates, setCandidates] = useState<InstrumentCandidate[]>([]);
  const [searched, setSearched] = useState(false);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const generation = useRef(0);
  const resolveLock = useRef(false);

  function invalidate() {
    generation.current += 1;
    setInstrument(null);
    setCandidates([]);
    setSearched(false);
    setError("");
  }

  async function search() {
    if (resolveLock.current || !code.trim()) return;
    resolveLock.current = true;
    setPending(true);
    setError("");
    setInstrument(null);
    setCandidates([]);
    setSearched(false);
    const current = ++generation.current;
    try {
      const result = await alertApi.search(market, code.trim());
      if (current === generation.current) {
        setCandidates(result.items);
        setSearched(true);
      }
    } catch (caught) {
      if (current === generation.current) setError(message(caught));
    } finally {
      resolveLock.current = false;
      setPending(false);
    }
  }

  async function confirm(candidate: InstrumentCandidate) {
    if (resolveLock.current) return;
    resolveLock.current = true;
    setPending(true);
    setError("");
    const current = ++generation.current;
    try {
      const result = await alertApi.resolve(market, candidate.code);
      if (current === generation.current) {
        setInstrument(result);
        setCandidates([]);
        setSearched(false);
      }
    } catch (caught) {
      if (current === generation.current) setError(message(caught));
    } finally {
      resolveLock.current = false;
      setPending(false);
    }
  }

  const rules =
    data.value?.items.filter((rule) => rule.instrument.id === instrument?.id) ?? [];

  function saved(rule: AlertDTO) {
    data.setValue((current) =>
      current
        ? {
            ...current,
            items: [rule, ...current.items.filter((item) => item.id !== rule.id)].sort(
              (left, right) =>
                right.createdAt.localeCompare(left.createdAt) || left.id.localeCompare(right.id),
            ),
          }
        : current,
    );
  }

  return (
    <Page
      title="创建提醒"
      actions={
        <>
          <Link href="/price-alerts">← 返回股价提醒</Link>
          <Link href="/settings/notifications">通知设置</Link>
        </>
      }
    >
      <div className={styles.columns}>
        <section className={styles.panel}>
          <h2>选择产品</h2>
          <fieldset className={styles.formFields} disabled={saving}>
            <div className={styles.field}>
              <label htmlFor="alert-market">市场</label>
              <select
                id="alert-market"
                value={market}
                onChange={(event) => {
                  invalidate();
                  setMarket(event.target.value as "cn" | "us");
                }}
              >
                <option value="cn">A 股 · 股票 / ETF</option>
                <option value="us">美股 · 股票 / ETF</option>
              </select>
            </div>
            <div className={styles.field}>
              <label htmlFor="instrument-code">产品代码或名称</label>
              <input
                id="instrument-code"
                autoComplete="off"
                maxLength={64}
                value={code}
                placeholder={market === "cn" ? "例如 510880 或 红利" : "例如 AAPL 或 Apple"}
                onChange={(event) => {
                  invalidate();
                  setCode(event.target.value);
                }}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    void search();
                  }
                }}
              />
            </div>
            <button
              type="button"
              disabled={pending || !code.trim()}
              onClick={() => void search()}
            >
              {pending ? "正在查询…" : "搜索产品"}
            </button>
            {searched && candidates.length === 0 ? (
              <p role="status" className={styles.hint}>
                没有找到支持的股票或 ETF，请调整代码或名称。
              </p>
            ) : null}
            {candidates.length ? (
              <div className={styles.candidateList} aria-label="检索结果">
                {candidates.map((candidate) => (
                  <div className={styles.candidateRow} key={candidate.code}>
                    <div>
                      <strong>{candidate.name}</strong>
                      <span className={styles.subMeta}>
                        {candidate.code} · {candidate.exchange} ·{" "}
                        {{ stock: "股票", etf: "ETF", lof: "LOF", reit: "REIT" }[candidate.kind]}
                      </span>
                    </div>
                    <button
                      type="button"
                      disabled={pending}
                      aria-label={`确认选择 ${candidate.name} ${candidate.code}`}
                      onClick={() => void confirm(candidate)}
                    >
                      确认选择
                    </button>
                  </div>
                ))}
              </div>
            ) : null}
            {instrument ? (
              <div className={styles.resolvedBox}>
                <strong>{instrument.name}</strong>
                <span className={styles.codePill}>
                  {instrument.code} · {instrument.currency}
                </span>
                {!instrument.eastmoney ? (
                  <p className={styles.warning}>此产品暂时没有备用行情来源。</p>
                ) : null}
              </div>
            ) : null}
            {error ? <ErrorNotice error={error} /> : null}
          </fieldset>
        </section>

        <section>
          <State {...data} />
          {instrument && data.value && !data.loading && !data.error ? (
            <ProductAlertCard
              key={instrument.id}
              instrument={rules[0]?.instrument ?? instrument}
              rules={rules}
              reload={data.reload}
              onSaved={saved}
              onRemoved={(ruleId) =>
                data.setValue((current) =>
                  current
                    ? { ...current, items: current.items.filter((item) => item.id !== ruleId) }
                    : current,
                )
              }
              initiallyAdding
              onSavingChange={setSaving}
            />
          ) : !instrument ? (
            <div className={styles.panel}>
              <h2>设置条件</h2>
              <p className={styles.hint}>先搜索并确认产品，再设置提醒条件。</p>
            </div>
          ) : null}
        </section>
      </div>
    </Page>
  );
}

function EditAlert({ id }: { id: string }) {
  const router = useRouter();
  const load = useCallback((signal: AbortSignal) => alertApi.get(id, signal), [id]);
  const data = useCached(load);
  const [error, setError] = useState("");

  async function save(input: AlertInput) {
    if (!data.value) return;
    setError("");
    try {
      await alertApi.update(id, { ...input, expectedVersion: data.value.version });
      router.push(`/price-alerts/${id}`);
    } catch (caught) {
      setError(message(caught));
      throw caught;
    }
  }

  return (
    <Page
      title="编辑提醒"
      meta={
        data.value ? (
          <span className={styles.codePill}>
            {data.value.instrument.name} · {data.value.instrument.code}
          </span>
        ) : undefined
      }
      actions={<Link href={`/price-alerts/${id}`}>← 返回提醒详情</Link>}
    >
      <State {...data} />
      {data.value && !data.loading && !data.error ? (
        data.value.deletedAt ? (
          <p className={styles.warning}>提醒已删除，只能查看历史记录。</p>
        ) : (
          <section className={styles.panel}>
            <PriceAlertForm
              key={`${id}-${data.value.version}`}
              initial={data.value}
              onSubmit={save}
            />
            {error ? (
              <ErrorNotice
                error={error}
                reload={() => {
                  setError("");
                  data.reload();
                }}
              />
            ) : null}
          </section>
        )
      ) : null}
    </Page>
  );
}

export function NotificationSettingsPage() {
  const load = useCallback((signal: AbortSignal) => alertApi.channel(signal), []);
  const data = useCached(load);
  const [key, setKey] = useState("");
  const [acknowledged, setAcknowledged] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const lock = useRef(false);

  async function act(action: "save" | "test" | "remove") {
    if (lock.current || !data.value) return;
    if ((action === "remove" || (action === "save" && data.value.configured)) && !acknowledged) {
      return;
    }
    lock.current = true;
    setPending(true);
    setError("");
    setSuccess("");
    try {
      if (action === "save") {
        const status = await alertApi.saveChannel(key.trim());
        setKey("");
        data.setValue(status);
        setSuccess("设备 Key 已保存。请发送测试通知，再手动恢复需要的提醒。");
      } else if (action === "test") {
        await alertApi.testChannel();
        data.setValue(await alertApi.channel());
        setSuccess("Bark 已接收测试通知，请检查设备。");
      } else {
        await alertApi.removeChannel();
        data.setValue((current) =>
          current
            ? { ...current, configured: false, tested: false, testedAt: null, lastError: null }
            : current,
        );
        setKey("");
        setSuccess("通知设备已移除，全部提醒已暂停。");
      }
      setAcknowledged(false);
    } catch (caught) {
      setError(message(caught));
    } finally {
      lock.current = false;
      setPending(false);
    }
  }

  const status: ChannelStatus | null = data.value;

  return (
    <div className={styles.page}>
      <SettingsTabs
        active="notifications"
        title="通知设置"
        badge={
          status ? (
            <span className={styles.statusPill}>
              <span
                className={`${styles.statusDot} ${
                  status.configured && status.tested ? "" : styles.statusDotAmber
                }`}
              />
              {status.configured
                ? status.tested
                  ? "Bark 通道就绪"
                  : "Bark 待测试"
                : "Bark 未绑定"}
            </span>
          ) : null
        }
      />

      <State {...data} />
      {status && !data.loading && !data.error ? (
        <section className={styles.settingsCard}>
          <header className={styles.settingsCardHead}>
            <div className={styles.settingsCardTitle}>
              <h2>Bark 推送设备</h2>
              <InfoTip
                label="推送配置说明"
                text="替换或移除设备 Key 会暂停全部提醒。保存新 Key 并发送测试通知成功后，再手动恢复需要的提醒。"
              />
            </div>
            <div className={styles.settingsBadges}>
              <span className={`${styles.tag} ${status.configured ? styles.tagBlue : styles.tagNeutral}`}>
                {status.configured ? "已配置" : "未配置"}
              </span>
              <span className={`${styles.tag} ${status.tested ? styles.tagEmerald : styles.tagAmber}`}>
                {status.tested ? "测试成功" : "尚未测试"}
              </span>
            </div>
          </header>

          <div className={styles.policyStrip}>
            <div>
              <span>推送通道</span>
              <strong>Bark App</strong>
            </div>
            <div>
              <span>最近测试</span>
              <strong>{time(status.testedAt)}</strong>
            </div>
          </div>

          {status.lastError ? <p className={styles.error}>{status.lastError}</p> : null}
          {!status.encryptionReady ? (
            <p className={styles.warning}>通知设置暂不可用，请联系管理员。</p>
          ) : null}

          <form
            className={styles.form}
            onSubmit={(event) => {
              event.preventDefault();
              void act("save");
            }}
          >
            <div className={styles.field}>
              <label htmlFor="bark-key">Bark 设备 Key</label>
              <input
                id="bark-key"
                type="password"
                autoComplete="new-password"
                value={key}
                disabled={pending || !status.encryptionReady}
                onChange={(event) => setKey(event.target.value)}
                placeholder="粘贴设备 Key"
              />
              <p className={styles.fieldHint}>
                只需输入设备 Key，无需完整网址。已保存的 Key 不会回显。
              </p>
            </div>

            {status.configured ? (
              <label className={styles.ackBox}>
                <input
                  type="checkbox"
                  checked={acknowledged}
                  onChange={(event) => setAcknowledged(event.target.checked)}
                />
                <span>我知道此操作会暂停全部提醒</span>
              </label>
            ) : null}

            <div className={styles.actions}>
              <button
                type="submit"
                className={styles.primary}
                disabled={
                  pending ||
                  !key.trim() ||
                  !status.encryptionReady ||
                  (status.configured && !acknowledged)
                }
              >
                保存设备 Key
              </button>
              <button
                type="button"
                disabled={pending || !status.configured || !status.encryptionReady}
                onClick={() => void act("test")}
              >
                发送测试通知
              </button>
              <button
                type="button"
                className={styles.danger}
                disabled={pending || !status.configured || !acknowledged}
                onClick={() => void act("remove")}
              >
                移除设备
              </button>
            </div>
          </form>

          {error ? <ErrorNotice error={error} /> : null}
          {success ? (
            <p role="status" className={styles.success}>
              {success}
            </p>
          ) : null}

          <details className={styles.collapseNote}>
            <summary>启用与测试规则</summary>
            <p className={styles.fieldHint}>
              在 Bark 中复制设备 Key，保存后发送测试通知。测试成功后，才可启用股价提醒。保存新 Key 并测试成功后，请手动恢复需要的提醒。Bark 接收成功表示通知已提交给 Bark；设备是否显示还受系统通知权限与网络状态影响。
            </p>
          </details>
        </section>
      ) : null}
    </div>
  );
}
