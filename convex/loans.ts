import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { mutation, query, type QueryCtx } from "./_generated/server";
import { enqueueNotification } from "./automation";
import { activityItemValidator, loanActivity } from "./lib/activity";
import { requireOwner, requireUser } from "./lib/auth";
import { earliestBookableDate, loanRangeError, rangesOverlap } from "./lib/dates";
import { appError } from "./lib/errors";
import {
  assertStatus,
  getLoanOrThrow,
  getToolOrThrow,
  overlappingApprovedLoans,
  REMOVED_TOOL_NAME,
} from "./lib/loans";
import { cleanText, LIMITS } from "./lib/text";
import { loanStatusValidator } from "./schema";

const LIST_LIMIT = 100;

async function toolName(ctx: QueryCtx, toolId: Id<"tools">): Promise<string> {
  return (await ctx.db.get("tools", toolId))?.name ?? REMOVED_TOOL_NAME;
}

async function userName(ctx: QueryCtx, userId: Id<"users">): Promise<string> {
  return (await ctx.db.get("users", userId))?.name ?? "Unknown user";
}

export const request = mutation({
  args: { toolId: v.id("tools"), startDate: v.string(), endDate: v.string() },
  returns: v.id("loans"),
  handler: async (ctx, { toolId, startDate, endDate }) => {
    const me = await requireUser(ctx);

    const rangeError = loanRangeError(startDate, endDate, Date.now());
    if (rangeError !== null) throw appError("INVALID_INPUT", rangeError);

    const tool = await getToolOrThrow(ctx, toolId);
    if (tool.ownerId === me._id) {
      throw appError("INVALID_INPUT", "You can't borrow your own tool.");
    }

    const range = { startDate, endDate };
    if ((await overlappingApprovedLoans(ctx, toolId, range)).length > 0) {
      throw appError("CONFLICT", "The tool is already booked for some of those dates.");
    }

    // Stops a borrower from spamming the owner with duplicate requests.
    for await (const loan of ctx.db
      .query("loans")
      .withIndex("by_borrower", (q) => q.eq("borrowerId", me._id))) {
      if (loan.toolId === toolId && loan.status === "requested" && rangesOverlap(loan, range)) {
        throw appError("CONFLICT", "You already have a pending request for those dates.");
      }
    }

    const loanId = await ctx.db.insert("loans", {
      toolId,
      borrowerId: me._id,
      ownerId: tool.ownerId,
      startDate,
      endDate,
      status: "requested",
    });
    await enqueueNotification(ctx, loanId, "loan_requested");
    return loanId;
  },
});

export const approve = mutation({
  args: { loanId: v.id("loans"), pickupNote: v.optional(v.string()) },
  returns: v.null(),
  handler: async (ctx, { loanId, pickupNote }) => {
    const loan = await getLoanOrThrow(ctx, loanId);
    await requireOwner(ctx, loan.ownerId);
    assertStatus(loan, "requested", "approved");
    if (loan.endDate < earliestBookableDate(Date.now())) {
      throw appError("CONFLICT", "This request's dates have already passed.");
    }
    // Checked again at approval because another request for the same dates
    // may have been approved since this one was made. Mutations are
    // serialisable, so two concurrent approvals can't both pass this check.
    if ((await overlappingApprovedLoans(ctx, loan.toolId, loan, loanId)).length > 0) {
      throw appError("CONFLICT", "Another loan is already approved for those dates.");
    }
    const note = pickupNote === undefined ? "" : cleanText(pickupNote, "Pickup note", LIMITS.pickupNote);
    await ctx.db.patch("loans", loanId, {
      status: "approved",
      ...(note.length > 0 && { pickupNote: note }),
    });
    // The note is deliberately not part of the notification payload.
    await enqueueNotification(ctx, loanId, "loan_approved");

    // Other pending requests for these dates can no longer be approved, so
    // decline them now rather than leave borrowers waiting.
    for await (const other of ctx.db
      .query("loans")
      .withIndex("by_tool", (q) => q.eq("toolId", loan.toolId))) {
      if (other._id !== loanId && other.status === "requested" && rangesOverlap(other, loan)) {
        await ctx.db.patch("loans", other._id, { status: "declined" });
        await enqueueNotification(ctx, other._id, "loan_declined");
      }
    }
    return null;
  },
});

