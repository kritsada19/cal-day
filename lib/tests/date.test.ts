import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_TZ_OFFSET_MINUTES,
  getLocalDateString,
  getLocalDayUtcBounds,
  getUtcDayRange,
  getUtcMonthRange,
  parseTimezoneOffset,
  shiftDateString,
} from "../date";

describe("getUtcDayRange", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("returns the correct day range for a given date", () => {
    const date = new Date("2026-08-26");
    const range = getUtcDayRange(date);

    expect(range.startOfDay).toEqual(new Date("2026-08-26T00:00:00.000Z"));
    expect(range.endOfDay).toEqual(new Date("2026-08-26T23:59:59.999Z"));
  });

  it("resolves early morning UTC+7 timestamps (before 07:00) to the local Bangkok calendar day, not previous UTC day", () => {
    // 2026-12-03 06:30:00 +07:00 === 2026-12-02 23:30:00 UTC
    const earlyMorningBangkok = new Date("2026-12-02T23:30:00.000Z");
    const range = getUtcDayRange(earlyMorningBangkok, -420);

    expect(range.startOfDay).toEqual(new Date("2026-12-03T00:00:00.000Z"));
    expect(range.endOfDay).toEqual(new Date("2026-12-03T23:59:59.999Z"));
  });

  it("defaults to UTC+7 when dateInput is omitted", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-02T23:30:00.000Z"));

    const range = getUtcDayRange();
    expect(range.startOfDay).toEqual(new Date("2026-12-03T00:00:00.000Z"));
    expect(range.endOfDay).toEqual(new Date("2026-12-03T23:59:59.999Z"));
  });
});

describe("getLocalDayUtcBounds", () => {
  it("returns exact UTC window for a full UTC+7 calendar day (17:00Z prev day to 16:59:59.999Z same day)", () => {
    const { startUtc, endUtc } = getLocalDayUtcBounds("2026-12-03", -420);

    expect(startUtc).toEqual(new Date("2026-12-02T17:00:00.000Z"));
    expect(endUtc).toEqual(new Date("2026-12-03T16:59:59.999Z"));
  });

  it("handles negative UTC offsets (e.g. UTC-5 = +300)", () => {
    const { startUtc, endUtc } = getLocalDayUtcBounds("2026-12-03", 300);

    expect(startUtc).toEqual(new Date("2026-12-03T05:00:00.000Z"));
    expect(endUtc).toEqual(new Date("2026-12-04T04:59:59.999Z"));
  });
});

describe("date helpers", () => {
  it("formats local date string accurately before 07:00 Bangkok", () => {
    expect(getLocalDateString(new Date("2026-12-02T23:30:00.000Z"), -420)).toBe("2026-12-03");
  });

  it("shifts YYYY-MM-DD across month boundaries", () => {
    expect(shiftDateString("2026-12-03", -6)).toBe("2026-11-27");
    expect(shiftDateString("2026-11-30", 1)).toBe("2026-12-01");
  });

  it("validates timezone offsets and falls back to default", () => {
    expect(parseTimezoneOffset("-420")).toBe(-420);
    expect(parseTimezoneOffset("300")).toBe(300);
    expect(parseTimezoneOffset(null)).toBe(DEFAULT_TZ_OFFSET_MINUTES);
    expect(parseTimezoneOffset("invalid")).toBe(DEFAULT_TZ_OFFSET_MINUTES);
    expect(parseTimezoneOffset("9999")).toBe(DEFAULT_TZ_OFFSET_MINUTES);
  });
});

describe("getUtcMonthRange", () => {
  it("returns the correct month range for a given year and month", () => {
    const year = 2026;
    const month = 8;
    const range = getUtcMonthRange(year, month);

    expect(range.start).toEqual(new Date("2026-08-01T00:00:00.000Z"));
    expect(range.end).toEqual(new Date("2026-08-31T23:59:59.999Z"));
  });
});
