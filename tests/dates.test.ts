import { describe, expect, test } from "vitest";
import {
  addDays,
  daysInRange,
  earliestBookableDate,
  isIsoDate,
  loanRangeError,
  MAX_DAYS_AHEAD,
  MAX_LOAN_DAYS,
  rangesOverlap,
} from "../convex/lib/dates";

const NOON_UTC = Date.parse("2026-06-15T12:00:00Z");

describe("isIsoDate", () => {
  test.each(["2026-06-15", "2028-02-29"])("accepts %s", (d) => expect(isIsoDate(d)).toBe(true));
  test.each(["2026-02-30", "2026-13-01", "15/06/2026", "2026-6-1", "", "2026-06-15T00:00"])(
    "rejects %s",
    (d) => expect(isIsoDate(d)).toBe(false),
  );
});

test("addDays and daysInRange cross month boundaries", () => {
  expect(addDays("2026-01-31", 1)).toBe("2026-02-01");
  expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
  expect(daysInRange("2026-06-15", "2026-06-15")).toBe(1);
  expect(daysInRange("2026-06-28", "2026-07-02")).toBe(5);
});

test("earliestBookableDate allows 'today' in the westernmost timezone", () => {
  // 03:00 UTC on the 16th is still the evening of the 15th in the Americas.
  expect(earliestBookableDate(Date.parse("2026-06-16T03:00:00Z"))).toBe("2026-06-15");
  expect(earliestBookableDate(Date.parse("2026-06-16T13:00:00Z"))).toBe("2026-06-16");
});

describe("rangesOverlap (inclusive)", () => {
  const a = { startDate: "2026-06-10", endDate: "2026-06-12" };
  test("sharing a single day overlaps", () => {
    expect(rangesOverlap(a, { startDate: "2026-06-12", endDate: "2026-06-14" })).toBe(true);
  });
  test("containment overlaps", () => {
    expect(rangesOverlap(a, { startDate: "2026-06-01", endDate: "2026-06-30" })).toBe(true);
  });
  test("adjacent ranges do not overlap", () => {
    expect(rangesOverlap(a, { startDate: "2026-06-13", endDate: "2026-06-14" })).toBe(false);
    expect(rangesOverlap(a, { startDate: "2026-06-01", endDate: "2026-06-09" })).toBe(false);
  });
});

describe("loanRangeError", () => {
  test("accepts a valid range starting today", () => {
    expect(loanRangeError("2026-06-15", "2026-06-17", NOON_UTC)).toBeNull();
  });
  test("rejects malformed dates", () => {
    expect(loanRangeError("2026-06-31", "2026-07-01", NOON_UTC)).toMatch(/valid calendar/);
  });
  test("rejects start after end", () => {
    expect(loanRangeError("2026-06-18", "2026-06-17", NOON_UTC)).toMatch(/on or before/);
  });
  test("rejects past start dates", () => {
    expect(loanRangeError("2026-06-14", "2026-06-17", NOON_UTC)).toMatch(/past/);
  });
  test("rejects loans longer than the maximum", () => {
    const end = addDays("2026-06-15", MAX_LOAN_DAYS);
    expect(loanRangeError("2026-06-15", end, NOON_UTC)).toMatch(/at most/);
    expect(loanRangeError("2026-06-15", addDays(end, -1), NOON_UTC)).toBeNull();
  });
  test("rejects bookings too far ahead", () => {
    const start = addDays("2026-06-15", MAX_DAYS_AHEAD + 1);
    expect(loanRangeError(start, start, NOON_UTC)).toMatch(/ahead/);
  });
});
