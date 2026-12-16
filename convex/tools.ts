import { v } from "convex/values";
import type { Id } from "./_generated/dataModel";
import { mutation, query } from "./_generated/server";
import { requireOwner, requireUser } from "./lib/auth";
import { appError } from "./lib/errors";
import {
  assertToday,
  deleteTool,
  getToolOrThrow,
  hasOutstandingApprovedLoan,
  onLoanToolIds,
} from "./lib/loans";
import { cleanText, LIMITS } from "./lib/text";
import { categoryValidator, conditionValidator } from "./schema";

const PUBLIC_LIST_LIMIT = 100;
const SIGNED_IN_LIST_LIMIT = 200;
const MY_LIST_LIMIT = 200;

/**
 * Public, unauthenticated list for the landing page.
 * Deliberately returns only name, category and availability: no ids, owner
 * details, condition or description. The return validator enforces that, so
 * adding a field here fails loudly instead of leaking silently.
 */
export const listPublic = query({
  args: { today: v.string() },
  returns: v.array(
    v.object({ name: v.string(), category: categoryValidator, available: v.boolean() }),
  ),
  handler: async (ctx, { today }) => {
    assertToday(today);
    const onLoan = await onLoanToolIds(ctx, today);
    const tools = await ctx.db.query("tools").order("desc").take(PUBLIC_LIST_LIMIT);
    return tools.map((tool) => ({
      name: tool.name,
      category: tool.category,
      available: !onLoan.has(tool._id),
    }));
  },
});

/** All tools for signed-in users, optionally filtered by category. */
export const listAll = query({
  args: { today: v.string(), category: v.optional(categoryValidator) },
  returns: v.array(
    v.object({
      _id: v.id("tools"),
      name: v.string(),
      category: categoryValidator,
      condition: conditionValidator,
      description: v.string(),
      available: v.boolean(),
      isMine: v.boolean(),
      ownerTrustedLender: v.boolean(),
    }),
  ),
  handler: async (ctx, { today, category }) => {
    const me = await requireUser(ctx);
    assertToday(today);
    const onLoan = await onLoanToolIds(ctx, today);

    const tools =
      category === undefined
        ? await ctx.db.query("tools").order("desc").take(SIGNED_IN_LIST_LIMIT)
        : await ctx.db
            .query("tools")
            .withIndex("by_category", (q) => q.eq("category", category))
            .order("desc")
            .take(SIGNED_IN_LIST_LIMIT);

    // Owner rows are read only for the Trusted Lender badge; no owner identity
    // is returned.
    const trustedByOwner = new Map<Id<"users">, boolean>();
    for (const tool of tools) {
      if (!trustedByOwner.has(tool.ownerId)) {
        const owner = await ctx.db.get("users", tool.ownerId);
        trustedByOwner.set(tool.ownerId, owner?.trustedLender ?? false);
      }
    }

    return tools.map((tool) => ({
      _id: tool._id,
      name: tool.name,
      category: tool.category,
      condition: tool.condition,
      description: tool.description,
      available: !onLoan.has(tool._id),
      isMine: tool.ownerId === me._id,
      ownerTrustedLender: trustedByOwner.get(tool.ownerId) ?? false,
    }));
  },
});

/** The caller's own listings. */
export const listMine = query({
  args: { today: v.string() },
  returns: v.array(
    v.object({
      _id: v.id("tools"),
      name: v.string(),
      category: categoryValidator,
      condition: conditionValidator,
      description: v.string(),
      available: v.boolean(),
      createdAt: v.number(),
    }),
  ),
  handler: async (ctx, { today }) => {
    const me = await requireUser(ctx);
    assertToday(today);
    const onLoan = await onLoanToolIds(ctx, today);
    const tools = await ctx.db
      .query("tools")
      .withIndex("by_owner", (q) => q.eq("ownerId", me._id))
      .order("desc")
      .take(MY_LIST_LIMIT);
    return tools.map((tool) => ({
      _id: tool._id,
      name: tool.name,
      category: tool.category,
      condition: tool.condition,
      description: tool.description,
      available: !onLoan.has(tool._id),
      createdAt: tool.createdAt,
    }));
  },
});

export const create = mutation({
  args: {
    name: v.string(),
    category: categoryValidator,
    condition: conditionValidator,
    description: v.string(),
  },
  returns: v.id("tools"),
  handler: async (ctx, args) => {
    const me = await requireUser(ctx);
    return await ctx.db.insert("tools", {
      // ownerId is always the caller; it is never accepted as an argument.
      ownerId: me._id,
      name: cleanText(args.name, "Name", LIMITS.toolName),
      category: args.category,
      condition: args.condition,
      description: cleanText(args.description, "Description", LIMITS.toolDescription),
      createdAt: Date.now(),
    });
  },
});

export const update = mutation({
  args: {
    toolId: v.id("tools"),
    name: v.optional(v.string()),
    category: v.optional(categoryValidator),
    condition: v.optional(conditionValidator),
    description: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, { toolId, ...changes }) => {
    const tool = await getToolOrThrow(ctx, toolId);
    await requireOwner(ctx, tool.ownerId);
    await ctx.db.patch("tools", toolId, {
      ...(changes.name !== undefined && {
        name: cleanText(changes.name, "Name", LIMITS.toolName),
      }),
      ...(changes.category !== undefined && { category: changes.category }),
      ...(changes.condition !== undefined && { condition: changes.condition }),
      ...(changes.description !== undefined && {
        description: cleanText(changes.description, "Description", LIMITS.toolDescription),
      }),
    });
    return null;
  },
});

export const remove = mutation({
  args: { toolId: v.id("tools") },
  returns: v.null(),
  handler: async (ctx, { toolId }) => {
    const tool = await getToolOrThrow(ctx, toolId);
    await requireOwner(ctx, tool.ownerId);
    // Protects borrowers: an owner can't delete a tool someone has booked or
    // is holding. Admins can still remove it via admin.removeAnyListing.
    if (await hasOutstandingApprovedLoan(ctx, toolId)) {
      throw appError(
        "CONFLICT",
        "This tool has an approved loan. Mark it returned before deleting.",
      );
    }
    await deleteTool(ctx, tool);
    return null;
  },
});
