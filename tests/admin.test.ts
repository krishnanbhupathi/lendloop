import { describe, expect, test } from "vitest";
import { api } from "../convex/_generated/api";
import { expectError, inDays, sampleTool, seedUser, setup } from "./helpers";

async function scenario() {
  const t = setup();
  const admin = await seedUser(t, "clerk_admin", "admin");
  const alice = await seedUser(t, "clerk_alice");
  const bob = await seedUser(t, "clerk_bob");
  const toolId = await alice.as.mutation(api.tools.create, sampleTool);
  return { t, admin, alice, bob, toolId };
}

describe("admin functions reject non-admins", () => {
  test("a regular user can't call any admin function", async () => {
    const { alice, bob, toolId } = await scenario();
    await expectError(bob.as.mutation(api.admin.removeAnyListing, { toolId }), "FORBIDDEN");
    await expectError(
      alice.as.mutation(api.admin.setTrustedLender, { userId: alice.id, trusted: true }),
      "FORBIDDEN",
    );
    await expectError(alice.as.query(api.admin.listUsers, {}), "FORBIDDEN");
    await expectError(alice.as.query(api.admin.listAllLoans, {}), "FORBIDDEN");
  });

  test("signed-out callers are rejected", async () => {
    const { t, toolId } = await scenario();
    await expectError(t.mutation(api.admin.removeAnyListing, { toolId }), "UNAUTHENTICATED");
    await expectError(t.query(api.admin.listAllLoans, {}), "UNAUTHENTICATED");
  });

  test("a stored admin whose Clerk role was removed is rejected", async () => {
    const { t } = await scenario();
    const demoted = t.withIdentity({ subject: "clerk_admin", role: "user" });
    await expectError(demoted.query(api.admin.listUsers, {}), "FORBIDDEN");
  });
});

describe("admin abilities", () => {
  test("can remove any listing, even with an approved loan", async () => {
    const { t, admin, alice, bob, toolId } = await scenario();
    const loanId = await bob.as.mutation(api.loans.request, { toolId, startDate: inDays(1), endDate: inDays(2) });
    await alice.as.mutation(api.loans.approve, { loanId });
    await admin.as.mutation(api.admin.removeAnyListing, { toolId });
    expect(await t.run((ctx) => ctx.db.get("tools", toolId))).toBeNull();
    // The approved loan survives so the owner can still close it out.
    await alice.as.mutation(api.loans.markReturned, { loanId });
  });

  test("can set and unset Trusted Lender", async () => {
    const { t, admin, alice } = await scenario();
    await admin.as.mutation(api.admin.setTrustedLender, { userId: alice.id, trusted: true });
    expect((await t.run((ctx) => ctx.db.get("users", alice.id)))?.trustedLender).toBe(true);
    const listed = await alice.as.query(api.tools.listAll, { today: inDays(0) });
    expect(listed[0].ownerTrustedLender).toBe(true);
    await admin.as.mutation(api.admin.setTrustedLender, { userId: alice.id, trusted: false });
    expect((await t.run((ctx) => ctx.db.get("users", alice.id)))?.trustedLender).toBe(false);
  });

  test("can't change their own Trusted Lender status, in either direction", async () => {
    const { t, admin } = await scenario();
    await expectError(
      admin.as.mutation(api.admin.setTrustedLender, { userId: admin.id, trusted: true }),
      "FORBIDDEN",
    );
    // Even if it was set some other way, they can't remove it themselves either.
    await t.run((ctx) => ctx.db.patch("users", admin.id, { trustedLender: true }));
    await expectError(
      admin.as.mutation(api.admin.setTrustedLender, { userId: admin.id, trusted: false }),
      "FORBIDDEN",
    );
    expect((await t.run((ctx) => ctx.db.get("users", admin.id)))?.trustedLender).toBe(true);
  });

  test("can view all loans and users, without emails", async () => {
    const { admin, bob, toolId } = await scenario();
    await bob.as.mutation(api.loans.request, { toolId, startDate: inDays(1), endDate: inDays(2) });
    const loans = await admin.as.query(api.admin.listAllLoans, {});
    expect(loans).toHaveLength(1);
    expect(loans[0]).toMatchObject({ toolName: sampleTool.name, borrowerName: "clerk_bob", ownerName: "clerk_alice" });
    const users = await admin.as.query(api.admin.listUsers, {});
    expect(users).toHaveLength(3);
    expect(Object.keys(users[0])).not.toContain("notifyEmail");
  });
});
