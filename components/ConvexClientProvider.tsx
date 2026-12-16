"use client";

import { useAuth } from "@clerk/nextjs";
import { ConvexProviderWithAuth, ConvexReactClient } from "convex/react";
import { useCallback, useMemo, type ReactNode } from "react";
import { fetchConvexToken } from "@/lib/convexToken";

const convexUrl = process.env.NEXT_PUBLIC_CONVEX_URL;
if (!convexUrl) {
  throw new Error("NEXT_PUBLIC_CONVEX_URL is not set. See .env.example.");
}

const convex = new ConvexReactClient(convexUrl);

/**
 * Clerk auth for Convex, always using the "convex" JWT template (see
 * fetchConvexToken for why ConvexProviderWithClerk isn't used).
 */
function useAuthFromClerk() {
  const { isLoaded, isSignedIn, getToken, orgId, orgRole, sessionId } = useAuth();

  const fetchAccessToken = useCallback(
    ({ forceRefreshToken }: { forceRefreshToken: boolean }) =>
      fetchConvexToken(getToken, forceRefreshToken),
    // Deliberately "unused" deps: a new callback is how Convex learns it must
    // re-fetch the token, e.g. after switching accounts.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- intentional, see above
    [getToken, sessionId, orgId, orgRole],
  );

  return useMemo(
    () => ({ isLoading: !isLoaded, isAuthenticated: isSignedIn ?? false, fetchAccessToken }),
    [isLoaded, isSignedIn, fetchAccessToken],
  );
}

export function ConvexClientProvider({ children }: { children: ReactNode }) {
  return (
    <ConvexProviderWithAuth client={convex} useAuth={useAuthFromClerk}>
      {children}
    </ConvexProviderWithAuth>
  );
}
