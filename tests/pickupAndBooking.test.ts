import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "../convex/_generated/api";
import { expectError, inDays, sampleTool, seedUser, setup, today } from "./helpers";

const NOTE = "Collect from the porch after 6pm.";

/** Alice owns a drill; Bob requests it; Carol is an unrelated neighbour. */
async function scenario() {
  const t = setup();
  const alice = await seedUser(t, "clerk_alice");
  const bob = await seedUser(t, "clerk_bob");
  const carol = await seedUser(t, "clerk_carol");
  const admin = await seedUser(t, "clerk_admin", "admin");
  const toolId = await alice.as.mutation(api.tools.create, sampleTool);
  const loanId = await bob.as.mutation(api.loans.request, { toolId, startDate: inDays(1), endDate: inDays(3) });
  return { t, alice, bob, carol, admin, toolId, loanId };
}

describe("pickup note: validation", () => {
  test("is trimmed and stored on approval", async () => {
    const { t, alice, loanId } = await scenario();
    await alice.as.mutation(api.loans.approve, { loanId, pickupNote: `  ${NOTE}  ` });
    expect((await t.run((ctx) => ctx.db.get("loans", loanId)))?.pickupNote).toBe(NOTE);
  });

  test("is optional; blank means none", async () => {
    const { t, alice, loanId } = await scenario();
    await alice.as.mutation(api.loans.approve, { loanId, pickupNote: "   " });
    expect(await t.run((ctx) => ctx.db.get("loans", loanId))).not.toHaveProperty("pickupNote");
  });

  test("rejects more than 200 characters, leaving the request pending", async () => {
    const { t, alice, loanId } = await scenario();
    await expectError(alice.as.mutation(api.loans.approve, { loanId, pickupNote: "x".repeat(201) }), "INVALID_INPUT");
    expect((await t.run((ctx) => ctx.db.get("loans", loanId)))?.status).toBe("requested");
    await alice.as.mutation(api.loans.approve, { loanId, pickupNote: "x".repeat(200) });
  });

  test("is cleared when the loan is returned", async () => {
    const { t, alice, loanId } = await scenario();
    await alice.as.mutation(api.loans.approve, { loanId, pickupNote: NOTE });
    await alice.as.mutation(api.loans.markReturned, { loanId });
    expect(await t.run((ctx) => ctx.db.get("loans", loanId))).not.toHaveProperty("pickupNote");
  });
});

describe("pickup note and owner name: who can read them", () => {
  test("the borrower can't see the owner's name or note before approval", async () => {
    const { bob } = await scenario();
    const [row] = await bob.as.query(api.loans.listMyRequests, {});
    expect(row.status).toBe("requested");
    expect(row).not.toHaveProperty("ownerName");
    expect(row).not.toHaveProperty("pickupNote");
  });

  test("the approved borrower and the owner can; nobody else can", async () => {
    const { t, alice, bob, carol, admin, loanId, toolId } = await scenario();
    await alice.as.mutation(api.loans.approve, { loanId, pickupNote: NOTE });

    const [borrowerRow] = await bob.as.query(api.loans.listMyRequests, {});
    expect(borrowerRow).toMatchObject({ ownerName: "clerk_alice", pickupNote: NOTE });
    const [ownerRow] = await alice.as.query(api.loans.listIncoming, {});
    expect(ownerRow.pickupNote).toBe(NOTE);

    // A different user: the loan isn't in any of their lists, and no query
    // they can call returns the note.
    const carolSees = [
      await carol.as.query(api.loans.listMyRequests, {}),
      await carol.as.query(api.loans.listIncoming, {}),
      await carol.as.query(api.tools.listAll, { today }),
      await carol.as.query(api.tools.bookedRanges, { toolId }),
      await t.query(api.tools.listPublic, { today }),
    ];
    expect(JSON.stringify(carolSees)).not.toContain(NOTE);

    // Admins can see the loan, but not the note.
    const adminSees = [
      await admin.as.query(api.admin.listAllLoans, {}),
      await admin.as.query(api.admin.listListings, {}),
    ];
    expect(JSON.stringify(adminSees)).not.toContain(NOTE);
  });

  test("a declined borrower sees neither name nor note", async () => {
    const { alice, carol, toolId, loanId } = await scenario();
    // Carol's overlapping request is auto-declined when Bob's is approved.
    const carolLoan = await carol.as.mutation(api.loans.request, { toolId, startDate: inDays(2), endDate: inDays(4) });
    await alice.as.mutation(api.loans.approve, { loanId, pickupNote: NOTE });
    const [row] = await carol.as.query(api.loans.listMyRequests, {});
    expect(row).toMatchObject({ _id: carolLoan, status: "declined" });
    expect(row).not.toHaveProperty("ownerName");
    expect(row).not.toHaveProperty("pickupNote");
  });

  test("the note never appears in the activity feed", async () => {
    const { t, alice, bob, loanId } = await scenario();
    await alice.as.mutation(api.loans.approve, { loanId, pickupNote: NOTE });
    await t.run((ctx) =>
      ctx.db.insert("automationEvents", {
        idempotencyKey: `notify:${loanId}:loan_approved:borrower`,
        loanId,
        type: "request_notification",
        status: "sent",
        detail: "Email sent",
        createdAt: Date.now(),
      }),
    );
    const [row] = await bob.as.query(api.loans.listMyRequests, {});
    expect(row.activity.length).toBeGreaterThan(0);
    expect(JSON.stringify(row.activity)).not.toContain(NOTE);
  });
});

