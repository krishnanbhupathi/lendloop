import { describe, expect, test } from "vitest";
import { api } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import { expectError, inDays, sampleTool, seedUser, setup, type T } from "./helpers";

/** Alice owns a drill; Bob and Carol are neighbours. */
async function scenario() {
  const t = setup();
  const alice = await seedUser(t, "clerk_alice");
  const bob = await seedUser(t, "clerk_bob");
  const carol = await seedUser(t, "clerk_carol");
  const toolId = await alice.as.mutation(api.tools.create, sampleTool);
  return { t, alice, bob, carol, toolId };
}

async function status(t: T, loanId: Id<"loans">) {
  return (await t.run((ctx) => ctx.db.get("loans", loanId)))?.status;
}

describe("loans.request", () => {
  test("requires sign-in", async () => {
    const { t, toolId } = await scenario();
    await expectError(
      t.mutation(api.loans.request, { toolId, startDate: inDays(1), endDate: inDays(2) }),
      "UNAUTHENTICATED",
    );
  });

  test("records the caller as borrower and the tool's owner as owner", async () => {
    const { t, alice, bob, toolId } = await scenario();
    const loanId = await bob.as.mutation(api.loans.request, { toolId, startDate: inDays(1), endDate: inDays(2) });
    const loan = await t.run((ctx) => ctx.db.get("loans", loanId));
    expect(loan).toMatchObject({ borrowerId: bob.id, ownerId: alice.id, status: "requested" });
  });

  test.each([
    ["in the past", -2, 1],
    ["with start after end", 3, 2],
  ])("rejects a range %s", async (_label, start, end) => {
    const { bob, toolId } = await scenario();
    await expectError(
      bob.as.mutation(api.loans.request, { toolId, startDate: inDays(start), endDate: inDays(end) }),
      "INVALID_INPUT",
    );
  });

  test("rejects borrowing your own tool", async () => {
    const { alice, toolId } = await scenario();
    await expectError(
      alice.as.mutation(api.loans.request, { toolId, startDate: inDays(1), endDate: inDays(2) }),
      "INVALID_INPUT",
    );
  });

  test("rejects dates overlapping an approved loan", async () => {
    const { alice, bob, carol, toolId } = await scenario();
    const loanId = await bob.as.mutation(api.loans.request, { toolId, startDate: inDays(2), endDate: inDays(4) });
    await alice.as.mutation(api.loans.approve, { loanId });
    await expectError(
      carol.as.mutation(api.loans.request, { toolId, startDate: inDays(4), endDate: inDays(6) }),
      "CONFLICT",
    );
    // The day after the loan ends is free.
    await carol.as.mutation(api.loans.request, { toolId, startDate: inDays(5), endDate: inDays(6) });
  });

  test("rejects a duplicate pending request from the same borrower", async () => {
    const { bob, toolId } = await scenario();
    await bob.as.mutation(api.loans.request, { toolId, startDate: inDays(1), endDate: inDays(3) });
    await expectError(
      bob.as.mutation(api.loans.request, { toolId, startDate: inDays(2), endDate: inDays(2) }),
      "CONFLICT",
    );
  });
});

