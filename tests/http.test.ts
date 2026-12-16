import { afterEach, beforeEach, describe, expect, test } from "vitest";
import type { Id } from "../convex/_generated/dataModel";
import { addDays, toIsoDate } from "../convex/lib/dates";
import { sign, signedHeaders } from "../convex/lib/hmac";
import { sampleTool, seedUser, setup, type T } from "./helpers";

const SECRET = "test-secret";

beforeEach(() => {
  process.env.LENDLOOP_HMAC_SECRET = SECRET;
});
afterEach(() => {
  delete process.env.LENDLOOP_HMAC_SECRET;
});

/** POSTs `body` to `path`, signed for `signedFor` (defaults to `path`). */
async function signedPost(
  t: T,
  path: string,
  body: unknown,
  opts: { secret?: string; nowMs?: number; signedFor?: string } = {},
) {
  const raw = JSON.stringify(body);
  const headers = await signedHeaders(
    opts.secret ?? SECRET,
    { method: "POST", path: opts.signedFor ?? path, rawBody: raw },
    opts.nowMs ?? Date.now(),
  );
  return t.fetch(path, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: raw });
}

async function signedGet(t: T, path: string) {
  const headers = await signedHeaders(SECRET, { method: "GET", path, rawBody: "" }, Date.now());
  return t.fetch(path, { method: "GET", headers });
}

const today = toIsoDate(Date.now());

/** A loan inserted directly, so tests can use past dates and any status. */
async function insertLoan(
  t: T,
  opts: { status?: "approved" | "requested" | "returned"; endDate?: string; borrowerEmail?: string | null } = {},
) {
  const alice = await seedUser(t, `clerk_alice_${Math.random()}`);
  const bob = await seedUser(t, `clerk_bob_${Math.random()}`);
  if (opts.borrowerEmail !== null) {
    await t.run((ctx) => ctx.db.patch("users", bob.id, { notifyEmail: opts.borrowerEmail ?? "bob@example.com" }));
  }
  const endDate = opts.endDate ?? addDays(today, -2);
  return t.run(async (ctx) => {
    const toolId = await ctx.db.insert("tools", { ...sampleTool, ownerId: alice.id, createdAt: Date.now() });
    return ctx.db.insert("loans", {
      toolId,
      borrowerId: bob.id,
      ownerId: alice.id,
      startDate: addDays(endDate, -3),
      endDate,
      status: opts.status ?? "approved",
    });
  });
}

const events = (t: T) => t.run((ctx) => ctx.db.query("automationEvents").collect());

describe("signature enforcement (all endpoints)", () => {
  test.each(["/automation-event", "/reminder-status"])("POST %s rejects unsigned, mis-signed and stale requests", async (path) => {
    const t = setup();
    const loanId = await insertLoan(t);
    const body = { idempotencyKey: `reminder:${loanId}:${today}`, loanId, status: "sent" };

    const unsigned = await t.fetch(path, { method: "POST", body: JSON.stringify(body) });
    const wrongSecret = await signedPost(t, path, body, { secret: "attacker" });
    const stale = await signedPost(t, path, body, { nowMs: Date.now() - 6 * 60_000 });

    // Signed over one body, sent with another.
    const raw = JSON.stringify(body);
    const ts = String(Math.floor(Date.now() / 1000));
    const tampered = await t.fetch(path, {
      method: "POST",
      headers: {
        "x-lendloop-timestamp": ts,
        "x-lendloop-signature": await sign(SECRET, ts, { method: "POST", path, rawBody: raw }),
      },
      body: raw.replace("sent", "failed"),
    });

    // Validly signed, but for the other endpoint: a cross-endpoint replay.
    const otherPath = path === "/reminder-status" ? "/automation-event" : "/reminder-status";
    const replayed = await signedPost(t, path, body, { signedFor: otherPath });

    for (const response of [unsigned, wrongSecret, stale, tampered, replayed]) {
      expect(response.status).toBe(401);
      expect(await response.json()).toEqual({ error: "unauthorized" });
    }
    expect(await events(t)).toHaveLength(0);
  });

  test("GET /overdue-loans rejects unsigned requests and POST signatures", async () => {
    const t = setup();
    expect((await t.fetch("/overdue-loans", { method: "GET" })).status).toBe(401);
    const postSigned = await signedHeaders(SECRET, { method: "POST", path: "/overdue-loans", rawBody: "" }, Date.now());
    expect((await t.fetch("/overdue-loans", { method: "GET", headers: postSigned })).status).toBe(401);
  });

  test("refuses everything when the secret isn't configured", async () => {
    const t = setup();
    delete process.env.LENDLOOP_HMAC_SECRET;
    const headers = await signedHeaders("any-secret", { method: "GET", path: "/overdue-loans", rawBody: "" }, Date.now());
    const response = await t.fetch("/overdue-loans", { method: "GET", headers });
    expect(response.status).toBe(500);
  });
});

