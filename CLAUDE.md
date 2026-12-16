# LendLoop: project rules for Claude Code

LendLoop is a neighbourhood tool-lending board, built as the take-home assignment for Fluence's Full-Stack Developer role. Reviewers grade it on code structure and clarity, security-minded thinking, UX and practicality, integration design and reliability (n8n), and documentation. Optimise for those, not for feature count.

## Stack (fixed by the assignment, do not swap)
- Next.js (App Router), TypeScript strict mode
- Clerk for authentication
- Convex for data and all backend logic (queries, mutations, actions, HTTP actions, scheduled functions)
- n8n for automation (self-hosted via docker-compose)
- Tailwind for styling; keep the UI minimal and clean

## Non-negotiable rules
1. **Authorization lives in Convex, never only in the UI.** Every query and mutation that touches user data checks `ctx.auth.getUserIdentity()` and the caller's role or ownership *inside the Convex function*. UI checks are only for hiding buttons.
2. **Use the helpers in `convex/lib/auth.ts`** (`requireUser`, `requireAdmin`, `requireOwner`) instead of repeating checks inline.
3. **Data minimisation.** The public tools query returns only `name`, `category` and availability: never owner ids, emails or descriptions. n8n payloads carry only the fields the workflow needs (ids, tool name, dates, the recipient's notification address). Never send whole documents.
   - `tools.bookedRanges` returns only `startDate`/`endDate` of approved loans: no loan ids, names or other statuses.
   - **Owner name and pickup note** (`loans.pickupNote`) are returned only to that loan's borrower and owner, and only while the loan is `approved` (never while requested, declined or cancelled). Enforced in the Convex queries (`loans.listMyRequests`, `loans.listIncoming`), not the UI. The note is optional, trimmed and at most 200 chars (validated in `loans.approve`), is cleared when the loan is returned, and never goes into n8n payloads, emails, the activity feed, the admin view or the public/browse lists.
4. **No secrets in code or in exported n8n JSON.** Secrets go in `.env.local`, Convex environment variables (`npx convex env set`) and n8n credentials. Before exporting a workflow, check that the JSON has no credential values. `.env*` files are gitignored; commit `.env.example` with placeholder names only.
5. **Every webhook is signed and verified.** Convex → n8n and n8n → Convex both use HMAC-SHA256 over the raw body plus a timestamp header, with a shared secret, a constant-time comparison and a 5-minute replay window. Reject unsigned, badly signed or stale requests with 401.
6. **Write-backs are idempotent.** n8n → Convex calls carry an idempotency key (for example `reminder:{loanId}:{YYYY-MM-DD}`). Convex stores processed keys in an `automationEvents` table with a unique index and returns the existing result on a repeat. Retries must never create duplicate reminders or records.
7. **Failures are visible.** n8n workflows use node retries plus an error workflow that logs the failure (and writes a `failed` automation event to Convex where possible). Convex's outbound webhook calls are retried with backoff by a scheduled action, and the attempt status is recorded. Nothing fails silently.
8. **Validate every input** with Convex `v` validators (and string length limits). Dates: `startDate <= endDate`, no borrowing in the past, and no overlapping approved loans for the same tool.
9. **Small, reviewed changes.** Change one feature at a time, run `npm run typecheck && npm run lint && npm test` before saying anything is done, and show me the diff. Do not mark a task complete if a check fails.

## Data model (convex/schema.ts)
- `users`: clerkId (indexed), name, notifyEmail (optional), role: "user" | "admin", trustedLender: boolean
- `tools`: ownerId, name, category (enum: power_tools, garden, kitchen, camping, cleaning, other), condition (enum), description, createdAt; index by_owner, by_category
- `loans`: toolId, borrowerId, ownerId (denormalised for fast auth checks), startDate, endDate, status: "requested" | "approved" | "declined" | "returned" | "cancelled", returnedAt?, pickupNote? (owner's note to the approved borrower, max 200 chars; see rule 3); indexes by_tool, by_borrower, by_owner, by_status_endDate
- `automationEvents`: idempotencyKey (unique index), loanId, type ("request_notification" | "overdue_reminder"), status ("sent" | "failed"), detail, createdAt. Powers the "Reminder sent 2 days ago" bonus.
- `outboundWebhooks`: loanId, event, recipient ("owner" | "borrower"), attempts, lastError?, lastAttemptAt?, status ("pending" | "sent" | "failed"); indexes by_loan, by_status. This is the retry queue for Convex → n8n calls (one row per recipient; no email stored).

## Roles
- **user:** create, edit and delete only their own tools; request to borrow others' tools; approve or decline requests on their own tools; mark their own loans returned; cancel their own pending requests.
- **admin:** remove any listing, view all loans, set or unset `trustedLender` on a user. Admin is assigned via Clerk `publicMetadata.role` or a seeded Convex flag, never via a client-side toggle.

## Who gets notified
- Request created → notify the tool **owner**.
- Request approved, declined or cancelled, or loan marked returned → notify the **borrower** (and the owner on cancel).
- Overdue reminder → the **borrower** only.

## Folder layout
```
app/                 Next.js routes: / (public), /tools, /my/listings, /my/requests, /my/incoming, /admin
components/          UI components
convex/
  schema.ts
  lib/auth.ts        requireUser / requireAdmin / requireOwner
  lib/hmac.ts        sign + verify (Web Crypto)
  tools.ts loans.ts users.ts admin.ts
  automation.ts      enqueue + send webhook to n8n, record events
  http.ts            HTTP actions (all HMAC-verified): GET /overdue-loans, POST /reminder-status, POST /automation-event
n8n/workflows/       exported JSON (credentials stripped)
n8n/docker-compose.yml
tests/               convex-test unit tests for auth rules, HMAC, idempotency
README.md
```

## Commands
- `npm run dev` (Next.js) and `npx convex dev` (Convex) in two terminals
- `docker compose -f n8n/docker-compose.yml up -d` for n8n at http://localhost:5678
- `npm run typecheck`, `npm run lint`, `npm test`

## Style
- TypeScript strict, no `any`. Small pure functions in `convex/lib` with unit tests.
- Name things for what they do. Comments explain *why*, not *what*.
- README sections stay current as features land: setup, environment variables, architecture, security and data-minimisation decisions, and "what I'd change for production".

<!-- convex-ai-start -->

This project uses [Convex](https://convex.dev) as its backend.

When working on Convex code, **always read
`convex/_generated/ai/guidelines.md` first** for important guidelines on
how to correctly use Convex APIs and patterns. The file contains rules that
override what you may have learned about Convex from training data.

Convex agent skills for common tasks can be installed by running
`npx convex ai-files install`.

<!-- convex-ai-end -->