export const decline = mutation({
  args: { loanId: v.id("loans") },
  returns: v.null(),
  handler: async (ctx, { loanId }) => {
    const loan = await getLoanOrThrow(ctx, loanId);
    await requireOwner(ctx, loan.ownerId);
    assertStatus(loan, "requested", "declined");
    await ctx.db.patch("loans", loanId, { status: "declined" });
    await enqueueNotification(ctx, loanId, "loan_declined");
    return null;
  },
});

/** The owner confirms they have the tool back. */
export const markReturned = mutation({
  args: { loanId: v.id("loans") },
  returns: v.null(),
  handler: async (ctx, { loanId }) => {
    const loan = await getLoanOrThrow(ctx, loanId);
    await requireOwner(ctx, loan.ownerId);
    assertStatus(loan, "approved", "marked returned");
    // The pickup note has served its purpose; don't keep it around.
    await ctx.db.patch("loans", loanId, { status: "returned", returnedAt: Date.now(), pickupNote: undefined });
    await enqueueNotification(ctx, loanId, "loan_returned");
    return null;
  },
});

/** The borrower withdraws a request that hasn't been answered yet. */
export const cancel = mutation({
  args: { loanId: v.id("loans") },
  returns: v.null(),
  handler: async (ctx, { loanId }) => {
    const loan = await getLoanOrThrow(ctx, loanId);
    await requireOwner(ctx, loan.borrowerId);
    assertStatus(loan, "requested", "cancelled");
    await ctx.db.patch("loans", loanId, { status: "cancelled" });
    await enqueueNotification(ctx, loanId, "loan_cancelled");
    return null;
  },
});

const loanRowFields = {
  _id: v.id("loans"),
  toolId: v.id("tools"),
  toolName: v.string(),
  startDate: v.string(),
  endDate: v.string(),
  status: loanStatusValidator,
  returnedAt: v.optional(v.number()),
  activity: v.array(activityItemValidator),
};

async function baseRow(ctx: QueryCtx, loan: Doc<"loans">) {
  return {
    _id: loan._id,
    toolId: loan.toolId,
    toolName: await toolName(ctx, loan.toolId),
    startDate: loan.startDate,
    endDate: loan.endDate,
    status: loan.status,
    returnedAt: loan.returnedAt,
    activity: await loanActivity(ctx, loan._id),
  };
}

/**
 * Pickup details are shared only once the owner has approved, and only for
 * as long as the loan is out: never while pending, declined or cancelled.
 */
function pickupDetailsVisible(loan: Doc<"loans">): boolean {
  return loan.status === "approved";
}

/**
 * Loans the caller asked to borrow. The owner's display name and pickup note
 * are included only for the caller's own approved loans; nothing else about
 * the owner is ever returned.
 */
export const listMyRequests = query({
  args: {},
  returns: v.array(
    v.object({ ...loanRowFields, ownerName: v.optional(v.string()), pickupNote: v.optional(v.string()) }),
  ),
  handler: async (ctx) => {
    const me = await requireUser(ctx);
    const loans = await ctx.db
      .query("loans")
      .withIndex("by_borrower", (q) => q.eq("borrowerId", me._id))
      .order("desc")
      .take(LIST_LIMIT);
    return Promise.all(
      loans.map(async (loan) => ({
        ...(await baseRow(ctx, loan)),
        ...(pickupDetailsVisible(loan) && {
          ownerName: await userName(ctx, loan.ownerId),
          ...(loan.pickupNote !== undefined && { pickupNote: loan.pickupNote }),
        }),
      })),
    );
  },
});

/** Requests and loans on the caller's tools, with the borrower's name only. */
export const listIncoming = query({
  args: {},
  returns: v.array(v.object({ ...loanRowFields, borrowerName: v.string(), pickupNote: v.optional(v.string()) })),
  handler: async (ctx) => {
    const me = await requireUser(ctx);
    const loans = await ctx.db
      .query("loans")
      .withIndex("by_owner", (q) => q.eq("ownerId", me._id))
      .order("desc")
      .take(LIST_LIMIT);
    return Promise.all(
      loans.map(async (loan) => ({
        ...(await baseRow(ctx, loan)),
        borrowerName: await userName(ctx, loan.borrowerId),
        // The owner wrote it; they see it while the loan is out.
        ...(pickupDetailsVisible(loan) && loan.pickupNote !== undefined && { pickupNote: loan.pickupNote }),
      })),
    );
  },
});
