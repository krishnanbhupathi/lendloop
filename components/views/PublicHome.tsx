"use client";

import { SignInButton } from "@clerk/nextjs";
import { useQuery } from "convex/react";
import Link from "next/link";
import { api } from "@/convex/_generated/api";
import { CATEGORY_LABELS } from "@/lib/format";
import { useCurrentUser } from "../CurrentUser";
import { Badge, Button, EmptyState, LoadingList, SectionTitle } from "../ui";
import { useToday } from "../useToday";
import { SignedInHome } from "./SignedInHome";

function CallToAction() {
  const state = useCurrentUser();
  if (state.status === "loading") {
    // Same footprint as the button, so the hero doesn't shift when auth loads.
    return <div className="mx-auto h-11 w-56 animate-pulse rounded-md bg-line/60" aria-hidden />;
  }
  if (state.status === "signedOut") {
    return (
      <SignInButton mode="modal" fallbackRedirectUrl="/tools">
        <Button variant="primary" className="px-5 py-2.5 text-base">
          Sign in to lend or borrow
        </Button>
      </SignInButton>
    );
  }
  return (
    <Link
      href="/tools"
      className="inline-flex rounded-md bg-accent px-5 py-2.5 font-medium text-accent-fg hover:bg-accent-hover"
    >
      Browse tools
    </Link>
  );
}

function AvailableTools() {
  const today = useToday();
  const tools = useQuery(api.tools.listPublic, today ? { today } : "skip");

  if (tools === undefined) return <LoadingList rows={2} />;
  const available = tools.filter((tool) => tool.available);
  const onLoan = tools.length - available.length;

  if (available.length === 0) {
    return (
      <EmptyState title="Nothing available right now">
        {tools.length === 0 ? "Be the first to list a tool." : "Everything is out on loan. Check back soon."}
      </EmptyState>
    );
  }

  return (
    <>
      {/* listPublic returns no ids by design, so list position is the key. */}
      <ul className="divide-y divide-line rounded-lg border border-line bg-surface">
        {available.map((tool, index) => (
          <li key={index} className="flex items-center justify-between gap-3 px-4 py-3">
            <span className="font-medium">{tool.name}</span>
            <Badge>{CATEGORY_LABELS[tool.category]}</Badge>
          </li>
        ))}
      </ul>
      {onLoan > 0 && (
        <p className="mt-2 text-sm text-muted">
          {onLoan} more {onLoan === 1 ? "tool is" : "tools are"} out on loan.
        </p>
      )}
    </>
  );
}

export function PublicHome() {
  const state = useCurrentUser();
  return (
    <div className="space-y-12">
      {state.status === "ready" ? (
        <SignedInHome user={state.user} />
      ) : (
      <section className="pt-8 text-center sm:pt-14">
        <h1 className="text-4xl font-semibold tracking-tight sm:text-5xl">
          Lend<span className="text-accent">Loop</span>
        </h1>
        <p className="mt-3 text-lg text-muted">Borrow what you need. Lend what you don&apos;t.</p>
        <p className="mx-auto mt-2 max-w-md text-sm text-muted">
          A neighbourhood board for drills, ladders, tents and everything else that sits in a cupboard most of
          the year.
        </p>
        <div className="mt-6">
          <CallToAction />
        </div>
      </section>
      )}
      <section>
        <SectionTitle>Available in the neighbourhood</SectionTitle>
        <AvailableTools />
      </section>
    </div>
  );
}
