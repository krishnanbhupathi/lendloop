"use client";

import { useQuery } from "convex/react";
import Link from "next/link";
import type { ReactNode } from "react";
import { api } from "@/convex/_generated/api";
import { isOverdue } from "@/lib/format";
import type { Me } from "../CurrentUser";
import { Card } from "../ui";
import { useToday } from "../useToday";

function Stat({
  href,
  label,
  value,
  children,
  highlight = false,
}: {
  href: string;
  label: string;
  value: number | undefined;
  children?: ReactNode;
  highlight?: boolean;
}) {
  return (
    <Link href={href} className="group block">
      <Card className={`h-full transition-colors group-hover:border-accent ${highlight ? "border-accent" : ""}`}>
        <p className="text-sm text-muted">{label}</p>
        <p className="mt-1 text-3xl font-semibold tabular-nums">
          {value === undefined ? <span className="inline-block h-8 w-8 animate-pulse rounded bg-line/60" /> : value}
        </p>
        {children && <p className="mt-1 text-xs text-muted">{children}</p>}
      </Card>
    </Link>
  );
}

/**
 * Home for signed-in users: what needs attention, then where to go next.
 * Built from the caller's own lists, so it shows nothing they couldn't
 * already see on My requests and Incoming.
 */
export function SignedInHome({ user }: { user: Me }) {
  const today = useToday();
  const incoming = useQuery(api.loans.listIncoming, {});
  const mine = useQuery(api.loans.listMyRequests, {});

  const waiting = incoming?.filter((l) => l.status === "requested").length;
  const lentOut = incoming?.filter((l) => l.status === "approved") ?? [];
  const borrowing = mine?.filter((l) => l.status === "approved") ?? [];
  const pendingMine = mine?.filter((l) => l.status === "requested").length;
  const overdue = today ? [...lentOut, ...borrowing].filter((l) => isOverdue(l, today)).length : 0;
  const active = incoming && mine ? lentOut.length + borrowing.length : undefined;

  return (
    <section className="pt-6">
      <h1 className="text-2xl font-semibold tracking-tight">Hi {user.name.split(" ")[0]}</h1>
      <p className="mt-1 text-sm text-muted">Here&apos;s what&apos;s happening with your tools and loans.</p>
      <div className="mt-5 grid gap-3 sm:grid-cols-3">
        <Stat href="/my/incoming" label="Waiting for you" value={waiting} highlight={(waiting ?? 0) > 0}>
          {waiting === 0 ? "No requests to answer." : "Requests to approve or decline."}
        </Stat>
        <Stat href={borrowing.length > 0 ? "/my/requests" : "/my/incoming"} label="Active loans" value={active}>
          {lentOut.length} lent out · {borrowing.length} borrowed
          {overdue > 0 && <span className="text-danger"> · {overdue} overdue</span>}
        </Stat>
        <Stat href="/my/requests" label="Your pending requests" value={pendingMine}>
          Waiting for owners to answer.
        </Stat>
      </div>
      <div className="mt-5 flex flex-wrap gap-2">
        <Link
          href="/tools"
          className="inline-flex rounded-md bg-accent px-4 py-2 text-sm font-medium text-accent-fg hover:bg-accent-hover"
        >
          Browse tools
        </Link>
        <Link href="/my/listings" className="inline-flex rounded-md border border-line px-4 py-2 text-sm font-medium hover:bg-surface">
          List a tool
        </Link>
      </div>
    </section>
  );
}