describe("owner actions: approve, decline, markReturned", () => {
  test("a non-owner can't approve, decline or mark returned, including the borrower", async () => {
    const { t, bob, carol, toolId } = await scenario();
    const loanId = await bob.as.mutation(api.loans.request, { toolId, startDate: inDays(1), endDate: inDays(2) });
    for (const who of [bob, carol]) {
      await expectError(who.as.mutation(api.loans.approve, { loanId }), "FORBIDDEN");
      await expectError(who.as.mutation(api.loans.decline, { loanId }), "FORBIDDEN");
      await expectError(who.as.mutation(api.loans.markReturned, { loanId }), "FORBIDDEN");
    }
    expect(await status(t, loanId)).toBe("requested");
  });

  test("an admin can't approve on someone else's tool", async () => {
    const { t, bob, toolId } = await scenario();
    const admin = await seedUser(t, "clerk_admin", "admin");
    const loanId = await bob.as.mutation(api.loans.request, { toolId, startDate: inDays(1), endDate: inDays(2) });
    await expectError(admin.as.mutation(api.loans.approve, { loanId }), "FORBIDDEN");
  });

  test("overlapping approvals are rejected", async () => {
    const { t, alice, bob, carol, toolId } = await scenario();
    const first = await bob.as.mutation(api.loans.request, { toolId, startDate: inDays(1), endDate: inDays(3) });
    const second = await carol.as.mutation(api.loans.request, { toolId, startDate: inDays(3), endDate: inDays(5) });
    // Force the second back to "requested" to simulate a stale request that
    // escaped auto-decline, so the approval-time overlap check is exercised.
    await alice.as.mutation(api.loans.approve, { loanId: first });
    await t.run((ctx) => ctx.db.patch("loans", second, { status: "requested" }));
    await expectError(alice.as.mutation(api.loans.approve, { loanId: second }), "CONFLICT");
  });

  test("approving declines other pending requests for overlapping dates only", async () => {
    const { t, alice, bob, carol, toolId } = await scenario();
    const dave = await seedUser(t, "clerk_dave");
    const chosen = await bob.as.mutation(api.loans.request, { toolId, startDate: inDays(1), endDate: inDays(3) });
    const clash = await carol.as.mutation(api.loans.request, { toolId, startDate: inDays(2), endDate: inDays(4) });
    const later = await dave.as.mutation(api.loans.request, { toolId, startDate: inDays(5), endDate: inDays(6) });
    await alice.as.mutation(api.loans.approve, { loanId: chosen });
    expect(await status(t, chosen)).toBe("approved");
    expect(await status(t, clash)).toBe("declined");
    expect(await status(t, later)).toBe("requested");
  });

  test("status transitions are enforced", async () => {
    const { t, alice, bob, toolId } = await scenario();
    const loanId = await bob.as.mutation(api.loans.request, { toolId, startDate: inDays(1), endDate: inDays(2) });
    await expectError(alice.as.mutation(api.loans.markReturned, { loanId }), "CONFLICT");
    await alice.as.mutation(api.loans.approve, { loanId });
    await expectError(alice.as.mutation(api.loans.decline, { loanId }), "CONFLICT");
    await alice.as.mutation(api.loans.markReturned, { loanId });
    const loan = await t.run((ctx) => ctx.db.get("loans", loanId));
    expect(loan?.status).toBe("returned");
    expect(loan?.returnedAt).toBeTypeOf("number");
  });
});

describe("loans.cancel", () => {
  test("only the borrower can cancel, and only while requested", async () => {
    const { t, alice, bob, carol, toolId } = await scenario();
    const loanId = await bob.as.mutation(api.loans.request, { toolId, startDate: inDays(1), endDate: inDays(2) });
    await expectError(alice.as.mutation(api.loans.cancel, { loanId }), "FORBIDDEN");
    await expectError(carol.as.mutation(api.loans.cancel, { loanId }), "FORBIDDEN");
    await bob.as.mutation(api.loans.cancel, { loanId });
    expect(await status(t, loanId)).toBe("cancelled");
    await expectError(bob.as.mutation(api.loans.cancel, { loanId }), "CONFLICT");
  });
});

describe("loan lists", () => {
  test("each user sees only their own requests and incoming loans", async () => {
    const { alice, bob, carol, toolId } = await scenario();
    await bob.as.mutation(api.loans.request, { toolId, startDate: inDays(1), endDate: inDays(2) });

    const bobRequests = await bob.as.query(api.loans.listMyRequests, {});
    expect(bobRequests).toHaveLength(1);
    expect(bobRequests[0]).not.toHaveProperty("ownerId");
    expect(await carol.as.query(api.loans.listMyRequests, {})).toHaveLength(0);

    const incoming = await alice.as.query(api.loans.listIncoming, {});
    expect(incoming).toHaveLength(1);
    expect(incoming[0].borrowerName).toBe("clerk_bob");
    expect(await bob.as.query(api.loans.listIncoming, {})).toHaveLength(0);
  });
});
