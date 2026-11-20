import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { afterEach, describe, expect, it, vi } from "vitest";
import { assessWindow, fetchJson, fetchSource, historySum, isValidUsEastmoneyId, parseDaily, parseEastmoneyUsSuggest, parseMinutes, resolveInstrument, selectSources, sourceUrl, VERIFIED_US_EASTMONEY, verifiedUsEastmoney } from "./market-data";
import type { Instrument, ScanWindow, SourceResult } from "./types";

const cn: Instrument = { id: "cn", code: "600519.SH", name: "贵州茅台", market: "cn", currency: "CNY", kind: "stock", tencent: "sh600519", yahoo: null, eastmoney: "1.600519" };
const us: Instrument = { id: "us", code: "SPY.US", name: "SPY", market: "us", currency: "USD", kind: "etf", tencent: null, yahoo: "SPY", eastmoney: "107.SPY" };
const window: ScanWindow = { market: "cn", sessionDate: "2026-10-27", start: Date.parse("2026-10-27T02:40:00Z"), end: Date.parse("2026-10-27T02:50:00Z"), segmentStart: Date.parse("2026-10-27T01:30:00Z"), segmentEnd: Date.parse("2026-10-27T03:30:00Z"), runAt: 0, deadline: Infinity, kind: "intraday" };
async function fixture(name: string) { return JSON.parse(JSON.parse(await readFile(new URL(`./fixtures/${name}.json`, import.meta.url), "utf8")).body); }
const servers: ReturnType<typeof createServer>[] = [];
afterEach(async () => { vi.unstubAllGlobals(); await Promise.all(servers.map((s) => new Promise<void>((r) => { s.closeAllConnections(); s.close(() => r()); }))); servers.length = 0; });

