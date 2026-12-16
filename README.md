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

n8n via docker-compose *(planned)*.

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
- **n8n** for notifications and overdue reminders. The n8n workflows are *(planned)*; the Convex side is in place:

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

## Reliability

- **Transactional outbox.** A loan change and its `outboundWebhooks` row are written in the same mutation. If the change rolls back, nothing is sent. If it commits, delivery is always attempted.
- **Retries with backoff.** `automation.deliver` retries failed calls after 1, 5 and 30 minutes (4 attempts in total), with a 10-second timeout per call. Each attempt records `attempts`, `lastError` and `lastAttemptAt`.
- **Visible failures.** When attempts run out, the row is marked `failed` and a `failed` automation event is recorded for the loan. These cases also fail visibly rather than silently:
  - Missing configuration is retried, then recorded as failed.
  - A recipient without a verified email fails at once with a clear reason.
  - Overdue loans whose borrower has no address are counted in `skippedNoAddress`.
- **Overdue reminders.** A failed reminder doesn't stop the loan from being offered again the same day. A successful one does.

## What I'd change for production

*(planned)*
