import { describe, expect, it } from "vitest";
import { calendarWarning, closingGraceMs, dueWindows, nextScanAt, segments, US_CLOSING_GRACE_MS } from "./calendar";

describe("exchange calendar scheduling", () => {
  it("skips CN holidays/weekends and refuses an uncovered year", () => {
    expect(segments("cn", "2026-10-01")).toEqual([]);
    expect(segments("cn", "2026-10-24")).toEqual([]);
    expect(() => segments("cn", "2027-01-04")).toThrow(/日历/);
    expect(calendarWarning("cn", new Date("2026-12-10T00:00:00Z"))).toContain("日历");
  });
  it("normalizes US daylight savings and published early closes", () => {
    expect(new Date(segments("us", "2026-03-06")[0].start).toISOString()).toBe("2026-03-06T14:30:00.000Z");
    expect(new Date(segments("us", "2026-03-09")[0].start).toISOString()).toBe("2026-03-09T13:30:00.000Z");
    expect(new Date(segments("us", "2026-11-27")[0].end).toISOString()).toBe("2026-11-27T18:00:00.000Z");
  });
  it("returns ten-minute windows after 15s and replaces the final poll with +30s cleanup", () => {
    expect(dueWindows("cn", Date.parse("2026-10-27T01:40:14Z"))).toEqual([]);
    const jobs = dueWindows("cn", Date.parse("2026-10-27T01:40:15Z"));
    expect(jobs).toHaveLength(1);
    expect(jobs[0]).toMatchObject({ start: Date.parse("2026-10-27T01:30:00Z"), end: Date.parse("2026-10-27T01:40:00Z"), kind: "intraday" });
    expect(dueWindows("cn", Date.parse("2026-10-27T03:30:15Z"))).toEqual([]);
    expect(dueWindows("cn", Date.parse("2026-10-27T03:30:30Z"))[0].kind).toBe("closing");
    expect(dueWindows("cn", Date.parse("2026-10-27T03:31:00Z"))).toEqual([]);
    expect(dueWindows("cn", Date.parse("2026-10-27T04:00:00Z"))).toEqual([]);
  });
  it("reports the next cleanup or afternoon check instead of losing it near lunch", () => {
    expect(new Date(nextScanAt("cn", Date.parse("2026-10-27T03:25:00Z"))!).toISOString()).toBe("2026-10-27T03:30:30.000Z");
    expect(new Date(nextScanAt("cn", Date.parse("2026-10-27T03:31:00Z"))!).toISOString()).toBe("2026-10-27T05:10:15.000Z");
    expect(nextScanAt("cn", Date.parse("2027-01-04T00:00:00Z"))).toBeNull();
  });
  it("extends US closing grace to 10 minutes across DST, EST, and early close while keeping CN at 60s and nextScanAt unchanged", () => {
    expect(US_CLOSING_GRACE_MS).toBe(600_000);
    expect(closingGraceMs("us")).toBe(600_000);
    expect(closingGraceMs("cn")).toBe(60_000);

    // CN lunch & afternoon close remain strictly [end+30s, end+60s)
    expect(dueWindows("cn", Date.parse("2026-10-27T07:00:30Z"))[0]).toMatchObject({ kind: "closing", deadline: Date.parse("2026-10-27T07:01:00Z") });
    expect(dueWindows("cn", Date.parse("2026-10-27T07:01:00Z"))).toEqual([]);

    // US EDT (2026-10-28, closes 20:00Z)
    expect(dueWindows("us", Date.parse("2026-10-28T20:00:15Z"))).toEqual([]);
    const edtClose = dueWindows("us", Date.parse("2026-10-28T20:05:00Z"));
    expect(edtClose).toHaveLength(1);
    expect(edtClose[0]).toMatchObject({
      sessionDate: "2026-10-28",
      start: Date.parse("2026-10-28T19:50:00Z"),
      end: Date.parse("2026-10-28T20:00:00Z"),
      deadline: Date.parse("2026-10-28T20:10:00Z"),
      kind: "closing",
    });
    expect(dueWindows("us", Date.parse("2026-10-28T20:10:00Z"))).toEqual([]);

    // US EST (2026-11-20, closes 21:00Z)
    const estClose = dueWindows("us", Date.parse("2026-11-20T21:04:45Z"));
    expect(estClose[0]).toMatchObject({
      sessionDate: "2026-11-20",
      start: Date.parse("2026-11-20T20:50:00Z"),
      end: Date.parse("2026-11-20T21:00:00Z"),
      deadline: Date.parse("2026-11-20T21:10:00Z"),
      kind: "closing",
    });
    expect(dueWindows("us", Date.parse("2026-11-20T21:10:00Z"))).toEqual([]);

    // US early close (2026-11-27, closes 18:00Z)
    expect(dueWindows("us", Date.parse("2026-11-27T18:05:00Z"))[0]).toMatchObject({
      sessionDate: "2026-11-27",
      start: Date.parse("2026-11-27T17:50:00Z"),
      end: Date.parse("2026-11-27T18:00:00Z"),
      deadline: Date.parse("2026-11-27T18:10:00Z"),
      kind: "closing",
    });
    expect(dueWindows("us", Date.parse("2026-11-27T18:10:00Z"))).toEqual([]);
    expect(dueWindows("us", Date.parse("2026-11-27T21:00:30Z"))).toEqual([]);

    // US intraday remains unchanged
    expect(dueWindows("us", Date.parse("2026-11-20T14:40:15Z"))[0]).toMatchObject({
      start: Date.parse("2026-11-20T14:30:00Z"),
      end: Date.parse("2026-11-20T14:40:00Z"),
      kind: "intraday",
    });

    // nextScanAt remains next session after close
    expect(new Date(nextScanAt("us", Date.parse("2026-11-20T21:02:00Z"))!).toISOString()).toBe("2026-11-23T14:40:15.000Z");
  });
});
