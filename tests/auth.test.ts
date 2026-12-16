import { describe, expect, test } from "vitest";
import { requireAdmin, requireOwner, requireUser } from "../convex/lib/auth";
import { expectError, seedUser, setup } from "./helpers";

describe("requireUser", () => {
  test("rejects an unauthenticated caller", async () => {
    const t = setup();
    await expectError(t.run((ctx) => requireUser(ctx)), "UNAUTHENTICATED");
  });

  test("rejects a signed-in caller with no users row", async () => {
    const t = setup();
    const asGhost = t.withIdentity({ subject: "clerk_ghost" });
    await expectError(asGhost.run((ctx) => requireUser(ctx)), "USER_NOT_FOUND");
  });

  test("returns the caller's own users row", async () => {
    const t = setup();
    await seedUser(t, "clerk_other");
    const alice = await seedUser(t, "clerk_alice");
    const user = await alice.as.run((ctx) => requireUser(ctx));
    expect(user._id).toBe(alice.id);
  });
});

describe("requireAdmin", () => {
  test("rejects an unauthenticated caller", async () => {
    const t = setup();
    await expectError(t.run((ctx) => requireAdmin(ctx)), "UNAUTHENTICATED");
  });

  test("rejects a regular user", async () => {
    const t = setup();
    const alice = await seedUser(t, "clerk_alice", "user");
    await expectError(alice.as.run((ctx) => requireAdmin(ctx)), "FORBIDDEN");
  });

  test("rejects a regular user whose token claims admin", async () => {
    const t = setup();
    await seedUser(t, "clerk_alice", "user");
    const forged = t.withIdentity({ subject: "clerk_alice", role: "admin" });
    await expectError(forged.run((ctx) => requireAdmin(ctx)), "FORBIDDEN");
  });

  test("rejects a stored admin whose token no longer has the role", async () => {
    const t = setup();
    await seedUser(t, "clerk_admin", "admin");
    const demoted = t.withIdentity({ subject: "clerk_admin", role: "user" });
    await expectError(demoted.run((ctx) => requireAdmin(ctx)), "FORBIDDEN");
  });

  test("allows an admin", async () => {
    const t = setup();
    const admin = await seedUser(t, "clerk_admin", "admin");
    const user = await admin.as.run((ctx) => requireAdmin(ctx));
    expect(user._id).toBe(admin.id);
  });
});

describe("requireOwner", () => {
  test("rejects an unauthenticated caller", async () => {
    const t = setup();
    const alice = await seedUser(t, "clerk_alice");
    await expectError(t.run((ctx) => requireOwner(ctx, alice.id)), "UNAUTHENTICATED");
  });

  test("rejects a user who does not own the resource", async () => {
    const t = setup();
    const alice = await seedUser(t, "clerk_alice");
    const bob = await seedUser(t, "clerk_bob");
    await expectError(bob.as.run((ctx) => requireOwner(ctx, alice.id)), "FORBIDDEN");
  });

  test("does not let an admin act as owner", async () => {
    const t = setup();
    const alice = await seedUser(t, "clerk_alice");
    const admin = await seedUser(t, "clerk_admin", "admin");
    await expectError(admin.as.run((ctx) => requireOwner(ctx, alice.id)), "FORBIDDEN");
  });

  test("allows the owner", async () => {
    const t = setup();
    const alice = await seedUser(t, "clerk_alice");
    const user = await alice.as.run((ctx) => requireOwner(ctx, alice.id));
    expect(user._id).toBe(alice.id);
  });
});
