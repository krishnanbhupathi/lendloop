import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import {
  env,
  internalAction,
  internalMutation,
  internalQuery,
  type MutationCtx,
} from "./_generated/server";
import {
  daysOverdue,
  isValidIdempotencyKey,
  notifyKey,
  recipientsFor,
  reminderKey,
  retryDelayMs,
  type WebhookEvent,
} from "./lib/automation";
import { signedHeaders, signingPath } from "./lib/hmac";
import { REMOVED_TOOL_NAME } from "./lib/loans";
import {
  automationEventStatusValidator,
  automationEventTypeValidator,
  recipientValidator,
  webhookEventValidator,
} from "./schema";

const DELIVERY_TIMEOUT_MS = 10_000;
const MAX_ERROR_LENGTH = 500;
const OVERDUE_BATCH = 200;

/**
 * Queues a notification for each recipient of `event`, in the same
 * transaction as the loan change that caused it: if the mutation rolls back,
 * no webhook is sent, and if it commits, delivery is guaranteed to be tried.
 */
export async function enqueueNotification(
  ctx: MutationCtx,
  loanId: Id<"loans">,
  event: WebhookEvent,
): Promise<void> {
  for (const recipient of recipientsFor(event)) {
    const webhookId = await ctx.db.insert("outboundWebhooks", {
      loanId,
      event,
      recipient,
      attempts: 0,
      status: "pending",
    });
    await ctx.scheduler.runAfter(0, internal.automation.deliver, { webhookId });
  }
}

const payloadValidator = v.object({
  idempotencyKey: v.string(),
  loanId: v.id("loans"),
  event: webhookEventValidator,
  recipient: recipientValidator,
  toolName: v.string(),
  startDate: v.string(),
  endDate: v.string(),
  recipientEmail: v.string(),
});

/**
 * Builds the minimal payload n8n needs for one queued webhook: ids, the tool
 * name, dates and the recipient's notification address. No other user data.
 */
export const loadDelivery = internalQuery({
  args: { webhookId: v.id("outboundWebhooks") },
  returns: v.union(
    v.object({ kind: v.literal("skip") }),
    v.object({ kind: v.literal("no_address") }),
    v.object({ kind: v.literal("send"), payload: payloadValidator }),
  ),
  handler: async (ctx, { webhookId }) => {
    const row = await ctx.db.get("outboundWebhooks", webhookId);
    if (row === null || row.status !== "pending") return { kind: "skip" as const };
    const loan = await ctx.db.get("loans", row.loanId);
    if (loan === null) return { kind: "skip" as const };

    const recipientId = row.recipient === "owner" ? loan.ownerId : loan.borrowerId;
    const recipientEmail = (await ctx.db.get("users", recipientId))?.notifyEmail;
    if (!recipientEmail) return { kind: "no_address" as const };

    const tool = await ctx.db.get("tools", loan.toolId);
    return {
      kind: "send" as const,
      payload: {
        idempotencyKey: notifyKey(loan._id, row.event, row.recipient),
        loanId: loan._id,
        event: row.event,
        recipient: row.recipient,
        toolName: tool?.name ?? REMOVED_TOOL_NAME,
        startDate: loan.startDate,
        endDate: loan.endDate,
        recipientEmail,
      },
    };
  },
});

/** POSTs one queued webhook to n8n, signed, then records the outcome. */
export const deliver = internalAction({
  args: { webhookId: v.id("outboundWebhooks") },
  returns: v.null(),
  handler: async (ctx, { webhookId }) => {
    const plan: { kind: "skip" } | { kind: "no_address" } | { kind: "send"; payload: Record<string, string> } =
      await ctx.runQuery(internal.automation.loadDelivery, { webhookId });
    if (plan.kind === "skip") return null;
    if (plan.kind === "no_address") {
      // Retrying can't help: the user has no verified email.
      await ctx.runMutation(internal.automation.recordAttempt, {
        webhookId,
        error: "Recipient has no verified notification address.",
        retryable: false,
      });
      return null;
    }

    const url = env.N8N_NOTIFY_WEBHOOK_URL;
    const secret = env.LENDLOOP_HMAC_SECRET;
    let error: string | null = null;
    if (!url || !secret) {
      error = "N8N_NOTIFY_WEBHOOK_URL or LENDLOOP_HMAC_SECRET is not set.";
    } else {
      const body = JSON.stringify(plan.payload);
      try {
        const response = await fetch(url, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            ...(await signedHeaders(secret, { method: "POST", path: signingPath(url), rawBody: body }, Date.now())),
          },
          body,
          signal: AbortSignal.timeout(DELIVERY_TIMEOUT_MS),
        });
        if (!response.ok) error = `n8n responded with HTTP ${response.status}.`;
      } catch (e) {
        error = e instanceof Error ? `${e.name}: ${e.message}` : "Network error.";
      }
    }

    await ctx.runMutation(internal.automation.recordAttempt, { webhookId, error, retryable: true });
    return null;
  },
});

/**
 * Records a delivery attempt. Failures are retried with backoff (1, 5 and 30
 * minutes). When attempts run out, the row is marked failed and a `failed`
 * automation event is written so the failure shows up next to the loan.
 */
