"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

import { ClientApiError } from "@/lib/api-client";

import { formatDecimal } from "./decimal-display";
import styles from "./grid-workspace.module.css";
import type { GridItem, GridTradeDetail, GridTradeSummary } from "./types";

export type GridDetailLoader = (id: string, signal?: AbortSignal) => Promise<GridTradeDetail>;

type GridDetailPreviewProps = {
  item: GridTradeSummary | null;
  loadDetail?: GridDetailLoader;
  refreshVersion?: number;
};

const gridTypeLabel: Record<GridItem["gridType"], string> = {
  1: "小网",
  2: "中网",
  3: "大网",
};

const gridTypeSize: Record<GridItem["gridType"], "small" | "medium" | "large"> = {
  1: "small",
  2: "medium",
  3: "large",
};

const tierTagClass: Record<GridItem["gridType"], string> = {
  1: styles.tierSmall,
  2: styles.tierMedium,
  3: styles.tierLarge,
};

function displayName(item: GridTradeSummary): string {
  return item.productName || item.productCode;
}

function resolveDetailErrorMessage(error: unknown): string {
  if (error instanceof ClientApiError) {
    return error.status === 404 ? "网格产品不存在" : error.message || "加载网格明细失败，请重试";
  }
  return "加载网格明细失败，请重试";
}

