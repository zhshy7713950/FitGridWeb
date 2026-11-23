// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";

import { ClientApiError } from "@/lib/api-client";

import type { GridTradeDetail } from "./types";
import type { GridTradeListController } from "./use-grid-trades";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));

import { GridWorkspaceView } from "./grid-workspace";
import styles from "./grid-workspace.module.css";

const product = {
  id: "g1",
  productName: "黄金ETF网格",
  productCode: "518880",
  maxPrice: "6.9200",
  perShare: "1500",
  isShort: false,
  algorithmVersion: "android-v2.1.0" as const,
  createdAt: "2026-09-01T00:00:00Z",
  updatedAt: "2026-09-01T00:30:00Z",
};

const shortProduct = {
  ...product,
  id: "g2",
  productName: "标普空头",
  productCode: "513500",
  maxPrice: "2.1100",
  isShort: true,
  perShare: "2500",
  updatedAt: "2026-09-02T01:00:00Z",
};

function makeDetail(override: Partial<GridTradeDetail> = {}): GridTradeDetail {
  return {
    ...product,
    input: {
      productName: product.productName,
      productCode: product.productCode,
      maxPrice: product.maxPrice,
      minTradeQuantity: "100",
      gearAmplitude: "5",
      perShare: product.perShare,
      keepShare: 2,
      increaseAmplitude: 5,
      mediumAmplitude: 15,
      bigAmplitude: 30,
      maxAmplitude: 60,
      isShort: product.isShort,
      category: "ETF",
      sortOrder: 0,
      algorithmVersion: "android-v2.1.0",
    },
    calculation: {
      items: [
        {
          sequence: 1,
          gridType: 1,
          gear: "5",
          buyPrice: "6.574",
          buyCount: "300",
          buyAmount: "1972.2",
          sellPrice: "6.92",
          sellCount: "300",
          sellAmount: "2076",
          profitAmount: "103.8",
          profitRate: "0.0526",
          keepProfit: "34.6",
          keepCount: "5",
        },
        {
          sequence: 2,
          gridType: 2,
          gear: "15",
          buyPrice: "5.882",
          buyCount: "1400",
          buyAmount: "8234.8",
          sellPrice: "6.228",
          sellCount: "1300",
          sellAmount: "8096.4",
          profitAmount: "450",
          profitRate: "0.055",
          keepProfit: "60",
          keepCount: "10",
        },
        {
          sequence: 3,
          gridType: 3,
          gear: "30",
          buyPrice: "4.844",
          buyCount: "1800",
          buyAmount: "8719.2",
          sellPrice: "5.536",
          sellCount: "1700",
          sellAmount: "9411.2",
          profitAmount: "1100",
          profitRate: "0.12",
          keepProfit: "120",
          keepCount: "20",
        },
      ],
      totalBuyAmount: "18926.2",
      totalProfitAmount: "1653.8",
      totalProfitRate: "0.0874",
    },
    ...override,
  };
}

function controller(
  patch: Partial<GridTradeListController> = {},
): GridTradeListController {
  return {
    query: "",
    setQuery: vi.fn(),
    clearQuery: vi.fn(),
    items: [product],
    nextCursor: null,
    initialLoading: false,
    refreshing: false,
    pageLoading: false,
    initialError: "",
    pageError: "",
    refresh: vi.fn().mockResolvedValue(undefined),
    loadMore: vi.fn().mockResolvedValue(undefined),
    retryPage: vi.fn().mockResolvedValue(undefined),
    ...patch,
  };
}

afterEach(() => {
  cleanup();
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  document.body.style.removeProperty("overflow");
});

