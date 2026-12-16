"use client";

import { SignInButton, UserButton } from "@clerk/nextjs";
import { useQuery } from "convex/react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { api } from "@/convex/_generated/api";
import { useCurrentUser } from "./CurrentUser";
import { Button } from "./ui";

const NAV = [
  { href: "/tools", label: "Browse" },
  { href: "/my/listings", label: "My listings" },
  { href: "/my/requests", label: "My requests" },
  { href: "/my/incoming", label: "Incoming" },
] as const;

function PendingCount() {
  const incoming = useQuery(api.loans.listIncoming, {});
  const pending = incoming?.filter((loan) => loan.status === "requested").length ?? 0;
  if (pending === 0) return null;
  return (
    <span
      className="ml-1 rounded-full bg-accent px-1.5 text-xs font-semibold text-accent-fg"
      aria-label={`${pending} pending`}
    >
      {pending}
    </span>
  );
}

function NavLink({ href, label, children }: { href: string; label: string; children?: React.ReactNode }) {
  const pathname = usePathname();
  const active = pathname === href || pathname.startsWith(`${href}/`);
  return (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      className={`whitespace-nowrap rounded-md px-2.5 py-1.5 text-sm transition-colors ${
        active ? "bg-accent-soft font-medium text-accent" : "text-muted hover:text-foreground"
      }`}
    >
      {label}
      {children}
    </Link>
  );
}

/** App routes are signed-in only (proxy.ts), so the nav is coming. */
const APP_ROUTES = ["/tools", "/my", "/admin"];

export function Header() {
  const state = useCurrentUser();
  const pathname = usePathname();
  const ready = state.status === "ready";
  // Reserve the nav's space while auth loads on app routes, so the page
  // doesn't jump down when it appears.
  const navPlaceholder = state.status === "loading" && APP_ROUTES.some((r) => pathname.startsWith(r));

  return (
    <header className="border-b border-line bg-surface">
      <div className="mx-auto flex max-w-5xl items-center justify-between gap-4 px-4 py-3">
        <Link href="/" className="text-lg font-semibold tracking-tight">
          Lend<span className="text-accent">Loop</span>
        </Link>
        <div className="flex items-center gap-3">
          {state.status === "signedOut" && (
            <SignInButton mode="modal" fallbackRedirectUrl="/tools">
              <Button variant="primary">Sign in</Button>
            </SignInButton>
          )}
          {state.status === "loading" && <div className="size-7 animate-pulse rounded-full bg-line" aria-hidden />}
          {(state.status === "ready" || state.status === "error") && <UserButton />}
        </div>
      </div>
      {navPlaceholder && (
        <div className="mx-auto h-10 max-w-5xl px-4 pb-2" aria-hidden>
          <div className="h-8 w-80 max-w-full animate-pulse rounded-md bg-line/60" />
        </div>
      )}
      {ready && (
        <nav aria-label="Main" className="mx-auto max-w-5xl overflow-x-auto px-3 pb-2">
          <div className="flex gap-1">
            {NAV.map((item) => (
              <NavLink key={item.href} href={item.href} label={item.label}>
                {item.href === "/my/incoming" && <PendingCount />}
              </NavLink>
            ))}
            {state.user.role === "admin" && <NavLink href="/admin" label="Admin" />}
          </div>
        </nav>
      )}
    </header>
  );
}
