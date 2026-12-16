import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { enqueueNotification } from "../automation";
import { isIsoDate, rangesOverlap } from "./dates";
import { appError } from "./errors";

type Ctx = QueryCtx | MutationCtx;

/** `today` comes from the client (queries must not read the clock), so check it. */
export function assertToday(today: string): void {
  if (!isIsoDate(today)) {
    throw appError("INVALID_INPUT", "today must be a YYYY-MM-DD date.");
  }
}

/**
 * Ids of tools that are out right now: an approved loan has started and the
 * tool has not been returned. Overdue loans stay "approved" until returned, so
 * an overdue tool correctly shows as unavailable.
 * Scans only approved loans, which shrink as loans are returned.
 */
export async function onLoanToolIds(ctx: Ctx, today: string): Promise<Set<Id<"tools">>> {
  return new Set((await onLoanUntil(ctx, today)).keys());
}

/** Same as onLoanToolIds, with the end date of the loan each tool is out on. */
export async function onLoanUntil(ctx: Ctx, today: string): Promise<Map<Id<"tools">, string>> {
  const until = new Map<Id<"tools">, string>();
  const approved = ctx.db
    .query("loans")
    .withIndex("by_status_endDate", (q) => q.eq("status", "approved"));
  for await (const loan of approved) {
    if (loan.startDate <= today) until.set(loan.toolId, loan.endDate);
  }
  return until;
}

/** Approved loans on this tool whose dates overlap the given range. */
export async function overlappingApprovedLoans(
  ctx: Ctx,
  toolId: Id<"tools">,
  range: { startDate: string; endDate: string },
  excludeLoanId?: Id<"loans">,
): Promise<Doc<"loans">[]> {
  const overlapping: Doc<"loans">[] = [];
  // Iterate rather than take(n): a missed approved loan would allow a double
  // booking, and one tool's loan history stays small.
  for await (const loan of ctx.db
    .query("loans")
    .withIndex("by_tool", (q) => q.eq("toolId", toolId))) {
    if (
      loan._id !== excludeLoanId &&
      loan.status === "approved" &&
      rangesOverlap(loan, range)
    ) {
      overlapping.push(loan);
    }
  }
  return overlapping;
}

/** Loads a loan or throws NOT_FOUND. */
export async function getLoanOrThrow(ctx: Ctx, loanId: Id<"loans">): Promise<Doc<"loans">> {
  const loan = await ctx.db.get("loans", loanId);
  if (loan === null) throw appError("NOT_FOUND", "That request no longer exists.");
  return loan;
}

/** Loads a tool or throws NOT_FOUND. */
export async function getToolOrThrow(ctx: Ctx, toolId: Id<"tools">): Promise<Doc<"tools">> {
  const tool = await ctx.db.get("tools", toolId);
  if (tool === null) throw appError("NOT_FOUND", "That tool no longer exists.");
  return tool;
}

export function assertStatus(
  loan: Doc<"loans">,
  expected: Doc<"loans">["status"],
  action: string,
): void {
  if (loan.status !== expected) {
    throw appError("CONFLICT", `Only ${expected} loans can be ${action} (this one is ${loan.status}).`);
  }
}

/**
 * Deletes a tool. Pending requests on it are cancelled so borrowers aren't
 * left waiting on a listing that no longer exists. Loan rows are kept as
 * history; readers show a removed tool as "Removed listing".
 */
export async function deleteTool(ctx: MutationCtx, tool: Doc<"tools">): Promise<void> {
  for await (const loan of ctx.db
    .query("loans")
    .withIndex("by_tool", (q) => q.eq("toolId", tool._id))) {
    if (loan.status === "requested") {
      await ctx.db.patch("loans", loan._id, { status: "cancelled" });
      await enqueueNotification(ctx, loan._id, "loan_cancelled");
    }
  }
  await ctx.db.delete("tools", tool._id);
}

export async function hasOutstandingApprovedLoan(
  ctx: Ctx,
  toolId: Id<"tools">,
): Promise<boolean> {
  for await (const loan of ctx.db
    .query("loans")
    .withIndex("by_tool", (q) => q.eq("toolId", toolId))) {
    if (loan.status === "approved") return true;
  }
  return false;
}

export const REMOVED_TOOL_NAME = "Removed listing";
