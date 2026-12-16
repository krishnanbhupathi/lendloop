# LendLoop

Borrow what you need. Lend what you don't.

**Live demo:** https://lendloop-cyan.vercel.app · **Repo:** https://github.com/krishnanbhupathi/lendloop

LendLoop is a neighbourhood tool-lending board. Neighbours list tools they're happy to lend, others request them for specific dates, and owners approve, decline and mark loans returned. Request updates and overdue reminders are sent by email through n8n.

**Stack:** Next.js 16 (App Router) · TypeScript (strict) · Clerk · Convex · n8n 2.50 · Tailwind CSS 4 · Vitest + convex-test.

- [Reviewer quick tour (3 minutes)](#reviewer-quick-tour-3-minutes)
- [Screenshots](#screenshots)
- [How the live demo is hosted](#how-the-live-demo-is-hosted)
- [Local setup](#local-setup)
- [Environment variables](#environment-variables)
- [Running the tests](#running-the-tests)
- [Architecture](#architecture)
- [Notification flow](#notification-flow)
- [Security and privacy decisions](#security-and-privacy-decisions)
- [Reliability](#reliability)
- [Known limitations](#known-limitations)
- [What I'd change for production](#what-id-change-for-production)

## Reviewer quick tour (3 minutes)

1. Open the [live demo](https://lendloop-cyan.vercel.app) and sign up. It's a Clerk development instance, so any email address works.
2. Under **My listings**, add a tool.
3. Open an incognito window and sign up a second account.
4. As the second account, find the tool under **Browse** and request it for some dates.
5. Back in the first account, open **Incoming** and approve the request, adding a pickup note.
6. As the second account, open **My requests**. The approved loan shows the owner's name and the pickup note, and its activity lines show that the emails were sent ("The owner was emailed about the request", "You were emailed about the approval").
7. In the first account, mark the loan returned from **Incoming**.

The admin dashboard (`/admin`) needs the admin role, which I can grant to a reviewer's account on request.

## Screenshots

**Dashboard:** the signed-in home page, with counts of requests waiting for you, active loans and your pending requests.

![Signed-in dashboard](docs/screenshots/dashboard.jpg)

**Browse:** name search, category filter and availability.

![Browse tools](docs/screenshots/browse.jpg)

**Incoming:** an approved loan with the pickup note and the n8n activity lines.

![Incoming requests](docs/screenshots/incoming.jpg)

**Admin:** users with their trusted state, listings by owner, and all loans with automation status.

![Admin dashboard](docs/screenshots/admin.jpg)

## How the live demo is hosted

- **App and data:** the Next.js app runs on Vercel and uses the Convex cloud production deployment (`laudable-cricket-222`). Sign-in uses a Clerk development instance, so a dev banner is shown and anyone can sign up with an email address.
- **Email automation:** n8n and Mailpit run in Docker on my laptop. Convex reaches n8n through a Cloudflare quick tunnel. Emails land in my local Mailpit, so reviewers won't receive real emails. Each loan's activity lines show whether its notification was sent.
- **If my laptop is offline:** notifications are retried after 1, 5 and 30 minutes and then show as failed on the loan, and that day's overdue reminders don't run. Nothing else in the app is affected.
- **Admin role:** set through Clerk public metadata (`{"role": "admin"}`). I can grant a reviewer admin access on request.

## Local setup

Requirements: Node.js 20+, Docker (for n8n and Mailpit), a free Clerk account, and the Convex CLI (installed with `npm install`).

### 1. App and Convex

```bash
npm install
npx convex dev          # first run: log in or use a local deployment; writes the Convex vars to .env.local
```

Keep `npx convex dev` running in one terminal. It pushes the backend on every change.

### 2. Clerk

1. Create an application in the Clerk dashboard.
2. Under **JWT Templates**, create a template named exactly `convex`:
   - Start from the **Convex** preset, which includes `aud: "convex"`, `name`, `email` and `email_verified`.
   - Add the claim `"role": "{{user.public_metadata.role}}"`.
   - The app always requests this template (`lib/convexToken.ts`). The plain session token doesn't carry these claims.
3. Copy the **Frontend API URL** (the issuer) and tell Convex about it:
   ```bash
   npx convex env set CLERK_JWT_ISSUER_DOMAIN https://<your-instance>.clerk.accounts.dev
   ```
4. Put the publishable and secret keys into `.env.local` (see [Environment variables](#environment-variables)).
5. To make someone an admin, set their Clerk **public metadata** to `{"role":"admin"}`. They get admin rights the next time they load the app.

Then start the app in a second terminal:

```bash
npm run dev             # http://localhost:3000
```

### 3. n8n and Mailpit (Docker)

`n8n/docker-compose.yml` runs n8n with [Mailpit](https://mailpit.axllent.org/), a local SMTP server. Emails are real SMTP but land in a local inbox at http://localhost:8025 and never leave your machine.

1. Create the shared HMAC secret on Convex and point Convex at the n8n webhook:
   ```bash
   npx convex env set LENDLOOP_HMAC_SECRET "$(openssl rand -hex 32)"
   npx convex env set N8N_NOTIFY_WEBHOOK_URL http://localhost:5678/webhook/lendloop-notify
   ```
2. Give n8n the same secret:
   ```bash
   cp n8n/.env.example n8n/.env
   npx convex env get LENDLOOP_HMAC_SECRET   # copy the value into LENDLOOP_HMAC_SECRET in n8n/.env
   ```
3. Start the containers, then import the SMTP credential and the workflows:
   ```bash
   docker compose -f n8n/docker-compose.yml up -d
   docker compose -f n8n/docker-compose.yml exec n8n n8n import:credentials --input=/credentials/mailpit-smtp.json
   docker compose -f n8n/docker-compose.yml exec n8n n8n import:workflow --separate --input=/workflows
   ```
   If an import fails right after `up`, n8n is still initialising its database. Run it again.
4. Publish all three workflows, then restart n8n so it registers the webhook:
   ```bash
   for id in lendloopErrorWf1 lendloopNotifyWf lendloopRemindWf; do
     docker compose -f n8n/docker-compose.yml exec n8n n8n publish:workflow --id=$id
   done
   docker compose -f n8n/docker-compose.yml restart n8n
   ```
   - The error workflow must be published too. n8n won't call an unpublished error workflow.
   - Re-importing a workflow unpublishes it, so publish again after every import.
5. Open n8n at http://localhost:5678 and create the owner account on first visit.

**Check it works:**
- Request a tool from a second account. Mailpit should show "LendLoop: New borrow request", and the loan shows "✓ The owner was emailed about the request" on Incoming.
- To send overdue reminders without waiting for 09:00, open **LendLoop: overdue reminders** in n8n and click **Execute workflow** (the "Run now" trigger).

## Environment variables

Placeholder values only. Real values live in `.env.local` and `n8n/.env` (both gitignored), in Convex env vars, and in n8n credentials. `.env.example` and `n8n/.env.example` list the names.

**`.env.local`** (Next.js):

```bash
CONVEX_DEPLOYMENT=<written by npx convex dev>
NEXT_PUBLIC_CONVEX_URL=<written by npx convex dev>
NEXT_PUBLIC_CONVEX_SITE_URL=<written by npx convex dev>
NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY=pk_test_<your-key>
CLERK_SECRET_KEY=sk_test_<your-key>
```

**Convex env** (`npx convex env set NAME value`; declared as optional typed vars in `convex/convex.config.ts`):

| Variable | Example | Purpose |
|---|---|---|
| `CLERK_JWT_ISSUER_DOMAIN` | `https://<your-instance>.clerk.accounts.dev` | Issuer Convex trusts for Clerk JWTs |
| `LENDLOOP_HMAC_SECRET` | `<64 hex chars from openssl rand -hex 32>` | Shared HMAC secret, both directions |
| `N8N_NOTIFY_WEBHOOK_URL` | `http://localhost:5678/webhook/lendloop-notify` | Where Convex sends request notifications |

**`n8n/.env`** (read by `n8n/docker-compose.yml`):

| Variable | Example | Purpose |
|---|---|---|
| `LENDLOOP_HMAC_SECRET` | `<same value as the Convex env var>` | Verify Convex's signatures; sign write-backs |
| `LENDLOOP_CONVEX_SITE_URL` | `http://host.docker.internal:3211` | Convex HTTP-actions URL as seen from the container |
| `GENERIC_TIMEZONE` | `UTC` | Timezone of the 09:00 reminder schedule |

**Which URL goes where.** With a local Convex deployment on the host and n8n in Docker:

| Direction | URL | Why |
|---|---|---|
| Convex → n8n | `http://localhost:5678/webhook/lendloop-notify` | The local Convex backend runs on the host, where n8n publishes port 5678 |
| n8n → Convex | `http://host.docker.internal:3211` | Inside the container `localhost` is n8n itself; 3211 is the HTTP-actions port in `NEXT_PUBLIC_CONVEX_SITE_URL` |

With a cloud Convex deployment, n8n → Convex uses `https://<deployment>.convex.site`, and Convex → n8n needs a publicly reachable n8n URL.

If the Convex vars are missing, nothing fails silently:
- Webhook deliveries are retried and then recorded as `failed`.
- The HTTP endpoints answer `500` rather than accept unsigned calls.

## Running the tests

```bash
npm run typecheck   # next typegen + tsc for the app and for convex/
npm run lint        # eslint
npm test            # vitest: 159 tests in 14 files, about 1 second
```

The Convex tests run real queries, mutations, scheduled actions and HTTP actions in-process with `convex-test`. `fetch` is stubbed and timers are faked, so no network and no deployment are needed. What they cover:

| Area | Files |
|---|---|
| Auth helpers, roles, users sync (including the role claim and verified email) | `auth`, `users`, `convexToken` |
| Ownership rules: non-owners can't edit, delete, approve, decline, return or cancel; users can't call admin functions | `tools`, `loans`, `admin` |
| Data minimisation: exact public fields, no emails, pickup-note visibility, `bookedRanges` dates only | `tools`, `pickupAndBooking`, `activity` |
| Dates and overlap rules | `dates`, `loans` |
| Activity wording and relative times | `activityLabels` |
| HMAC: reference vector shared with openssl/Node, tampering, replay window, cross-endpoint replay | `hmac`, `http` |
| Outbound queue: payload fields, signature, recipients, retries and backoff, failure recording | `outbound`, `automationRules` |
| Idempotent write-backs and the overdue query | `http` |

The n8n workflows aren't covered by automated tests. They were verified by hand against n8n 2.50.14 (see [Reliability](#reliability)).

## Architecture

### App and auth

```mermaid
flowchart TB
    subgraph Browser["Browser · Next.js"]
        PG["Pages"]
        CK["Clerk sign-in"]
        CP["Convex client<br/>lib/convexToken.ts"]
        PG -->|sign in| CK
        CK -->|"JWT template 'convex'"| CP
    end
    subgraph Convex
        FN["Queries and mutations"]
        AU["Auth helpers<br/>convex/lib/auth.ts"]
        U[(users)]
        T[(tools)]
        L[(loans)]
        FN -->|"checks role or ownership"| AU
        AU --> U & T & L
    end
    CP -->|JWT with role claim| FN
```

- **Next.js** renders the UI and talks to Convex directly. `components/ConvexClientProvider.tsx` uses `ConvexProviderWithAuth` and always fetches Clerk's `convex` JWT template (`lib/convexToken.ts`), which carries `role`, `name`, `email` and `email_verified`. There are no Next.js API routes. `proxy.ts` (Next.js 16's middleware) redirects signed-out visitors of app routes to Clerk sign-in, as a convenience only.
- **Convex** holds all data and business rules:
  - Function modules: `users.ts`, `tools.ts`, `loans.ts`, `admin.ts`, `automation.ts`, `http.ts`.
  - Shared rules: small pure modules in `convex/lib/`, namely `auth`, `dates`, `hmac`, `automation`, `activity`, `text` and `errors`.
  - Tables:
    - `users`
    - `tools`
    - `loans` (with an optional `pickupNote`)
    - `automationEvents`: write-back results, unique by idempotency key
    - `outboundWebhooks`: the retry queue, one row per recipient
- **n8n** sends the emails. Three workflows are exported (with no credentials) in `n8n/workflows/`.

**Account setup.** After sign-in, `CurrentUserProvider` calls `users.store`, which creates or refreshes the user's row from the JWT. Signed-in pages render through `SignedInPage`, which mounts the page only once that row exists, so no query runs before the account is set up.

### Notifications and automation

```mermaid
flowchart TB
    subgraph Outbox["Convex · outbox"]
        M["Loan mutation"]
        OW[(outboundWebhooks)]
        DL["deliver<br/>scheduled action"]
        M -->|same transaction| OW
        OW --> DL
    end
    subgraph Docker["Docker · n8n + Mailpit"]
        NW["n8n: notification"]
        RW["n8n: overdue reminders<br/>daily 09:00"]
        EW["n8n: error handler"]
        MP["Mailpit"]
        NW -->|email| MP
        RW -->|reminder| MP
        NW & RW -.->|on failure| EW
        EW -->|alert| MP
    end
    subgraph WriteBack["Convex · HTTP actions"]
        HA["HTTP actions"]
        AE[(automationEvents)]
        HA -->|idempotency key| AE
    end
    DL -->|"signed POST · 202<br/>retry 1 / 5 / 30 min"| NW
    NW -->|signed result| HA
    RW -->|"signed GET + result"| HA
```

- **Outbox.** Each loan mutation (request, approve, decline, cancel, return) calls `enqueueNotification`. In the same transaction, this inserts one `outboundWebhooks` row per recipient and schedules `automation.deliver`.
- **Delivery.** `deliver` sends an HMAC-signed POST to n8n's notification webhook. n8n answers 202 once the signature checks out, and 401 otherwise. After a non-2xx response, a timeout or a network error, `deliver` retries after 1, 5 and 30 minutes. After 4 attempts the row is marked `failed` and a failed automation event is recorded.
- **Overdue reminders.** At 09:00 every day, n8n calls the signed `GET /overdue-loans`, emails each borrower and reports each result to `POST /reminder-status`.
- **Write-backs.** n8n reports every result with a signed POST that carries an idempotency key: `notify:{loanId}:{event}:{recipient}` or `reminder:{loanId}:{YYYY-MM-DD}`. A repeat of the same key returns the existing `automationEvents` record.
- **Errors.** If a workflow still fails after its node retries, the error handler emails an alert, which lands in Mailpit.

### Pages

| Route | Who | What |
|---|---|---|
| `/` | everyone | Signed out: tagline, available tools (name and category only) and a "Sign in to lend or borrow" button. Signed in: a short dashboard (requests waiting for you, active loans, your pending requests) plus the available list |
| `/tools` | signed in | Name search, category filter, availability ("Due back 22 Dec"), Trusted Lender badge. The request dialog lists already-booked dates. Tools you've already requested show "Requested" |
| `/my/listings` | signed in | Add, edit and delete your tools. Shows the number of pending requests; Delete is disabled, with the reason, while a loan is approved |
| `/my/requests` | signed in | Your requests grouped into waiting, approved and history. Cancel while pending. Once approved: the owner's name and pickup note |
| `/my/incoming` | signed in | Approve, with an optional pickup note and a warning if overlapping requests will be declined. Decline. Mark returned, with a confirmation. Overdue loans listed first |
| `/admin` | admins | Users (Trusted Lender toggle, not on your own row), listings with owner names (remove), all loans with automation status. Users and listings have search; on phones the loans become cards |

Each loan in My requests, Incoming and Admin also shows its **automation activity**, for example "✓ Reminder sent · 2 days ago" or "! Couldn't email the borrower about the approval". These lines come from `automationEvents` plus still-pending `outboundWebhooks` rows.

## Notification flow

**Request notifications** (request created, approved, declined, cancelled, returned):

```mermaid
sequenceDiagram
    autonumber
    participant M as Convex mutation<br/>(request / approve / decline / cancel / return)
    participant Q as outboundWebhooks
    participant D as automation.deliver
    participant N as n8n: request notification
    participant S as Mailpit (SMTP)
    participant H as Convex HTTP action<br/>POST /automation-event
    participant E as automationEvents

    M->>Q: insert row per recipient (same transaction)
    M->>D: scheduler.runAfter(0)
    D->>Q: load row, look up recipient email
    D->>N: signed POST (HMAC: timestamp.METHOD.path.body)
    alt signature invalid or stale
        N-->>D: 401
    else signature valid
        N-->>D: 202 accepted
        D->>Q: status = sent
        N->>S: send email (node retries x3)
        N->>H: signed POST {idempotencyKey, loanId, status: sent | failed}
        H->>E: insert, or return existing record for the key
        H-->>N: 200 created | duplicate | updated
    end
    opt delivery failed (non-2xx, timeout, network)
        D->>Q: attempts + 1, lastError
        D->>D: retry after 1 / 5 / 30 min
        D->>E: after 4 attempts: status failed
    end
```

Who gets an email:

| Event | Recipient(s) |
|---|---|
| Request created | Owner |
| Approved, declined, returned | Borrower |
| Cancelled | Borrower and owner |

Requests that are auto-declined because an overlapping one was approved notify their borrowers too.

**Overdue reminders** (daily at 09:00 in n8n's timezone, or on demand with "Run now"):

```mermaid
sequenceDiagram
    autonumber
    participant R as n8n: overdue reminders<br/>(cron 09:00 or Run now)
    participant H as Convex HTTP actions
    participant E as automationEvents
    participant S as Mailpit (SMTP)
    participant X as n8n: error handler

    R->>H: signed GET /overdue-loans
    H->>E: skip loans with a sent reminder today
    H-->>R: 200 {loans: [loanId, idempotencyKey, toolName, endDate, daysOverdue, recipientEmail]}
    loop each overdue loan
        R->>S: reminder email to the borrower
        R->>H: signed POST /reminder-status<br/>key reminder:{loanId}:{YYYY-MM-DD}, sent | failed
        H->>E: upsert by idempotency key
        H-->>R: 200 created | duplicate | updated
    end
    opt workflow fails after node retries
        R->>X: error workflow
        X->>S: alert email to ops
    end
```

| Convex HTTP action | Purpose |
|---|---|
| `GET /overdue-loans` | Overdue loans still needing a reminder today, with only the fields the email needs |
| `POST /reminder-status` | Idempotent write-back of a reminder result |
| `POST /automation-event` | Idempotent write-back of a notification result |

**Error handling.** Both workflows use **LendLoop: error handler** as their error workflow. It logs the failure and emails an alert to `ops@lendloop.local`, which lands in Mailpit.

## Security and privacy decisions

**Authorization lives in Convex.**
- Every public function that touches user data uses the helpers in `convex/lib/auth.ts`:
  - `requireUser` for any signed-in user.
  - `requireOwner(ctx, storedOwnerId)` when the caller must own the document. For a borrower's own request, the borrower's id is passed.
  - `requireAdmin` for admin functions.
- The UI only hides buttons.
- Owner, borrower and role always come from the verified JWT or the stored document, never from function arguments.

**Roles.**
- Admin comes only from Clerk `publicMetadata.role`, carried in the JWT.
- `requireAdmin` needs the role in both the stored row and the live token. Removing the role in Clerk takes effect at the next token refresh, and a forged claim on a non-admin row fails.
- Admins don't pass `requireOwner`. Admin overrides are separate functions in `convex/admin.ts` (for example `removeAnyListing`).
- An admin can't change their own Trusted Lender status.

**Data minimisation.**
- `tools.listPublic` returns only `name`, `category` and `available`. Its return validator enforces this, and a test asserts it.
- No query returns an email address.
- Borrowers see only these owner details:
  - the owner's display name, once approved;
  - the optional pickup note (at most 200 characters, validated in Convex). Only the approved borrower and the owner can read it, only while the loan is approved. It is cleared on return and never appears in n8n payloads, emails, the activity feed, the admin view or the public and browse lists. Tests cover a different user, and the same borrower before approval and after a decline.
- Owners see only the borrower's display name.
- `tools.bookedRanges` returns only start and end dates of approved loans, with no ids or names.
- Only Clerk-verified emails are stored. `email_verified` must be `true` or `"true"`; a missing claim or `"false"` counts as unverified.
- Activity items carry no addresses. Failure details, which can include SMTP errors, are returned to admins only.

**Input validation.**
- Every argument has a Convex validator. Text is trimmed and length-limited.
- Dates must be real `YYYY-MM-DD` dates, with start ≤ end and no past start. A loan lasts at most 30 days and starts at most 180 days ahead.
- Approved loans can't overlap. This is re-checked at approval, and Convex mutations are serialisable, so two concurrent approvals can't both pass.

**Webhooks (both directions).**
- Every request carries two headers:
  - `x-lendloop-timestamp`: unix seconds.
  - `x-lendloop-signature`: `hex(HMAC_SHA256(secret, "{timestamp}.{METHOD}.{path}.{rawBody}"))`.
- Requests more than 5 minutes old, or in the future, are rejected.
- Method and path are signed, so a captured request can't be replayed against another endpoint.
- Convex verifies with `crypto.subtle.verify` and n8n with `crypto.timingSafeEqual`; both compare in constant time.
- Unsigned, badly signed or stale requests get a bare `401`.

**Minimal payloads.** A notification carries only `idempotencyKey`, `loanId`, `event`, `recipient`, `toolName`, `startDate`, `endDate` and `recipientEmail`. A test asserts the exact field set. The queue row stores no email: the address is looked up when sending.

**Idempotent write-backs.**
- `automationEvents.idempotencyKey` is unique, checked inside a serialisable mutation. A repeat returns the existing record with `200`.
- Keys must match the endpoint and name the same loan as the body, so a caller can't block or overwrite another loan's record.
- The only allowed change is `failed → sent`.

**Secrets.**
- There are no secrets in code or in the exported workflow JSON.
- n8n Code nodes read `$env.LENDLOOP_HMAC_SECRET` and `$env.LENDLOOP_CONVEX_SITE_URL` by name.
- The only committed credential, `n8n/credentials/mailpit-smtp.json`, holds a host and a port.
- `.env*` files are gitignored, apart from the `.env.example` files.

## Reliability

- **Transactional outbox.** A loan change and its `outboundWebhooks` rows are written in the same mutation. If the change rolls back, nothing is sent. If it commits, delivery is always attempted.
- **Retries with backoff.** Convex retries failed deliveries after 1, 5 and 30 minutes (4 attempts in total), with a 10-second timeout per attempt. It records `attempts`, `lastError` and `lastAttemptAt`. When attempts run out, the row is marked `failed` and a `failed` automation event is recorded on the loan.
- **Visible failures.**
  - A recipient without a verified email fails at once with that reason.
  - Overdue loans whose borrower has no address are counted in `skippedNoAddress`.
  - Missing configuration is retried, then recorded as failed.
- **n8n side.**
  - HTTP and email nodes retry 3 times, 5 seconds apart.
  - A failed email goes down the node's error branch and is written back as `failed` with the SMTP error.
  - Anything that stops a workflow (for example, Convex unreachable after retries) triggers the error workflow alert.
- **Early acknowledgement.** The notification webhook answers `202` as soon as the signature is valid, so a slow SMTP server can't make Convex time out and resend.
- **Reminders.** A failed reminder leaves the loan eligible again the same day; a successful one doesn't. Running the workflow twice sends one email.
- **Verified by hand** against n8n 2.50.14:
  - A signed webhook gets `202` and the email is sent. A forged one gets `401`.
  - Write-backs pass Convex's signature check.
  - With Mailpit stopped, a `failed` write-back carries the SMTP error.
  - With Convex unreachable, the error workflow sends its alert.
  - Overdue reminders send once per loan per day.

## Known limitations

- **Duplicate emails are possible in rare cases.** If n8n sends a notification but its `202` reply is lost, Convex retries and the email can go out twice. n8n doesn't deduplicate notifications by key before sending.
- **Workflow-level failures aren't linked to a loan.** If a workflow fails as a whole (for example, Convex is unreachable), the error workflow alerts ops but can't record a `failed` event on a loan. Per-loan email failures are recorded.
- **Dates use simplified timezone rules.**
  - "No past start dates" is measured against UTC−12, so for a few hours a user east of UTC−12 can still book a day that has just ended locally.
  - Overdue means the end date is before today's UTC date.
  - Reminders run at 09:00 in n8n's `GENERIC_TIMEZONE`.
- **Role changes in Clerk aren't instant both ways.** A promotion to admin takes effect the next time the user loads the app (`users.store`). A demotion takes effect at the next token refresh.
- **Lists are capped, with no pagination.** The public list shows the newest 100 tools; My requests and Incoming show 100 loans each; Browse, My listings and the admin lists show 200; each overdue run handles up to 200 loans.
- **Pickup notes and display names are stored in plain text** in Convex.
- **No rate limiting** on requests, approvals or the HTTP endpoints.
- **One shared HMAC secret** covers both directions, and there's no rotation mechanism.
- **Email goes to Mailpit only.** There's no real email provider. Display names come from Clerk; a user without a name shows as "Neighbour".
- **No user-facing account deletion or data export.**
- **The demo's n8n depends on my laptop** and a temporary Cloudflare quick-tunnel URL, which changes whenever the tunnel restarts.
- **The n8n workflows have no automated tests,** and there are no end-to-end browser tests.

## What I'd change for production

- **Hosting:**
  - A Convex production deployment.
  - Vercel for Next.js, with production Clerk keys and its own `convex` JWT template.
  - Managed or self-hosted n8n behind HTTPS with SSO, reachable from Convex, with `LENDLOOP_CONVEX_SITE_URL` set to the `.convex.site` URL.
- **Secrets:**
  - Keep secrets in a secrets manager.
  - Use separate secrets for each direction, and support two active secrets during rotation.
  - Rotate on a schedule.
- **Email:** a real provider with a verified sending domain (SPF, DKIM, DMARC), unsubscribe handling, and bounce handling that clears or flags `notifyEmail`.
- **No duplicate emails:** before sending, n8n checks the idempotency key with Convex (or a small store), which turns at-least-once delivery into effectively once per key.
- **Rate limiting:** `@convex-dev/rate-limiter` on `loans.request`, `loans.approve` and `tools.create`, plus per-IP limits on the HTTP endpoints.
- **Audit log:** an append-only table for admin actions (removing listings, Trusted Lender changes) and role changes.
- **Monitoring and alerting:** alerts on `failed` outbound webhooks and automation events, on error-workflow runs, and on missing daily reminder runs. Ship n8n and Convex logs to one place.
- **Data retention:**
  - Purge old `outboundWebhooks` and `automationEvents` rows.
  - Delete personal data of inactive accounts on a schedule (pickup notes are already deleted on return).
  - Add account deletion and data export.
- **Scale:** paginate the lists and the overdue query.
- **Timezones:** store a timezone per user, so "today", "overdue" and reminder times follow the user rather than UTC.
- **Backups:** scheduled Convex backups with a tested restore, plus backups of n8n's database.
- **Testing in CI:** typecheck, lint and unit tests on every PR, plus Playwright end-to-end tests for the main flows and a check that the exported workflows contain no secrets.
- **Regulated data:** if LendLoop ever handled health or similarly sensitive data, a HIPAA-style review: a data-processing inventory, encryption and access-review requirements, BAAs with vendors, and keeping personal data out of logs and third-party tools such as n8n.
