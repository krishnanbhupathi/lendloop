import type { UserIdentity } from "convex/server";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { appError } from "./errors";

type Ctx = QueryCtx | MutationCtx;

/**
 * Role carried in the Clerk JWT ("role": "{{user.public_metadata.role}}").
 * Anything other than exactly "admin" is a regular user, so a missing or
 * malformed claim can never grant privileges.
 */
export function roleFromIdentity(identity: UserIdentity): "user" | "admin" {
  return identity.role === "admin" ? "admin" : "user";
}

/**
 * Resolves the signed-in caller to their `users` row.
 * Identity comes only from the verified Clerk JWT, never from function args.
 */
export async function requireUser(ctx: Ctx): Promise<Doc<"users">> {
  const identity = await ctx.auth.getUserIdentity();
  if (identity === null) {
    throw appError("UNAUTHENTICATED", "You must be signed in.");
  }

  const user = await ctx.db
    .query("users")
    .withIndex("by_clerkId", (q) => q.eq("clerkId", identity.subject))
    .unique();
  if (user === null) {
    // The users row is created by users.store on sign-in; until then the
    // caller has no role, so treat them as having no permissions at all.
    throw appError("USER_NOT_FOUND", "Your account is not set up yet.");
  }
  return user;
}

/**
 * Caller must be an admin both in the stored row and in the current token.
 * The stored role is only refreshed by users.store, so also checking the
 * short-lived JWT means removing the role in Clerk takes effect immediately.
 */
export async function requireAdmin(ctx: Ctx): Promise<Doc<"users">> {
  const user = await requireUser(ctx);
  const identity = await ctx.auth.getUserIdentity();
  if (
    user.role !== "admin" ||
    identity === null ||
    roleFromIdentity(identity) !== "admin"
  ) {
    throw appError("FORBIDDEN", "Admin access required.");
  }
  return user;
}

/**
 * Caller must be the user who owns the resource: the tool owner for listings
 * and incoming requests, or the borrower for their own request.
 * Pass the id stored on the document (e.g. `tool.ownerId`, `loan.borrowerId`),
 * never an id supplied by the client.
 * Admins are not let through here: admin overrides go through `requireAdmin`
 * in dedicated functions so they are explicit.
 */
export async function requireOwner(
  ctx: Ctx,
  ownerId: Id<"users">,
): Promise<Doc<"users">> {
  const user = await requireUser(ctx);
  if (user._id !== ownerId) {
    throw appError("FORBIDDEN", "You can only change your own items.");
  }
  return user;
}
