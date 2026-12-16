import { v, type Infer } from "convex/values";
import type { Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { recipientValidator, webhookEventValidator } from "../schema";
import { parseIdempotencyKey } from "./automation";

const MAX_ROWS_PER_SOURCE = 20;

export const activityItemValidator = v.object({
  kind: v.union(v.literal("notification"), v.literal("reminder")),
  event: v.optional(webhookEventValidator),
  recipient: v.optional(recipientValidator),
  status: v.union(v.literal("sent"), v.literal("failed"), v.literal("pending")),
  at: v.number(),
  // Failure reasons can contain SMTP or network details: admins only.
  detail: v.optional(v.string()),
});

export type ActivityItem = Infer<typeof activityItemValidator>;

/**
 * Recent automation for one loan, newest first: the latest result per
 * notification (event + recipient) and the latest overdue reminder.
 * Deliberately excludes recipient addresses; `detail` only when asked for.
 */
export async function loanActivity(
  ctx: QueryCtx,
  loanId: Id<"loans">,
  { includeDetail = false }: { includeDetail?: boolean } = {},
): Promise<ActivityItem[]> {
  const latest = new Map<string, ActivityItem>();
  const keep = (group: string, item: ActivityItem) => {
    const current = latest.get(group);
    if (current === undefined || item.at > current.at) latest.set(group, item);
  };

  const events = await ctx.db
    .query("automationEvents")
    .withIndex("by_loan", (q) => q.eq("loanId", loanId))
    .order("desc")
    .take(MAX_ROWS_PER_SOURCE);
  for (const event of events) {
    const parsed = parseIdempotencyKey(event.idempotencyKey);
    if (parsed === null) continue;
    const base = {
      status: event.status,
      at: event.createdAt,
      ...(includeDetail && event.status === "failed" && { detail: event.detail }),
    };
    if (parsed.kind === "reminder") {
      keep("reminder", { kind: "reminder", ...base });
    } else {
      keep(`${parsed.event}:${parsed.recipient}`, {
        kind: "notification",
        event: parsed.event,
        recipient: parsed.recipient,
        ...base,
      });
    }
  }

  // Queued deliveries with no result yet show as "pending". A recorded event
  // for the same notification always wins, whatever its timestamp.
  const queued = await ctx.db
    .query("outboundWebhooks")
    .withIndex("by_loan", (q) => q.eq("loanId", loanId))
    .order("desc")
    .take(MAX_ROWS_PER_SOURCE);
  for (const row of queued) {
    const group = `${row.event}:${row.recipient}`;
    if (row.status === "pending" && !latest.has(group)) {
      latest.set(group, {
        kind: "notification",
        event: row.event,
        recipient: row.recipient,
        status: "pending",
        at: row.lastAttemptAt ?? row._creationTime,
        ...(includeDetail && row.lastError !== undefined && { detail: row.lastError }),
      });
    }
  }

  return [...latest.values()].sort((a, b) => b.at - a.at);
}
