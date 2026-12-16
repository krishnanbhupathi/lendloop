import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import { SIGNATURE_HEADER, TIMESTAMP_HEADER, verify } from "../convex/lib/hmac";
import { inDays, sampleTool, seedUser, setup, type T } from "./helpers";

const SECRET = "test-secret";
const URL = "https://n8n.test/webhook/lendloop-notify";

type Call = { url: string; body: string; headers: Headers };

let calls: Call[];
let respond: () => Response | Promise<Response>;

beforeEach(() => {
  vi.useFakeTimers();
  process.env.LENDLOOP_HMAC_SECRET = SECRET;
  process.env.N8N_NOTIFY_WEBHOOK_URL = URL;
  calls = [];
  respond = () => new Response("ok", { status: 200 });
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    calls.push({ url, body: String(init.body), headers: new Headers(init.headers) });
    return respond();
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  delete process.env.LENDLOOP_HMAC_SECRET;
  delete process.env.N8N_NOTIFY_WEBHOOK_URL;
});

async function withEmail(t: T, id: Id<"users">, email: string) {
  await t.run((ctx) => ctx.db.patch("users", id, { notifyEmail: email }));
}

/** Alice (owner, has email) lends a drill; Bob (borrower, has email). */
async function scenario() {
  const t = setup();
  const alice = await seedUser(t, "clerk_alice");
  const bob = await seedUser(t, "clerk_bob");
  await withEmail(t, alice.id, "alice@example.com");
  await withEmail(t, bob.id, "bob@example.com");
  const toolId = await alice.as.mutation(api.tools.create, sampleTool);
  return { t, alice, bob, toolId };
}

async function runScheduled(t: T) {
  await t.finishAllScheduledFunctions(vi.runAllTimers);
}

function webhooks(t: T) {
  return t.run((ctx) => ctx.db.query("outboundWebhooks").collect());
}

describe("enqueue on loan changes", () => {
  test("a new request notifies the owner with a minimal, signed payload", async () => {
    const { t, bob, toolId } = await scenario();
    const loanId = await bob.as.mutation(api.loans.request, { toolId, startDate: inDays(1), endDate: inDays(2) });
    await runScheduled(t);

    expect(calls).toHaveLength(1);
    const [call] = calls;
    expect(call.url).toBe(URL);
    // Data minimisation: exactly these fields, no names, ids of users or descriptions.
    expect(JSON.parse(call.body)).toEqual({
      idempotencyKey: `notify:${loanId}:loan_requested:owner`,
      loanId,
      event: "loan_requested",
      recipient: "owner",
      toolName: sampleTool.name,
      startDate: inDays(1),
      endDate: inDays(2),
      recipientEmail: "alice@example.com",
    });
    const verified = await verify({
      secret: SECRET,
      timestamp: call.headers.get(TIMESTAMP_HEADER),
      signature: call.headers.get(SIGNATURE_HEADER),
      method: "POST",
      path: "/webhook/lendloop-notify",
      rawBody: call.body,
      nowMs: Date.now(),
    });
    expect(verified).toEqual({ ok: true });

    const [row] = await webhooks(t);
    expect(row).toMatchObject({ status: "sent", attempts: 1, recipient: "owner" });
  });

  test("approve, decline, return and cancel notify the right people", async () => {
    const { t, alice, bob, toolId } = await scenario();
    const carol = await seedUser(t, "clerk_carol");
    await withEmail(t, carol.id, "carol@example.com");

    const approved = await bob.as.mutation(api.loans.request, { toolId, startDate: inDays(1), endDate: inDays(2) });
    const clash = await carol.as.mutation(api.loans.request, { toolId, startDate: inDays(2), endDate: inDays(3) });
    const cancelled = await carol.as.mutation(api.loans.request, { toolId, startDate: inDays(5), endDate: inDays(6) });
    await alice.as.mutation(api.loans.approve, { loanId: approved }); // also auto-declines `clash`
    await alice.as.mutation(api.loans.markReturned, { loanId: approved });
    await carol.as.mutation(api.loans.cancel, { loanId: cancelled });
    await runScheduled(t);

    const sent = calls.map((c) => JSON.parse(c.body) as { loanId: string; event: string; recipientEmail: string });
    const summary = sent.map((p) => `${p.event}->${p.recipientEmail}`).sort();
    expect(summary).toEqual(
      [
        "loan_requested->alice@example.com",
        "loan_requested->alice@example.com",
        "loan_requested->alice@example.com",
        "loan_approved->bob@example.com",
        "loan_declined->carol@example.com",
        "loan_returned->bob@example.com",
        "loan_cancelled->carol@example.com",
        "loan_cancelled->alice@example.com",
      ].sort(),
    );
    expect(sent.find((p) => p.event === "loan_declined")?.loanId).toBe(clash);
  });

  test("a rolled-back mutation enqueues nothing", async () => {
    const { t, alice, toolId } = await scenario();
    await expect(
      alice.as.mutation(api.loans.request, { toolId, startDate: inDays(1), endDate: inDays(2) }),
    ).rejects.toThrow();
    await runScheduled(t);
    expect(await webhooks(t)).toHaveLength(0);
    expect(calls).toHaveLength(0);
  });
});