describe("real minute samples", () => {
  it("retains 499 completed closes and requests sufficient history for 500-day rules", () => {
    const dates = Array.from({ length: 900 }, (_, i) => new Date(Date.parse("2026-10-27T12:00:00Z") - i * 86400000)).filter((d) => ![0, 6].includes(d.getUTCDay())).slice(0, 640).reverse();
    const qfqday = dates.map((d) => [d.toISOString().slice(0, 10), "100", "100", "100", "100"]);
    const basis = parseDaily("tencent", { code: 0, data: { sh600519: { qfqday } } }, cn, "2026-10-28", "2026-10-28T02:00:00Z");
    expect(basis.closes).toHaveLength(499);
    expect(historySum(basis, 500)).toBe("49900");
    expect(sourceUrl("tencent", cn, true)).toContain(",640,qfq");
    expect(sourceUrl("eastmoney", cn, true)).toContain("lmt=600");
    expect(sourceUrl("yahoo", us, true)).toContain("range=5y");
  });

  it("filters Yahoo out-of-window and unfinished points before validating their OHLC", async () => {
    const body = await fixture("yahoo-spy");
    const d = body.chart.result[0]; const q = d.indicators.quote[0];
    d.timestamp.push(Date.parse("2026-10-26T20:00:13Z") / 1000);
    q.open.push(0); q.close.push(100); q.high.push(0); q.low.push(0);
    const closing = { ...window, market: "us" as const, sessionDate: "2026-10-26", start: Date.parse("2026-10-26T19:50:00Z"), end: Date.parse("2026-10-26T20:00:00Z"), segmentStart: Date.parse("2026-10-26T13:30:00Z"), segmentEnd: Date.parse("2026-10-26T20:00:00Z") };
    const bars = parseMinutes("yahoo", body, us, { window: closing, receivedAt: closing.end + 30000 });
    expect(bars).toHaveLength(10);
    expect(assessWindow(bars, closing, closing.end + 30000).missing).toEqual([]);
    const lastIndex = d.timestamp.indexOf(closing.end / 1000 - 60);
    q.high[lastIndex] = 0;
    expect(() => parseMinutes("yahoo", body, us, { window: closing, receivedAt: closing.end + 30000 })).toThrow(/OHLC|价格/);
    const incomplete = parseMinutes("yahoo", body, us, { window: closing, receivedAt: closing.end - 30000 });
    expect(assessWindow(incomplete, closing, closing.end - 30000).missing).toEqual(["2026-10-26T19:59:00.000Z"]);
  });
  it("does not turn a null target minute into a complete Yahoo window", async () => {
    const body = await fixture("yahoo-spy"); const d = body.chart.result[0];
    const closing = { ...window, market: "us" as const, sessionDate: "2026-10-26", start: Date.parse("2026-10-26T19:50:00Z"), end: Date.parse("2026-10-26T20:00:00Z"), segmentStart: Date.parse("2026-10-26T13:30:00Z"), segmentEnd: Date.parse("2026-10-26T20:00:00Z") };
    d.indicators.quote[0].open[d.timestamp.indexOf(Date.parse("2026-10-26T19:55:00Z") / 1000)] = null;
    expect(assessWindow(parseMinutes("yahoo", body, us, { window: closing, receivedAt: closing.end + 30000 }), closing, closing.end + 30000).missing).toEqual(["2026-10-26T19:55:00.000Z"]);
  });
  it("rejects stale daily tails but accepts a real holiday gap without guessing suspension", () => {
    const daily = (date: string) => ({ code: 0, data: { sh600519: { qfqday: [[date, "100", "100", "100", "100"]] } } });
    expect(() => parseDaily("tencent", daily("2026-10-20"), cn, "2026-10-27", "2026-10-27T02:00:00Z")).toThrow(/日线.*滞后|停牌/);
    expect(parseDaily("tencent", daily("2026-09-30"), cn, "2026-10-08", "2026-10-08T02:00:00Z").closes.at(-1)?.date).toBe("2026-09-30");
    expect(parseDaily("tencent", daily("2025-12-31"), cn, "2026-01-05", "2026-01-05T02:00:00Z").closes.at(-1)?.date).toBe("2025-12-31");
  });
  it("decodes Chinese metadata and aligns Tencent end labels to ten completed minutes", async () => {
    const data = await fixture("tencent-cn");
    const bars = parseMinutes("tencent", data, cn);
    const result = assessWindow(bars, window, window.end + 15000);
    expect(result.bars).toHaveLength(10);
    expect(result.bars[0].start).toBe(window.start);
    expect(result.missing).toEqual([]);
    expect(() => parseMinutes("tencent", { code: -1 }, cn)).toThrow();
  });
  it("parses SPY Eastmoney format and actual Yahoo data, retaining regular close but not the 16:00 singleton", async () => {
    const em = parseMinutes("eastmoney", { rc: 0, data: { market: 107, code: "SPY", klines: ["2026-10-27 03:51,765.1,765.2,765.3,765.0,100"] } }, us);
    const yahoo = parseMinutes("yahoo", await fixture("yahoo-spy"), us);
    expect(em[0]).toMatchObject({ start: Date.parse("2026-10-26T19:50:00Z"), high: "765.3", low: "765" });
    expect(yahoo.length).toBeGreaterThan(300);
    const closing = { ...window, market: "us" as const, sessionDate: "2026-10-26", start: Date.parse("2026-10-26T19:50:00Z"), end: Date.parse("2026-10-26T20:00:00Z"), segmentStart: Date.parse("2026-10-26T13:30:00Z"), segmentEnd: Date.parse("2026-10-26T20:00:00Z") };
    expect(assessWindow(yahoo, closing, closing.end + 30000).bars).toHaveLength(10);
    expect(assessWindow(yahoo, closing, closing.end + 30000).missing).toEqual([]);
    expect(() => parseMinutes("eastmoney", { rc: 0, data: { market: 106, code: "SPY", klines: [] } }, us)).toThrow(/匹配/);
  });
  it("rejects incomplete, conflicting and unfinished data instead of fabricating bars", async () => {
    const bars = parseMinutes("tencent", await fixture("tencent-cn"), cn);
    expect(assessWindow(bars, window, window.end - 1).missing).toContain("2026-10-27T02:49:00.000Z");
    expect(assessWindow(bars.filter((b) => b.start !== window.start), window, window.end).missing).toEqual(["2026-10-27T02:40:00.000Z"]);
    expect(() => assessWindow([...bars, { ...bars[0], close: "1" }], window, window.end)).toThrow(/冲突/);
  });
  it("uses only prior completed adjusted daily closes and rejects mismatched adjustment anchors", () => {
    const body = { chart: { result: [{ meta: { symbol: "SPY", currency: "USD", dataGranularity: "1d" }, timestamp: [1792762200, 1793021400, 1793107800], indicators: { quote: [{ close: [100, 102, 104] }], adjclose: [{ adjclose: [50, 51, 104] }] } }], error: null } };
    const basis = parseDaily("yahoo", body, us, "2026-10-27", "2026-10-27T14:00:00Z");
    expect(historySum(basis, 3)).toBe("101");
    expect(() => historySum(basis, 20)).toThrow(/不足/);
    expect(() => parseDaily("eastmoney", { rc: 0, data: { market: 107, code: "SPY", klines: ["2026-10-26,1,0,1,1"] } }, us, "2026-10-27", "2026-10-27T14:00:00Z")).toThrow();
  });
});

