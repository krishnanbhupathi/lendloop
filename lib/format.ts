import type { Doc } from "@/convex/_generated/dataModel";

type Category = Doc<"tools">["category"];
type Condition = Doc<"tools">["condition"];
type LoanStatus = Doc<"loans">["status"];

// Record<Union, string> makes TypeScript flag a missing label when the schema
// gains a new value.
export const CATEGORY_LABELS: Record<Category, string> = {
  power_tools: "Power tools",
  garden: "Garden",
  kitchen: "Kitchen",
  camping: "Camping",
  cleaning: "Cleaning",
  other: "Other",
};

export const CATEGORIES = Object.keys(CATEGORY_LABELS) as Category[];

export const CONDITION_LABELS: Record<Condition, string> = {
  new: "New",
  good: "Good",
  fair: "Fair",
  worn: "Worn",
};

export const CONDITIONS = Object.keys(CONDITION_LABELS) as Condition[];

export const STATUS_LABELS: Record<LoanStatus, string> = {
  requested: "Pending",
  approved: "Approved",
  declined: "Declined",
  returned: "Returned",
  cancelled: "Cancelled",
};

/** The user's local calendar date. Server rules use their own clock. */
export function localToday(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

const dayFormat = new Intl.DateTimeFormat(undefined, {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});

/** Formats a YYYY-MM-DD calendar date without shifting it by timezone. */
export function formatDate(isoDate: string): string {
  return dayFormat.format(new Date(`${isoDate}T00:00:00Z`));
}

export function formatRange(startDate: string, endDate: string): string {
  return startDate === endDate
    ? formatDate(startDate)
    : `${formatDate(startDate)} – ${formatDate(endDate)}`;
}

export function isOverdue(loan: { status: LoanStatus; endDate: string }, today: string): boolean {
  return loan.status === "approved" && loan.endDate < today;
}

const momentFormat = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", year: "numeric" });

/** Formats a stored timestamp (e.g. returnedAt) as a date in the viewer's timezone. */
export function formatTimestampDate(ms: number): string {
  return momentFormat.format(new Date(ms));
}
