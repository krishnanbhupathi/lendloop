"use client";

import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useState, type ReactNode } from "react";
import { api } from "@/convex/_generated/api";
import { rangesOverlap } from "@/convex/lib/dates";
import { formatRange, formatTimestampDate } from "@/lib/format";
import { ApproveForm } from "../ApproveForm";
import { LoanActivity } from "../LoanActivity";
import { LoanStatusBadge } from "../LoanStatusBadge";
import { useAction } from "../Toast";
import { Button, Card, ConfirmDialog, Dialog, EmptyState, ListSection as Section, LoadingList, PageHeader } from "../ui";
import { useToday } from "../useToday";

type Loan = FunctionReturnType<typeof api.loans.listIncoming>[number];

function LoanRow({ loan, today, actions }: { loan: Loan; today: string; actions?: ReactNode }) {
  return (
    <li>
      <Card className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="font-medium">{loan.toolName}</h3>
            <LoanStatusBadge loan={loan} today={today} />
          </div>
          <p className="text-sm text-muted">
            {loan.borrowerName} · {formatRange(loan.startDate, loan.endDate)}
            {loan.status === "returned" && loan.returnedAt !== undefined && (
              <> · Returned {formatTimestampDate(loan.returnedAt)}</>
            )}
          </p>
          {loan.pickupNote && (
            <p className="mt-1 text-sm">
              <span className="text-muted">Your pickup note:</span> {loan.pickupNote}
            </p>
          )}
          <LoanActivity items={loan.activity} viewer="owner" />
        </div>
        {actions && <div className="flex gap-2">{actions}</div>}
      </Card>
    </li>
  );
}

export function IncomingRequests() {
  const today = useToday();
  const loans = useQuery(api.loans.listIncoming, {});
  const approve = useMutation(api.loans.approve);
  const decline = useMutation(api.loans.decline);
  const markReturned = useMutation(api.loans.markReturned);
  const { run, pending } = useAction();
  const [returning, setReturning] = useState<Loan | null>(null);
  const [approving, setApproving] = useState<Loan | null>(null);

  async function confirmApprove(pickupNote: string) {
    if (approving === null) return;
    const ok = await run(
      "approve",
      () => approve({ loanId: approving._id, pickupNote }),
      `Approved for ${approving.borrowerName}.`,
    );
    if (ok) setApproving(null);
  }

  async function confirmReturned() {
    if (returning === null) return;
    const ok = await run(
      "return",
      () => markReturned({ loanId: returning._id }),
      `${returning.toolName} marked as returned.`,
    );
    if (ok) setReturning(null);
  }

  const header = <PageHeader title="Incoming requests" description="Requests and loans for the tools you lend." />;
  if (loans === undefined || today === null) {
    return (
      <>
        {header}
        <LoadingList />
      </>
    );
  }

  const waiting = loans.filter((l) => l.status === "requested");
  // Overdue first: they need attention most.
  const out = loans
    .filter((l) => l.status === "approved")
    .sort((a, b) => a.endDate.localeCompare(b.endDate));
  const history = loans.filter((l) => l.status !== "requested" && l.status !== "approved");

  return (
    <>
      {header}
      {loans.length === 0 ? (
        <EmptyState title="No requests yet">When a neighbour asks to borrow one of your tools, it shows up here.</EmptyState>
      ) : (
        <div className="space-y-8">
          <Section title={`Waiting for you (${waiting.length})`}>
            {waiting.length === 0 ? (
              <li className="text-sm text-muted">Nothing waiting. You&apos;re all caught up.</li>
            ) : (
              waiting.map((loan) => (
                <LoanRow
                  key={loan._id}
                  loan={loan}
                  today={today}
                  actions={
                    <>
                      <Button
                        variant="ghost"
                        disabled={pending !== null}
                        busy={pending === `decline:${loan._id}`}
                        onClick={() => run(`decline:${loan._id}`, () => decline({ loanId: loan._id }), "Request declined.")}
                      >
                        Decline
                      </Button>
                      <Button
                        variant="primary"
                        disabled={pending !== null}
                        onClick={() => setApproving(loan)}
                      >
                        Approve
                      </Button>
                    </>
                  }
                />
              ))
            )}
          </Section>
          {out.length > 0 && (
            <Section title="Approved and on loan">
              {out.map((loan) => (
                <LoanRow
                  key={loan._id}
                  loan={loan}
                  today={today}
                  actions={
                    <Button disabled={pending !== null} onClick={() => setReturning(loan)}>
                      Mark returned
                    </Button>
                  }
                />
              ))}
            </Section>
          )}
          {history.length > 0 && (
            <Section title="History">
              {history.map((loan) => (
                <LoanRow key={loan._id} loan={loan} today={today} />
              ))}
            </Section>
          )}
        </div>
      )}
      <Dialog
        open={approving !== null}
        onClose={() => setApproving(null)}
        title={`Approve ${approving?.borrowerName ?? ""}'s request?`}
      >
        {approving !== null && (
          <ApproveForm
            key={approving._id}
            borrowerName={approving.borrowerName}
            // Same rule as loans.approve: other pending requests for this tool
            // with overlapping dates are declined.
            overlapping={
              waiting.filter((l) => l._id !== approving._id && l.toolId === approving.toolId && rangesOverlap(l, approving))
                .length
            }
            busy={pending === "approve"}
            onSubmit={confirmApprove}
            onCancel={() => setApproving(null)}
          />
        )}
      </Dialog>
      <ConfirmDialog
        open={returning !== null}
        title={`Mark ${returning?.toolName ?? "tool"} as returned?`}
        body={`Only do this once you have it back. ${returning?.borrowerName ?? "The borrower"} will get an email, and this can't be undone.`}
        confirmLabel="Yes, I have it back"
        cancelLabel="Not yet"
        confirmVariant="primary"
        busy={pending === "return"}
        onConfirm={confirmReturned}
        onClose={() => setReturning(null)}
      />
    </>
  );
}
