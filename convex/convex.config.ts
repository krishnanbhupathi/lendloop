import { defineApp } from "convex/server";
import { v } from "convex/values";

// Set with `npx convex env set NAME value`. They are optional so a fresh
// deployment still pushes; code that needs them fails loudly (and the
// webhook queue records the error) until they are set.
const app = defineApp({
  env: {
    // Shared HMAC secret for both directions (Convex <-> n8n).
    LENDLOOP_HMAC_SECRET: v.optional(v.string()),
    // n8n production webhook URL for the request-notification workflow.
    N8N_NOTIFY_WEBHOOK_URL: v.optional(v.string()),
  },
});

export default app;
