import type { UserIdentity } from "convex/server";
import { v } from "convex/values";
import { mutation, query } from "./_generated/server";
import { roleFromIdentity } from "./lib/auth";
import { appError } from "./lib/errors";
import { LIMITS } from "./lib/text";

const MAX_EMAIL_LENGTH = 254;

function displayName(identity: UserIdentity): string {
  const raw =
    identity.name ?? identity.nickname ?? identity.preferredUsername ?? identity.givenName;
  const trimmed = raw?.trim() ?? "";
  // Identity fields come from Clerk, not the client, so clamp rather than reject.
  return trimmed.length > 0 ? trimmed.slice(0, LIMITS.userName.max) : "Neighbour";
}

/**
 * True only for an explicit "verified" claim. A quoted value in a Clerk JWT
 * template arrives as a string, so accept boolean true or the string "true".
 * Anything else, including a missing claim or the string "false", counts as
 * unverified.
 */
export function isEmailVerified(identity: UserIdentity): boolean {
  const claims: unknown[] = [identity.emailVerified, identity["email_verified"]];
  return claims.some((claim) => claim === true || claim === "true");
}

function notifyEmail(identity: UserIdentity): string | undefined {
  // Only notify addresses Clerk has verified, so nobody can sign up with
  // someone else's address and send them LendLoop mail.
  if (!isEmailVerified(identity)) return undefined;
  const email = identity.email?.trim();
  return email && email.length <= MAX_EMAIL_LENGTH ? email : undefined;
}

/**
 * Creates or refreshes the caller's users row from their verified Clerk token.
 * The client calls this after sign-in. It takes no arguments: name, email and
 * role all come from the JWT, so a client can't choose its own role.
 */
export const store = mutation({
  args: {},
  returns: v.id("users"),
  handler: async (ctx) => {
    const identity = await ctx.auth.getUserIdentity();
    if (identity === null) {
      throw appError("UNAUTHENTICATED", "You must be signed in.");
    }

    const fields = {
      name: displayName(identity),
      notifyEmail: notifyEmail(identity),
      role: roleFromIdentity(identity),
    };

    const existing = await ctx.db
      .query("users")
      .withIndex("by_clerkId", (q) => q.eq("clerkId", identity.subject))
      .unique();

    if (existing !== null) {
      // Re-sync on every sign-in so role changes in Clerk (both promotion and
      // demotion) and email changes reach Convex.
      await ctx.db.patch("users", existing._id, fields);
      return existing._id;
    }

    return await ctx.db.insert("users", {
      clerkId: identity.subject,
      trustedLender: false,
      ...fields,
    });
  },
});

/**
 * The caller's own profile for the UI, or null if signed out or not stored
 * yet. Returns null instead of throwing so the UI can call it unconditionally.
 */
export const me = query({
  args: {},
  returns: v.union(
    v.null(),
    v.object({
      _id: v.id("users"),
      name: v.string(),
      role: v.union(v.literal("user"), v.literal("admin")),
      trustedLender: v.boolean(),
    }),
  ),
  handler: async (ctx) => {
    const identity = await ctx.auth.getUserIdentity();
    if (identity === null) return null;
    const user = await ctx.db
      .query("users")
      .withIndex("by_clerkId", (q) => q.eq("clerkId", identity.subject))
      .unique();
    if (user === null) return null;
    return {
      _id: user._id,
      name: user.name,
      role: user.role,
      trustedLender: user.trustedLender,
    };
  },
});
