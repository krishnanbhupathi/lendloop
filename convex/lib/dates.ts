// Loan dates are calendar days ("YYYY-MM-DD") with no timezone. Plain string
// comparison is date comparison for this format, which keeps checks simple.

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 24 * 60 * 60 * 1000;

export const MAX_LOAN_DAYS = 30;
export const MAX_DAYS_AHEAD = 180;

/** True for a real calendar date in YYYY-MM-DD form (rejects 2026-02-30). */
export function isIsoDate(value: string): boolean {
  if (!ISO_DATE.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && toIsoDate(parsed.getTime()) === value;
}

export function toIsoDate(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

export function addDays(isoDate: string, days: number): string {
  return toIsoDate(Date.parse(`${isoDate}T00:00:00Z`) + days * DAY_MS);
}

/** Inclusive number of days covered by a range (same day = 1). */
export function daysInRange(startDate: string, endDate: string): number {
  return (Date.parse(`${endDate}T00:00:00Z`) - Date.parse(`${startDate}T00:00:00Z`)) / DAY_MS + 1;
}

/**
 * The earliest date that is still "today" for someone. The server has no idea
 * of the caller's timezone, so it measures against the westernmost one
 * (UTC-12) instead of UTC; otherwise users in the Americas could not book
 * "today" during their evening.
 */
export function earliestBookableDate(nowMs: number): string {
  return toIsoDate(nowMs - 12 * 60 * 60 * 1000);
}

/** Inclusive ranges overlap if each starts no later than the other ends. */
export function rangesOverlap(
  a: { startDate: string; endDate: string },
  b: { startDate: string; endDate: string },
): boolean {
  return a.startDate <= b.endDate && b.startDate <= a.endDate;
}

/** Returns a user-facing reason the range is invalid, or null if it is fine. */
export function loanRangeError(
  startDate: string,
  endDate: string,
  nowMs: number,
): string | null {
  if (!isIsoDate(startDate) || !isIsoDate(endDate)) {
    return "Dates must be valid calendar dates (YYYY-MM-DD).";
  }
  if (startDate > endDate) {
    return "The start date must be on or before the end date.";
  }
  const earliest = earliestBookableDate(nowMs);
  if (startDate < earliest) {
    return "You can't borrow in the past.";
  }
  if (startDate > addDays(earliest, MAX_DAYS_AHEAD)) {
    return `You can book at most ${MAX_DAYS_AHEAD} days ahead.`;
  }
  if (daysInRange(startDate, endDate) > MAX_LOAN_DAYS) {
    return `A loan can last at most ${MAX_LOAN_DAYS} days.`;
  }
  return null;
}