describe("HTTP and primary/fallback selection", () => {
  it("verifies LOF and REIT identities without accepting bonds or the wrong exchange", async () => {
    const names: Record<string, string> = { "161130": "纳指LOF", "180101": "平安广州交投REIT", "508001": "浙商沪杭甬REIT" };
    vi.stubGlobal("fetch", async (url: string) => {
      const code = url.slice(-6);
      return new Response(`v_quote="1~${names[code] ?? '债券'}~${code}~3.100";`);
    });
    expect(await resolveInstrument("cn", "161130.SZ")).toMatchObject({code: "161130.SZ", kind: "lof", tencent: "sz161130"});
    expect(await resolveInstrument("cn", "180101.SZ")).toMatchObject({kind: "reit", tencent: "sz180101"});
    expect(await resolveInstrument("cn", "508001.SH")).toMatchObject({kind: "reit", tencent: "sh508001"});
    await expect(resolveInstrument("cn", "161130.SH")).rejects.toThrow();
    await expect(resolveInstrument("cn", "110001.SH")).rejects.toThrow();
  });

  it("refreshes a valid same-session 249-close cache for a new 500-day rule", async () => {
    const dates = Array.from({ length: 1000 }, (_, i) => new Date(Date.parse("2026-10-26T12:00:00Z") - i * 86400000)).filter((d) => ![0, 6].includes(d.getUTCDay())).slice(0, 640).reverse();
    const qfqday = dates.map((d) => [d.toISOString().slice(0, 10), "100", "100", "100", "100"]);
    const cached = { provider: "tencent" as const, sessionDate: window.sessionDate, fetchedAt: "2026-10-27T02:00:00Z", adjustment: "qfq", closes: qfqday.slice(-249).map((r) => ({ date: r[0], close: r[2] })) };
    let dailyRequests = 0;
    const minutes = await fixture("tencent-cn");
    vi.stubGlobal("fetch", async (url: string) => {
      if (url.includes("fqkline")) { dailyRequests++; return Response.json({ code: 0, data: { sh600519: { qfqday } } }); }
      return Response.json(minutes);
    });
    const result = await fetchSource("tencent", cn, window, 500, cached, {});
    expect(result.error).toBeNull();
    expect(dailyRequests).toBe(1);
    expect(result.basis?.closes).toHaveLength(499);
  });

  it("invalidates stale same-session cached history and selects a fresh complete backup MA pair", async () => {
    const yahooMinutes = await fixture("yahoo-spy");
    const closing = { ...window, market: "us" as const, sessionDate: "2026-10-26", start: Date.parse("2026-10-26T19:50:00Z"), end: Date.parse("2026-10-26T20:00:00Z"), segmentStart: Date.parse("2026-10-26T13:30:00Z"), segmentEnd: Date.parse("2026-10-26T20:00:00Z") };
    let dailyRequests = 0;
    vi.stubGlobal("fetch", async (url: string) => {
      if (url.includes("interval=1m")) return Response.json(yahooMinutes);
      if (url.includes("interval=1d")) { dailyRequests++; return Response.json({ chart: { result: [{ meta: { symbol: "SPY", currency: "USD", dataGranularity: "1d" }, timestamp: [Date.parse("2026-10-20T13:30:00Z") / 1000], indicators: { quote: [{ close: [100] }], adjclose: [{ adjclose: [100] }] } }], error: null } }); }
      if (url.includes("klt=101")) return Response.json({ rc: 0, data: { market: 107, code: "SPY", klines: ["2026-10-23,100,100,101,99,100"] } });
      return Response.json({ rc: 0, data: { market: 107, code: "SPY", klines: Array.from({ length: 10 }, (_, n) => `2026-10-27 ${n === 9 ? "04:00" : `03:${51 + n}`},100,100,101,99,100`) } });
    });
    const cached = { provider: "yahoo" as const, sessionDate: closing.sessionDate, closes: [{ date: "2026-10-20", close: "100" }], fetchedAt: "2026-10-26T13:00:00Z", adjustment: "Yahoo adjusted close" };
    const primary = await fetchSource("yahoo", us, closing, 2, cached, {});
    const selected = await selectSources(primary, true, () => fetchSource("eastmoney", us, closing, 2, null, {}));
    expect(dailyRequests).toBe(1);
    expect(primary.error).toBeNull(); expect(primary.basis).toBeNull();
    expect(selected.price?.provider).toBe("yahoo"); expect(selected.ma?.provider).toBe("eastmoney");
    expect(selected.ma?.basis?.closes.at(-1)?.date).toBe("2026-10-23");
  });
  it("bounds timeout, rejects HTTP and invalid JSON errors using an actual local server", async () => {
    const server = createServer((req, res) => { if (req.url === "/slow") return; if (req.url === "/error") res.statusCode = 503; res.end(req.url === "/json" ? '{"ok":true}' : "bad"); });
    servers.push(server);
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const address = server.address(); if (!address || typeof address === "string") throw new Error("server");
    const url = `http://127.0.0.1:${address.port}`;
    expect(await fetchJson(`${url}/json`, { timeoutMs: 100 })).toEqual({ ok: true });
    await expect(fetchJson(`${url}/slow`, { timeoutMs: 30 })).rejects.toThrow();
    await expect(fetchJson(`${url}/error`)).rejects.toThrow(/503/);
    await expect(fetchJson(`${url}/invalid`)).rejects.toThrow(/JSON/);
  });
  it("keeps price rules on valid primary while MA rules use complete backup pair", async () => {
    const bars = assessWindow(parseMinutes("tencent", await fixture("tencent-cn"), cn), window, window.end).bars;
    const source: SourceResult = { provider: "tencent", bars, basis: null, fetchedAt: "2026-10-27T02:50:15Z", durationMs: 1, error: null };
    const backup: SourceResult = { ...source, provider: "eastmoney", basis: { provider: "eastmoney", sessionDate: "2026-10-27", closes: [{ date: "2026-10-26", close: "100" }], adjustment: "qfq", fetchedAt: source.fetchedAt } };
    const result = await selectSources(source, true, async () => backup);
    expect(result.price?.provider).toBe("tencent");
    expect(result.ma?.provider).toBe("eastmoney");
    expect((await selectSources({ ...source, error: "timeout", bars: [] }, false, async () => backup)).price?.provider).toBe("eastmoney");
  });
});

