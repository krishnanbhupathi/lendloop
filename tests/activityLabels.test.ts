import { describe, expect, test } from "vitest";
import { parseIdempotencyKey } from "../convex/lib/automation";
import { activityLabel, timeAgo, type ActivityItem } from "../lib/activity";

const at = 0;
const reminder = (status: ActivityItem["status"]): ActivityItem => ({ kind: "reminder", status, at });
const notification = (
  event: NonNullable<ActivityItem["event"]>,
  recipient: NonNullable<ActivityItem["recipient"]>,
  status: ActivityItem["status"] = "sent",
): ActivityItem => ({ kind: "notification", event, recipient, status, at });

describe("activityLabel", () => {
  test("reminders, from each point of view", () => {
    expect(activityLabel(reminder("sent"), "owner")).toBe("Reminder sent");
    expect(activityLabel(reminder("sent"), "borrower")).toBe("Reminder sent to you");
    expect(activityLabel(reminder("failed"), "admin")).toBe("Overdue reminder failed");
  });

  test("notifications say 'you' for the viewer's own emails", () => {
    expect(activityLabel(notification("loan_requested", "owner"), "borrower")).toBe("The owner was emailed about the request");
    expect(activityLabel(notification("loan_approved", "borrower"), "owner")).toBe("The borrower was emailed about the approval");
    expect(activityLabel(notification("loan_requested", "owner"), "owner")).toBe("You were emailed about the request");
    expect(activityLabel(notification("loan_approved", "borrower", "pending"), "owner")).toBe(
      "Emailing the borrower about the approval…",
    );
    expect(activityLabel(notification("loan_cancelled", "owner", "failed"), "admin")).toBe(
      "Couldn't email the owner about the cancellation",
    );
  });
});

describe("timeAgo", () => {
  const now = Date.parse("2026-12-17T12:00:00Z");
  test.each([
    [now - 20_000, "just now"],
    [now - 5 * 60_000, "5 minutes ago"],
    [now - 3 * 3_600_000, "3 hours ago"],
    [now - 86_400_000, "yesterday"],
    [now - 2 * 86_400_000, "2 days ago"],
    [now + 60_000, "just now"],
  ])("%s -> %s", (when, label) => {
    expect(timeAgo(when, now)).toBe(label);
  });
});

describe("parseIdempotencyKey", () => {
  test("recovers notification and reminder details", () => {
    expect(parseIdempotencyKey("notify:abc:loan_declined:borrower")).toEqual({
      kind: "notification",
      event: "loan_declined",
      recipient: "borrower",
    });
    expect(parseIdempotencyKey("reminder:abc:2026-12-17")).toEqual({ kind: "reminder", date: "2026-12-17" });
  });
  test.each(["notify:abc:loan_lost:owner", "reminder:abc:2026-02-30", "other:abc", ""])("rejects %j", (key) => {
    expect(parseIdempotencyKey(key)).toBeNull();
  });
});
