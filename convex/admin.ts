import { v } from "convex/values";
import { mutation, query } from "./_generated/server";
import { activityItemValidator, loanActivity } from "./lib/activity";
import { requireAdmin } from "./lib/auth";
import { appError } from "./lib/errors";
import { deleteTool, getToolOrThrow, REMOVED_TOOL_NAME } from "./lib/loans";
import { categoryValidator, loanStatusValidator, roleValidator } from "./schema";

const ADMIN_LIST_LIMIT = 200;

/**
 * Moderation: removes any listing, even one with an approved loan (unlike
 * tools.remove). Approved loans stay so the owner can still mark the tool
 * returned.
 */
export const removeAnyListing = mutation({
  args: { toolId: v.id("tools") },
  returns: v.null(),
  handler: async (ctx, { toolId }) => {
    await requireAdmin(ctx);
    const tool = await getToolOrThrow(ctx, toolId);
    await deleteTool(ctx, tool);
    return null;
  },
});

export const setTrustedLender = mutation({
  args: { userId: v.id("users"), trusted: v.boolean() },
  returns: v.null(),
  handler: async (ctx, { userId, trusted }) => {
    const admin = await requireAdmin(ctx);
    // An admin vouching for themselves would defeat the point of the badge.
    if (admin._id === userId) {
      throw appError("FORBIDDEN", "You can't change your own Trusted Lender status.");
    }
    const user = await ctx.db.get("users", userId);
    if (user === null) throw appError("NOT_FOUND", "That user no longer exists.");
    await ctx.db.patch("users", userId, { trustedLender: trusted });
    return null;
  },
});

/** Users for the Trusted Lender toggle. Emails are left out: admins don't need them here. */
export const listUsers = query({
  args: {},
  returns: v.array(
    v.object({
      _id: v.id("users"),
      name: v.string(),
      role: roleValidator,
      trustedLender: v.boolean(),
    }),
  ),
  handler: async (ctx) => {
    await requireAdmin(ctx);
    const users = await ctx.db.query("users").order("desc").take(ADMIN_LIST_LIMIT);
    return users.map((u) => ({
      _id: u._id,
      name: u.name,
      role: u.role,
      trustedLender: u.trustedLender,
    }));
  },
});

/** All listings with their owner's display name, for moderation. */
export const listListings = query({
  args: {},
  returns: v.array(
    v.object({
      _id: v.id("tools"),
      name: v.string(),
      category: categoryValidator,
      ownerName: v.string(),
      createdAt: v.number(),
    }),
  ),
  handler: async (ctx) => {
    await requireAdmin(ctx);
    const tools = await ctx.db.query("tools").order("desc").take(ADMIN_LIST_LIMIT);
    return Promise.all(
      tools.map(async (tool) => ({
        _id: tool._id,
        name: tool.name,
        category: tool.category,
        ownerName: (await ctx.db.get("users", tool.ownerId))?.name ?? "Unknown user",
        createdAt: tool.createdAt,
      })),
    );
  },
});

/** Every loan, newest first, for the admin overview. */
export const listAllLoans = query({
  args: {},
  returns: v.array(
    v.object({
      _id: v.id("loans"),
      toolId: v.id("tools"),
      toolName: v.string(),
      borrowerName: v.string(),
      ownerName: v.string(),
      startDate: v.string(),
      endDate: v.string(),
      status: loanStatusValidator,
      returnedAt: v.optional(v.number()),
      activity: v.array(activityItemValidator),
    }),
  ),
  handler: async (ctx) => {
    await requireAdmin(ctx);
    const loans = await ctx.db.query("loans").order("desc").take(ADMIN_LIST_LIMIT);
    return Promise.all(
      loans.map(async (loan) => {
        const [tool, borrower, owner] = await Promise.all([
          ctx.db.get("tools", loan.toolId),
          ctx.db.get("users", loan.borrowerId),
          ctx.db.get("users", loan.ownerId),
        ]);
        return {
          _id: loan._id,
          toolId: loan.toolId,
          toolName: tool?.name ?? REMOVED_TOOL_NAME,
          borrowerName: borrower?.name ?? "Unknown user",
          ownerName: owner?.name ?? "Unknown user",
          startDate: loan.startDate,
          endDate: loan.endDate,
          status: loan.status,
          returnedAt: loan.returnedAt,
          // Admins also see failure reasons, to troubleshoot delivery.
          activity: await loanActivity(ctx, loan._id, { includeDetail: true }),
        };
      }),
    );
  },
});
