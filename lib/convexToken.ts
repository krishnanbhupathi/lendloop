/** Name of the Clerk JWT template whose claims (role, name, email) Convex reads. */
export const CONVEX_JWT_TEMPLATE = "convex";

type GetToken = (options: { template?: string; skipCache?: boolean }) => Promise<string | null>;

/**
 * Always asks Clerk for the "convex" JWT template.
 *
 * convex/react-clerk's ConvexProviderWithClerk sends the plain Clerk session
 * token instead whenever that token's `aud` is "convex" (which Clerk's
 * Convex integration sets). The session token carries none of our template's
 * claims, so every admin was synced as a regular user. Requesting the
 * template explicitly makes the claims independent of dashboard settings.
 */
export async function fetchConvexToken(
  getToken: GetToken,
  forceRefreshToken: boolean,
): Promise<string | null> {
  try {
    return await getToken({ template: CONVEX_JWT_TEMPLATE, skipCache: forceRefreshToken });
  } catch {
    // Treated as signed out by Convex; Clerk retries on the next auth change.
    return null;
  }
}
