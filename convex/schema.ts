import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

// Shared validators: exported so function args and the schema can't drift apart.
export const roleValidator = v.union(v.literal("user"), v.literal("admin"));

export const categoryValidator = v.union(
  v.literal("power_tools"),
  v.literal("garden"),
  v.literal("kitchen"),
  v.literal("camping"),
  v.literal("cleaning"),
  v.literal("other"),
);

export const conditionValidator = v.union(
  v.literal("new"),
  v.literal("good"),
  v.literal("fair"),
  v.literal("worn"),
);

export const loanStatusValidator = v.union(
  v.literal("requested"),
  v.literal("approved"),
  v.literal("declined"),
  v.literal("returned"),
  v.literal("cancelled"),
);

export const automationEventTypeValidator = v.union(
  v.literal("request_notification"),
  v.literal("overdue_reminder"),
);

export const automationEventStatusValidator = v.union(
  v.literal("sent"),
  v.literal("failed"),
);

export const webhookEventValidator = v.union(
  v.literal("loan_requested"),
  v.literal("loan_approved"),
  v.literal("loan_declined"),
  v.literal("loan_cancelled"),
  v.literal("loan_returned"),
);

export const recipientValidator = v.union(v.literal("owner"), v.literal("borrower"));

export const outboundWebhookStatusValidator = v.union(
  v.literal("pending"),
  v.literal("sent"),
  v.literal("failed"),
);

export default defineSchema({
  users: defineTable({
    // Clerk user id (identity.subject). Role is synced from Clerk publicMetadata,
    // never set from the client.
    clerkId: v.string(),
    name: v.string(),
    notifyEmail: v.optional(v.string()),
    role: roleValidator,
    trustedLender: v.boolean(),
  }).index("by_clerkId", ["clerkId"]),

  tools: defineTable({
    ownerId: v.id("users"),
    name: v.string(),
    category: categoryValidator,
    condition: conditionValidator,
    description: v.string(),
    createdAt: v.number(),
  })
    .index("by_owner", ["ownerId"])
    .index("by_category", ["category"]),

  loans: defineTable({
    toolId: v.id("tools"),
    borrowerId: v.id("users"),
    // Denormalised from tools.ownerId so owner checks need no extra read.
    ownerId: v.id("users"),
    // Calendar dates as "YYYY-MM-DD": borrowing is day-granular, string order
    // equals date order, and the overdue idempotency key uses the same format.
    startDate: v.string(),
    endDate: v.string(),
    status: loanStatusValidator,
    returnedAt: v.optional(v.number()),
    // Optional note from the owner on approval (e.g. "collect from the porch").
    // Readable only by this loan's owner and borrower, only while approved;
    // cleared when the loan is returned. Never sent to n8n or shown to admins.
    pickupNote: v.optional(v.string()),
  })
    .index("by_tool", ["toolId"])
    .index("by_borrower", ["borrowerId"])
    .index("by_owner", ["ownerId"])
    .index("by_status_endDate", ["status", "endDate"]),

  automationEvents: defineTable({
    // Convex has no unique constraint; uniqueness is enforced by looking up this
    // index inside the (serialisable) write-back mutation before inserting.
    idempotencyKey: v.string(),
    loanId: v.id("loans"),
    type: automationEventTypeValidator,
    status: automationEventStatusValidator,
    detail: v.string(),
    createdAt: v.number(),
  })
    .index("by_idempotencyKey", ["idempotencyKey"])
    .index("by_loan", ["loanId"]),

  // Retry queue for Convex -> n8n webhook calls. One row per recipient.
  // The recipient's email is looked up at send time rather than stored here,
  // so the queue holds no personal data and always uses the current address.
  outboundWebhooks: defineTable({
    loanId: v.id("loans"),
    event: webhookEventValidator,
    recipient: recipientValidator,
    attempts: v.number(),
    lastError: v.optional(v.string()),
    lastAttemptAt: v.optional(v.number()),
    status: outboundWebhookStatusValidator,
  })
    .index("by_loan", ["loanId"])
    .index("by_status", ["status"]),
});
