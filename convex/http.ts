import { httpRouter } from "convex/server";
import { internal } from "./_generated/api";
import { env, httpAction } from "./_generated/server";
import { toIsoDate } from "./lib/dates";
import { SIGNATURE_HEADER, signingPath, TIMESTAMP_HEADER, verify } from "./lib/hmac";

// Endpoints called only by n8n. Every request must carry a valid HMAC
// signature over the raw body (see convex/lib/hmac.ts); nothing here is
// reachable with a Clerk session.

const MAX_BODY_BYTES = 10_000;
const MAX_KEY_LENGTH = 200;
const MAX_DETAIL_LENGTH = 500;

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

/**
 * Verifies the signature and returns null on success, or the error response.
 * Callers get a bare 401: the reason is logged for us but not revealed, so it
 * can't be used to probe the scheme.
 */
async function rejectUnlessSigned(request: Request, rawBody: string): Promise<Response | null> {
  const secret = env.LENDLOOP_HMAC_SECRET;
  if (!secret) {
    console.error("LENDLOOP_HMAC_SECRET is not set; refusing automation requests.");
    return json(500, { error: "not_configured" });
  }
  const path = signingPath(request.url);
  const result = await verify({
    secret,
    timestamp: request.headers.get(TIMESTAMP_HEADER),
    signature: request.headers.get(SIGNATURE_HEADER),
    method: request.method,
    path,
    rawBody,
    nowMs: Date.now(),
  });
  if (!result.ok) {
    console.warn(`Rejected ${request.method} ${path}: ${result.reason}`);
    return json(401, { error: "unauthorized" });
  }
  return null;
}

type WriteBack = { idempotencyKey: string; loanId: string; status: "sent" | "failed"; detail: string };

/** Narrows an untrusted JSON body to a write-back, or returns an error string. */
function parseWriteBack(rawBody: string): WriteBack | string {
  let body: unknown;
  try {
    body = JSON.parse(rawBody);
  } catch {
    return "Body must be JSON.";
  }
  if (typeof body !== "object" || body === null) return "Body must be a JSON object.";
  const { idempotencyKey, loanId, status, detail } = body as Record<string, unknown>;
  if (typeof idempotencyKey !== "string" || idempotencyKey.length === 0 || idempotencyKey.length > MAX_KEY_LENGTH) {
    return "idempotencyKey must be a non-empty string.";
  }
  if (typeof loanId !== "string" || loanId.length === 0 || loanId.length > 64) {
    return "loanId must be a string.";
  }
  if (status !== "sent" && status !== "failed") return 'status must be "sent" or "failed".';
  if (detail !== undefined && typeof detail !== "string") return "detail must be a string.";
  // Truncated rather than rejected: detail often carries an error message
  // from a failing node, and losing the whole record would hide the failure.
  return { idempotencyKey, loanId, status, detail: (detail ?? "").slice(0, MAX_DETAIL_LENGTH) };
}

function writeBackHandler(type: "request_notification" | "overdue_reminder") {
  return httpAction(async (ctx, request) => {
    const rawBody = await request.text();
    if (rawBody.length > MAX_BODY_BYTES) return json(413, { error: "body_too_large" });
    const rejected = await rejectUnlessSigned(request, rawBody);
    if (rejected) return rejected;

    const parsed = parseWriteBack(rawBody);
    if (typeof parsed === "string") return json(400, { error: "invalid_body", message: parsed });

    const outcome = await ctx.runMutation(internal.automation.recordEvent, { ...parsed, type });
    switch (outcome.result) {
      case "unknown_loan":
        return json(404, { error: "unknown_loan" });
      case "invalid_key":
        return json(400, { error: "invalid_body", message: "idempotencyKey doesn't match the loan or type." });
      default:
        // 200 for repeats too: a retry of a request that already succeeded is
        // a success, and n8n must not keep retrying it.
        return json(200, outcome);
    }
  });
}

const http = httpRouter();

http.route({
  path: "/overdue-loans",
  method: "GET",
  handler: httpAction(async (ctx, request) => {
    // GET has no body; the signature covers timestamp, method, path and "".
    const rejected = await rejectUnlessSigned(request, "");
    if (rejected) return rejected;
    // Loan dates have no timezone; the reminder day is the UTC date.
    const result = await ctx.runQuery(internal.automation.overdueLoans, { today: toIsoDate(Date.now()) });
    return json(200, result);
  }),
});

http.route({ path: "/reminder-status", method: "POST", handler: writeBackHandler("overdue_reminder") });
http.route({ path: "/automation-event", method: "POST", handler: writeBackHandler("request_notification") });

export default http;
