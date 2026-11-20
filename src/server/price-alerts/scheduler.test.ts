import { describe, expect, it, vi } from "vitest";
import { US_CLOSING_GRACE_MS } from "./calendar";
import { AlertRepository } from "./repository";
import { AlertScheduler, backfillWindows, canFetchWindow, hasContinuityGap, mapLimited, nextClosingRetryAt, nextDelivery } from "./scheduler";
import type { Instrument, Provider, ScanWindow, SourceResult } from "./types";
const window: ScanWindow = { market: "cn", sessionDate: "2026-10-27", segmentStart: 0, segmentEnd: 7200000, start: 3000000, end: 3600000, runAt: 3615000, deadline: 3735000, kind: "intraday" };
describe("bounded scan recovery and delivery", () => {
  it("does not settle a failed task until every already-started worker has drained", async () => {
    let release!: () => void; let siblingStarted!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const started = new Promise<void>((r) => { siblingStarted = r; });
    let settled = false; let siblingDone = false;
    const task = mapLimited([0, 1, 2], 2, async (index) => {
      if (index === 0) { await started; throw new Error("database failure"); }
      if (index === 1) { siblingStarted(); await gate; siblingDone = true; }
      if (index === 2) throw new Error("must not start after failure");
    }).then(() => { settled = true; }, () => { settled = true; });
    await started; await new Promise((r) => setTimeout(r, 20));
    const beforeDrain = settled;
    release(); await task;
    expect(beforeDrain).toBe(false); expect(siblingDone).toBe(true);
  });
  it("backfills at most thirty minutes in current segment and flags a discarded gap", () => {
    const result = backfillWindows(window, 600000);
    expect(result.windows.map((w) => w.start)).toEqual([1800000, 2400000, 3000000]);
    expect(result.degraded).toBe(true);
    expect(backfillWindows(window, 3000000).windows.map((w) => w.start)).toEqual([3000000]);
  });
  it("distinguishes missed lunch and overnight tails from normal market closures", () => {
    expect(hasContinuityGap("cn", Date.parse("2026-10-27T03:20:00Z"), Date.parse("2026-10-27T05:00:00Z"))).toBe(true);
    expect(hasContinuityGap("cn", Date.parse("2026-10-27T03:30:00Z"), Date.parse("2026-10-27T05:00:00Z"))).toBe(false);
    expect(hasContinuityGap("cn", Date.parse("2026-10-27T06:50:00Z"), Date.parse("2026-10-28T01:30:00Z"))).toBe(true);
    expect(hasContinuityGap("cn", Date.parse("2026-10-27T07:00:00Z"), Date.parse("2026-10-28T01:30:00Z"))).toBe(false);
    expect(hasContinuityGap("cn", Date.parse("2026-09-30T07:00:00Z"), Date.parse("2026-10-08T01:30:00Z"))).toBe(false);
  });
  it("does not fetch outside session or beyond final cleanup deadline", () => {
    expect(canFetchWindow(window, 3615000)).toBe(true);
    expect(canFetchWindow(window, 7200001)).toBe(false);
    const cnClosing = { ...window, kind: "closing" as const, deadline: 7260000 };
    expect(canFetchWindow(cnClosing, 7230000)).toBe(true);
    expect(canFetchWindow(cnClosing, 7260000)).toBe(false);
    const usClosing = { ...window, market: "us" as const, kind: "closing" as const, deadline: 7200000 + US_CLOSING_GRACE_MS };
    expect(canFetchWindow(usClosing, 7260000)).toBe(true);
    expect(canFetchWindow(usClosing, 7200000 + US_CLOSING_GRACE_MS)).toBe(false);
  });
  it("schedules finite retries, respects Retry-After, and expires instead of stale sending", () => {
    expect(nextDelivery({ attempts: 1, createdAt: 1000, expiresAt: 301000 }, 2000, { accepted: false, permanent: false, error: "timeout" })).toEqual({ status: "pending", nextAttemptAt: 31000 });
    expect(nextDelivery({ attempts: 2, createdAt: 1000, expiresAt: 301000 }, 40000, { accepted: false, permanent: false, error: "rate", retryAfterSeconds: 150 })).toEqual({ status: "pending", nextAttemptAt: 190000 });
    expect(nextDelivery({ attempts: 3, createdAt: 1000, expiresAt: 301000 }, 200000, { accepted: false, permanent: false, error: "timeout" }).status).toBe("failed");
    expect(nextDelivery({ attempts: 1, createdAt: 1000, expiresAt: 301000 }, 2000, { accepted: false, permanent: false, error: "rate", retryAfterSeconds: 600 }).status).toBe("expired");
  });
});


