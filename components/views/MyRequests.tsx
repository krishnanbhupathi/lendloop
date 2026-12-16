"use client";

import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import Link from "next/link";
import { api } from "@/convex/_generated/api";
import { formatRange } from "@/lib/format";
import { LoanActivity } from "../LoanActivity";
import { LoanStatusBadge } from "../LoanStatusBadge";
import { useAction } from "../Toast";
import { Button, Card, EmptyState, ListSection, LoadingList, PageHeader } from "../ui";
import { useToday } from "../useToday";

type Loan = FunctionReturnType<typeof api.loans.listMyRequests>[number];

/** Same grouping as Incoming: what needs attention first, then history. */
function groups(loans: Loan[]): { title: string; items: Loan[] }[] {
  return [
    { title: "Waiting for the owner", items: loans.filter((l) => l.status === "requested") },
    {
      title: "Approved",
      items: loans.filter((l) => l.status === "approved").sort((a, b) => a.endDate.localeCompare(b.endDate)),
    },
    { title: "History", items: loans.filter((l) => l.status !== "requested" && l.status !== "approved") },
  ].filter((group) => group.items.length > 0);
}

export function MyRequests() {
  const today = useToday();
  const loans = useQuery(api.loans.listMyRequests, {});
  const cancel = useMutation(api.loans.cancel);
  const { run, pending } = useAction();

  return (
    <>
      <PageHeader title="My requests" description="Things you've asked to borrow." />
      {loans === undefined || today === null ? (
        <LoadingList />
      ) : loans.length === 0 ? (
        <EmptyState title="No requests yet">
          <Link href="/tools" className="text-accent underline">
            Browse tools
          </Link>{" "}
          to borrow something.
        </EmptyState>
      ) : (
        <div className="space-y-8">
          {groups(loans).map(({ title, items }) => (
            <ListSection key={title} title={`${title} (${items.length})`}>
              {items.map((loan) => (
                <li key={loan._id}>
                  <Card className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="font-medium">{loan.toolName}</h3>
                        <LoanStatusBadge loan={loan} today={today} />
                      </div>
                      <p className="text-sm text-muted">
                        {formatRange(loan.startDate, loan.endDate)}
                        {/* Only present for the caller's approved loans (enforced in Convex). */}
                        {loan.ownerName && <> · lent by {loan.ownerName}</>}
                      </p>
                      {loan.pickupNote && (
                        <p className="mt-1 rounded-md bg-accent-soft px-2.5 py-1.5 text-sm">
                          <span className="font-medium">Pickup:</span> {loan.pickupNote}
                        </p>
                      )}
                      {loan.status === "approved" && loan.endDate < today && (
                        <p className="mt-1 text-sm text-danger">Please return this to the owner as soon as you can.</p>
                      )}
                      <LoanActivity items={loan.activity} viewer="borrower" />
                    </div>
                    {loan.status === "requested" && (
                      <Button
                        variant="ghost"
                        busy={pending === loan._id}
                        onClick={() => run(loan._id, () => cancel({ loanId: loan._id }), "Request cancelled.")}
                      >
                        Cancel request
                      </Button>
                    )}
                  </Card>
                </li>
              ))}
            </ListSection>
          ))}
        </div>
      )}
    </>
  );
}