it("renders product roster, direction filter, KPI strip, and detail links without caliper or duplicate product table", async () => {
  const user = userEvent.setup();
  render(<GridWorkspaceView controller={controller({ items: [product, shortProduct] })} />);

  expect(screen.queryByText(/Grid strategies/i)).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /游标卡尺/ })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /价格轨道/ })).not.toBeInTheDocument();
  expect(screen.queryByRole("table", { name: "网格产品" })).not.toBeInTheDocument();

  const kpiStrip = screen.getByRole("region", { name: "策略概览" });
  expect(kpiStrip).toHaveTextContent("4,000");
  expect(kpiStrip).toHaveTextContent("1 / 1");

  const roster = screen.getByRole("listbox", { name: "产品列表" });
  expect(within(roster).getByRole("option", { name: /黄金ETF网格/ })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  expect(within(roster).getByText("518880")).toBeInTheDocument();
  expect(within(roster).getByText(/6\.9200/)).toBeInTheDocument();
  expect(within(roster).getByText(/1,500/)).toBeInTheDocument();
  expect(within(roster).getByText("做多")).toBeInTheDocument();
  expect(within(roster).getByText("标普空头")).toBeInTheDocument();
  expect(within(roster).queryByText("android-v2.1.0")).not.toBeInTheDocument();

  expect(screen.getByRole("link", { name: "黄金ETF网格" })).toHaveAttribute("href", "/grids/g1");
  expect(screen.getByRole("link", { name: "完整 13 列明细" })).toHaveAttribute("href", "/grids/g1");
  expect(screen.getByRole("link", { name: "查看估值分位" })).toHaveAttribute(
    "href",
    "/grids/g1/valuation",
  );
  expect(screen.getByRole("link", { name: "设股价提醒" })).toHaveAttribute(
    "href",
    "/price-alerts/new?code=518880",
  );

  await user.click(screen.getByRole("button", { name: "做空 (1)" }));
  expect(within(roster).queryByText("黄金ETF网格")).not.toBeInTheDocument();
  expect(within(roster).getByText("标普空头")).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "标普空头" })).toHaveAttribute("href", "/grids/g2");
});

it("loads real grid detail rows, marks buy red and sell green, and updates the top readout on row selection", async () => {
  const user = userEvent.setup();
  const detail1 = makeDetail();
  const detail2 = makeDetail({
    ...shortProduct,
    calculation: {
      items: [
        {
          sequence: 1,
          gridType: 1,
          gear: "5",
          buyPrice: "2.11",
          buyCount: "1200",
          buyAmount: "2532",
          sellPrice: "2.215",
          sellCount: "1100",
          sellAmount: "2436.5",
          profitAmount: "115.5",
          profitRate: "0.045",
          keepProfit: "0",
          keepCount: "0",
        },
      ],
      totalBuyAmount: "2532",
      totalProfitAmount: "115.5",
      totalProfitRate: "0.045",
    },
  });

  const loadDetail = vi.fn(async (id: string) => (id === "g2" ? detail2 : detail1));
  render(
    <GridWorkspaceView
      controller={controller({ items: [product, shortProduct] })}
      loadDetail={loadDetail}
    />,
  );

  const detailTable = await screen.findByRole("table", { name: "网格明细" });
  expect(loadDetail).toHaveBeenCalledWith("g1", expect.any(AbortSignal));
  expect(within(detailTable).getByText("小网")).toBeInTheDocument();
  expect(within(detailTable).getByText("中网")).toBeInTheDocument();
  expect(within(detailTable).getByText("大网")).toBeInTheDocument();

  const readout = screen.getByRole("region", { name: "选中档位买卖信息" });
  expect(readout).toHaveTextContent("第 1 档");
  expect(readout).toHaveTextContent("6.574");
  expect(readout).toHaveTextContent("6.92");

  const buyPriceCell = within(readout).getByText("买入价").closest("[data-trade-side]");
  const buyCountCell = within(readout).getByText("买入量").closest("[data-trade-side]");
  const sellPriceCell = within(readout).getByText("卖出价").closest("[data-trade-side]");
  const sellCountCell = within(readout).getByText("卖出量").closest("[data-trade-side]");
  expect(buyPriceCell).toHaveAttribute("data-trade-side", "buy");
  expect(buyCountCell).toHaveAttribute("data-trade-side", "buy");
  expect(sellPriceCell).toHaveAttribute("data-trade-side", "sell");
  expect(sellCountCell).toHaveAttribute("data-trade-side", "sell");

  const secondRow = within(detailTable).getByRole("button", { name: "选择第 2 档" }).closest("tr")!;
  await user.click(secondRow);

  expect(secondRow).toHaveAttribute("aria-selected", "true");
  expect(readout).toHaveTextContent("第 2 档");
  expect(readout).toHaveTextContent("5.882");
  expect(readout).toHaveTextContent("1,400");
  expect(readout).toHaveTextContent("6.228");
  expect(readout).toHaveTextContent("1,300");

  await user.click(screen.getByRole("option", { name: /标普空头/ }));
  expect(loadDetail).toHaveBeenCalledWith("g2", expect.any(AbortSignal));
  expect(await within(readout).findByText("2.11")).toBeInTheDocument();
  expect(readout).toHaveTextContent("第 1 档");
  expect(readout).toHaveTextContent("1,200");
  expect(readout).toHaveTextContent("2.215");
  expect(readout).toHaveTextContent("1,100");
});

