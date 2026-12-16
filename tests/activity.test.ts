import { describe, expect, test } from "vitest";
import { api } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import { addDays, toIsoDate } from "../convex/lib/dates";
import { sampleTool, seedUser, setup, type T } from "./helpers";

const today = toIsoDate(Date.now());

/** An overdue approved loan inserted directly, so no webhook is queued. */
async function scenario() {
  const t = setup();
  const alice = await seedUser(t, "clerk_alice");
  const bob = await seedUser(t, "clerk_bob");
  const admin = await seedUser(t, "clerk_admin", "admin");
  const loanId = await t.run(async (ctx) => {
    const toolId = await ctx.db.insert("tools", { ...sampleTool, ownerId: alice.id, createdAt: Date.now() });
    return ctx.db.insert("loans", {
      toolId,
      borrowerId: bob.id,
      ownerId: alice.id,
      startDate: addDays(today, -5),
      endDate: addDays(today, -2),
      status: "approved",
    });
  });
  return { t, alice, bob, admin, loanId };
}

async function addEvent(
  t: T,
  loanId: Id<"loans">,
  idempotencyKey: string,
  status: "sent" | "failed",
  createdAt: number,
  detail = "",
) {
  const type = idempotencyKey.startsWith("reminder:") ? "overdue_reminder" : "request_notification";
  await t.run((ctx) => ctx.db.insert("automationEvents", { idempotencyKey, loanId, type, status, detail, createdAt }));
}

const DAY = 86_400_000;

describe("loan activity", () => {
  test("is empty when nothing has been automated", async () => {
    const { alice } = await scenario();
    const [loan] = await alice.as.query(api.loans.listIncoming, {});
    expect(loan.activity).toEqual([]);
  });

  test("shows the latest reminder and each notification once, newest first", async () => {
    const { t, alice, bob, loanId } = await scenario();
    const now = Date.now();
    await addEvent(t, loanId, `notify:${loanId}:loan_requested:owner`, "sent", now - 6 * DAY);
    await addEvent(t, loanId, `notify:${loanId}:loan_approved:borrower`, "sent", now - 5 * DAY);
    await addEvent(t, loanId, `reminder:${loanId}:${addDays(today, -1)}`, "sent", now - 2 * DAY);
    await addEvent(t, loanId, `reminder:${loanId}:${today}`, "failed", now - DAY, "SMTP down");

    const expected = [
      { kind: "reminder", status: "failed", at: now - DAY },
      { kind: "notification", event: "loan_approved", recipient: "borrower", status: "sent", at: now - 5 * DAY },
      { kind: "notification", event: "loan_requested", recipient: "owner", status: "sent", at: now - 6 * DAY },
    ];
    expect((await alice.as.query(api.loans.listIncoming, {}))[0].activity).toEqual(expected);
    expect((await bob.as.query(api.loans.listMyRequests, {}))[0].activity).toEqual(expected);
  });

  test("failure details are shown to admins only", async () => {
    const { t, alice, bob, admin, loanId } = await scenario();
    await addEvent(t, loanId, `reminder:${loanId}:${today}`, "failed", Date.now(), "SMTP down");

    const [ownerView] = (await alice.as.query(api.loans.listIncoming, {}))[0].activity;
    const [borrowerView] = (await bob.as.query(api.loans.listMyRequests, {}))[0].activity;
    const [adminView] = (await admin.as.query(api.admin.listAllLoans, {}))[0].activity;
    expect(ownerView).not.toHaveProperty("detail");
    expect(borrowerView).not.toHaveProperty("detail");
    expect(adminView.detail).toBe("SMTP down");
  });

  test("a queued delivery shows as pending until its result is recorded", async () => {
    const { t, alice, loanId } = await scenario();
    await t.run((ctx) =>
      ctx.db.insert("outboundWebhooks", {
        loanId,
        event: "loan_returned",
        recipient: "borrower",
        attempts: 1,
        lastError: "n8n responded with HTTP 503.",
        status: "pending",
      }),
    );
    let [item] = (await alice.as.query(api.loans.listIncoming, {}))[0].activity;
    expect(item).toMatchObject({ kind: "notification", event: "loan_returned", status: "pending" });
    expect(item).not.toHaveProperty("detail");

    await addEvent(t, loanId, `notify:${loanId}:loan_returned:borrower`, "sent", 1);
    [item] = (await alice.as.query(api.loans.listIncoming, {}))[0].activity;
    expect(item).toMatchObject({ status: "sent", at: 1 });
  });

  test("never exposes addresses or other users' loans", async () => {
    const { t, alice, loanId } = await scenario();
    const carol = await seedUser(t, "clerk_carol");
    await addEvent(t, loanId, `reminder:${loanId}:${today}`, "sent", Date.now(), "sent to bob@example.com");
    const [loan] = await alice.as.query(api.loans.listIncoming, {});
    expect(JSON.stringify(loan.activity)).not.toContain("@");
    expect(await carol.as.query(api.loans.listMyRequests, {})).toEqual([]);
    expect(await carol.as.query(api.loans.listIncoming, {})).toEqual([]);
  });
});
