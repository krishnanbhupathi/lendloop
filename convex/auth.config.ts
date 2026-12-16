import type { AuthConfig } from "convex/server";

// Convex validates Clerk-issued JWTs (template "convex") against this issuer.
// CLERK_JWT_ISSUER_DOMAIN is set on the Convex deployment, not in .env.local:
//   npx convex env set CLERK_JWT_ISSUER_DOMAIN https://<your-instance>.clerk.accounts.dev
export default {
  providers: [
    {
      domain: process.env.CLERK_JWT_ISSUER_DOMAIN!,
      applicationID: "convex",
    },
  ],
} satisfies AuthConfig;
