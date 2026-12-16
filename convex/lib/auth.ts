import { ConvexError } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";

type Ctx = QueryCtx | MutationCtx;

export type AuthErrorCode = "UNAUTHENTICATED" | "USER_NOT_FOUND" | "FORBIDDEN";

// ConvexError data reaches the client intact, so the UI can map codes to
// friendly messages without parsing strings. Messages stay generic on purpose.
function authError(code: AuthErrorCode, message: string): ConvexError<{
  code: AuthErrorCode;
  message: string;
}> {
  return new ConvexError({ code, message });
}

/**
 * Resolves the signed-in caller to their `users` row.
 * Identity comes only from the verified Clerk JWT, never from function args.
 */
export async function requireUser(ctx: Ctx): Promise<Doc<"users">> {
  const identity = await ctx.auth.getUserIdentity();
  if (identity === null) {
    throw authError("UNAUTHENTICATED", "You must be signed in.");
  }

  const user = await ctx.db
    .query("users")
    .withIndex("by_clerkId", (q) => q.eq("clerkId", identity.subject))
    .unique();
  if (user === null) {
    // The users row is created on first sign-in; until then the caller has no
    // role, so treat them as having no permissions at all.
    throw authError("USER_NOT_FOUND", "Your account is not set up yet.");
  }
  return user;
}

/** Caller must be signed in and hold the admin role (synced from Clerk). */
export async function requireAdmin(ctx: Ctx): Promise<Doc<"users">> {
  const user = await requireUser(ctx);
  if (user.role !== "admin") {
    throw authError("FORBIDDEN", "Admin access required.");
  }
  return user;
}

/**
 * Caller must be signed in and be the owner of the resource.
 * Pass the resource's stored owner id (e.g. `tool.ownerId`, `loan.ownerId`),
 * never an id supplied by the client.
 * Admins are not let through here: admin overrides go through `requireAdmin`
 * in dedicated functions so they are explicit and auditable.
 */
export async function requireOwner(
  ctx: Ctx,
  ownerId: Id<"users">,
): Promise<Doc<"users">> {
  const user = await requireUser(ctx);
  if (user._id !== ownerId) {
    throw authError("FORBIDDEN", "You can only change your own items.");
  }
  return user;
}
