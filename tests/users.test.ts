import { describe, expect, test } from "vitest";
import { api } from "../convex/_generated/api";
import { expectError, setup } from "./helpers";

describe("users.store", () => {
  test("rejects an unauthenticated caller", async () => {
    const t = setup();
    await expectError(t.mutation(api.users.store, {}), "UNAUTHENTICATED");
  });

  test("creates the row from the token with role user by default", async () => {
    const t = setup();
    const asAlice = t.withIdentity({
      subject: "clerk_alice",
      name: "Alice",
      email: "alice@example.com",
      emailVerified: true,
    });
    const id = await asAlice.mutation(api.users.store, {});
    const row = await t.run((ctx) => ctx.db.get("users", id));
    expect(row).toMatchObject({
      clerkId: "clerk_alice",
      name: "Alice",
      notifyEmail: "alice@example.com",
      role: "user",
      trustedLender: false,
    });
  });

  test("takes admin only from an exact 'admin' role claim", async () => {
    const t = setup();
    const adminId = await t
      .withIdentity({ subject: "clerk_admin", role: "admin" })
      .mutation(api.users.store, {});
    const oddId = await t
      .withIdentity({ subject: "clerk_odd", role: "Admin " })
      .mutation(api.users.store, {});
    const [admin, odd] = await t.run(async (ctx) => [
      await ctx.db.get("users", adminId),
      await ctx.db.get("users", oddId),
    ]);
    expect(admin?.role).toBe("admin");
    expect(odd?.role).toBe("user");
  });

  test("is idempotent and re-syncs role on the next sign-in", async () => {
    const t = setup();
    const first = await t
      .withIdentity({ subject: "clerk_alice", role: "admin" })
      .mutation(api.users.store, {});
    const second = await t
      .withIdentity({ subject: "clerk_alice", role: "user" })
      .mutation(api.users.store, {});
    expect(second).toBe(first);
    const rows = await t.run((ctx) => ctx.db.query("users").collect());
    expect(rows).toHaveLength(1);
    expect(rows[0].role).toBe("user");
  });

  // Regression: a session token without template claims synced the admin as
  // "user"; once the template token arrives, the row must be promoted.
  test("promotes a row stored as user when the token later carries role admin", async () => {
    const t = setup();
    const sessionTokenOnly = t.withIdentity({ subject: "clerk_admin" });
    const id = await sessionTokenOnly.mutation(api.users.store, {});
    expect((await sessionTokenOnly.query(api.users.me, {}))?.role).toBe("user");

    const templateToken = t.withIdentity({ subject: "clerk_admin", name: "Ada", role: "admin" });
    expect(await templateToken.mutation(api.users.store, {})).toBe(id);
    expect(await templateToken.query(api.users.me, {})).toMatchObject({ name: "Ada", role: "admin" });
    await templateToken.query(api.admin.listUsers, {});
  });

  test("keeps trustedLender when re-syncing", async () => {
    const t = setup();
    const id = await t.withIdentity({ subject: "clerk_alice" }).mutation(api.users.store, {});
    await t.run((ctx) => ctx.db.patch("users", id, { trustedLender: true }));
    await t.withIdentity({ subject: "clerk_alice" }).mutation(api.users.store, {});
    expect((await t.run((ctx) => ctx.db.get("users", id)))?.trustedLender).toBe(true);
  });

  // The Clerk template quotes email_verified, so the claim may arrive as a
  // string. Cast because UserIdentity types it as boolean.
  const asClaim = (value: unknown) => value as boolean;

  test.each([
    ["boolean true", { emailVerified: true }],
    ['string "true"', { emailVerified: asClaim("true") }],
    ['raw email_verified "true"', { email_verified: "true" }],
  ])("stores the email when verified as %s", async (_label, claim) => {
    const t = setup();
    const id = await t
      .withIdentity({ subject: "clerk_alice", email: "x@example.com", ...claim })
      .mutation(api.users.store, {});
    expect((await t.run((ctx) => ctx.db.get("users", id)))?.notifyEmail).toBe("x@example.com");
  });

  test.each([
    ["boolean false", { emailVerified: false }],
    ['string "false"', { emailVerified: asClaim("false") }],
    ['raw email_verified "false"', { email_verified: "false" }],
    ["a missing claim", {}],
  ])("does not store the email when verification is %s", async (_label, claim) => {
    const t = setup();
    const id = await t
      .withIdentity({ subject: "clerk_alice", email: "x@example.com", ...claim })
      .mutation(api.users.store, {});
    expect((await t.run((ctx) => ctx.db.get("users", id)))?.notifyEmail).toBeUndefined();
  });
});

describe("users.me", () => {
  test("returns null when signed out or not stored, never throws", async () => {
    const t = setup();
    expect(await t.query(api.users.me, {})).toBeNull();
    expect(await t.withIdentity({ subject: "clerk_new" }).query(api.users.me, {})).toBeNull();
  });

  test("returns the caller's profile without email", async () => {
    const t = setup();
    const asAlice = t.withIdentity({ subject: "clerk_alice", name: "Alice", email: "a@example.com" });
    await asAlice.mutation(api.users.store, {});
    const me = await asAlice.query(api.users.me, {});
    expect(Object.keys(me ?? {}).sort()).toEqual(["_id", "name", "role", "trustedLender"]);
  });
});
