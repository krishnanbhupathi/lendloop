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

`.env*` is gitignored. `.env.example` lists the names only.

## Checks

`npm run typecheck && npm run lint && npm test`. The tests run Convex functions in-process with `convex-test`.

## Architecture

- **Next.js** renders the UI. It talks to Convex directly through `ConvexProviderWithClerk`, which attaches the Clerk JWT to every call.
- **Convex** holds all data and business rules: `users.ts`, `tools.ts`, `loans.ts`, `admin.ts`. Shared rules live in small pure modules in `convex/lib/`.
- **n8n** for notifications and overdue reminders *(planned)*.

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

HMAC-signed webhooks, idempotent write-backs and the retry queue *(planned)*.

## What I'd change for production

*(planned)*