describe("pickup note never goes to n8n", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  test("the approval payload has the usual fields only", async () => {
    const { t, alice, bob, loanId } = await scenario();
    await t.run((ctx) => ctx.db.patch("users", bob.id, { notifyEmail: "bob@example.com" }));
    await alice.as.mutation(api.loans.approve, { loanId, pickupNote: NOTE });
    const row = await t.run((ctx) =>
      ctx.db
        .query("outboundWebhooks")
        .withIndex("by_loan", (q) => q.eq("loanId", loanId))
        .filter((q) => q.eq(q.field("event"), "loan_approved"))
        .unique(),
    );
    const plan = await t.query(internal.automation.loadDelivery, { webhookId: row!._id });
    expect(plan.kind).toBe("send");
    if (plan.kind !== "send") return;
    expect(Object.keys(plan.payload).sort()).toEqual(
      ["endDate", "event", "idempotencyKey", "loanId", "recipient", "recipientEmail", "startDate", "toolName"].sort(),
    );
    expect(JSON.stringify(plan.payload)).not.toContain(NOTE);
  });
});

describe("tools.bookedRanges", () => {
  test("returns only the dates of approved loans: no ids, names or other statuses", async () => {
    const { alice, bob, carol, toolId, loanId } = await scenario();
    await alice.as.mutation(api.loans.approve, { loanId, pickupNote: NOTE });
    const pending = await carol.as.mutation(api.loans.request, { toolId, startDate: inDays(10), endDate: inDays(11) });
    const cancelled = await carol.as.mutation(api.loans.request, { toolId, startDate: inDays(20), endDate: inDays(21) });
    await carol.as.mutation(api.loans.cancel, { loanId: cancelled });

    const ranges = await carol.as.query(api.tools.bookedRanges, { toolId });
    expect(ranges).toEqual([{ startDate: inDays(1), endDate: inDays(3) }]);
    const raw = JSON.stringify(ranges);
    for (const secret of [loanId, pending, bob.id, alice.id, "clerk_bob", "clerk_alice", NOTE]) {
      expect(raw).not.toContain(secret);
    }
  });

  test("drops a loan once it is returned", async () => {
    const { alice, carol, toolId, loanId } = await scenario();
    await alice.as.mutation(api.loans.approve, { loanId });
    await alice.as.mutation(api.loans.markReturned, { loanId });
    expect(await carol.as.query(api.tools.bookedRanges, { toolId })).toEqual([]);
  });

  test("requires sign-in", async () => {
    const { t, toolId } = await scenario();
    await expectError(t.query(api.tools.bookedRanges, { toolId }), "UNAUTHENTICATED");
  });
});

describe("list flags", () => {
  test("listAll marks the caller's pending request and the current loan's end date", async () => {
    const { alice, bob, carol, loanId } = await scenario();
    const [forBob] = await bob.as.query(api.tools.listAll, { today });
    const [forCarol] = await carol.as.query(api.tools.listAll, { today });
    expect(forBob.requestedByMe).toBe(true);
    expect(forCarol.requestedByMe).toBe(false);

    await alice.as.mutation(api.loans.approve, { loanId });
    const [during] = await carol.as.query(api.tools.listAll, { today: inDays(2) });
    expect(during).toMatchObject({ available: false, onLoanUntil: inDays(3) });
    expect(during).not.toHaveProperty("ownerId");
  });

  test("listMine reports pending requests and blocks delete while a loan is approved", async () => {
    const { alice, carol, toolId, loanId } = await scenario();
    await carol.as.mutation(api.loans.request, { toolId, startDate: inDays(10), endDate: inDays(11) });
    let [mine] = await alice.as.query(api.tools.listMine, { today });
    expect(mine).toMatchObject({ pendingRequests: 2, hasApprovedLoan: false });

    await alice.as.mutation(api.loans.approve, { loanId });
    [mine] = await alice.as.query(api.tools.listMine, { today });
    expect(mine).toMatchObject({ pendingRequests: 1, hasApprovedLoan: true });
  });
});

describe("admin.listListings", () => {
  test("shows owner names to admins only", async () => {
    const { alice, admin } = await scenario();
    const listings = await admin.as.query(api.admin.listListings, {});
    expect(listings).toHaveLength(1);
    expect(listings[0]).toMatchObject({ name: sampleTool.name, ownerName: "clerk_alice" });
    await expectError(alice.as.query(api.admin.listListings, {}), "FORBIDDEN");
  });
});