it("shows an error and retries loading grid details when the detail request fails", async () => {
  const user = userEvent.setup();
  const loadDetail = vi
    .fn()
    .mockRejectedValueOnce(new ClientApiError(500, "INTERNAL", "读取明细失败"))
    .mockResolvedValueOnce(makeDetail());

  render(<GridWorkspaceView controller={controller()} loadDetail={loadDetail} />);

  const alert = await screen.findByRole("alert");
  expect(alert).toHaveTextContent("读取明细失败");

  await user.click(within(alert).getByRole("button", { name: "重试" }));
  expect(await screen.findByRole("table", { name: "网格明细" })).toBeInTheDocument();
  expect(loadDetail).toHaveBeenCalledTimes(2);
});

it("links each product name to its stable detail route and offers all account actions from the heading", async () => {
  render(<GridWorkspaceView controller={controller()} />);

  expect(screen.getByRole("link", { name: "黄金ETF网格" })).toHaveAttribute(
    "href",
    `/grids/${product.id}`,
  );
  expect(screen.getByRole("link", { name: "新建产品" })).toHaveAttribute(
    "href",
    "/grids/new",
  );
  expect(screen.getByRole("link", { name: "导入数据" })).toHaveAttribute(
    "href",
    "/grids/import",
  );
  await userEvent.click(screen.getByRole("button", { name: "数据备份" }));
  expect(screen.getByRole("dialog", { name: "数据备份" })).toBeInTheDocument();
});

it("offers the four heading actions in order from the mobile action menu", async () => {
  const user = userEvent.setup();
  const value = controller();
  render(<GridWorkspaceView controller={value} />);

  await user.click(screen.getByRole("button", { name: "更多操作" }));
  const menu = screen.getByRole("group", { name: "更多操作菜单" });
  expect(Array.from(menu.querySelectorAll("button, a")).map((item) => item.textContent)).toEqual([
    "刷新",
    "导入数据",
    "数据备份",
    "新建产品",
  ]);
  expect(within(menu).getByRole("link", { name: "导入数据" })).toHaveAttribute(
    "href",
    "/grids/import",
  );
  expect(within(menu).getByRole("link", { name: "新建产品" })).toHaveAttribute(
    "href",
    "/grids/new",
  );

  await user.click(within(menu).getByRole("button", { name: "数据备份" }));
  expect(screen.queryByRole("group", { name: "更多操作菜单" })).not.toBeInTheDocument();
  expect(screen.getByRole("dialog", { name: "数据备份" })).toBeInTheDocument();
});

it("passes app-relative import hrefs to Next Link even when a base path is configured", () => {
  vi.stubEnv("NEXT_PUBLIC_APP_BASE_PATH", "/fitgrid");
  render(<GridWorkspaceView controller={controller({ items: [] })} />);

  const importLinks = screen.getAllByRole("link", { name: "导入数据" });
  expect(importLinks).toHaveLength(2);
  for (const link of importLinks) {
    expect(link).toHaveAttribute("href", "/grids/import");
  }
});

it("keeps maximum-length codes and decimal values intact in the shared roster", () => {
  const maximumProduct = {
    ...product,
    productCode: "A".repeat(64),
    maxPrice: "12345678901234567890.1234567890",
    perShare: "99999999999999999999.9999999999",
  };
  render(<GridWorkspaceView controller={controller({ items: [maximumProduct] })} />);

  const roster = screen.getByRole("listbox", { name: "产品列表" });
  expect(within(roster).getByText("A".repeat(64), { exact: true })).toBeVisible();
  expect(roster).toHaveTextContent("12,345,678,901,234,567,890.1234567890");
  expect(roster).toHaveTextContent("99,999,999,999,999,999,999.9999999999");
});

it("renders initial loading and initial failure states with retry", async () => {
  const value = controller({ items: [], initialLoading: true });
  const { rerender } = render(<GridWorkspaceView controller={value} />);

  expect(screen.getByRole("status")).toHaveTextContent("正在加载产品…");

  rerender(
    <GridWorkspaceView
      controller={controller({
        items: [],
        initialLoading: false,
        initialError: "加载产品失败",
        refresh: value.refresh,
      })}
    />,
  );
  expect(screen.getByRole("alert")).toHaveTextContent("加载产品失败");
  await userEvent.click(screen.getByRole("button", { name: "重试" }));
  expect(value.refresh).toHaveBeenCalledTimes(1);
});

