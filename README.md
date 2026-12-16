# LendLoop

Borrow what you need. Lend what you don't. A neighbourhood tool-lending board.

Stack: Next.js (App Router) · TypeScript (strict) · Clerk · Convex · n8n · Tailwind.

> Work in progress. Sections marked *(planned)* land with later features.

## Local setup

1. `npm install`
2. Clerk dashboard:
   - Create an application.
   - Create a JWT template named `convex` with `"aud": "convex"`, `name`, `email`, `email_verified` and `"role": "{{user.public_metadata.role}}"`.
   - The app always requests this template (`lib/convexToken.ts`). The plain session token has none of these claims, even when Clerk's Convex integration is active.
3. `npx convex dev`. This links or creates the Convex project and writes the Convex variables to `.env.local`.
4. `npx convex env set CLERK_JWT_ISSUER_DOMAIN https://<your-instance>.clerk.accounts.dev`
5. Add the Clerk keys to `.env.local` (see below), then run `npm run dev`.
6. To make a user an admin, set their Clerk **public metadata** to `{"role":"admin"}`. They get admin rights on their next sign-in.

### n8n (Docker) with Mailpit

n8n runs in Docker together with [Mailpit](https://mailpit.axllent.org/), a local SMTP server. Emails are real SMTP, but they land in a local inbox at http://localhost:8025 and never leave your machine.

1. Create the shared secret and give it to both sides:
   ```bash
   npx convex env set LENDLOOP_HMAC_SECRET "$(openssl rand -hex 32)"
   cp n8n/.env.example n8n/.env
   # Put the same value into n8n/.env. Print it with: npx convex env get LENDLOOP_HMAC_SECRET
   npx convex env set N8N_NOTIFY_WEBHOOK_URL http://localhost:5678/webhook/lendloop-notify
   ```
2. Start n8n and Mailpit, then import the SMTP credential and the workflows:
   ```bash
   docker compose -f n8n/docker-compose.yml up -d
   docker compose -f n8n/docker-compose.yml exec n8n n8n import:credentials --input=/credentials/mailpit-smtp.json
   docker compose -f n8n/docker-compose.yml exec n8n n8n import:workflow --separate --input=/workflows
   ```
   If an import fails right after `up`, n8n is still initialising its database. Run it again.
3. Publish all three workflows, then restart n8n so it registers the webhook:
   ```bash
   for id in lendloopErrorWf1 lendloopNotifyWf lendloopRemindWf; do
     docker compose -f n8n/docker-compose.yml exec n8n n8n publish:workflow --id=$id
   done
   docker compose -f n8n/docker-compose.yml restart n8n
   ```
   - The error workflow must be published too. n8n won't call an unpublished error workflow.
   - Re-importing a workflow unpublishes it, so publish again after every import.
4. Open n8n at http://localhost:5678 and create the owner account on first visit.
   - To send a reminder run without waiting for 09:00, open **LendLoop: overdue reminders** and click **Execute workflow** (the "Run now" trigger).

## Environment variables

| Variable | Where | Purpose |
|---|---|---|
| `CONVEX_DEPLOYMENT`, `NEXT_PUBLIC_CONVEX_URL`, `NEXT_PUBLIC_CONVEX_SITE_URL` | `.env.local` (written by `npx convex dev`) | Convex deployment |
| `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY` | `.env.local` | Clerk |
| `CLERK_JWT_ISSUER_DOMAIN` | Convex env (`npx convex env set`) | Issuer Convex trusts for Clerk JWTs |
| `LENDLOOP_HMAC_SECRET` | Convex env **and** n8n | Shared HMAC secret for both directions (`openssl rand -hex 32`) |
| `N8N_NOTIFY_WEBHOOK_URL` | Convex env | n8n production webhook URL for request notifications |
| `LENDLOOP_CONVEX_SITE_URL` | n8n (docker-compose env) | Convex HTTP-actions base URL as seen from the n8n container |

**URLs for local development** (Convex local deployment on the host, n8n in Docker):

| Direction | URL | Why |
|---|---|---|
| Convex → n8n | `http://localhost:5678/webhook/lendloop-notify` | The local Convex backend runs on the host; n8n publishes port 5678 there |
| n8n → Convex | `http://host.docker.internal:3211` | Inside the container `localhost` is n8n itself; 3211 is the local HTTP-actions port (`NEXT_PUBLIC_CONVEX_SITE_URL`) |

With a cloud Convex deployment, n8n → Convex uses `https://<deployment>.convex.site`, and Convex → n8n needs a publicly reachable n8n URL.

The Convex env vars are declared (optional, typed) in `convex/convex.config.ts`. If they are missing, webhook delivery fails visibly (retried, then recorded as `failed`) and the HTTP endpoints answer 500 instead of accepting unsigned calls.

`.env*` is gitignored. `.env.example` lists the names only.

## Checks

`npm run typecheck && npm run lint && npm test`. The tests run Convex functions in-process with `convex-test`.

## Architecture

- **Next.js** renders the UI. It talks to Convex directly through `ConvexProviderWithClerk`, which attaches the Clerk JWT to every call.
- **Convex** holds all data and business rules: `users.ts`, `tools.ts`, `loans.ts`, `admin.ts`. Shared rules live in small pure modules in `convex/lib/`.
- **n8n** for notifications and overdue reminders:

```
loan mutation ──(same transaction)──▶ outboundWebhooks row + scheduled deliver
deliver (action) ──signed POST──▶ n8n webhook ──▶ email ──signed POST /automation-event──▶ Convex
n8n daily schedule ──signed GET /overdue-loans──▶ Convex ──▶ remind each borrower ──signed POST /reminder-status──▶ Convex
```

| Endpoint (Convex HTTP action) | Purpose |
|---|---|
| `GET /overdue-loans` | Approved, unreturned loans past `endDate` with no successful reminder today |
| `POST /reminder-status` | Write back an overdue reminder result (`overdue_reminder` event) |
| `POST /automation-event` | Write back a request-notification result (`request_notification` event) |

### UI

| Route | Who | What |
|---|---|---|
| `/` | everyone | Tagline, available tools (name and category only, from `tools.listPublic`), sign-in button |
| `/tools` | signed in | All tools with availability, Trusted Lender badge and category filter; request dialog with a date range |
| `/my/listings` | signed in | Add, edit and delete your tools |
| `/my/requests` | signed in | Your requests and their status; cancel while pending |
| `/my/incoming` | signed in | Approve or decline requests; mark loans returned (overdue ones first) |
| `/admin` | admins | Users (Trusted Lender toggle), remove any listing, all loans |

- **Account setup.** `CurrentUserProvider` calls `users.store` once per signed-in Clerk user. Signed-in pages render through `SignedInPage`, which mounts the page only after the `users` row exists, so no query ever runs before the account is set up.
- **Route protection.** `proxy.ts` sends signed-out visitors of app routes to Clerk sign-in. Like hiding the Admin link, this is only a convenience: Convex enforces every rule.
- **Errors.** Errors appear as toasts. Only the messages Convex deliberately exposes (`ConvexError` data) are shown; anything else becomes a generic message.
- **Client-side validation.** The request form uses the same `loanRangeError` function as the server, so users see the same message before submitting.
- **Automation activity.** Each loan in My requests, Incoming and Admin shows lines such as "✓ Reminder sent · 2 days ago", "✓ The owner was emailed about the request · 3 hours ago" or "! Couldn't email the borrower about the approval".
  - Built from `automationEvents` plus still-pending `outboundWebhooks` rows, keeping the latest result per notification and the latest reminder (`convex/lib/activity.ts`).
  - Items carry no addresses. Failure reasons, which may include SMTP details, are returned to admins only.
- **Dates under Cache Components.** The local date is read with `useSyncExternalStore` and is `null` during prerender, so the static shell never contains a server-side date.

## Security and data-minimisation decisions

- **Authorization lives in Convex.** Every public function that touches user data calls one of these helpers from `convex/lib/auth.ts`:
  - `requireUser` for any signed-in user.
  - `requireOwner(ctx, doc.ownerId)` when the caller must own the document. For a borrower's own request, the borrower's id is passed instead.
  - `requireAdmin` for admin functions.

  The UI only hides buttons.
- **No identity from arguments.** Owner, borrower and role always come from the verified JWT or the stored document, never from client input.
- **Roles.** Admin comes only from Clerk `publicMetadata.role`, carried in the JWT. `users.store` syncs it on sign-in. `requireAdmin` also re-checks the live token, so removing the role in Clerk takes effect on the next token refresh, without waiting for another sign-in. Admins don't pass `requireOwner`: overrides are separate, explicit functions such as `admin.removeAnyListing`.
- **Public query.** `tools.listPublic` returns only `name`, `category` and `available`. Its return validator enforces this, and a test asserts it.
- **Pickup coordination with least data.**
  - Once a request is approved, the borrower sees the owner's display name and an optional pickup note (at most 200 characters) that the owner writes when approving.
  - Only that borrower and the owner can read them, and only while the loan is approved. The Convex queries enforce this, and tests cover a different user and the same borrower before approval or after a decline.
  - The note is cleared on return and never appears in n8n payloads, emails, the activity feed or admin views.
  - No email address or phone number is ever exchanged.
- **Booked dates, not bookings.** `tools.bookedRanges` gives the request dialog the start and end dates of approved loans only, with no ids and no names.
- **Least data in responses.**
  - Borrowers never see owner details.
  - Owners see only the borrower's display name.
  - No query returns email addresses.
  - Only Clerk-verified emails are stored, for notifications.
- **Input validation.**
  - Every argument has a Convex validator.
  - Text is trimmed and length-limited.
  - Dates must be real `YYYY-MM-DD` dates, with start ≤ end, no past start, at most 30 days per loan and at most 180 days ahead.
  - No approved loans may overlap. This is re-checked at approval time, and Convex mutations are serialisable, so two concurrent approvals can't both pass.
- **Verified email only.** A notification address is stored only if the JWT's `email_verified` claim is boolean `true` or the string `"true"`, because the Clerk template quotes it. A missing claim, `false` or `"false"` means unverified. This stops anyone from signing up with someone else's address to send them mail.

### Design decisions

1. **Admin is checked twice.** `requireAdmin` requires `role: "admin"` in both the stored `users` row and the current JWT. Removing the role in Clerk takes effect when the token next refreshes (about a minute), and a forged claim on a non-admin row still fails.
2. **Queries receive `today`.** Convex queries shouldn't read the clock, so list queries take `today: "YYYY-MM-DD"` from the client. It only affects the "available" badge. Every booking rule uses the server clock inside mutations.
3. **Loans are whole calendar days.** "No past dates" is measured against the westernmost timezone (UTC−12), because the server doesn't know the user's timezone. A loan lasts at most 30 days and must start at most 180 days ahead.
4. **Approving declines clashing requests.** Other pending requests for overlapping dates can never be approved, so they are declined straight away rather than left waiting.
5. **Deleting a tool.**
   - An owner can't delete a tool with an approved loan, to protect the borrower.
   - An admin can, for moderation. The approved loan stays so the owner can still mark the tool returned.
   - Pending requests on a deleted tool are cancelled. Loan history shows it as "Removed listing".
6. **Admin functions all live in `convex/admin.ts`,** including the all-loans view, so every privileged entry point is in one file.
7. **Users are keyed by `clerkId` (the JWT `subject`).** With a single Clerk issuer this is equivalent to Convex's `tokenIdentifier`.


### Integration security (Convex ↔ n8n)

- **HMAC both ways.** Every request in either direction carries two headers (`convex/lib/hmac.ts`, Web Crypto):
  - `x-lendloop-timestamp`: unix seconds.
  - `x-lendloop-signature`: `hex(HMAC_SHA256(secret, "{timestamp}.{METHOD}.{path}.{rawBody}"))`, where `path` is the URL path plus query string.
  - The timestamp is part of the signed string, and requests more than 5 minutes old or in the future are rejected, which limits replays.
  - Method and path are signed too, so a captured request can't be replayed against a different endpoint, even within the window.
  - Signatures are checked with `crypto.subtle.verify`, which compares in constant time.
  - Unsigned, badly signed and stale requests get a bare `401`. The reason is logged but not revealed.
  - A test pins the signature to an `openssl`/Node reference value, so the n8n side (Node `crypto`) is guaranteed to match.
- **Minimal payloads.** A notification carries only `loanId`, `event`, `recipient`, `toolName`, `startDate`, `endDate`, `recipientEmail` and its `idempotencyKey`. A test asserts the exact field set. The queue row stores no email: the address is looked up at send time.
- **Idempotent write-backs.**
  - `automationEvents.idempotencyKey` is unique, enforced by an index lookup inside a serialisable mutation. A repeat returns the existing record with `200`, so n8n retries are safe.
  - The key must match the endpoint and name the same loan as the body (`notify:{loanId}:{event}:{recipient}`, `reminder:{loanId}:{YYYY-MM-DD}`), so a caller can't block or overwrite another loan's record.
  - The only allowed change is `failed → sent`, so a successful re-run can correct an earlier failure.
- **Input limits.** Bodies are capped at 10 KB, fields are type-checked by hand (HTTP bodies are untrusted JSON), and `detail` is truncated to 500 characters rather than rejected, so error reports are never lost.

### n8n workflows (`n8n/workflows/`)

| Workflow | Flow |
|---|---|
| **LendLoop: request notification** | Webhook `POST /webhook/lendloop-notify` → verify the HMAC over the raw body (constant-time) → `401` if invalid, otherwise `202` straight away → compose email → send via SMTP → signed `POST /automation-event` (`sent`, or `failed` with the SMTP error from the error branch) |
| **LendLoop: overdue reminders** | Daily at 09:00 (or **Run now**) → signed `GET /overdue-loans` → one item per loan → send reminder → signed `POST /reminder-status` (`sent` or `failed`) |
| **LendLoop: error handler** | Error Trigger for both workflows → log the failure → send an alert email to `ops@lendloop.local` (Mailpit) |

- **Secrets.** Code nodes read only `$env.LENDLOOP_HMAC_SECRET` and `$env.LENDLOOP_CONVEX_SITE_URL`. The exported JSON contains neither value. The only credential file, `n8n/credentials/mailpit-smtp.json`, holds a host and a port.
- **Acknowledge early.** The notification webhook answers `202` as soon as the signature checks out. After that, n8n owns delivery through its own retries and error branch. This way a slow SMTP server can't make Convex time out and resend, which would duplicate the email.

## Reliability

- **Transactional outbox.** A loan change and its `outboundWebhooks` row are written in the same mutation. If the change rolls back, nothing is sent. If it commits, delivery is always attempted.
- **Retries with backoff.** `automation.deliver` retries failed calls after 1, 5 and 30 minutes (4 attempts in total), with a 10-second timeout per call. Each attempt records `attempts`, `lastError` and `lastAttemptAt`.
- **Visible failures.** When attempts run out, the row is marked `failed` and a `failed` automation event is recorded for the loan. These cases also fail visibly rather than silently:
  - Missing configuration is retried, then recorded as failed.
  - A recipient without a verified email fails at once with a clear reason.
  - Overdue loans whose borrower has no address are counted in `skippedNoAddress`.
- **Overdue reminders.** A failed reminder doesn't stop the loan from being offered again the same day. A successful one does.
- **n8n side.**
  - HTTP and email nodes retry 3 times, 5 seconds apart.
  - A failed email takes the node's error output and is written to Convex as a `failed` event with the reason.
  - If the workflow itself fails (for example, Convex is unreachable after retries), the error workflow logs it and sends an alert. There is no single loan to record against in that case.
- **Verified end to end** against n8n 2.50.14 in a throwaway stack:
  - A signed webhook gets `202` and the email is sent. A forged one gets `401`.
  - Both workflows' write-backs pass Convex's verification algorithm.
  - With Mailpit stopped, a `failed` write-back carries the SMTP error.
  - With Convex down, the write-back fails after its retries and the error workflow sends an alert.

## What I'd change for production

*(planned)*
