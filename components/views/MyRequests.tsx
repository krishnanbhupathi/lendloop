"use client";

import { useMutation, useQuery } from "convex/react";
import Link from "next/link";
import { api } from "@/convex/_generated/api";
import { formatRange } from "@/lib/format";
import { LoanActivity } from "../LoanActivity";
import { LoanStatusBadge } from "../LoanStatusBadge";
import { useAction } from "../Toast";
import { Button, Card, EmptyState, LoadingList, PageHeader } from "../ui";
import { useToday } from "../useToday";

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
        <ul className="space-y-3">
          {loans.map((loan) => (
            <li key={loan._id}>
              <Card className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="font-medium">{loan.toolName}</h2>
                    <LoanStatusBadge loan={loan} today={today} />
                  </div>
                  <p className="text-sm text-muted">{formatRange(loan.startDate, loan.endDate)}</p>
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
        </ul>
      )}
    </>
  );
}