it("retains the exact missing minute in fetch results and its error", async () => {
  const body = await fixture("yahoo-spy"); const d = body.chart.result[0];
  const closing = { ...window, market: "us" as const, sessionDate: "2026-10-26", start: Date.parse("2026-10-26T19:50:00Z"), end: Date.parse("2026-10-26T20:00:00Z"), segmentStart: Date.parse("2026-10-26T13:30:00Z"), segmentEnd: Date.parse("2026-10-26T20:00:00Z") };
  d.indicators.quote[0].open[d.timestamp.indexOf(Date.parse("2026-10-26T19:59:00Z") / 1000)] = null;
  vi.stubGlobal("fetch", async () => Response.json(body));
  const result = await fetchSource("yahoo", us, closing, 0, null, {});
  expect(result).toMatchObject({ missingMinutes: ["2026-10-26T19:59:00.000Z"] });
  expect(result.error).toContain("2026-10-26T19:59:00.000Z");
});

describe("US eastmoney backup mapping and parsing", () => {
  const yahooChart = (symbol: string, instrumentType: "EQUITY" | "ETF" = "ETF") => ({
    chart: {
      result: [{ meta: { symbol, currency: "USD", dataGranularity: "1d", instrumentType, exchangeTimezoneName: "America/New_York", longName: symbol } }],
      error: null,
    },
  });

  it("resolves verified US symbols deterministically without relying on Eastmoney suggest", async () => {
    expect(VERIFIED_US_EASTMONEY).toEqual({ AAPL: "105.AAPL", QQQ: "105.QQQ", SPY: "107.SPY", SCHD: "107.SCHD" });
    expect(verifiedUsEastmoney("qqq")).toBe("105.QQQ");
    expect(verifiedUsEastmoney("SCHD")).toBe("107.SCHD");
    expect(verifiedUsEastmoney("MSFT")).toBeNull();

    const fetchMock = vi.fn(async (url: string) => {
      if (url.includes("query1.finance.yahoo.com")) {
        const sym = decodeURIComponent(url.split("/chart/")[1].split("?")[0]);
        return Response.json(yahooChart(sym, sym === "AAPL" ? "EQUITY" : "ETF"));
      }
      return new Response('jQuery123({"result":{"passportWeb":{}}})');
    });
    vi.stubGlobal("fetch", fetchMock);

    expect(await resolveInstrument("us", "QQQ")).toMatchObject({ code: "QQQ.US", eastmoney: "105.QQQ" });
    expect(await resolveInstrument("us", "qqq.us")).toMatchObject({ code: "QQQ.US", eastmoney: "105.QQQ" });
    expect(await resolveInstrument("us", "SCHD")).toMatchObject({ code: "SCHD.US", eastmoney: "107.SCHD" });
    expect(await resolveInstrument("us", "schd.us")).toMatchObject({ code: "SCHD.US", eastmoney: "107.SCHD" });
    expect(await resolveInstrument("us", "AAPL")).toMatchObject({ code: "AAPL.US", eastmoney: "105.AAPL" });
    expect(await resolveInstrument("us", "SPY")).toMatchObject({ code: "SPY.US", eastmoney: "107.SPY" });
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes("eastmoney.com"))).toBe(false);
  });

  it("rejects JSONP, unexpected structures, transient errors, and wrong or ambiguous US suggest ids without guessing", async () => {
    expect(isValidUsEastmoneyId("105.MSFT", "MSFT")).toBe(true);
    expect(isValidUsEastmoneyId("105.AAPL", "MSFT")).toBe(false);
    expect(isValidUsEastmoneyId("108.MSFT", "MSFT")).toBe(false);
    expect(isValidUsEastmoneyId("1.MSFT", "MSFT")).toBe(false);

    expect(parseEastmoneyUsSuggest({ result: { passportWeb: {} } }, "MSFT")).toBeNull();
    expect(parseEastmoneyUsSuggest({ QuotationCodeTable: { Data: [{ Code: "MSFT", QuoteID: "105.AAPL" }] } }, "MSFT")).toBeNull();
    expect(parseEastmoneyUsSuggest({ QuotationCodeTable: { Data: [{ Code: "MSFT", QuoteID: "108.MSFT" }] } }, "MSFT")).toBeNull();
    expect(parseEastmoneyUsSuggest({ QuotationCodeTable: { Data: [{ Code: "MSFT", QuoteID: "105.MSFT" }, { Code: "MSFT", QuoteID: "106.MSFT" }] } }, "MSFT")).toBeNull();
    expect(parseEastmoneyUsSuggest({ QuotationCodeTable: { Data: [{ Code: "MSFT", QuoteID: "105.MSFT" }] } }, "MSFT")).toBe("105.MSFT");

    const responses: Array<() => Response> = [
      () => new Response('jQuery123({"result":{"passportWeb":{}}})'),
      () => Response.json({ result: { passportWeb: {} } }),
      () => { throw new Error("network reset"); },
      () => Response.json({ QuotationCodeTable: { Data: [{ Code: "MSFT", QuoteID: "105.AAPL" }] } }),
      () => Response.json({ QuotationCodeTable: { Data: [{ Code: "MSFT", QuoteID: "105.MSFT" }] } }),
    ];
    let idx = 0;
    vi.stubGlobal("fetch", async (url: string) => {
      if (url.includes("query1.finance.yahoo.com")) return Response.json(yahooChart("MSFT", "EQUITY"));
      return responses[idx++]();
    });

    for (let i = 0; i < 4; i++) {
      expect(await resolveInstrument("us", "MSFT")).toMatchObject({ code: "MSFT.US", yahoo: "MSFT", eastmoney: null });
    }
    expect(await resolveInstrument("us", "MSFT")).toMatchObject({ code: "MSFT.US", yahoo: "MSFT", eastmoney: "105.MSFT" });
  });

  it("parses 105.QQQ 10-minute bars and 107.SCHD 10-minute + 499-day adjusted daily closes for MA250 while rejecting mismatched market", () => {
    const qqq: Instrument = { id: "qqq", code: "QQQ.US", name: "Invesco QQQ Trust", market: "us", currency: "USD", kind: "etf", tencent: null, yahoo: "QQQ", eastmoney: "105.QQQ" };
    const schd: Instrument = { id: "schd", code: "SCHD.US", name: "Schwab US Dividend Equity ETF", market: "us", currency: "USD", kind: "etf", tencent: null, yahoo: "SCHD", eastmoney: "107.SCHD" };

    // Beijing time 2026-11-20 04:51..05:00 = UTC 2026-11-19 20:50..21:00 (US EST closing 15:50..16:00 on 2026-11-19)
    const closingWin: ScanWindow = {
      market: "us", sessionDate: "2026-11-19",
      segmentStart: Date.parse("2026-11-19T14:30:00Z"), segmentEnd: Date.parse("2026-11-19T21:00:00Z"),
      start: Date.parse("2026-11-19T20:50:00Z"), end: Date.parse("2026-11-19T21:00:00Z"),
      runAt: Date.parse("2026-11-19T21:00:30Z"), deadline: Date.parse("2026-11-19T21:10:00Z"), kind: "closing",
    };
    const klines = Array.from({ length: 10 }, (_, n) => {
      const min = n === 9 ? "05:00" : `04:${51 + n}`;
      return `2026-11-20 ${min},659.10,658.90,659.50,658.51,1000`;
    });
    const qqqBars = parseMinutes("eastmoney", { rc: 0, data: { market: 105, code: "QQQ", klines } }, qqq, { window: closingWin, receivedAt: closingWin.end + 30000 });
    expect(assessWindow(qqqBars, closingWin, closingWin.end + 30000).bars).toHaveLength(10);
    expect(() => parseMinutes("eastmoney", { rc: 0, data: { market: 105, code: "SCHD", klines } }, schd)).toThrow(/匹配/);

    const dates = Array.from({ length: 800 }, (_, i) => new Date(Date.parse("2026-11-18T12:00:00Z") - i * 86400000))
      .filter((d) => ![0, 6].includes(d.getUTCDay())).slice(0, 499).reverse();
    const dailyKlines = dates.map((d) => `${d.toISOString().slice(0, 10)},31.50,31.4051,31.60,31.30,100`);
    const basis = parseDaily("eastmoney", { rc: 0, data: { market: 107, code: "SCHD", klines: dailyKlines } }, schd, "2026-11-19", "2026-11-19T21:00:30Z");
    expect(basis.closes).toHaveLength(499);
    expect(Number(historySum(basis, 250))).toBeCloseTo(249 * 31.4051, 4);
  });

  it("uses explicit period1/period2 for Yahoo closing windows and excludes after-hours bars even past 60s", async () => {
    const schd: Instrument = { id: "schd", code: "SCHD.US", name: "SCHD", market: "us", currency: "USD", kind: "etf", tencent: null, yahoo: "SCHD", eastmoney: "107.SCHD" };
    const closingEst: ScanWindow = {
      market: "us", sessionDate: "2026-11-20",
      segmentStart: Date.parse("2026-11-20T14:30:00Z"), segmentEnd: Date.parse("2026-11-20T21:00:00Z"),
      start: Date.parse("2026-11-20T20:50:00Z"), end: Date.parse("2026-11-20T21:00:00Z"),
      runAt: Date.parse("2026-11-20T21:00:30Z"), deadline: Date.parse("2026-11-20T21:10:00Z"), kind: "closing",
    };
    const intradayEst: ScanWindow = {
      ...closingEst,
      start: Date.parse("2026-11-20T15:00:00Z"), end: Date.parse("2026-11-20T15:10:00Z"),
      runAt: Date.parse("2026-11-20T15:10:15Z"), deadline: Date.parse("2026-11-20T15:12:15Z"), kind: "intraday",
    };

    const closingUrl = sourceUrl("yahoo", schd, false, closingEst);
    expect(closingUrl).toBe(`https://query1.finance.yahoo.com/v8/finance/chart/SCHD?interval=1m&period1=${closingEst.start / 1000}&period2=${closingEst.end / 1000 + 60}&includePrePost=false`);
    expect(sourceUrl("yahoo", schd, false, intradayEst)).toBe("https://query1.finance.yahoo.com/v8/finance/chart/SCHD?interval=1m&range=1d&includePrePost=false");
    expect(sourceUrl("yahoo", schd, false)).toBe("https://query1.finance.yahoo.com/v8/finance/chart/SCHD?interval=1m&range=1d&includePrePost=false");

    // Late retry at +2m45s (21:02:45Z) with after-hours extreme price bars at 21:00Z & 21:01Z
    const closingEarly: ScanWindow = {
      market: "us", sessionDate: "2026-11-27",
      segmentStart: Date.parse("2026-11-27T14:30:00Z"), segmentEnd: Date.parse("2026-11-27T18:00:00Z"),
      start: Date.parse("2026-11-27T17:50:00Z"), end: Date.parse("2026-11-27T18:00:00Z"),
      runAt: Date.parse("2026-11-27T18:00:30Z"), deadline: Date.parse("2026-11-27T18:10:00Z"), kind: "closing",
    };
    const buildBody = (win: ScanWindow) => {
      const timestamps = Array.from({ length: 12 }, (_, i) => win.start / 1000 + i * 60);
      const closes = timestamps.map((_, i) => (i >= 10 ? 1.0 : 34.5));
      const lows = timestamps.map((_, i) => (i >= 10 ? 0.5 : 34.1836));
      const highs = timestamps.map((_, i) => (i >= 10 ? 999 : 34.6));
      return {
        chart: {
          result: [{
            meta: { symbol: "SCHD", currency: "USD", dataGranularity: "1m" },
            timestamp: timestamps,
            indicators: { quote: [{ open: closes, close: closes, high: highs, low: lows }] },
          }],
          error: null,
        },
      };
    };

    const requestedUrls: string[] = [];
    vi.stubGlobal("fetch", async (url: string) => {
      requestedUrls.push(url);
      const isEarly = url.includes(`period1=${closingEarly.start / 1000}`);
      return Response.json(buildBody(isEarly ? closingEarly : closingEst));
    });

    const resEst = await fetchSource("yahoo", schd, closingEst, 0, null, { clock: () => Date.parse("2026-11-20T21:02:45Z") });
    expect(requestedUrls[0]).toBe(closingUrl);
    expect(resEst.error).toBeNull();
    expect(resEst.bars).toHaveLength(10);
    expect(resEst.bars.at(-1)?.end).toBe(closingEst.end);
    expect(resEst.bars.every((b) => Number(b.low) >= 34 && Number(b.high) <= 35)).toBe(true);

    const resEarly = await fetchSource("yahoo", schd, closingEarly, 0, null, { clock: () => Date.parse("2026-11-27T18:02:45Z") });
    expect(requestedUrls[1]).toContain(`period1=${closingEarly.start / 1000}&period2=${closingEarly.end / 1000 + 60}`);
    expect(resEarly.error).toBeNull();
    expect(resEarly.bars).toHaveLength(10);
    expect(resEarly.bars.at(-1)?.end).toBe(closingEarly.end);
    expect(resEarly.fetchedAt).toBe("2026-11-27T18:02:45.000Z");
  });
});