export const recordAttempt = internalMutation({
  args: {
    webhookId: v.id("outboundWebhooks"),
    error: v.union(v.null(), v.string()),
    retryable: v.boolean(),
  },
  returns: v.null(),
  handler: async (ctx, { webhookId, error, retryable }) => {
    const row = await ctx.db.get("outboundWebhooks", webhookId);
    if (row === null || row.status !== "pending") return null;
    const attempts = row.attempts + 1;
    const now = Date.now();

    if (error === null) {
      await ctx.db.patch("outboundWebhooks", webhookId, { status: "sent", attempts, lastAttemptAt: now });
      return null;
    }

    const lastError = error.slice(0, MAX_ERROR_LENGTH);
    const delay = retryable ? retryDelayMs(attempts) : null;
    if (delay !== null) {
      await ctx.db.patch("outboundWebhooks", webhookId, { attempts, lastError, lastAttemptAt: now });
      await ctx.scheduler.runAfter(delay, internal.automation.deliver, { webhookId });
      return null;
    }

    await ctx.db.patch("outboundWebhooks", webhookId, {
      status: "failed",
      attempts,
      lastError,
      lastAttemptAt: now,
    });
    console.error(`Webhook ${webhookId} (${row.event}) failed after ${attempts} attempt(s): ${lastError}`);
    const idempotencyKey = notifyKey(row.loanId, row.event, row.recipient);
    const existing = await ctx.db
      .query("automationEvents")
      .withIndex("by_idempotencyKey", (q) => q.eq("idempotencyKey", idempotencyKey))
      .unique();
    if (existing === null) {
      await ctx.db.insert("automationEvents", {
        idempotencyKey,
        loanId: row.loanId,
        type: "request_notification",
        status: "failed",
        detail: `Delivery to n8n failed: ${lastError}`.slice(0, MAX_ERROR_LENGTH),
        createdAt: now,
      });
    }
    return null;
  },
});

/**
 * Idempotent write-back from n8n. The key is unique: a repeat returns the
 * existing record instead of inserting a duplicate. The one allowed change is
 * failed -> sent, so a successful manual re-run can correct an earlier failure.
 */
export const recordEvent = internalMutation({
  args: {
    idempotencyKey: v.string(),
    loanId: v.string(),
    type: automationEventTypeValidator,
    status: automationEventStatusValidator,
    detail: v.string(),
  },
  returns: v.union(
    v.object({ result: v.union(v.literal("unknown_loan"), v.literal("invalid_key")) }),
    v.object({
      result: v.union(v.literal("created"), v.literal("duplicate"), v.literal("updated")),
      eventId: v.id("automationEvents"),
      status: automationEventStatusValidator,
    }),
  ),
  handler: async (ctx, args) => {
    // loanId arrives from an HTTP body, so normalise it before use.
    const loanId = ctx.db.normalizeId("loans", args.loanId);
    if (loanId === null || (await ctx.db.get("loans", loanId)) === null) {
      return { result: "unknown_loan" as const };
    }
    if (!isValidIdempotencyKey(args.type, args.idempotencyKey, loanId)) {
      return { result: "invalid_key" as const };
    }

    // Mutations are serialisable, so two concurrent retries can't both miss
    // this lookup and insert twice.
    const existing = await ctx.db
      .query("automationEvents")
      .withIndex("by_idempotencyKey", (q) => q.eq("idempotencyKey", args.idempotencyKey))
      .unique();

    if (existing !== null) {
      if (existing.status === "failed" && args.status === "sent") {
        await ctx.db.patch("automationEvents", existing._id, {
          status: "sent",
          detail: args.detail,
          createdAt: Date.now(),
        });
        return { result: "updated" as const, eventId: existing._id, status: "sent" as const };
      }
      return { result: "duplicate" as const, eventId: existing._id, status: existing.status };
    }

    const eventId = await ctx.db.insert("automationEvents", {
      idempotencyKey: args.idempotencyKey,
      loanId,
      type: args.type,
      status: args.status,
      detail: args.detail,
      createdAt: Date.now(),
    });
    return { result: "created" as const, eventId, status: args.status };
  },
});

/**
 * Approved, unreturned loans whose end date is before `today` and that have
 * no successful reminder for `today`. Returns only what the reminder workflow
 * needs. `today` is passed in because queries must not read the clock.
 */
export const overdueLoans = internalQuery({
  args: { today: v.string() },
  returns: v.object({
    today: v.string(),
    loans: v.array(
      v.object({
        loanId: v.id("loans"),
        idempotencyKey: v.string(),
        toolName: v.string(),
        endDate: v.string(),
        daysOverdue: v.number(),
        recipientEmail: v.string(),
      }),
    ),
    skippedNoAddress: v.number(),
  }),
  handler: async (ctx, { today }) => {
    const candidates = await ctx.db
      .query("loans")
      .withIndex("by_status_endDate", (q) => q.eq("status", "approved").lt("endDate", today))
      .take(OVERDUE_BATCH);

    const loans = [];
    let skippedNoAddress = 0;
    for (const loan of candidates) {
      const idempotencyKey = reminderKey(loan._id, today);
      const reminded = await ctx.db
        .query("automationEvents")
        .withIndex("by_idempotencyKey", (q) => q.eq("idempotencyKey", idempotencyKey))
        .unique();
      if (reminded?.status === "sent") continue;

      const recipientEmail = (await ctx.db.get("users", loan.borrowerId))?.notifyEmail;
      if (!recipientEmail) {
        skippedNoAddress++;
        continue;
      }
      const tool = await ctx.db.get("tools", loan.toolId);
      loans.push({
        loanId: loan._id,
        idempotencyKey,
        toolName: tool?.name ?? REMOVED_TOOL_NAME,
        endDate: loan.endDate,
        daysOverdue: daysOverdue(loan.endDate, today),
        recipientEmail,
      });
    }
    return { today, loans, skippedNoAddress };
  },
});
