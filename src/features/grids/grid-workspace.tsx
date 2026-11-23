"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, type MouseEvent, type UIEvent } from "react";

import { ExportDialog } from "@/features/data-transfer/export-dialog";

import { formatDecimal } from "./decimal-display";
import { GridCaliperPreview } from "./grid-caliper-preview";
import { MobileActionMenu } from "./mobile-action-menu";
import type { GridTradeSummary } from "./types";
import { useGridTrades, type GridTradeListController } from "./use-grid-trades";
import styles from "./grid-workspace.module.css";

function displayName(item: GridTradeSummary): string {
  return item.productName || item.productCode;
}

const refreshFeedbackDurationMs = 500;

const updatedAtFormatter = new Intl.DateTimeFormat("zh-CN", {
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
  timeZone: "Asia/Shanghai",
});

function displayUpdatedAt(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";

  const parts = Object.fromEntries(
    updatedAtFormatter
      .formatToParts(date)
      .filter((part) => part.type !== "literal")
      .map((part) => [part.type, part.value]),
  );
  return `${parts.month}-${parts.day} ${parts.hour}:${parts.minute}`;
}

export function GridWorkspace() {
  const controller = useGridTrades();
  return <GridWorkspaceView controller={controller} />;
}

export function GridWorkspaceView({
  controller,
}: {
  controller: GridTradeListController;
}) {
  const router = useRouter();
  const [showRefreshOverlay, setShowRefreshOverlay] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [sideFilter, setSideFilter] = useState<"all" | "long" | "short">("all");
  const [previewId, setPreviewId] = useState<string>("");
  const refreshFeedback = useRef<Promise<void> | null>(null);
  const refreshFeedbackTimer = useRef<number | null>(null);
  const resolveRefreshDelay = useRef<(() => void) | null>(null);
  const mounted = useRef(true);

  const refreshBusy = controller.refreshing || showRefreshOverlay;

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (refreshFeedbackTimer.current !== null) {
        window.clearTimeout(refreshFeedbackTimer.current);
        refreshFeedbackTimer.current = null;
      }
      resolveRefreshDelay.current?.();
      resolveRefreshDelay.current = null;
      refreshFeedback.current = null;
    };
  }, []);

  function refreshWithFeedback() {
    if (refreshFeedback.current || controller.refreshing) return;

    setShowRefreshOverlay(true);
    const minimumDisplay = new Promise<void>((resolve) => {
      resolveRefreshDelay.current = resolve;
      refreshFeedbackTimer.current = window.setTimeout(() => {
        refreshFeedbackTimer.current = null;
        resolveRefreshDelay.current = null;
        resolve();
      }, refreshFeedbackDurationMs);
    });
    let refreshRequest: Promise<void>;
    try {
      refreshRequest = controller.refresh();
    } catch (error) {
      refreshRequest = Promise.reject(error);
    }
    const pending = Promise.allSettled([refreshRequest, minimumDisplay]).then(() => {
      if (!mounted.current || refreshFeedback.current !== pending) return;
      refreshFeedback.current = null;
      setShowRefreshOverlay(false);
    });
    refreshFeedback.current = pending;
  }

  function nearBottom(event: UIEvent<HTMLElement>) {
    const target = event.currentTarget;
    if (target.scrollHeight - target.scrollTop - target.clientHeight <= 240) {
      void controller.loadMore();
    }
  }

  function openProduct(event: MouseEvent<HTMLTableRowElement>, id: string) {
    const target = event.target;
    if (
      target instanceof Element &&
      target.closest("a, button, input, select, textarea, [role='button']")
    ) {
      return;
    }
    router.push(`/grids/${id}`);
  }

  const longCount = useMemo(
    () => controller.items.filter((item) => !item.isShort).length,
    [controller.items],
  );
  const shortCount = controller.items.length - longCount;
  const totalPerShare = useMemo(() => {
    let sum = 0;
    for (const item of controller.items) {
      const value = Number(item.perShare);
      if (Number.isFinite(value)) sum += value;
    }
    return sum;
  }, [controller.items]);

  const filteredItems = useMemo(() => {
    if (sideFilter === "all") return controller.items;
    return controller.items.filter((item) =>
      sideFilter === "short" ? item.isShort : !item.isShort,
    );
  }, [controller.items, sideFilter]);

  const activePreviewItem = useMemo(
    () => filteredItems.find((item) => item.id === previewId) ?? filteredItems[0] ?? null,
    [filteredItems, previewId],
  );

  const hasQuery = controller.query.trim().length > 0;
  const emptyText = hasQuery ? "没有匹配的产品" : "还没有网格产品";

  return (
    <section className={styles.workspace} aria-labelledby="grid-title">
      <header className={styles.heading}>
        <div>
          <h1 id="grid-title">网格产品</h1>
        </div>
        <div className={styles.headingActions}>
          <button
            type="button"
            disabled={refreshBusy}
            aria-disabled={refreshBusy}
            aria-busy={refreshBusy}
            onClick={refreshWithFeedback}
          >
            刷新
          </button>
          <Link href="/grids/import">导入数据</Link>
          <button type="button" onClick={() => setExportOpen(true)}>
            数据备份
          </button>
          <Link className={styles.primaryAction} href="/grids/new">
            新建产品
          </Link>
        </div>
        <MobileActionMenu label="更多操作">
          <button
            type="button"
            disabled={refreshBusy}
            aria-disabled={refreshBusy}
            aria-busy={refreshBusy}
            onClick={refreshWithFeedback}
          >
            刷新
          </button>
          <Link href="/grids/import">导入数据</Link>
          <button type="button" onClick={() => setExportOpen(true)}>
            数据备份
          </button>
          <Link href="/grids/new">新建产品</Link>
        </MobileActionMenu>
      </header>

      <section className={styles.kpiStrip} aria-label="策略概览">
        <div className={styles.kpiCard}>
          <span>策略总数</span>
          <strong>
            {controller.items.length}
            {controller.nextCursor ? "+" : ""}
          </strong>
          <small>{controller.nextCursor ? "向下滚动可加载更多" : "当前已全部载入"}</small>
        </div>
        <div className={styles.kpiCard}>
          <span>多 / 空分布</span>
          <strong>
            {longCount} <span className={styles.kpiDivider}>/</span> {shortCount}
          </strong>
          <small>{shortCount > 0 ? "含双向网格配置" : "当前以做多策略为主"}</small>
        </div>
        <div className={styles.kpiCard}>
          <span>单份资金合计</span>
          <strong>¥{formatDecimal(String(totalPerShare))}</strong>
          <small>各策略首档基准之和</small>
        </div>
        <div className={styles.kpiCard}>
          <span>当前筛选</span>
          <strong>{filteredItems.length} 项</strong>
          <small>
            {sideFilter === "all" ? "全部策略" : sideFilter === "long" ? "仅看做多" : "仅看做空"}
          </small>
        </div>
      </section>

      {refreshBusy ? (
        <div className={styles.refreshOverlay} role="status" aria-label="正在刷新…">
          <div className={styles.refreshIndicator}>
            <span className={styles.spinner} aria-hidden="true" />
            <span>正在刷新…</span>
          </div>
        </div>
      ) : null}

      {controller.initialError && !controller.items.length ? (
        <div className={styles.errorBanner} role="alert">
          <span>{controller.initialError}</span>
          <button type="button" disabled={refreshBusy} onClick={refreshWithFeedback}>
            重试
          </button>
        </div>
      ) : null}

      {controller.initialError && controller.items.length ? (
        <div className={styles.errorBanner} role="alert">
          <span>{controller.initialError}</span>
          <button type="button" disabled={refreshBusy} onClick={refreshWithFeedback}>
            重试刷新
          </button>
        </div>
      ) : null}

      {controller.initialLoading && !controller.items.length ? (
        <div role="status" className={styles.loading}>
          正在加载产品…
        </div>
      ) : null}

      {!controller.initialLoading && !controller.initialError && !controller.items.length ? (
        hasQuery ? (
          <div className={styles.empty} role="region" aria-label="搜索结果空状态">
            <p>{emptyText}</p>
            <div className={styles.emptyActions}>
              <button type="button" onClick={controller.clearQuery}>
                清除搜索
              </button>
            </div>
          </div>
        ) : (
          <div className={styles.empty} role="region" aria-label="账号产品空状态">
            <p>{emptyText}</p>
            <div className={`${styles.emptyActions} ${styles.accountEmptyActions}`}>
              <Link className={styles.primaryAction} href="/grids/new">
                新建产品
              </Link>
              <Link href="/grids/import">导入数据</Link>
              <button type="button" onClick={() => setExportOpen(true)}>
                数据备份
              </button>
            </div>
          </div>
        )
      ) : null}

      {controller.items.length ? (
        <>
          {filteredItems.length > 0 && activePreviewItem ? (
            <GridCaliperPreview
              items={filteredItems}
              selectedId={activePreviewItem.id}
              onSelectProduct={setPreviewId}
            />
          ) : null}

          <div className={styles.tableCard}>
            <div className={styles.tableToolbar}>
              <div className={styles.segmented} role="group" aria-label="方向筛选">
                <button
                  type="button"
                  aria-pressed={sideFilter === "all"}
                  onClick={() => setSideFilter("all")}
                >
                  全部 ({controller.items.length})
                </button>
                <button
                  type="button"
                  aria-pressed={sideFilter === "long"}
                  onClick={() => setSideFilter("long")}
                >
                  做多 ({longCount})
                </button>
                <button
                  type="button"
                  aria-pressed={sideFilter === "short"}
                  onClick={() => setSideFilter("short")}
                >
                  做空 ({shortCount})
                </button>
              </div>

              <div className={styles.searchWrap}>
                <label htmlFor="grid-search" className={styles.srOnly}>
                  搜索产品名称或代码
                </label>
                <div className={styles.searchBox}>
                  <svg viewBox="0 0 24 24" aria-hidden="true">
                    <circle cx="11" cy="11" r="7" />
                    <path d="m20 20-3.5-3.5" />
                  </svg>
                  <input
                    id="grid-search"
                    type="search"
                    placeholder="搜索产品名称或代码..."
                    value={controller.query}
                    onChange={(event) => controller.setQuery(event.target.value)}
                  />
                </div>
                {hasQuery ? (
                  <button type="button" className={styles.clearBtn} onClick={controller.clearQuery}>
                    清除搜索
                  </button>
                ) : null}
              </div>
            </div>

            {filteredItems.length ? (
              <div
                className={styles.listViewport}
                role="region"
                aria-label="网格产品列表"
                onScroll={nearBottom}
              >
                <table className={styles.productTable} aria-label="网格产品">
                  <caption className={styles.srOnly}>当前账号的网格产品</caption>
                  <colgroup>
                    <col className={styles.productNameColumn} />
                    <col className={styles.productCodeColumn} />
                    <col className={styles.sideColumn} />
                    <col className={styles.priceColumn} />
                    <col className={styles.shareColumn} />
                    <col className={styles.updatedColumn} />
                    <col className={styles.quickColumn} />
                  </colgroup>
                  <thead>
                    <tr>
                      <th scope="col">产品名称</th>
                      <th scope="col">产品代码</th>
                      <th scope="col">方向</th>
                      <th scope="col">最高价</th>
                      <th scope="col">每份金额</th>
                      <th scope="col">更新时间</th>
                      <th scope="col">快捷分析</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredItems.map((item) => {
                      const isPreviewed = activePreviewItem?.id === item.id;
                      return (
                        <tr
                          key={item.id}
                          className={isPreviewed ? styles.previewRow : undefined}
                          onClick={(event) => openProduct(event, item.id)}
                        >
                          <td className={styles.productName}>
                            <Link href={`/grids/${item.id}`}>{displayName(item)}</Link>
                          </td>
                          <td className={styles.numeric} data-label="产品代码">
                            {item.productCode}
                          </td>
                          <td className={styles.sideCell}>
                            <span className={item.isShort ? styles.short : styles.long}>
                              {item.isShort ? "做空" : "做多"}
                            </span>
                          </td>
                          <td className={styles.numeric} data-label="最高价">
                            {formatDecimal(item.maxPrice)}
                          </td>
                          <td className={styles.numeric} data-label="每份金额">
                            {formatDecimal(item.perShare)}
                          </td>
                          <td
                            className={`${styles.numeric} ${styles.updatedCell}`}
                            data-label="更新时间"
                          >
                            <time dateTime={item.updatedAt}>{displayUpdatedAt(item.updatedAt)}</time>
                          </td>
                          <td
                            className={styles.quickCell}
                            onClick={(event) => event.stopPropagation()}
                          >
                            <div className={styles.quickActions}>
                              <button
                                type="button"
                                className={`${styles.quickBtn} ${
                                  isPreviewed ? styles.quickBtnActive : ""
                                }`}
                                aria-label={`预览 ${displayName(item)} 标尺`}
                                aria-pressed={isPreviewed}
                                onClick={(event) => {
                                  event.stopPropagation();
                                  setPreviewId(item.id);
                                }}
                              >
                                标尺
                              </button>
                              <Link
                                className={styles.quickBtn}
                                href={`/grids/${item.id}/valuation`}
                              >
                                估值
                              </Link>
                              <Link
                                className={styles.quickBtn}
                                href={`/price-alerts/new?code=${encodeURIComponent(item.productCode)}`}
                              >
                                设提醒
                              </Link>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className={styles.empty}>
                <p>当前方向筛选下没有匹配策略</p>
                <div className={styles.emptyActions}>
                  <button type="button" onClick={() => setSideFilter("all")}>
                    显示全部
                  </button>
                </div>
              </div>
            )}
          </div>
        </>
      ) : null}

      <div className={styles.pagination} aria-live="polite">
        {controller.pageError ? (
          <>
            <span>{controller.pageError}</span>
            <button type="button" onClick={() => void controller.retryPage()}>
              重试加载更多
            </button>
          </>
        ) : controller.nextCursor ? (
          <button
            type="button"
            aria-disabled={controller.pageLoading}
            aria-busy={controller.pageLoading}
            onClick={() => {
              if (!controller.pageLoading) void controller.loadMore();
            }}
          >
            {controller.pageLoading ? "正在加载…" : "加载更多"}
          </button>
        ) : null}
      </div>

      <ExportDialog open={exportOpen} onClose={() => setExportOpen(false)} />
    </section>
  );
}
