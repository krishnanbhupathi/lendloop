"use client";

import { useAuth } from "@clerk/nextjs";
import { useConvexAuth, useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { api } from "@/convex/_generated/api";
import { errorMessage } from "@/lib/errors";

export type Me = NonNullable<FunctionReturnType<typeof api.users.me>>;

export type CurrentUserState =
  | { status: "loading" }
  | { status: "signedOut" }
  | { status: "error"; message: string }
  | { status: "ready"; user: Me };

const CurrentUserContext = createContext<CurrentUserState>({ status: "loading" });

/**
 * Calls users.store once per signed-in Clerk user so a Convex users row exists
 * (and role/email are re-synced) before any page queries run. `me` is
 * reactive, so the state flips to ready as soon as the row is written.
 */
export function CurrentUserProvider({ children }: { children: ReactNode }) {
  const { userId } = useAuth();
  const { isLoading, isAuthenticated } = useConvexAuth();
  const store = useMutation(api.users.store);
  const [storeError, setStoreError] = useState<{ userId: string; message: string } | null>(null);
  const me = useQuery(api.users.me, isAuthenticated ? {} : "skip");

  useEffect(() => {
    if (!isAuthenticated || !userId) return;
    store({}).catch((error: unknown) => {
      setStoreError({ userId, message: errorMessage(error) });
    });
  }, [isAuthenticated, userId, store]);

  let state: CurrentUserState;
  if (isLoading) state = { status: "loading" };
  else if (!isAuthenticated) state = { status: "signedOut" };
  else if (storeError !== null && storeError.userId === userId)
    state = { status: "error", message: storeError.message };
  else if (me === undefined || me === null) state = { status: "loading" };
  else state = { status: "ready", user: me };

  return <CurrentUserContext.Provider value={state}>{children}</CurrentUserContext.Provider>;
}

export function useCurrentUser(): CurrentUserState {
  return useContext(CurrentUserContext);
}
