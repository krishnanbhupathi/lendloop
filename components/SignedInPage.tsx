"use client";

import { SignInButton } from "@clerk/nextjs";
import type { ReactNode } from "react";
import { useCurrentUser } from "./CurrentUser";
import { Button, EmptyState, LoadingList } from "./ui";

/**
 * Renders `children` only once the caller's Convex users row exists, so the
 * page's queries never run before users.store. With `adminOnly` it hides the
 * page from non-admins. This only controls what is shown: every Convex
 * function checks the role again on the server.
 */
export function SignedInPage({
  children,
  adminOnly = false,
}: {
  children: ReactNode;
  adminOnly?: boolean;
}) {
  const state = useCurrentUser();

  switch (state.status) {
    case "loading":
      return <LoadingList />;
    case "signedOut":
      return (
        <EmptyState title="Sign in to continue">
          <div className="mt-4">
            <SignInButton mode="modal">
              <Button variant="primary">Sign in to lend or borrow</Button>
            </SignInButton>
          </div>
        </EmptyState>
      );
    case "error":
      return <EmptyState title="We couldn't set up your account">{state.message}</EmptyState>;
    case "ready":
      if (adminOnly && state.user.role !== "admin") {
        return <EmptyState title="Admins only">You don&apos;t have access to this page.</EmptyState>;
      }
      return <>{children}</>;
  }
}
