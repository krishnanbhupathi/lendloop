import type { FunctionReturnType } from "convex/server";
import type { api } from "@/convex/_generated/api";

export type ActivityItem = FunctionReturnType<typeof api.loans.listIncoming>[number]["activity"][number];

/** Whose screen this is: wording says "you" for the viewer's own emails. */
export type Viewer = "owner" | "borrower" | "admin";

const EVENT_NOUN: Record<NonNullable<ActivityItem["event"]>, string> = {
  loan_requested: "the request",
  loan_approved: "the approval",
  loan_declined: "the decline",
  loan_cancelled: "the cancellation",
  loan_returned: "the return",
};

function who(recipient: ActivityItem["recipient"], viewer: Viewer): string {
  if (recipient === viewer) return "you";
  return recipient === "owner" ? "the owner" : "the borrower";
}

function capitalise(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** Human wording for one activity item, without the time. */
export function activityLabel(item: ActivityItem, viewer: Viewer): string {
  if (item.kind === "reminder") {
    const to = viewer === "borrower" ? " to you" : "";
    if (item.status === "failed") return `Overdue reminder${to} failed`;
    if (item.status === "pending") return `Sending overdue reminder${to}`;
    return `Reminder sent${to}`;
  }
  const noun = item.event ? EVENT_NOUN[item.event] : "this loan";
  const recipient = who(item.recipient, viewer);
  switch (item.status) {
    case "sent":
      // "was emailed", not "emailed": the app sent it, not the person named.
      return recipient === "you" ? `You were emailed about ${noun}` : `${capitalise(recipient)} was emailed about ${noun}`;
    case "pending":
      return `Emailing ${recipient} about ${noun}…`;
    case "failed":
      return `Couldn't email ${recipient} about ${noun}`;
  }
}

const relative = new Intl.RelativeTimeFormat("en", { numeric: "auto" });

const UNITS: [Intl.RelativeTimeFormatUnit, number][] = [
  ["day", 86_400_000],
  ["hour", 3_600_000],
  ["minute", 60_000],
];

/** "just now", "5 minutes ago", "yesterday", "2 days ago". */
export function timeAgo(at: number, now: number): string {
  const elapsed = Math.max(0, now - at);
  for (const [unit, ms] of UNITS) {
    if (elapsed >= ms) return relative.format(-Math.floor(elapsed / ms), unit);
  }
  return "just now";
}