describe("POST /reminder-status (idempotent)", () => {
  test("calling twice with the same key stores one record and returns it", async () => {
    const t = setup();
    const loanId = await insertLoan(t);
    const body = { idempotencyKey: `reminder:${loanId}:${today}`, loanId, status: "sent", detail: "Email sent" };

    const first = await signedPost(t, "/reminder-status", body);
    const second = await signedPost(t, "/reminder-status", body);
    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    const a = (await first.json()) as { result: string; eventId: string };
    const b = (await second.json()) as { result: string; eventId: string };
    expect(a.result).toBe("created");
    expect(b).toMatchObject({ result: "duplicate", eventId: a.eventId });

    const stored = await events(t);
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({ type: "overdue_reminder", status: "sent", loanId });
  });

  test("a later success replaces an earlier failure, but never the other way round", async () => {
    const t = setup();
    const loanId = await insertLoan(t);
    const key = `reminder:${loanId}:${today}`;
    await signedPost(t, "/reminder-status", { idempotencyKey: key, loanId, status: "failed", detail: "SMTP down" });
    const retry = await signedPost(t, "/reminder-status", { idempotencyKey: key, loanId, status: "sent" });
    expect(await retry.json()).toMatchObject({ result: "updated", status: "sent" });
    const late = await signedPost(t, "/reminder-status", { idempotencyKey: key, loanId, status: "failed" });
    expect(await late.json()).toMatchObject({ result: "duplicate", status: "sent" });
    expect(await events(t)).toHaveLength(1);
  });

  test("rejects keys that don't match the loan or the endpoint", async () => {
    const t = setup();
    const loanId = await insertLoan(t);
    const otherLoan = await insertLoan(t);
    const wrongLoan = await signedPost(t, "/reminder-status", {
      idempotencyKey: `reminder:${otherLoan}:${today}`,
      loanId,
      status: "sent",
    });
    const wrongType = await signedPost(t, "/reminder-status", {
      idempotencyKey: `notify:${loanId}:loan_approved:borrower`,
      loanId,
      status: "sent",
    });
    expect(wrongLoan.status).toBe(400);
    expect(wrongType.status).toBe(400);
    expect(await events(t)).toHaveLength(0);
  });

  test("validates the body", async () => {
    const t = setup();
    const loanId = await insertLoan(t);
    const key = `reminder:${loanId}:${today}`;
    const cases: [unknown, number][] = [
      [[], 400],
      [{ idempotencyKey: key, loanId, status: "maybe" }, 400],
      [{ idempotencyKey: "", loanId, status: "sent" }, 400],
      [{ idempotencyKey: key, loanId, status: "sent", detail: 42 }, 400],
      [{ idempotencyKey: `reminder:nope:${today}`, loanId: "nope", status: "sent" }, 404],
    ];
    for (const [body, status] of cases) {
      expect((await signedPost(t, "/reminder-status", body)).status, JSON.stringify(body)).toBe(status);
    }
    const raw = "not json";
    const notJson = await t.fetch("/reminder-status", {
      method: "POST",
      headers: await signedHeaders(SECRET, { method: "POST", path: "/reminder-status", rawBody: raw }, Date.now()),
      body: raw,
    });
    expect(notJson.status).toBe(400);
  });

  test("truncates a long detail instead of losing the record", async () => {
    const t = setup();
    const loanId = await insertLoan(t);
    await signedPost(t, "/reminder-status", {
      idempotencyKey: `reminder:${loanId}:${today}`,
      loanId,
      status: "failed",
      detail: "x".repeat(2000),
    });
    expect((await events(t))[0].detail).toHaveLength(500);
  });
});

describe("POST /automation-event", () => {
  test("records a notification once per key", async () => {
    const t = setup();
    const loanId = await insertLoan(t, { status: "requested", endDate: addDays(today, 3) });
    const body = { idempotencyKey: `notify:${loanId}:loan_requested:owner`, loanId, status: "sent" };
    await signedPost(t, "/automation-event", body);
    await signedPost(t, "/automation-event", body);
    const stored = await events(t);
    expect(stored).toHaveLength(1);
    expect(stored[0].type).toBe("request_notification");
  });
});

describe("GET /overdue-loans", () => {
  test("returns only overdue approved loans without a reminder today, with minimal fields", async () => {
    const t = setup();
    const overdue = await insertLoan(t, { endDate: addDays(today, -2) });
    await insertLoan(t, { endDate: today }); // due today: not overdue yet
    await insertLoan(t, { status: "returned", endDate: addDays(today, -5) });
    await insertLoan(t, { status: "requested", endDate: addDays(today, -5) });
    await insertLoan(t, { endDate: addDays(today, -1), borrowerEmail: null });

    const response = await signedGet(t, "/overdue-loans");
    expect(response.status).toBe(200);
    const body = (await response.json()) as { today: string; loans: Record<string, unknown>[]; skippedNoAddress: number };
    expect(body.today).toBe(today);
    expect(body.skippedNoAddress).toBe(1);
    expect(body.loans).toEqual([
      {
        loanId: overdue,
        idempotencyKey: `reminder:${overdue}:${today}`,
        toolName: sampleTool.name,
        endDate: addDays(today, -2),
        daysOverdue: 2,
        recipientEmail: "bob@example.com",
      },
    ]);
  });

  test("a loan reminded today drops out; a failed reminder is offered again", async () => {
    const t = setup();
    const loanId: Id<"loans"> = await insertLoan(t);
    const key = `reminder:${loanId}:${today}`;

    await signedPost(t, "/reminder-status", { idempotencyKey: key, loanId, status: "failed" });
    let body = (await (await signedGet(t, "/overdue-loans")).json()) as { loans: unknown[] };
    expect(body.loans).toHaveLength(1);

    await signedPost(t, "/reminder-status", { idempotencyKey: key, loanId, status: "sent" });
    body = (await (await signedGet(t, "/overdue-loans")).json()) as { loans: unknown[] };
    expect(body.loans).toHaveLength(0);
  });
});
