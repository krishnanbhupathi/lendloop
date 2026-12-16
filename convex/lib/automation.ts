// Pure rules for the Convex <-> n8n integration: who gets notified, retry
// timing and idempotency-key formats. No ctx here, so all of it is unit tested.

import { isIsoDate } from "./dates";

export type WebhookEvent =
  | "loan_requested"
  | "loan_approved"
  | "loan_declined"
  | "loan_cancelled"
  | "loan_returned";

export type Recipient = "owner" | "borrower";

/**
 * Request created -> the owner. Any answer or return -> the borrower.
 * A cancellation also tells the owner, so they stop planning around it.
 */
export function recipientsFor(event: WebhookEvent): Recipient[] {
  switch (event) {
    case "loan_requested":
      return ["owner"];
    case "loan_cancelled":
      return ["borrower", "owner"];
    case "loan_approved":
    case "loan_declined":
    case "loan_returned":
      return ["borrower"];
  }
}

/** Delays before retries 1, 2 and 3; the first attempt is immediate. */
export const RETRY_DELAYS_MS = [60_000, 5 * 60_000, 30 * 60_000] as const;
export const MAX_ATTEMPTS = RETRY_DELAYS_MS.length + 1;

/** Delay before the next attempt, or null once attempts are used up. */
export function retryDelayMs(attemptsSoFar: number): number | null {
  return RETRY_DELAYS_MS[attemptsSoFar - 1] ?? null;
}

export function notifyKey(loanId: string, event: WebhookEvent, recipient: Recipient): string {
  return `notify:${loanId}:${event}:${recipient}`;
}

export function reminderKey(loanId: string, isoDate: string): string {
  return `reminder:${loanId}:${isoDate}`;
}

export type AutomationEventType = "request_notification" | "overdue_reminder";

const NOTIFY_SUFFIX =
  /^(loan_requested|loan_approved|loan_declined|loan_cancelled|loan_returned):(owner|borrower)$/;

/**
 * A write-back's key must match its type and name the same loan as the body.
 * Otherwise a caller could pick keys freely and block (or overwrite) the
 * record for a different loan or day.
 */
export function isValidIdempotencyKey(
  type: AutomationEventType,
  key: string,
  loanId: string,
): boolean {
  if (type === "overdue_reminder") {
    const prefix = `reminder:${loanId}:`;
    return key.startsWith(prefix) && isIsoDate(key.slice(prefix.length));
  }
  const prefix = `notify:${loanId}:`;
  return key.startsWith(prefix) && NOTIFY_SUFFIX.test(key.slice(prefix.length));
}

/** Whole days between an end date and today (both YYYY-MM-DD). */
export function daysOverdue(endDate: string, today: string): number {
  return Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${endDate}T00:00:00Z`)) / 86_400_000);
}

export type ParsedKey =
  | { kind: "notification"; event: WebhookEvent; recipient: Recipient }
  | { kind: "reminder"; date: string };

/** Recovers what an automation event was about from its idempotency key. */
export function parseIdempotencyKey(key: string): ParsedKey | null {
  const notify = /^notify:[^:]+:(loan_requested|loan_approved|loan_declined|loan_cancelled|loan_returned):(owner|borrower)$/.exec(key);
  if (notify) {
    return { kind: "notification", event: notify[1] as WebhookEvent, recipient: notify[2] as Recipient };
  }
  const reminder = /^reminder:[^:]+:(\d{4}-\d{2}-\d{2})$/.exec(key);
  if (reminder && isIsoDate(reminder[1])) return { kind: "reminder", date: reminder[1] };
  return null;
}