describe("retrying incomplete closing windows", () => {
  function setup() {
    let now = Date.parse("2026-10-28T20:00:30Z");
    const end = Date.parse("2026-10-28T20:00:00Z");
    const scans = new Map<string, Record<string, unknown>>();
    const instrument: Instrument = { id: "schd", code: "SCHD.US", name: "SCHD", market: "us", currency: "USD", kind: "etf", yahoo: "SCHD", tencent: null, eastmoney: null };
    const rules = ["done", "retry"].map((id) => ({ id, instrument, condition: { kind: "ma_touch", direction: "down", days: 2 }, activeFrom: new Date(end - 600000), cursor: id === "done" ? new Date(end) : null }));
    const basis = { provider: "yahoo" as const, sessionDate: "2026-10-28", fetchedAt: new Date(now).toISOString(), adjustment: "adjusted", closes: [{ date: "2026-10-27", close: "35" }] };
    const source = vi.fn(async (provider: Provider, _product: unknown, window: ScanWindow): Promise<SourceResult> => ({ provider, bars: Array.from({ length: 10 }, (_, n) => ({ start: window.start + n * 60000, end: window.start + (n + 1) * 60000, open: "35", close: "35", high: "35", low: "35" })), basis, fetchedAt: new Date(now).toISOString(), durationMs: 1, error: null as string | null, missingMinutes: [] as string[] }));
    const commit = vi.fn(async (rule: typeof rules[number], _source: unknown, window: ScanWindow) => { rule.cursor = new Date(window.end); return 0; });
    const failures: string[] = [];
    const repository = {
      clock: () => now, activeOwners: async () => ["owner"], activeRules: async () => rules,
      basis: async () => basis, saveSource: async () => {},
      recordFailure: async (_rule: unknown, error: string) => { failures.push(error); }, commitWindow: commit,
      scope: async () => [],
      prisma: { marketScan: {
        findUnique: async ({ where }: { where: { id: string } }) => where.id === "runtime" ? { report: { cleanedDate: "2026-10-28" } } : scans.get(where.id) ?? null,
        upsert: async ({ where, create, update }: { where: { id: string }; create: Record<string, unknown>; update: Record<string, unknown> }) => { scans.set(where.id, { ...(scans.get(where.id) ?? create), ...update }); },
        update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => { scans.set(where.id, { ...scans.get(where.id), ...data }); },
      } },
    };
    const scheduler = new AlertScheduler(repository as unknown as import("./repository").AlertRepository, { baseUrl: "https://test.invalid", encryptionKey: "ab".repeat(32), beforeRequest: async () => {}, source });
    return { scheduler, source, commit, failures, scans, rules, end, basis, setNow: (value: number) => { now = value; } };
  }
  it("retries a partial window at :45, skips finished rules, and stops after success", async () => {
    const f = setup();
    f.source.mockResolvedValueOnce({ provider: "yahoo", bars: [], basis: f.basis, fetchedAt: "2026-10-28T20:00:30Z", durationMs: 1, error: "分钟覆盖不完整，缺少 1 分钟", missingMinutes: ["2026-10-28T19:59:00.000Z"] });
    await f.scheduler.tick();
    expect(f.failures[0]).toContain("分钟覆盖不完整");
    const report = f.scans.get(`us:2026-10-28:${f.end}`)?.report as { instruments: { primary: { missingMinutes: string[] } }[] };
    expect(report.instruments[0].primary.missingMinutes).toEqual(["2026-10-28T19:59:00.000Z"]);
    f.setNow(f.end + 45000); await f.scheduler.tick();
    expect(f.source).toHaveBeenCalledTimes(2);
    expect(f.commit).toHaveBeenCalledTimes(1);
    expect(f.commit.mock.calls[0][0].id).toBe("retry");
    await f.scheduler.tick();
    expect(f.source).toHaveBeenCalledTimes(2);
  });
  it("does not retry partial windows after the closing deadline", async () => {
    const f = setup();
    f.source.mockResolvedValueOnce({ provider: "yahoo", bars: [], basis: f.basis, fetchedAt: "2026-10-28T20:00:30Z", durationMs: 1, error: "行情返回 HTTP 429", missingMinutes: [] });
    await f.scheduler.tick();
    f.setNow(f.end + US_CLOSING_GRACE_MS); await f.scheduler.tick();
    expect(f.source).toHaveBeenCalledTimes(1);
  });
  it("reports the daily failure instead of claiming minute coverage is missing", async () => {
    const f = setup();
    f.source.mockResolvedValueOnce({ provider: "yahoo", bars: [], basis: null, fetchedAt: "2026-10-28T20:00:30Z", durationMs: 1, error: null, dailyError: "均线日线滞后，停牌或数据延迟无法确认", missingMinutes: [] });
    await f.scheduler.tick();
    expect(f.failures[0]).toContain("均线日线滞后");
    const report = f.scans.get(`us:2026-10-28:${f.end}`)?.report as { instruments: { primary: { dailyError: string } }[] };
    expect(report.instruments[0].primary.dailyError).toContain("均线日线滞后");
  });
  it("keeps known missing minutes when fallback exhausts the closing deadline", async () => {
    const f = setup();
    f.rules[0].instrument.eastmoney = "107.SCHD";
    f.source.mockResolvedValueOnce({ provider: "yahoo", bars: [], basis: f.basis, fetchedAt: "2026-10-28T20:00:30Z", durationMs: 1, error: "分钟覆盖不完整，缺少 1 分钟", missingMinutes: ["2026-10-28T19:59:00.000Z"] });
    f.source.mockImplementationOnce(async () => {
      f.setNow(f.end + US_CLOSING_GRACE_MS);
      return { provider: "eastmoney", bars: [], basis: null, fetchedAt: "2026-10-28T20:10:00Z", durationMs: 30000, error: "行情请求失败或超时" };
    });
    await f.scheduler.tick();
    expect(f.commit).not.toHaveBeenCalled();
    expect(f.failures[0]).toContain("分钟覆盖不完整");
    const report = f.scans.get(`us:2026-10-28:${f.end}`)?.report as { instruments: { primary: { missingMinutes: string[] } }[] };
    expect(report.instruments[0].primary.missingMinutes).toEqual(["2026-10-28T19:59:00.000Z"]);
  });

  it("recovers missing last 1m with 107.SCHD MA250 backup and missing 10m with 105.QQQ backup", async () => {
    // 2026-11-20 EST close is 21:00:00Z (Beijing 2026-11-21 05:00)
    const now = Date.parse("2026-11-20T21:00:30Z");
    const end = Date.parse("2026-11-20T21:00:00Z");
    const start = end - 600_000;
    const schd: Instrument = { id: "schd", code: "SCHD.US", name: "SCHD", market: "us", currency: "USD", kind: "etf", yahoo: "SCHD", tencent: null, eastmoney: "107.SCHD" };
    const qqq: Instrument = { id: "qqq", code: "QQQ.US", name: "QQQ", market: "us", currency: "USD", kind: "etf", yahoo: "QQQ", tencent: null, eastmoney: "105.QQQ" };
    const rules = [
      { id: "schd-ma250", ownerId: "owner", instrumentId: "schd", instrument: schd, condition: { kind: "ma_touch", direction: "down", days: 250 }, activeFrom: new Date(start), cursor: null as Date | null, armed: true, version: 1, continuityDegraded: false },
      { id: "qqq-price", ownerId: "owner", instrumentId: "qqq", instrument: qqq, condition: { kind: "price", direction: "down", targetPrice: "634.60" }, activeFrom: new Date(start), cursor: null as Date | null, armed: true, version: 1, continuityDegraded: false },
    ];
    const schdCloses = Array.from({ length: 800 }, (_, i) => new Date(Date.parse("2026-11-19T12:00:00Z") - i * 86400000))
      .filter((d) => ![0, 6].includes(d.getUTCDay())).slice(0, 499).reverse().map((d) => ({ date: d.toISOString().slice(0, 10), close: "31.4051" }));
    const emBasis = { provider: "eastmoney" as const, sessionDate: "2026-11-20", fetchedAt: new Date(now).toISOString(), adjustment: "前复权 qfq", closes: schdCloses };
    const scans = new Map<string, Record<string, unknown>>();
    const source = vi.fn(async (provider: Provider, product: Instrument, win: ScanWindow): Promise<SourceResult> => {
      if (provider === "yahoo" && product.code === "SCHD.US") {
        return { provider, bars: [], basis: null, fetchedAt: new Date(now).toISOString(), durationMs: 1, error: "分钟覆盖不完整，缺少 1 分钟", missingMinutes: ["2026-11-20T20:59:00.000Z"] };
      }
      if (provider === "yahoo" && product.code === "QQQ.US") {
        return { provider, bars: [], basis: null, fetchedAt: new Date(now).toISOString(), durationMs: 1, error: "分钟覆盖不完整，缺少 10 分钟", missingMinutes: Array.from({ length: 10 }, (_, i) => new Date(win.start + i * 60000).toISOString()) };
      }
      if (product.code === "SCHD.US") {
        return { provider: "eastmoney", bars: Array.from({ length: 10 }, (_, n) => ({ start: win.start + n * 60000, end: win.start + (n + 1) * 60000, open: "34.40", close: "34.50", high: "34.60", low: n === 5 ? "34.1836" : "34.25" })), basis: emBasis, fetchedAt: new Date(now).toISOString(), durationMs: 1, error: null, missingMinutes: [] };
      }
      return { provider: "eastmoney", bars: Array.from({ length: 10 }, (_, n) => ({ start: win.start + n * 60000, end: win.start + (n + 1) * 60000, open: "659.0", close: "659.1", high: "659.5", low: "658.51" })), basis: null, fetchedAt: new Date(now).toISOString(), durationMs: 1, error: null, missingMinutes: [] };
    });
    const committed: Array<{ id: string; provider: Provider }> = [];
    const commitWindow = vi.fn(async (rule: typeof rules[number], s: SourceResult, win: ScanWindow) => {
      committed.push({ id: rule.id, provider: s.provider });
      rule.cursor = new Date(win.end);
      return 0;
    });
    const repository = {
      clock: () => now, activeOwners: async () => [{ id: "owner" }], activeRules: async () => rules,
      basis: async () => null, saveSource: async () => {},
      recordFailure: vi.fn(), commitWindow, scope: async () => [],
      prisma: { marketScan: {
        findUnique: async ({ where }: { where: { id: string } }) => where.id === "runtime" ? { report: { cleanedDate: "2026-11-20" } } : scans.get(where.id) ?? null,
        upsert: async ({ where, create, update }: { where: { id: string }; create: Record<string, unknown>; update: Record<string, unknown> }) => { scans.set(where.id, { ...(scans.get(where.id) ?? create), ...update }); },
        update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => { scans.set(where.id, { ...scans.get(where.id), ...data }); },
      } },
    };
    const scheduler = new AlertScheduler(repository as unknown as AlertRepository, { baseUrl: "https://test.invalid", encryptionKey: "ab".repeat(32), beforeRequest: async () => {}, source });
    await scheduler.tick();
    expect(committed).toEqual([
      { id: "schd-ma250", provider: "eastmoney" },
      { id: "qqq-price", provider: "eastmoney" },
    ]);
    expect(scans.get(`us:2026-11-20:${end}`)?.status).toBe("complete");
  });

  it("retries US closing without backup at +45s then every 60s until success or 10m grace exhaustion", async () => {
    let now = Date.parse("2026-11-20T21:00:30Z");
    const end = Date.parse("2026-11-20T21:00:00Z");
    const start = end - 600_000;
    const scans = new Map<string, Record<string, unknown>>();
    const vti: Instrument = { id: "vti", code: "VTI.US", name: "VTI", market: "us", currency: "USD", kind: "etf", yahoo: "VTI", tencent: null, eastmoney: null };
    const rule = { id: "vti-rule", ownerId: "owner", instrumentId: "vti", instrument: vti, condition: { kind: "price", direction: "down", targetPrice: "250" }, activeFrom: new Date(start), cursor: null as Date | null };
    let calls = 0;
    const source = vi.fn(async (provider: Provider, _p: Instrument, win: ScanWindow): Promise<SourceResult> => {
      calls++;
      if (calls <= 2) {
        return { provider, bars: [], basis: null, fetchedAt: new Date(now).toISOString(), durationMs: 1, error: "分钟覆盖不完整，缺少 1 分钟", missingMinutes: ["2026-11-20T20:59:00.000Z"] };
      }
      return { provider, bars: Array.from({ length: 10 }, (_, n) => ({ start: win.start + n * 60000, end: win.start + (n + 1) * 60000, open: "251", close: "251", high: "252", low: "250.5" })), basis: null, fetchedAt: new Date(now).toISOString(), durationMs: 1, error: null, missingMinutes: [] };
    });
    const commitWindow = vi.fn(async (r: typeof rule, _s: SourceResult, win: ScanWindow) => { r.cursor = new Date(win.end); return 0; });
    const repository = {
      clock: () => now, activeOwners: async () => [{ id: "owner" }], activeRules: async () => [rule],
      basis: async () => null, saveSource: async () => {},
      recordFailure: vi.fn(), commitWindow, scope: async () => [],
      prisma: { marketScan: {
        findUnique: async ({ where }: { where: { id: string } }) => where.id === "runtime" ? { report: { cleanedDate: "2026-11-20" } } : scans.get(where.id) ?? null,
        upsert: async ({ where, create, update }: { where: { id: string }; create: Record<string, unknown>; update: Record<string, unknown> }) => { scans.set(where.id, { ...(scans.get(where.id) ?? create), ...update }); },
        update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => { scans.set(where.id, { ...scans.get(where.id), ...data }); },
      } },
    };
    const scheduler = new AlertScheduler(repository as unknown as AlertRepository, { baseUrl: "https://test.invalid", encryptionKey: "ab".repeat(32), beforeRequest: async () => {}, source });

    const closingWin: ScanWindow = { market: "us", sessionDate: "2026-11-20", segmentStart: Date.parse("2026-11-20T14:30:00Z"), segmentEnd: end, start, end, runAt: end + 30000, deadline: end + US_CLOSING_GRACE_MS, kind: "closing" };
    expect(nextClosingRetryAt(closingWin, Date.parse("2026-11-20T21:00:30Z"))).toBe(Date.parse("2026-11-20T21:00:45Z"));
    expect(nextClosingRetryAt(closingWin, Date.parse("2026-11-20T21:00:45Z"))).toBe(Date.parse("2026-11-20T21:01:45Z"));
    expect(nextClosingRetryAt({ ...closingWin, market: "cn" }, Date.parse("2026-11-20T21:00:30Z"))).toBeNull();

    // Attempt 1 at +30s -> fails
    await scheduler.tick();
    expect(calls).toBe(1);
    expect(scans.get(`us:2026-11-20:${end}`)?.status).toBe("partial");

    // Attempt 2 at +45s -> fails, enters 60s cooldown until +105s (21:01:45Z)
    now = end + 45_000;
    await scheduler.tick();
    expect(calls).toBe(2);

    // Cooldown ticks at +60s, +75s, +90s must NOT hit upstream
    for (const offset of [60_000, 75_000, 90_000]) {
      now = end + offset;
      await scheduler.tick();
      expect(calls).toBe(2);
    }

    // Attempt 3 at +105s (21:01:45Z) -> succeeds!
    now = end + 105_000;
    await scheduler.tick();
    expect(calls).toBe(3);
    expect(commitWindow).toHaveBeenCalledTimes(1);
    expect(scans.get(`us:2026-11-20:${end}`)?.status).toBe("complete");

    // Subsequent tick must not re-fetch
    now = end + 165_000;
    await scheduler.tick();
    expect(calls).toBe(3);

    // Also verify grace exhaustion after 10m stops retries completely
    let exhaustCalls = 0;
    const scans2 = new Map<string, Record<string, unknown>>();
    const rule2 = { ...rule, cursor: null };
    const repo2 = {
      ...repository,
      activeRules: async () => [rule2],
      prisma: { marketScan: {
        findUnique: async ({ where }: { where: { id: string } }) => where.id === "runtime" ? { report: { cleanedDate: "2026-11-20" } } : scans2.get(where.id) ?? null,
        upsert: async ({ where, create, update }: { where: { id: string }; create: Record<string, unknown>; update: Record<string, unknown> }) => { scans2.set(where.id, { ...(scans2.get(where.id) ?? create), ...update }); },
        update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => { scans2.set(where.id, { ...scans2.get(where.id), ...data }); },
      } },
    };
    const failingSource = vi.fn(async (provider: Provider): Promise<SourceResult> => {
      exhaustCalls++;
      return { provider, bars: [], basis: null, fetchedAt: new Date(now).toISOString(), durationMs: 1, error: "timeout", missingMinutes: [] };
    });
    const scheduler2 = new AlertScheduler(repo2 as unknown as AlertRepository, { baseUrl: "https://test.invalid", encryptionKey: "ab".repeat(32), beforeRequest: async () => {}, source: failingSource });
    for (let sec = 30; sec <= 660; sec += 15) {
      now = end + sec * 1000;
      await scheduler2.tick();
    }
    // +30s, +45s, +1m45s, +2m45s, ..., +9m45s = 11 attempts total, zero at/after +10m
    expect(exhaustCalls).toBe(11);
  });
});