describe("retries and failure recording", () => {
  test("retries at 1, 5 and 30 minutes, then marks failed and records a failed event", async () => {
    const { t, bob, toolId } = await scenario();
    respond = () => new Response("down", { status: 503 });
    const start = Date.now();
    const loanId = await bob.as.mutation(api.loans.request, { toolId, startDate: inDays(1), endDate: inDays(2) });
    await runScheduled(t);

    expect(calls).toHaveLength(4);
    const [row] = await webhooks(t);
    expect(row).toMatchObject({ status: "failed", attempts: 4, lastError: "n8n responded with HTTP 503." });
    // Last attempt lands after the 1 + 5 + 30 minute backoff (fake timers may add a tick).
    expect(row.lastAttemptAt! - start).toBeGreaterThanOrEqual(36 * 60_000);
    expect(row.lastAttemptAt! - start).toBeLessThan(36 * 60_000 + 1000);

    const events = await t.run((ctx) => ctx.db.query("automationEvents").collect());
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      idempotencyKey: `notify:${loanId}:loan_requested:owner`,
      status: "failed",
      type: "request_notification",
    });
  });

  test("recovers on a later attempt without a failed event", async () => {
    const { t, bob, toolId } = await scenario();
    let n = 0;
    respond = () => (++n < 3 ? Promise.reject(new TypeError("connection refused")) : new Response("ok"));
    await bob.as.mutation(api.loans.request, { toolId, startDate: inDays(1), endDate: inDays(2) });
    await runScheduled(t);

    const [row] = await webhooks(t);
    expect(row).toMatchObject({ status: "sent", attempts: 3, lastError: "TypeError: connection refused" });
    expect(await t.run((ctx) => ctx.db.query("automationEvents").collect())).toHaveLength(0);
  });

  test("a recipient without a verified email fails at once, without calling n8n", async () => {
    const { t, alice, bob, toolId } = await scenario();
    await t.run((ctx) => ctx.db.patch("users", alice.id, { notifyEmail: undefined }));
    await bob.as.mutation(api.loans.request, { toolId, startDate: inDays(1), endDate: inDays(2) });
    await runScheduled(t);

    expect(calls).toHaveLength(0);
    const [row] = await webhooks(t);
    expect(row).toMatchObject({ status: "failed", attempts: 1 });
    expect(row.lastError).toMatch(/no verified notification address/);
  });

  test("missing configuration is retried and then recorded, never silently dropped", async () => {
    const { t, bob, toolId } = await scenario();
    delete process.env.N8N_NOTIFY_WEBHOOK_URL;
    await bob.as.mutation(api.loans.request, { toolId, startDate: inDays(1), endDate: inDays(2) });
    await runScheduled(t);

    expect(calls).toHaveLength(0);
    const [row] = await webhooks(t);
    expect(row).toMatchObject({ status: "failed", attempts: 4 });
    expect(row.lastError).toMatch(/not set/);
  });
});