it("keeps existing rows visible when refresh fails and exposes a retry", async () => {
  const value = controller({ initialError: "加载产品失败" });
  render(<GridWorkspaceView controller={value} />);

  const roster = screen.getByRole("listbox", { name: "产品列表" });
  expect(within(roster).getByText("黄金ETF网格")).toBeInTheDocument();
  expect(screen.getByRole("alert")).toHaveTextContent("加载产品失败");
  await userEvent.click(screen.getByRole("button", { name: "重试刷新" }));
  expect(value.refresh).toHaveBeenCalledTimes(1);
});

it("shows a centered live refresh status and disables duplicate refresh", async () => {
  const value = controller({ initialLoading: true, refreshing: true });
  render(<GridWorkspaceView controller={value} />);

  const roster = screen.getByRole("listbox", { name: "产品列表" });
  expect(within(roster).getByText("黄金ETF网格")).toBeInTheDocument();
  expect(screen.getByRole("status", { name: "正在刷新…" })).toBeInTheDocument();
  const refresh = screen.getByRole("button", { name: "刷新" });
  expect(refresh).toBeDisabled();
  expect(refresh).toHaveAttribute("aria-disabled", "true");
  expect(refresh).toHaveAttribute("aria-busy", "true");
  await userEvent.click(refresh);
  expect(value.refresh).not.toHaveBeenCalled();
});

it("keeps the refresh overlay visible briefly for an instant request then removes it", async () => {
  vi.useFakeTimers();
  const value = controller();
  render(<GridWorkspaceView controller={value} />);

  fireEvent.click(screen.getByRole("button", { name: "刷新" }));
  await act(async () => {
    await Promise.resolve();
  });

  expect(value.refresh).toHaveBeenCalledTimes(1);
  expect(screen.getByRole("status", { name: "正在刷新…" })).toBeInTheDocument();

  await act(async () => {
    await vi.runAllTimersAsync();
  });

  expect(screen.queryByRole("status", { name: "正在刷新…" })).not.toBeInTheDocument();
});

it("ignores a rapid duplicate refresh and removes feedback after a rejected request", async () => {
  vi.useFakeTimers();
  const refresh = vi.fn().mockRejectedValue(new Error("offline"));
  render(<GridWorkspaceView controller={controller({ refresh })} />);

  const button = screen.getByRole("button", { name: "刷新" });
  fireEvent.click(button);
  fireEvent.click(button);
  await act(async () => {
    await Promise.resolve();
  });

  expect(refresh).toHaveBeenCalledTimes(1);
  expect(screen.getByRole("status", { name: "正在刷新…" })).toBeInTheDocument();

  await act(async () => {
    await vi.runAllTimersAsync();
  });

  expect(screen.queryByRole("status", { name: "正在刷新…" })).not.toBeInTheDocument();
});

it("cancels its refresh feedback timer when the product view unmounts", () => {
  vi.useFakeTimers();
  const { unmount } = render(<GridWorkspaceView controller={controller()} />);
  const setTimeoutSpy = vi.spyOn(window, "setTimeout");
  const clearTimeoutSpy = vi.spyOn(window, "clearTimeout");

  fireEvent.click(screen.getByRole("button", { name: "刷新" }));
  const refreshTimerIndex = setTimeoutSpy.mock.calls.findIndex((call) => call[1] === 500);
  expect(refreshTimerIndex).toBeGreaterThanOrEqual(0);
  const refreshTimer = setTimeoutSpy.mock.results[refreshTimerIndex]?.value;

  unmount();

  expect(clearTimeoutSpy).toHaveBeenCalledWith(refreshTimer);
});

