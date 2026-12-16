"use client";

import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import Link from "next/link";
import { useState } from "react";
import { api } from "@/convex/_generated/api";
import type { Doc } from "@/convex/_generated/dataModel";
import { CATEGORIES, CATEGORY_LABELS, CONDITION_LABELS, formatDate } from "@/lib/format";
import { RequestForm } from "../RequestForm";
import { useAction } from "../Toast";
import { Badge, Button, Card, Dialog, EmptyState, LoadingList, matches, PageHeader, SearchInput } from "../ui";
import { useToday } from "../useToday";

type Tool = FunctionReturnType<typeof api.tools.listAll>[number];
type Category = Doc<"tools">["category"];

function CategoryFilter({
  value,
  onChange,
}: {
  value: Category | undefined;
  onChange: (value: Category | undefined) => void;
}) {
  const options: { value: Category | undefined; label: string }[] = [
    { value: undefined, label: "All" },
    ...CATEGORIES.map((c) => ({ value: c, label: CATEGORY_LABELS[c] })),
  ];
  return (
    <div role="group" aria-label="Filter by category" className="flex flex-wrap gap-2">
      {options.map((option) => {
        const active = option.value === value;
        return (
          <button
            key={option.label}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(option.value)}
            className={`rounded-full border px-3 py-2 text-sm transition-colors sm:py-1 ${
              active ? "border-accent bg-accent-soft text-accent" : "border-line text-muted hover:text-foreground"
            }`}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

function ToolCard({ tool, today, onRequest }: { tool: Tool; today: string; onRequest: () => void }) {
  return (
    <Card className="flex flex-col gap-3">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h2 className="font-medium">{tool.name}</h2>
          <p className="text-xs text-muted">
            {CATEGORY_LABELS[tool.category]} · {CONDITION_LABELS[tool.condition]} condition
          </p>
        </div>
        {tool.available ? (
          <Badge tone="accent">Available</Badge>
        ) : (
          <Badge tone="warn">
            {/* An overdue return date says nothing useful, so just "On loan". */}
            {tool.onLoanUntil && tool.onLoanUntil >= today ? `Due back ${formatDate(tool.onLoanUntil)}` : "On loan"}
          </Badge>
        )}
      </div>
      {tool.description && <p className="text-sm text-muted">{tool.description}</p>}
      <div className="mt-auto flex items-center justify-between gap-2 pt-1">
        {tool.ownerTrustedLender ? <Badge tone="accent">✓ Trusted lender</Badge> : <span />}
        {tool.isMine ? (
          <span className="text-xs text-muted">Your listing</span>
        ) : tool.requestedByMe ? (
          <Link href="/my/requests" className="text-sm text-muted underline">
            Requested
          </Link>
        ) : (
          <Button variant="primary" onClick={onRequest}>
            Request
          </Button>
        )}
      </div>
    </Card>
  );
}

export function BrowseTools() {
  const today = useToday();
  const [category, setCategory] = useState<Category | undefined>(undefined);
  const [search, setSearch] = useState("");
  const fresh = useQuery(api.tools.listAll, today ? { today, category } : "skip");
  // Keep showing the previous category's results while the next one loads,
  // instead of flashing back to skeletons on every filter click. (Setting
  // state during render is React's documented pattern for this.)
  const [shown, setShown] = useState(fresh);
  if (fresh !== undefined && fresh !== shown) setShown(fresh);
  const stale = fresh === undefined && shown !== undefined;
  const tools = shown?.filter((tool) => matches(tool.name, search));
  const [requesting, setRequesting] = useState<Tool | null>(null);
  const request = useMutation(api.loans.request);
  const { run, pending } = useAction();

  async function submitRequest(range: { startDate: string; endDate: string }) {
    if (!requesting) return;
    const ok = await run(
      "request",
      () => request({ toolId: requesting._id, ...range }),
      `Request sent for ${requesting.name}.`,
    );
    if (ok) setRequesting(null);
  }

  return (
    <>
      <PageHeader title="Browse tools" description="Borrow from neighbours. Unavailable tools can still be booked for later dates." />
      <div className="mb-5 space-y-3">
        <SearchInput value={search} onChange={setSearch} label="Search tools by name" placeholder="Search by name…" />
        <CategoryFilter value={category} onChange={setCategory} />
      </div>
      {tools === undefined || today === null ? (
        <LoadingList />
      ) : tools.length === 0 ? (
        search.trim() ? (
          <EmptyState title={`No tools match "${search.trim()}"`}>Try another name or category.</EmptyState>
        ) : (
          <EmptyState title={category ? `No ${CATEGORY_LABELS[category].toLowerCase()} tools yet` : "No tools listed yet"}>
            Got one to share?{" "}
            <Link href="/my/listings" className="text-accent underline">
              List a tool
            </Link>
            .
          </EmptyState>
        )
      ) : (
        <div
          aria-busy={stale}
          className={`grid gap-3 transition-opacity sm:grid-cols-2 lg:grid-cols-3 ${stale ? "opacity-60" : ""}`}
        >
          {tools.map((tool) => (
            <ToolCard key={tool._id} tool={tool} today={today} onRequest={() => setRequesting(tool)} />
          ))}
        </div>
      )}
      <Dialog open={requesting !== null} onClose={() => setRequesting(null)} title={`Borrow ${requesting?.name ?? ""}`}>
        {today !== null && (
          <RequestForm
            toolId={requesting?._id ?? null}
            today={today}
            busy={pending === "request"}
            onSubmit={submitRequest}
            onCancel={() => setRequesting(null)}
          />
        )}
      </Dialog>
    </>
  );
}