export function GridDetailPreview({
  item,
  loadDetail,
  refreshVersion = 0,
}: GridDetailPreviewProps) {
  const [detailCache, setDetailCache] = useState<Record<string, GridTradeDetail>>({});
  const [errorEntry, setErrorEntry] = useState<{ key: string; message: string } | null>(null);
  const [retryState, setRetryState] = useState<{ key: string; count: number }>({
    key: "",
    count: 0,
  });
  const [rowSelection, setRowSelection] = useState<{ itemId: string; index: number }>({
    itemId: "",
    index: 0,
  });

  const cacheKey = item ? `${item.id}:${item.updatedAt}:${refreshVersion}` : "";
  const retryCount = retryState.key === cacheKey ? retryState.count : 0;
  const requestKey = cacheKey ? `${cacheKey}:${retryCount}` : "";
  const detail = cacheKey ? (detailCache[cacheKey] ?? null) : null;
  const errorMessage = requestKey && errorEntry?.key === requestKey ? errorEntry.message : "";
  const loading = Boolean(item && loadDetail && !detail && !errorMessage);

  useEffect(() => {
    if (!item || !loadDetail || !cacheKey || detail || errorMessage) return;

    const controller = new AbortController();
    void loadDetail(item.id, controller.signal)
      .then((loaded) => {
        if (controller.signal.aborted) return;
        setErrorEntry((current) => (current?.key === requestKey ? null : current));
        setDetailCache((current) => ({ ...current, [cacheKey]: loaded }));
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        setErrorEntry({
          key: requestKey,
          message: resolveDetailErrorMessage(error),
        });
      });

    return () => controller.abort();
  }, [item, loadDetail, cacheKey, detail, errorMessage, requestKey]);

  if (!item) {
    return (
      <div className={styles.detailCol}>
        <div className={styles.detailEmpty}>请选择左侧网格产品查看明细</div>
      </div>
    );
  }

  const rows = detail?.calculation.items ?? [];
  const rawSelectedIndex = rowSelection.itemId === item.id ? rowSelection.index : 0;
  const selectedIndex = rows.length > 0 ? Math.min(rawSelectedIndex, rows.length - 1) : 0;
  const selectedRow = rows[selectedIndex] ?? null;
  const itemId = item.id;

  function selectRow(index: number) {
    setRowSelection({ itemId, index });
  }

  function retryLoad() {
    setRetryState({ key: cacheKey, count: retryCount + 1 });
  }

  return (
    <div className={styles.detailCol}>
      <header className={styles.instHead}>
        <div className={styles.instTitleWrap}>
          <h2>
            <Link href={`/grids/${item.id}`} className={styles.instTitleLink}>
              {displayName(item)}
            </Link>
          </h2>
          <div className={styles.instTags}>
            <code className={styles.instCodeBadge}>{item.productCode}</code>
            <span className={item.isShort ? styles.short : styles.long}>
              {item.isShort ? "做空" : "做多"}
            </span>
            <span className={styles.instParamMeta}>
              最高价 {formatDecimal(item.maxPrice)} · 每份 ¥{formatDecimal(item.perShare)}
              {detail ? ` · 档位幅度 ${formatDecimal(detail.input.gearAmplitude)}%` : ""}
            </span>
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

      <div className={styles.detailBody}>
        <div className={styles.readoutBar} role="region" aria-label="选中档位买卖信息">
          <div className={styles.readoutCell}>
            <span>当前选中</span>
            <strong>{selectedRow ? `第 ${selectedRow.sequence} 档` : "--"}</strong>
            <small className={styles.readoutSub}>
              {selectedRow
                ? `${gridTypeLabel[selectedRow.gridType]} · ${formatDecimal(selectedRow.gear)}%`
                : "点击下方任意行查看"}
            </small>
          </div>
          <div className={`${styles.readoutCell} ${styles.readoutBuy}`} data-trade-side="buy">
            <span>买入价</span>
            <strong>{selectedRow ? formatDecimal(selectedRow.buyPrice) : "--"}</strong>
          </div>
          <div className={`${styles.readoutCell} ${styles.readoutBuy}`} data-trade-side="buy">
            <span>买入量</span>
            <strong>{selectedRow ? formatDecimal(selectedRow.buyCount) : "--"}</strong>
          </div>
          <div className={`${styles.readoutCell} ${styles.readoutSell}`} data-trade-side="sell">
            <span>卖出价</span>
            <strong>{selectedRow ? formatDecimal(selectedRow.sellPrice) : "--"}</strong>
          </div>
          <div className={`${styles.readoutCell} ${styles.readoutSell}`} data-trade-side="sell">
            <span>卖出量</span>
            <strong>{selectedRow ? formatDecimal(selectedRow.sellCount) : "--"}</strong>
          </div>
        </div>

        <section className={styles.detailListSection} aria-labelledby="grid-detail-list-title">
          <div className={styles.detailListHead}>
            <div>
              <h3 id="grid-detail-list-title">网格明细</h3>
              <span className={styles.detailListHint}>点击任意行查看上方买卖详情</span>
            </div>
            {detail ? <span className={styles.tagNeutral}>共 {rows.length} 档</span> : null}
          </div>

          {loading ? (
            <div className={styles.detailStatus} role="status">
              <span className={styles.spinner} aria-hidden="true" />
              <span>正在加载网格明细…</span>
            </div>
          ) : errorMessage ? (
            <div className={styles.detailError} role="alert">
              <span>{errorMessage}</span>
              <button type="button" onClick={retryLoad}>
                重试
              </button>
            </div>
          ) : rows.length === 0 ? (
            <div className={styles.detailEmpty}>暂无网格明细</div>
          ) : (
            <div className={styles.detailTableWrap}>
              <table className={styles.detailTable} aria-label="网格明细">
                <thead>
                  <tr>
                    <th scope="col">序号</th>
                    <th scope="col">种类</th>
                    <th scope="col">档位</th>
                    <th scope="col" data-trade-side="buy">
                      买入价
                    </th>
                    <th scope="col" data-trade-side="buy">
                      买入量
                    </th>
                    <th scope="col" data-trade-side="sell">
                      卖出价
                    </th>
                    <th scope="col" data-trade-side="sell">
                      卖出量
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row, index) => {
                    const isSelected = index === selectedIndex;
                    return (
                      <tr
                        key={`${row.sequence}-${row.gridType}`}
                        aria-selected={isSelected}
                        data-grid-size={gridTypeSize[row.gridType]}
                        onClick={() => selectRow(index)}
                      >
                        <td className={styles.detailSeqCell}>
                          <button
                            type="button"
                            className={styles.rowSelectBtn}
                            aria-pressed={isSelected}
                            aria-label={`选择第 ${row.sequence} 档`}
                            onClick={(event) => {
                              event.stopPropagation();
                              selectRow(index);
                            }}
                          >
                            {row.sequence}
                          </button>
                        </td>
                        <td className={styles.detailTypeCell} data-label="种类">
                          <span className={`${styles.tierBadge} ${tierTagClass[row.gridType]}`}>
                            {gridTypeLabel[row.gridType]}
                          </span>
                        </td>
                        <td className={`${styles.monoVal} ${styles.detailGearCell}`} data-label="档位">
                          {formatDecimal(row.gear)}%
                        </td>
                        <td className={styles.monoVal} data-trade-side="buy" data-label="买入价">
                          {formatDecimal(row.buyPrice)}
                        </td>
                        <td className={styles.monoVal} data-trade-side="buy" data-label="买入量">
                          {formatDecimal(row.buyCount)}
                        </td>
                        <td className={styles.monoVal} data-trade-side="sell" data-label="卖出价">
                          {formatDecimal(row.sellPrice)}
                        </td>
                        <td className={styles.monoVal} data-trade-side="sell" data-label="卖出量">
                          {formatDecimal(row.sellCount)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