it("offers create, import and backup for an empty account but only clearing for an empty search", async () => {
  const emptyAccount = controller({ items: [] });
  const { rerender } = render(
    <GridWorkspaceView controller={emptyAccount} />,
  );
  expect(screen.getByText("还没有网格产品")).toBeInTheDocument();
  expect(screen.getAllByRole("link", { name: "新建产品" })).toHaveLength(2);
  const accountEmpty = screen.getByRole("region", { name: "账号产品空状态" });
  expect(within(accountEmpty).getByRole("link", { name: "新建产品" }).parentElement)
    .toHaveClass(styles.accountEmptyActions);
  expect(within(accountEmpty).getByRole("link", { name: "导入数据" })).toHaveAttribute(
    "href",
    "/grids/import",
  );
  await userEvent.click(within(accountEmpty).getByRole("button", { name: "数据备份" }));
  expect(screen.getByRole("dialog", { name: "数据备份" })).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "关闭数据备份" }));

  const emptySearch = controller({ items: [], query: "gold" });
  rerender(
    <GridWorkspaceView controller={emptySearch} />,
  );
  expect(screen.getByText("没有匹配的产品")).toBeInTheDocument();
  const searchEmpty = screen.getByRole("region", { name: "搜索结果空状态" });
  expect(within(searchEmpty).queryByRole("link")).not.toBeInTheDocument();
  const clear = within(searchEmpty).getByRole("button", { name: "清除搜索" });
  expect(clear.parentElement).not.toHaveClass(styles.accountEmptyActions);
  expect(within(searchEmpty).getAllByRole("button")).toEqual([clear]);
  await userEvent.click(clear);
  expect(emptySearch.clearQuery).toHaveBeenCalledTimes(1);
});

it("treats whitespace-only input as an unfiltered empty account", () => {
  render(
    <GridWorkspaceView controller={controller({ items: [], query: "   " })} />,
  );

  expect(screen.getByText("还没有网格产品")).toBeInTheDocument();
  expect(screen.queryByText("没有匹配的产品")).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "清除搜索" })).not.toBeInTheDocument();
});

it("forwards search edits and clears an active query", async () => {
  const value = controller({ query: "gold" });
  render(<GridWorkspaceView controller={value} />);

  const search = screen.getByRole("searchbox", { name: "搜索产品名称或代码" });
  await userEvent.type(search, "en");
  expect(value.setQuery).toHaveBeenCalled();

  await userEvent.click(screen.getByRole("button", { name: "清除搜索" }));
  expect(value.clearQuery).toHaveBeenCalledTimes(1);
});

it("loads near the bottom of the shared scroll viewport", () => {
  const value = controller({ nextCursor: "c2" });
  render(<GridWorkspaceView controller={value} />);
  const viewport = screen.getByRole("region", { name: "网格产品列表" });
  Object.defineProperties(viewport, {
    scrollHeight: { configurable: true, value: 1000 },
    clientHeight: { configurable: true, value: 400 },
    scrollTop: { configurable: true, value: 359 },
  });

  fireEvent.scroll(viewport);
  expect(value.loadMore).not.toHaveBeenCalled();

  Object.defineProperty(viewport, "scrollTop", { configurable: true, value: 360 });
  fireEvent.scroll(viewport);
  expect(value.loadMore).toHaveBeenCalledTimes(1);
});

it("supports keyboard load more and page retry", async () => {
  const value = controller({ nextCursor: "c2" });
  const { rerender } = render(<GridWorkspaceView controller={value} />);
  const loadMore = screen.getByRole("button", { name: "加载更多" });
  loadMore.focus();
  await userEvent.keyboard("{Enter}");
  expect(value.loadMore).toHaveBeenCalledTimes(1);

  const retryValue = controller({ nextCursor: "c2", pageError: "加载更多失败" });
  rerender(<GridWorkspaceView controller={retryValue} />);
  expect(screen.getByText("加载更多失败")).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "重试加载更多" }));
  expect(retryValue.retryPage).toHaveBeenCalledTimes(1);
});

it("keeps busy pagination focusable without dispatching another load", async () => {
  const value = controller({ nextCursor: "c2", pageLoading: true });
  render(<GridWorkspaceView controller={value} />);

  const loadMore = screen.getByRole("button", { name: "正在加载…" });
  expect(loadMore).not.toBeDisabled();
  expect(loadMore).toHaveAttribute("aria-disabled", "true");
  expect(loadMore).toHaveAttribute("aria-busy", "true");

  loadMore.focus();
  expect(loadMore).toHaveFocus();
  await userEvent.keyboard("{Enter}");
  await userEvent.click(loadMore);
  expect(value.loadMore).not.toHaveBeenCalled();
});

it("falls back to the product code when the product name is blank", () => {
  const unnamed = { ...product, productName: "", productCode: "510300" };
  render(<GridWorkspaceView controller={controller({ items: [unnamed] })} />);

  const roster = screen.getByRole("listbox", { name: "产品列表" });
  expect(within(roster).getAllByText("510300")).toHaveLength(2);
});

it("does not start a real request when only the pure view is rendered", () => {
  const fetchSpy = vi.fn();
  vi.stubGlobal("fetch", fetchSpy);

  render(<GridWorkspaceView controller={controller()} />);

  expect(fetchSpy).not.toHaveBeenCalled();
});