describe("commitWindow closing catch-up delayed flag and deduplication", () => {
  it("marks delayed=true only when past initial 60s closing deadline, preserves continuityDegraded, evaluates low touch/rebound, and deduplicates", async () => {
    const end = Date.parse("2026-11-20T21:00:00Z");
    const start = end - 600_000;
    const closingWin: ScanWindow = {
      market: "us", sessionDate: "2026-11-20",
      segmentStart: Date.parse("2026-11-20T14:30:00Z"), segmentEnd: end,
      start, end, runAt: end + 30_000, deadline: end + US_CLOSING_GRACE_MS, kind: "closing",
    };
    const schd: Instrument = { id: "schd", code: "SCHD.US", name: "SCHD", market: "us", currency: "USD", kind: "etf", yahoo: "SCHD", tencent: null, eastmoney: "107.SCHD" };

    function makeTxHarness(initial: { condition: Record<string, unknown>; continuityDegraded: boolean }) {
      const ruleUpdates: Array<Record<string, unknown>> = [];
      const createdEvents: Array<Record<string, unknown>> = [];
      const outboxCreates: Array<Record<string, unknown>> = [];
      const outboxUpdates: Array<Record<string, unknown>> = [];
      let storedOutbox: { id: string; payload: unknown } | null = null;
      const storedEvents: Array<{ id: string; minuteStart: Date; minuteEnd: Date; price: string; evidence: Record<string, unknown> }> = [];
      const tx = {
        $queryRaw: vi.fn(async () => [{ status: "active" }]),
        priceAlert: {
          findUnique: vi.fn(async () => ({ id: "rule-1", ownerId: "owner", version: 1, enabled: true, deletedAt: null, armed: true, cursor: null, activeFrom: new Date(start), continuityDegraded: initial.continuityDegraded, condition: initial.condition, instrument: schd })),
          update: vi.fn(async ({ data }: { data: Record<string, unknown> }) => { ruleUpdates.push(data); }),
        },
        priceAlertChannel: { findUnique: vi.fn(async () => ({ ownerId: "owner", version: 1, testedAt: new Date(start - 1000) })) },
        priceAlertOutbox: {
          findUnique: vi.fn(async () => storedOutbox),
          create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => { outboxCreates.push(data); storedOutbox = { id: String(data.id), payload: data.payload }; }),
          update: vi.fn(async ({ data }: { data: Record<string, unknown> }) => { outboxUpdates.push(data); if (storedOutbox) storedOutbox.payload = data.payload; }),
        },
        priceAlertEvent: {
          createMany: vi.fn(async ({ data }: { data: Array<Record<string, unknown>> }) => {
            let count = 0;
            for (const row of data) {
              if (!storedEvents.some((e) => e.minuteStart.getTime() === (row.minuteStart as Date).getTime())) {
                count++;
                createdEvents.push(row);
                storedEvents.push({ id: String(row.id), minuteStart: row.minuteStart as Date, minuteEnd: row.minuteEnd as Date, price: String(row.price), evidence: row.evidence as Record<string, unknown> });
              }
            }
            return { count };
          }),
          findMany: vi.fn(async () => [...storedEvents].sort((a, b) => a.minuteStart.getTime() - b.minuteStart.getTime())),
        },
      };
      let now = end + 45_000;
      const prisma = { $transaction: async (fn: (client: typeof tx) => Promise<unknown>) => fn(tx) };
      const repo = new AlertRepository(prisma as unknown as import("@/generated/prisma/client").PrismaClient, () => now);
      return { repo, ruleUpdates, createdEvents, outboxCreates, outboxUpdates, setNow: (v: number) => { now = v; } };
    }

    const schdCloses = Array.from({ length: 400 }, (_, i) => new Date(Date.parse("2026-11-19T12:00:00Z") - i * 86400000))
      .filter((d) => ![0, 6].includes(d.getUTCDay())).slice(0, 249).reverse().map((d) => ({ date: d.toISOString().slice(0, 10), close: "31.4051" }));
    const basis = { provider: "eastmoney" as const, sessionDate: "2026-11-20", fetchedAt: new Date(end + 105_000).toISOString(), adjustment: "前复权 qfq", closes: schdCloses };
    const touchAndReboundBars = Array.from({ length: 10 }, (_, n) => ({
      start: start + n * 60000, end: start + (n + 1) * 60000,
      open: "32.0", close: "32.1", high: "32.2", low: n === 4 ? "31.40" : "31.90",
    }));

    // 1. On-time commit (+45s) -> delayed=false, no 延迟补采
    const onTime = makeTxHarness({ condition: { kind: "price", direction: "down", targetPrice: "31.45" }, continuityDegraded: true });
    await onTime.repo.commitWindow({ id: "rule-1", ownerId: "owner", version: 1 } as never, { provider: "eastmoney", bars: touchAndReboundBars, basis: null, fetchedAt: new Date(end + 45_000).toISOString(), durationMs: 1, error: null }, closingWin, end, "https://test.invalid", false);
    expect(onTime.createdEvents).toHaveLength(1);
    expect((onTime.createdEvents[0].evidence as Record<string, unknown>).delayed).toBe(false);
    expect((onTime.outboxCreates[0].payload as { body: string }).body).not.toContain("延迟补采");
    expect(onTime.ruleUpdates[0].continuityDegraded).toBe(true);

    // 2. Delayed MA250 catch-up (+105s, same window.end === batchEnd) -> delayed=true, 延迟补采, triggers on low=31.40, armed=true on close=32.1, deduplicates retry
    const delayedMa = makeTxHarness({ condition: { kind: "ma_touch", direction: "down", days: 250 }, continuityDegraded: true });
    delayedMa.setNow(end + 105_000);
    const sourceObj = { provider: "eastmoney" as const, bars: touchAndReboundBars, basis, fetchedAt: new Date(end + 105_000).toISOString(), durationMs: 1, error: null };
    expect(await delayedMa.repo.commitWindow({ id: "rule-1", ownerId: "owner", version: 1 } as never, sourceObj, closingWin, end, "https://test.invalid", false)).toBe(1);
    expect(delayedMa.createdEvents[0].price).toBe("31.40");
    expect((delayedMa.createdEvents[0].evidence as Record<string, unknown>).delayed).toBe(true);
    expect((delayedMa.outboxCreates[0].payload as { body: string }).body).toContain("延迟补采");
    expect(delayedMa.ruleUpdates[0].armed).toBe(true);
    expect(delayedMa.ruleUpdates[0].continuityDegraded).toBe(true);

    // Retry same window without advancing cursor in mock -> still only 1 event & 1 outbox row
    expect(await delayedMa.repo.commitWindow({ id: "rule-1", ownerId: "owner", version: 1 } as never, sourceObj, closingWin, end, "https://test.invalid", false)).toBe(0);
    expect(delayedMa.createdEvents).toHaveLength(1);
    expect(delayedMa.outboxCreates).toHaveLength(1);

    // 3. Non-touching delayed catch-up -> 0 events, 0 outbox, continuityDegraded preserved
    const noTouch = makeTxHarness({ condition: { kind: "ma_touch", direction: "down", days: 250 }, continuityDegraded: true });
    noTouch.setNow(end + 105_000);
    const safeBars = Array.from({ length: 10 }, (_, n) => ({ start: start + n * 60000, end: start + (n + 1) * 60000, open: "34.4", close: "34.5", high: "34.6", low: "34.1836" }));
    expect(await noTouch.repo.commitWindow({ id: "rule-1", ownerId: "owner", version: 1 } as never, { ...sourceObj, bars: safeBars }, closingWin, end, "https://test.invalid", false)).toBe(0);
    expect(noTouch.createdEvents).toHaveLength(0);
    expect(noTouch.outboxCreates).toHaveLength(0);
    expect(noTouch.ruleUpdates[0].continuityDegraded).toBe(true);
  });
});

