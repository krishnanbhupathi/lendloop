import { describe, expect, test } from "vitest";
import {
  daysOverdue,
  isValidIdempotencyKey,
  MAX_ATTEMPTS,
  notifyKey,
  recipientsFor,
  reminderKey,
  retryDelayMs,
} from "../convex/lib/automation";

test("recipients follow the notification rules", () => {
  expect(recipientsFor("loan_requested")).toEqual(["owner"]);
  expect(recipientsFor("loan_approved")).toEqual(["borrower"]);
  expect(recipientsFor("loan_declined")).toEqual(["borrower"]);
  expect(recipientsFor("loan_returned")).toEqual(["borrower"]);
  expect(recipientsFor("loan_cancelled")).toEqual(["borrower", "owner"]);
});

test("retries back off at 1, 5 and 30 minutes, then stop", () => {
  expect(MAX_ATTEMPTS).toBe(4);
  expect([1, 2, 3, 4].map(retryDelayMs)).toEqual([60_000, 300_000, 1_800_000, null]);
});

describe("isValidIdempotencyKey", () => {
  const loanId = "loan123";

  test("accepts keys built by the matching helper", () => {
    expect(isValidIdempotencyKey("request_notification", notifyKey(loanId, "loan_approved", "borrower"), loanId)).toBe(true);
    expect(isValidIdempotencyKey("overdue_reminder", reminderKey(loanId, "2026-12-17"), loanId)).toBe(true);
  });

  test.each([
    ["another loan's key", "request_notification", notifyKey("other", "loan_approved", "borrower")],
    ["a reminder key as a notification", "request_notification", reminderKey(loanId, "2026-12-17")],
    ["an unknown event", "request_notification", `notify:${loanId}:loan_exploded:borrower`],
    ["an unknown recipient", "request_notification", `notify:${loanId}:loan_approved:admin`],
    ["trailing junk", "request_notification", `${notifyKey(loanId, "loan_approved", "borrower")}:x`],
    ["a reminder with a bad date", "overdue_reminder", `reminder:${loanId}:2026-13-01`],
    ["a reminder for another loan", "overdue_reminder", reminderKey("other", "2026-12-17")],
  ] as const)("rejects %s", (_label, type, key) => {
    expect(isValidIdempotencyKey(type, key, loanId)).toBe(false);
  });
});

test("daysOverdue counts whole days", () => {
  expect(daysOverdue("2026-12-15", "2026-12-17")).toBe(2);
  expect(daysOverdue("2026-02-28", "2026-03-01")).toBe(1);
});
