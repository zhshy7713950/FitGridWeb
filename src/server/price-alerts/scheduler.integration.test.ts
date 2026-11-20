import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createIsolatedTestDatabase } from "@/test/isolated-database";
import { AlertRepository } from "./repository";
import { AlertScheduler } from "./scheduler";
import { encryptKey } from "./bark";
import type { BarkPayload } from "./bark";
import type { SourceResult } from "./types";

describe.skipIf(!process.env.TEST_DATABASE_URL)("durable collection and outbox", () => {
  const { db: prisma, setup, cleanup } = createIsolatedTestDatabase();
  const owner = randomUUID();
  let now = Date.parse("2026-10-27T01:29:00Z");
  const repo = new AlertRepository(prisma, () => now);
  const secret = "ab".repeat(32);
  let instrumentId: string;
  let fetches = 0; const notifications: BarkPayload[] = [];
  let permanentFailure = false;
  const scheduler = new AlertScheduler(repo, {
    baseUrl: "https://test.invalid/fitgrid", encryptionKey: secret, beforeRequest: async () => {},
    source: async (provider, _instrument, window): Promise<SourceResult> => {
      fetches++;
      return { provider, bars: Array.from({ length: (window.end - window.start) / 60000 }, (_, n) => ({ start: window.start + n * 60000, end: window.start + (n + 1) * 60000, open: "99", low: "98", high: "101", close: "99" })), basis: null, fetchedAt: new Date(now).toISOString(), durationMs: 1, error: null };
    },
    send: async (_key, payload) => { notifications.push(payload); return permanentFailure ? { accepted: false, permanent: true, error: "Bark 拒绝请求" } : { accepted: true, permanent: false, error: null }; },
  });
  beforeAll(async () => {
    await setup();
    await prisma.user.create({ data: { id: owner, name: "Scheduler", username: owner, email: `${owner}@test.invalid` } });
    instrumentId = (await repo.saveInstrument({ code: `T${owner.slice(0, 8)}.SH`, name: "Fixture", market: "cn", currency: "CNY", kind: "stock", tencent: "sh600519", eastmoney: "1.600519", yahoo: null })).id;
    await repo.saveChannel(owner, encryptKey("test-device-key", secret));
    await repo.markChannelTested(owner, 1);
  });
  afterAll(async () => {
    await repo.scope(owner, async (tx) => { await tx.priceAlert.deleteMany(); await tx.priceAlertChannel.deleteMany(); });
    if (instrumentId) await prisma.marketInstrument.delete({ where: { id: instrumentId } });
    await prisma.user.delete({ where: { id: owner } });
    await prisma.marketScan.deleteMany({ where: { id: { startsWith: "cn:2026-10-27" } } });
    await cleanup();
  });
  it("deduplicates product requests, records each trigger and sends only one message per rule", async () => {
    await repo.create(owner, { instrumentId, condition: { kind: "price", direction: "up", targetPrice: "100" }, enabled: true });
    await repo.create(owner, { instrumentId, condition: { kind: "price", direction: "up", targetPrice: "101" }, enabled: true });
    now = Date.parse("2026-10-27T01:40:15Z");
    await scheduler.tick();
    expect(fetches).toBe(1);
    expect(notifications).toHaveLength(2);
    expect(await repo.scope(owner, (tx) => tx.priceAlertEvent.count())).toBe(20);
    expect(await repo.scope(owner, (tx) => tx.priceAlertOutbox.count({ where: { status: "accepted" } }))).toBe(2);
    expect(notifications[0].url).toMatch(/^https:\/\/test.invalid\/fitgrid\/price-alerts\//);
    expect(notifications.some((n) => n.body.includes("向上达到 100 CNY"))).toBe(true);
  });
  it("survives an ordinary restart without refetching or sending processed windows", async () => {
    await scheduler.tick();
    expect(fetches).toBe(1); expect(notifications).toHaveLength(2);
  });
  it("preserves delivery acknowledgement after terminal queue entries are pruned", async () => {
    await repo.scope(owner, (tx) => tx.priceAlertOutbox.deleteMany({ where: { status: "accepted" } }));
    const rule = (await repo.activeRules(owner))[0];
    const events = await repo.events(owner, rule.id);
    expect(events[0].delivery).toMatchObject({ status: "accepted" });
  });
  it("keeps closed-session ticks free of market requests", async () => {
    now = Date.parse("2026-10-27T04:00:00Z");
    await scheduler.tick();
    expect(fetches).toBe(1);
  });
  it("expires temporary records after three days while retaining current history and unfinished notifications", async () => {
    const rule = (await repo.activeRules(owner))[0];
    const cutoff = new Date(now - 3 * 86400000), old = new Date(now - 4 * 86400000), recent = new Date(now - 86400000);
    await prisma.marketMinute.createMany({ data: [old, cutoff].map((start) => ({ instrumentId, provider: "eastmoney", start, end: new Date(start.getTime() + 60000), open: "100", high: "100", low: "100", close: "100", fetchedAt: start })) });
    const scanId = `cn:2026-10-27:retention-${randomUUID()}`;
    await prisma.marketScan.create({ data: { id: scanId, market: "cn", windowEnd: old, status: "complete", report: {}, createdAt: old } });
    const closes = Array.from({ length: 499 }, (_, n) => ({ date: new Date(Date.parse("2026-10-23T12:00:00Z") - n * 86400000).toISOString().slice(0, 10), close: "100" })).reverse();
    for (const [sessionDate, fetchedAt] of [["2026-10-23", old.toISOString()], ["2026-10-26", recent.toISOString()]]) {
      await prisma.marketDailyBasis.upsert({ where: { instrumentId_provider_sessionDate: { instrumentId, provider: "eastmoney", sessionDate } }, create: { instrumentId, provider: "eastmoney", sessionDate, payload: { provider: "eastmoney", sessionDate, fetchedAt, adjustment: "qfq", closes } }, update: { payload: { provider: "eastmoney", sessionDate, fetchedAt, adjustment: "qfq", closes } } });
    }
    await prisma.marketInstrument.update({ where: { id: instrumentId }, data: { quote: { price: "100", fetchedAt: old.toISOString(), minuteEnd: old.toISOString(), provider: "tencent" } } });
    const ids = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
    await repo.scope(owner, async (tx) => {
      await tx.priceAlertOutbox.createMany({ data: ids.map((id, n) => ({ id, ownerId: owner, ruleId: rule.id, version: 900 + n, channelVersion: 1, batchEnd: new Date(old.getTime() + n * 60000), payload: {}, status: ["accepted", "accepted", "pending", "sending"][n], acceptedAt: n === 0 ? old : n === 1 ? recent : null, expiresAt: old, createdAt: old, nextAttemptAt: new Date(now + 86400000), leaseUntil: new Date(now + 86400000) })) });
      await tx.priceAlertEvent.create({ data: { ownerId: owner, ruleId: rule.id, version: 999, minuteStart: old, minuteEnd: new Date(old.getTime() + 60000), price: "100", threshold: "100", provider: "tencent", evidence: {}, createdAt: old } });
    });
    await prisma.marketScan.update({ where: { id: "runtime" }, data: { report: {} } });
    await scheduler.tick();
    expect.soft(await prisma.marketMinute.count({ where: { instrumentId, start: old } })).toBe(0);
    expect.soft(await prisma.marketMinute.count({ where: { instrumentId, start: cutoff } })).toBe(1);
    expect.soft(await prisma.marketScan.findUnique({ where: { id: scanId } })).toBeNull();
    expect.soft(await prisma.marketDailyBasis.count({ where: { instrumentId, provider: "eastmoney", sessionDate: "2026-10-23" } })).toBe(0);
    const fresh = await prisma.marketDailyBasis.findUnique({ where: { instrumentId_provider_sessionDate: { instrumentId, provider: "eastmoney", sessionDate: "2026-10-26" } } });
    expect.soft((fresh?.payload as { closes: unknown[] }).closes).toHaveLength(499);
    expect.soft((await prisma.marketInstrument.findUnique({ where: { id: instrumentId } }))?.quote).toBeNull();
    expect.soft(await repo.scope(owner, (tx) => tx.priceAlertOutbox.findUnique({ where: { id: ids[0] } }))).toBeNull();
    expect.soft(await repo.scope(owner, (tx) => tx.priceAlertOutbox.count({ where: { id: { in: ids.slice(1) } } }))).toBe(3);
    expect.soft(await repo.scope(owner, (tx) => tx.priceAlertEvent.count({ where: { version: 999 } }))).toBe(1);
    expect.soft(await repo.activeRules(owner)).toHaveLength(2);
  });
  it("drains all expired cache and private history in bounded batches, not just one thousand a day", async () => {
    const rule = (await repo.activeRules(owner))[0];
    const oldMinute = Date.parse("2026-10-10T01:30:00Z");
    const oldHistory = Date.parse("2026-09-01T01:30:00Z");
    await prisma.marketMinute.createMany({ data: Array.from({ length: 1501 }, (_, n) => ({ instrumentId, provider: "eastmoney", start: new Date(oldMinute + n * 60000), end: new Date(oldMinute + (n + 1) * 60000), open: "100", high: "100", low: "100", close: "100", fetchedAt: new Date(oldMinute) })) });
    await repo.scope(owner, async (tx) => {
      await tx.priceAlertEvent.createMany({ data: Array.from({ length: 1501 }, (_, n) => ({ ownerId: owner, ruleId: rule.id, version: 1, minuteStart: new Date(oldHistory + n * 60000), minuteEnd: new Date(oldHistory + (n + 1) * 60000), price: "100", threshold: "100", provider: "tencent", evidence: {}, createdAt: new Date(oldHistory) })) });
      await tx.priceAlertOutbox.createMany({ data: Array.from({ length: 1501 }, (_, n) => ({ ownerId: owner, ruleId: rule.id, version: 1, channelVersion: 1, batchEnd: new Date(oldHistory + n * 600000), payload: {}, status: "accepted", expiresAt: new Date(oldHistory), createdAt: new Date(oldHistory) })) });
    });
    await prisma.marketScan.update({ where: { id: "runtime" }, data: { report: {} } });
    await scheduler.tick();
    expect(await prisma.marketMinute.count({ where: { instrumentId, start: { lt: new Date("2026-10-20T00:00:00Z") } } })).toBe(0);
    expect(await repo.scope(owner, (tx) => tx.priceAlertEvent.count({ where: { createdAt: { lt: new Date("2026-09-27T00:00:00Z") } } }))).toBe(0);
    expect(await repo.scope(owner, (tx) => tx.priceAlertOutbox.count({ where: { createdAt: { lt: new Date("2026-10-20T00:00:00Z") } } }))).toBe(0);
    expect(fetches).toBe(1);
  });
  it("retains a missed morning-tail warning after successful afternoon data", async () => {
    await repo.scope(owner, (tx) => tx.priceAlert.updateMany({ data: { cursor: new Date("2026-10-27T03:20:00Z"), armed: false, lastError: "收尾失败" } }));
    now = Date.parse("2026-10-27T05:10:15Z");
    await scheduler.tick();
    const rules = await repo.activeRules(owner);
    expect(rules.every((rule) => rule.continuityDegraded)).toBe(true);
    expect(rules.every((rule) => rule.lastError === null)).toBe(true);
  });
  it("pauses an invalid channel rather than repeatedly sending new failed notifications", async () => {
    permanentFailure = true;
    now = Date.parse("2026-10-27T05:20:15Z");
    await scheduler.tick();
    expect(await repo.activeRules(owner)).toEqual([]);
    expect((await repo.channel(owner))?.testedAt).toBeNull();
  });
  it("catches up US closing past +60s with delayed outbox, preserves continuityDegraded, and deduplicates retries", async () => {
    const usOwner = randomUUID();
    const usCode = `U${usOwner.slice(0, 8)}.US`;
    let usNow = Date.parse("2026-11-20T21:00:30Z");
    const closeEnd = Date.parse("2026-11-20T21:00:00Z");
    const usRepo = new AlertRepository(prisma, () => usNow);
    const usAlerts: BarkPayload[] = [];
    let failPrimary = true;
    const usScheduler = new AlertScheduler(usRepo, {
      baseUrl: "https://test.invalid/fitgrid",
      encryptionKey: secret,
      beforeRequest: async () => {},
      source: async (provider, _instrument, win): Promise<SourceResult> => {
        if (failPrimary) {
          return { provider, bars: [], basis: null, fetchedAt: new Date(usNow).toISOString(), durationMs: 1, error: "分钟覆盖不完整，缺少 1 分钟", missingMinutes: ["2026-11-20T20:59:00.000Z"] };
        }
        const closes = Array.from({ length: 400 }, (_, i) => new Date(Date.parse("2026-11-19T12:00:00Z") - i * 86400000))
          .filter((d) => ![0, 6].includes(d.getUTCDay())).slice(0, 249).reverse().map((d) => ({ date: d.toISOString().slice(0, 10), close: "31.4051" }));
        return {
          provider,
          bars: Array.from({ length: 10 }, (_, n) => ({ start: win.start + n * 60000, end: win.start + (n + 1) * 60000, open: "32.0", high: "32.2", low: n === 4 ? "31.40" : "31.9", close: "32.1" })),
          basis: { provider, sessionDate: "2026-11-20", fetchedAt: new Date(usNow).toISOString(), adjustment: "adjusted", closes },
          fetchedAt: new Date(usNow).toISOString(),
          durationMs: 1,
          error: null,
        };
      },
      send: async (_key, payload) => { usAlerts.push(payload); return { accepted: true, permanent: false, error: null }; },
    });
    let usInstrumentId = "";
    try {
      await prisma.user.create({ data: { id: usOwner, name: "US Catchup", username: usOwner, email: `${usOwner}@test.invalid` } });
      usInstrumentId = (await usRepo.saveInstrument({ code: usCode, name: "US Test", market: "us", currency: "USD", kind: "etf", yahoo: "VTI", eastmoney: null, tencent: null })).id;
      await usRepo.saveChannel(usOwner, encryptKey("test-device-key", secret));
      await usRepo.markChannelTested(usOwner, 1);
      const priceRule = await usRepo.create(usOwner, { instrumentId: usInstrumentId, condition: { kind: "price", direction: "down", targetPrice: "31.45" }, enabled: true });
      const maRule = await usRepo.create(usOwner, { instrumentId: usInstrumentId, condition: { kind: "ma_touch", direction: "down", days: 250 }, enabled: true });
      await usRepo.scope(usOwner, (tx) => tx.priceAlert.updateMany({ data: { activeFrom: new Date(closeEnd - 600000), continuityDegraded: true } }));

      await usScheduler.tick();
      usNow = closeEnd + 45_000;
      await usScheduler.tick();
      expect(usAlerts).toHaveLength(0);

      failPrimary = false;
      usNow = closeEnd + 105_000;
      await usScheduler.tick();
      await usScheduler.tick();

      expect(usAlerts).toHaveLength(2);
      expect(usAlerts.every((p) => p.body.includes("延迟补采"))).toBe(true);
      const updated = await usRepo.activeRules(usOwner);
      expect(updated.every((r) => r.continuityDegraded && r.lastError === null)).toBe(true);
      const priceEvents = await usRepo.events(usOwner, priceRule.id);
      const maEvents = await usRepo.events(usOwner, maRule.id);
      expect(priceEvents).toHaveLength(1);
      expect(maEvents).toHaveLength(1);
      expect((priceEvents[0].evidence as Record<string, unknown>).delayed).toBe(true);
      expect((maEvents[0].evidence as Record<string, unknown>).delayed).toBe(true);
    } finally {
      await usRepo.scope(usOwner, async (tx) => { await tx.priceAlert.deleteMany(); await tx.priceAlertChannel.deleteMany(); });
      if (usInstrumentId) await prisma.marketInstrument.deleteMany({ where: { id: usInstrumentId } });
      await prisma.user.deleteMany({ where: { id: usOwner } });
      await prisma.marketScan.deleteMany({ where: { id: { startsWith: "us:2026-11-20" } } });
    }
  });
});