describe("verified eastmoney backfill and safe upsert", () => {
  it("preserves existing valid eastmoney on null/invalid upsert, fills verified US mapping, and backfills only null rows", async () => {
    const upsert = vi.fn(async (arg: { create: Record<string, unknown>; update: Record<string, unknown> }) => arg.create);
    const updateMany = vi.fn<(arg: { where: Record<string, unknown>; data: Record<string, unknown> }) => Promise<{ count: number }>>(async () => ({ count: 1 }));
    const repo = new AlertRepository({ marketInstrument: { upsert, updateMany } } as unknown as import("@/generated/prisma/client").PrismaClient);

    await repo.saveInstrument({ code: "MSFT.US", name: "Microsoft", market: "us", currency: "USD", kind: "stock", tencent: null, yahoo: "MSFT", eastmoney: null });
    expect(upsert.mock.calls[0][0].create.eastmoney).toBeNull();
    expect("eastmoney" in upsert.mock.calls[0][0].update).toBe(false);

    await repo.saveInstrument({ code: "SCHD.US", name: "SCHD", market: "us", currency: "USD", kind: "etf", tencent: null, yahoo: "SCHD", eastmoney: null });
    expect(upsert.mock.calls[1][0].create.eastmoney).toBe("107.SCHD");
    expect(upsert.mock.calls[1][0].update.eastmoney).toBe("107.SCHD");

    await repo.saveInstrument({ code: "MSFT.US", name: "Microsoft", market: "us", currency: "USD", kind: "stock", tencent: null, yahoo: "MSFT", eastmoney: "105.AAPL" });
    expect(upsert.mock.calls[2][0].create.eastmoney).toBeNull();
    expect("eastmoney" in upsert.mock.calls[2][0].update).toBe(false);

    const updated = await repo.backfillVerifiedEastmoney();
    expect(updated).toBe(4);
    expect(updateMany).toHaveBeenCalledTimes(4);
    expect(updateMany.mock.calls[0][0]).toMatchObject({ where: { market: "us", eastmoney: null, OR: [{ code: "AAPL.US" }, { yahoo: "AAPL" }] }, data: { eastmoney: "105.AAPL" } });
    expect(updateMany.mock.calls[1][0]).toMatchObject({ where: { market: "us", eastmoney: null, OR: [{ code: "QQQ.US" }, { yahoo: "QQQ" }] }, data: { eastmoney: "105.QQQ" } });
    expect(updateMany.mock.calls[2][0]).toMatchObject({ where: { market: "us", eastmoney: null, OR: [{ code: "SPY.US" }, { yahoo: "SPY" }] }, data: { eastmoney: "107.SPY" } });
    expect(updateMany.mock.calls[3][0]).toMatchObject({ where: { market: "us", eastmoney: null, OR: [{ code: "SCHD.US" }, { yahoo: "SCHD" }] }, data: { eastmoney: "107.SCHD" } });
  });

  it("backfills verified US eastmoney once on tick when instrument eastmoney is null and falls back to Eastmoney immediately", async () => {
    const now = Date.parse("2026-10-28T20:00:30Z");
    const end = Date.parse("2026-10-28T20:00:00Z");
    const scans = new Map<string, Record<string, unknown>>();
    const instrument: Instrument = { id: "schd", code: "SCHD.US", name: "SCHD", market: "us", currency: "USD", kind: "etf", yahoo: "SCHD", tencent: null, eastmoney: null };
    const rules = [{ id: "r1", instrument, condition: { kind: "ma_touch", direction: "down", days: 2 }, activeFrom: new Date(end - 600000), cursor: null as Date | null }];
    const basis = { provider: "eastmoney" as const, sessionDate: "2026-10-28", fetchedAt: new Date(now).toISOString(), adjustment: "前复权 qfq", closes: [{ date: "2026-10-27", close: "35" }] };
    const source = vi.fn(async (provider: Provider, _product: unknown, window: ScanWindow): Promise<SourceResult> => {
      if (provider === "yahoo") return { provider, bars: [], basis: null, fetchedAt: new Date(now).toISOString(), durationMs: 1, error: "分钟覆盖不完整", missingMinutes: ["2026-10-28T19:59:00.000Z"] };
      return { provider, bars: Array.from({ length: 10 }, (_, n) => ({ start: window.start + n * 60000, end: window.start + (n + 1) * 60000, open: "35", close: "35", high: "35", low: "35" })), basis, fetchedAt: new Date(now).toISOString(), durationMs: 1, error: null, missingMinutes: [] };
    });
    const backfillVerifiedEastmoney = vi.fn(async () => 1);
    const commitWindow = vi.fn(async (rule: typeof rules[number], _s: unknown, window: ScanWindow) => { rule.cursor = new Date(window.end); return 0; });
    const repository = {
      clock: () => now, activeOwners: async () => [{ id: "owner" }], activeRules: async () => rules,
      basis: async () => null, saveSource: async () => {}, backfillVerifiedEastmoney,
      recordFailure: vi.fn(), commitWindow, scope: async () => [],
      prisma: { marketScan: {
        findUnique: async ({ where }: { where: { id: string } }) => where.id === "runtime" ? { report: { cleanedDate: "2026-10-28" } } : scans.get(where.id) ?? null,
        upsert: async ({ where, create, update }: { where: { id: string }; create: Record<string, unknown>; update: Record<string, unknown> }) => { scans.set(where.id, { ...(scans.get(where.id) ?? create), ...update }); },
        update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => { scans.set(where.id, { ...scans.get(where.id), ...data }); },
      } },
    };
    const scheduler = new AlertScheduler(repository as unknown as AlertRepository, { baseUrl: "https://test.invalid", encryptionKey: "ab".repeat(32), beforeRequest: async () => {}, source });
    await scheduler.tick();
    expect(backfillVerifiedEastmoney).toHaveBeenCalledOnce();
    expect(instrument.eastmoney).toBe("107.SCHD");
    expect(source.mock.calls.map(([p]) => p)).toEqual(["yahoo", "eastmoney"]);
    expect(commitWindow).toHaveBeenCalledOnce();
  });
});
